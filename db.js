/**
 * 数据库适配层（INVENTORY-PG-REBUILD-01 · R1）
 *
 * 职责：根据环境变量 DB_DRIVER 把 6 个核心 DAL 函数分发到具体驱动实现。
 *   - DB_DRIVER=sqlite（默认）：加载 db-sqlite.js（原 db.js 整体搬迁，逻辑零改）
 *   - DB_DRIVER=pg：加载 db-pg.js（PostgreSQL 实现，含 SQL 归一化层）
 *
 * 业务代码（server.js / app.js）只 require('./db')，不感知底层驱动。
 * 任何驱动都必须实现并导出：query / queryOne / run / transaction / initDatabase / getDB。
 *
 * 并发安全：db-pg.js 内部使用 AsyncLocalStorage 路由事务连接，绝不依赖模块级全局 txClient。
 */

const dbRequestContext = require('./db-request-context');
const driver = (process.env.DB_DRIVER || 'sqlite').toLowerCase();

// genId 与驱动无关，统一在此定义（驱动实现不得覆盖）。
function genId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
}

let impl;
if (driver === 'pg') {
  // PG 驱动是 async，但 server.js 全部用同步调用（为 SQLite 设计）。
  // 方案：worker_threads + Atomics.wait 实现同步包装。
  // deasync.loopWhile 在 Render Linux 上无法正确处理 PG SSL I/O（导致
  // "Connection terminated unexpectedly"）。worker 线程有独立事件循环，
  // 不受主线程 Atomics.wait 阻塞影响，能正确处理 PG 查询。
  const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');
  console.log('[DB] 驱动 = PostgreSQL (DB_DRIVER=pg, worker_threads sync)');

  // SharedArrayBuffer 用于主线程同步等待 worker 完成
  const sab = new SharedArrayBuffer(4);
  const int32 = new Int32Array(sab);
  let worker = null;
  let channel = null;
  let initialized = false;
  let msgId = 0;
  // 协议/连接一旦进入未知状态，标记 poisoned：
  // 当前事务立即失败、禁止继续 COMMIT、下一笔请求前必须先重建 worker/channel。
  let poisoned = false;

  function ensureInit() {
    if (initialized) return;
    initialized = true;
    // 把 port2 传给 worker，worker 用它发送结果
    worker.postMessage({ type: 'init', port: channel.port2 }, [channel.port2]);
  }

  function teardownWorker() {
    // 立即切断旧 worker 与通道，避免带未结束 PG 事务的连接继续存活、占用连接/锁。
    // worker.terminate() 即便返回 Promise 也无需 await（本轮不引入 async transaction），
    // 只需立即发起终止并彻底清除旧通道的复用资格即可。
    if (worker) {
      try { worker.terminate(); } catch (_) {}
    }
    worker = null;
    if (channel) {
      try { channel.port1.close(); } catch (_) {}
      try { channel.port2.close(); } catch (_) {}
    }
    channel = null;
  }

  function createWorker() {
    // 防御性：若仍有残留 worker/channel，先彻底清掉（正常路径下 poison 已 teardown，
    // 此处多为初次启动或下一笔独立请求时的懒惰重建）。
    if (worker) { try { worker.terminate(); } catch (_) {} }
    if (channel) {
      try { channel.port1.close(); } catch (_) {}
      try { channel.port2.close(); } catch (_) {}
    }
    worker = new Worker(__dirname + '/db-sync-worker.js', { workerData: { sab } });
    channel = new MessageChannel();
    msgId = 0;
    initialized = false;
    poisoned = false;
    // 重建后必须重新把端口交给 worker
    ensureInit();
  }
  createWorker();

  function poisonWorker(reason) {
    if (poisoned) return;
    poisoned = true;
    console.error('[DB-SYNC] worker poisoned (' + reason + ')，立即 terminate 旧 worker / 关闭通道，下一笔独立请求重建');
    // 立即 teardown：旧 txClient 随 worker/socket 终止，PostgreSQL 自动 rollback，
    // 不会让未知事务长时间占着连接/锁；此后不再向旧 worker 发送任何 SQL。
    teardownWorker();
  }

  // 写操作（含事务控制语句）一旦超时/错位，绝不重发原 SQL（状态未知）。
  // 只读 SELECT 的连接错误仍允许有限重试（幂等安全）。
  function isWriteStatement(type, sql) {
    if (type === 'begin' || type === 'commit' || type === 'rollback') return true;
    if (type !== 'query') return true;
    var s = (sql || '').trim().toLowerCase();
    if (s.startsWith('select') || s.startsWith('with') || s.startsWith('explain') ||
        s.startsWith('show') || s.startsWith('values')) {
      return false;
    }
    return true; // INSERT/UPDATE/DELETE/CREATE/ALTER/DROP/...
  }

  function syncRequest(type, sql, params) {
    var requestContext = dbRequestContext.getStore();
    // poisoned 状态下，先彻底重建 worker 与通道，避免复用未知状态的连接/错位队列
    if (poisoned) createWorker();

    var maxAttempts = 3;
    var isWrite = isWriteStatement(type, sql);

    for (var attempt = 1; attempt <= maxAttempts; attempt++) {
      var id = ++msgId;
      Atomics.store(int32, 0, 0);
      worker.postMessage({ id: id, type: type, sql: sql, params: params, tEnter: Date.now() });

      // 同步等待 worker 完成（30 秒超时）
      var waitStartedAt = Date.now();
      var status = Atomics.wait(int32, 0, 0, 30000);
      var waitMs = Date.now() - waitStartedAt;
      if (requestContext) {
        requestContext.dbCalls++;
        requestContext.dbWaitMs += waitMs;
        if (waitMs >= 250) {
          var routePath = requestContext.req && requestContext.req.route && requestContext.req.route.path
            ? String(requestContext.req.route.path) : '<middleware-or-unmatched>';
          console.warn('[DB-SYNC-WAIT] method=' + (requestContext.req && requestContext.req.method || '') +
            ' path=' + routePath + ' type=' + type + ' waitMs=' + waitMs);
        }
      }
      if (status !== 'ok') {
        // 超时：WRITE / 事务内请求 fail-closed，绝不自动重发原 SQL
        var tErr = new Error('[DB-SYNC] ' + (isWrite ? 'WRITE/事务' : '查询') +
          ' 超时 (' + status + ') after 30s, type=' + type);
        poisonWorker('timeout type=' + type);
        throw tErr;
      }

      var raw = receiveMessageOnPort(channel.port1);
      if (!raw || !raw.message) {
        poisonWorker('no-response type=' + type);
        throw new Error('[DB-SYNC] 无响应 (type=' + type + ')');
      }

      var data = raw.message;

      // ① worker 致命错误（id === -1）：当前请求失败，不伪造 success
      if (data.id === -1) {
        poisonWorker('worker-fatal: ' + data.error);
        throw new Error('[DB-SYNC] worker fatal: ' + data.error);
      }

      // ② 响应关联校验：stale / 错位响应直接判协议错误，绝不当当前请求结果
      if (data.id !== id) {
        poisonWorker('protocol mismatch expected=' + id + ' received=' + data.id);
        throw new Error('[DB-SYNC] protocol mismatch expected=' + id +
          ' received=' + data.id + '; worker poisoned');
      }

      // ③ 错误响应
      if (!data.ok) {
        var err = new Error(data.error);
        if (data.stack) err.stack = data.stack;
        // 仅只读查询的连接错误允许有限重试（不重发写操作）
        if (!isWrite && attempt < maxAttempts && isRetryable(data.error)) {
          console.warn('[DB-SYNC] 查询失败（连接错误），第 ' + attempt + ' 次重试:', data.error);
          // 同步等待 200ms（用 Atomics.wait 计时）
          Atomics.wait(int32, 0, 1, 200);
          Atomics.store(int32, 0, 0);
          continue;
        }
        throw err;
      }
      return data;
    }
    throw new Error('[DB-SYNC] 请求在 ' + maxAttempts + ' 次尝试后仍失败 (type=' + type + ')');
  }

  // 连接错误重试白名单（仅用于只读查询）
  var RETRYABLE = [
    'Connection terminated',
    'terminating connection due to',
    'connection reset',
    'ECONNRESET',
    'EPIPE',
    'ETIMEDOUT',
    'write ECONNRESET'
  ];
  function isRetryable(msg) {
    if (!msg) return false;
    for (var i = 0; i < RETRYABLE.length; i++) {
      if (msg.indexOf(RETRYABLE[i]) !== -1) return true;
    }
    return false;
  }

  impl = {
    query: function (sql, params) {
      var data = syncRequest('query', sql, params);
      return { rows: data.rows || [] };
    },
    queryOne: function (sql, params) {
      var data = syncRequest('query', sql, params);
      return (data.rows && data.rows[0]) || null;
    },
    run: function (sql, params) {
      var data = syncRequest('query', sql, params);
      return { changes: data.rowCount == null ? 0 : data.rowCount };
    },
    transaction: function (fn) {
      // Final Guard 运行时护栏 1：async 回调在 syncRequest('begin') 之前拒绝，
      // 绝不进入同步事务桥（PG sync 桥不支持 async callback）。
      if (fn && fn.constructor && fn.constructor.name === 'AsyncFunction') {
        var asyncErr = new Error('PG sync transaction does not support async callbacks');
        asyncErr.code = 'DB_SYNC_ASYNC_TX_UNSUPPORTED';
        throw asyncErr; // BEFORE syncRequest('begin')
      }
      syncRequest('begin');
      try {
        var result = fn();
        // Final Guard 运行时护栏 2（第二张网）：sync 回调却返回 Promise（thenable）→
        // 事务边界外才有机会 resolve，COMMIT 若在 thenable resolve 之前发出会导致半套提交。
        // 在 try 内抛出 → 统一的 catch 只做一次 rollback（不会双重 rollback）。
        // 注意：此 guard 不能取消【已经开始】的 Promise continuation（仅声明，无法拦截）。
        if (result && typeof result.then === 'function') {
          var promiseErr = new Error('PG sync transaction does not support Promise-returning callbacks');
          promiseErr.code = 'DB_SYNC_PROMISE_TX_UNSUPPORTED';
          throw promiseErr; // inside try → unified catch does exactly one rollback
        }
        syncRequest('commit');
        return result;
      } catch (e) {
        // 已 poisoned 的事务（commit 超时 / 响应错位 / worker fatal）不再向新 worker 发送 rollback：
        // 否则会在 rollback 路径上不必要地重建 worker/channel。旧 worker 的连接会在
        // 下一笔独立 DB 操作懒惰重建时被 terminate，PG 后端自动回滚未提交事务。
        // 仅当未 poison（如 fn() 内业务错误、COMMIT 返回 ok:false 等正常错误路径）才回滚。
        if (!poisoned) {
          try { syncRequest('rollback'); } catch (re) {}
        }
        throw e;
      }
    },
    initDatabase: function () {
      console.log('[DB] initDatabase in PG mode — executing idempotent migrations...');
      // CHANNEL-ALLOCATION: 幂等 DDL，确保新增列/表存在
      // db-pg.js 的 async initDatabase 在 worker_threads 模式下不会被调用，
      // 因此在此处通过 syncRequest 同步执行迁移。
      var migrations = [
        "CREATE TABLE IF NOT EXISTS sku_channel_configs (id TEXT PRIMARY KEY, sku_code TEXT NOT NULL, country_id TEXT NOT NULL, online_pct DOUBLE PRECISION NOT NULL, offline_pct DOUBLE PRECISION NOT NULL, status TEXT DEFAULT 'active', remark TEXT DEFAULT '', created_at TEXT DEFAULT NOW(), updated_at TEXT DEFAULT NOW(), UNIQUE (sku_code, country_id))",

        // PO-FOB-FX-01：生产PG同步迁移，历史PO默认汇率1、报价快照留空，不回写历史价格。
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS po_quote_currency TEXT DEFAULT ''",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS po_exchange_rate NUMERIC(24,8) DEFAULT 1",
        "ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS quote_unit_price NUMERIC(18,4)",
        "ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS quote_currency TEXT DEFAULT ''",
        "ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS quote_date TEXT DEFAULT ''",
        "ALTER TABLE purchase_order_items ADD COLUMN IF NOT EXISTS price_source TEXT DEFAULT 'sku_master'",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS channel_ratio_source TEXT DEFAULT ''",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS channel_allocation_status TEXT DEFAULT ''",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS resolved_online_pct DOUBLE PRECISION",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS resolved_at TEXT DEFAULT ''",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS manual_online_transit_qty INTEGER DEFAULT 0",
        "ALTER TABLE replenishment_suggestions ADD COLUMN IF NOT EXISTS manual_offline_transit_qty INTEGER DEFAULT 0",
        // AUTH: persistent_logins 表（remember-me 30天免登录）；db-pg.js async initDatabase 在 worker_threads 模式下不执行，须在此补建
        "CREATE TABLE IF NOT EXISTS persistent_logins (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_used_at TEXT DEFAULT '', user_agent TEXT DEFAULT '', ip_address TEXT DEFAULT '', revoked INTEGER NOT NULL DEFAULT 0)",
        "CREATE INDEX IF NOT EXISTS idx_persistent_user ON persistent_logins(user_id)",
        "CREATE INDEX IF NOT EXISTS idx_persistent_expires ON persistent_logins(expires_at)",
        "CREATE INDEX IF NOT EXISTS idx_persistent_token ON persistent_logins(token_hash)",
        // LOGISTICS-LISTING-01：物流单 Listing 上架状态管理迁移。
        // 这些 ALTER 原本只写在 db-pg.js 的 initDatabase（worker_threads 模式下是死代码、生产从未执行），
        // 故补到此处的生产实际执行入口（db.js initDatabase 硬编码列表），使生产库补齐缺失列。
        // 全部幂等（ADD COLUMN IF NOT EXISTS），不影响已有物流数据；
        // 默认兼容：status 默认 'pending_plan'、其余空串，不改动历史行。
        "ALTER TABLE logistics_batches ADD COLUMN IF NOT EXISTS listing_status TEXT NOT NULL DEFAULT 'pending_plan'",
        "ALTER TABLE logistics_batches ADD COLUMN IF NOT EXISTS listing_owner_ids TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE logistics_batches ADD COLUMN IF NOT EXISTS listing_status_updated_at TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE logistics_batches ADD COLUMN IF NOT EXISTS listing_remind_date TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE logistics_batches ADD COLUMN IF NOT EXISTS listing_eta_remind_date TEXT NOT NULL DEFAULT ''",
        // PAY-CORE：payable_items 后续新增列迁移。
        // 这些 ALTER / 索引原本只写在 db-pg.js 的 initDatabase（worker_threads 模式下是死代码、生产从未执行），
        // 故补到此处的生产实际执行入口（db.js initDatabase 硬编码列表），使生产库补齐缺失列。
        // 全部幂等（ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS），不影响已有付款数据；
        // 默认兼容：lifecycle_status 默认 'active'、source_ci_id / payable_date 空串，不改动历史行。
        "ALTER TABLE payable_items ADD COLUMN IF NOT EXISTS source_ci_id TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE payable_items ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'active'",
        "UPDATE payable_items SET lifecycle_status = 'cancelled' WHERE is_active = 0 AND lifecycle_status = 'active'",
        "ALTER TABLE payable_items ADD COLUMN IF NOT EXISTS payable_date TEXT DEFAULT ''",
        "CREATE INDEX IF NOT EXISTS idx_payable_items_lifecycle ON payable_items(lifecycle_status)",
        "CREATE INDEX IF NOT EXISTS idx_payable_items_fee_type ON payable_items(fee_type)",
        // PAY-CORE 多次付款：重建唯一索引，使付款动作完成后的 PR（partial_paid / paid 等）
        // 不再阻止同一来源新建付款申请。仅「仍在审批/付款流程中、未发生付款确认」的 PR 保持唯一约束。
        // 使用 DO 块做条件检查：仅当索引不存在或定义不含 partial_paid（旧定义）时才 DROP+CREATE。
        // 首次部署后后续重启检测到定义已匹配，跳过 DDL，实现「生产 schema 变更只执行一次」。
        "DO $outer$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'uq_payment_request_active_goods_source' AND indexdef LIKE '%partial_paid%') THEN DROP INDEX IF EXISTS uq_payment_request_active_goods_source; EXECUTE $inner$CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_request_active_goods_source ON payment_requests(source_type, source_id, payment_subcategory) WHERE payment_category = 'goods' AND payment_subcategory IN ('deposit','balance') AND source_id <> '' AND payment_status NOT IN ('rejected','cancelled','partial_paid','partial_payment_partial_deduction','paid','deduction_settled','partial_rounding','reversed')$inner$; END IF; END $outer$",
        // DATA-FIX: PI 币种变更后 payable_items.currency 未同步的存量修复
        // 仅修复 active/reserved（paid 已结算不碰）；幂等（currency 一致时 0 行受影响）
        "UPDATE payable_items SET currency = pi.currency FROM proforma_invoices pi WHERE payable_items.source_type = 'pi' AND payable_items.source_id = pi.id AND payable_items.fee_type = 'deposit' AND payable_items.currency != pi.currency AND payable_items.lifecycle_status IN ('active', 'reserved')",
        // CI 明细折扣字段：discount（PI折扣快照）、net_unit_price（折后单价）。
        // 这些 ALTER 原本只写在 db-pg.js 的 initDatabase（worker_threads 模式下是死代码、生产从未执行），
        // 故补到此处的生产实际执行入口，确保生产 PG 建表后仍能补齐缺失列。
        // 全部幂等（ADD COLUMN IF NOT EXISTS），不影响已有 CI 数据。
        "ALTER TABLE commercial_invoice_items ADD COLUMN IF NOT EXISTS discount DOUBLE PRECISION DEFAULT 0",
        "ALTER TABLE commercial_invoice_items ADD COLUMN IF NOT EXISTS net_unit_price NUMERIC(18,4) DEFAULT 0",
        // CI-CLEARANCE-TYPE-01：正清 / 非正清；空串保留旧CI未分类状态，不回填历史。
        "ALTER TABLE commercial_invoices ADD COLUMN IF NOT EXISTS clearance_type TEXT NOT NULL DEFAULT ''",
        "CREATE INDEX IF NOT EXISTS idx_ci_clearance_type ON commercial_invoices(clearance_type)",
        // 历史 CI 也保存仓库与清关方式快照；旧记录由可信历史表回填，不影响运营 CI。
        "ALTER TABLE historical_commercial_invoices ADD COLUMN IF NOT EXISTS target_warehouse TEXT NOT NULL DEFAULT ''",
        "ALTER TABLE historical_commercial_invoices ADD COLUMN IF NOT EXISTS clearance_type TEXT NOT NULL DEFAULT ''",
        "CREATE INDEX IF NOT EXISTS ix_hci_target_warehouse ON historical_commercial_invoices(target_warehouse)",
        "CREATE INDEX IF NOT EXISTS ix_hci_clearance_type ON historical_commercial_invoices(clearance_type)",
        // PI-MULTI-PO: 原子保存每个 PO 对 PI SKU 的占用数量；历史单 PO 保持旧关联列。
        "ALTER TABLE proforma_invoices ADD COLUMN IF NOT EXISTS related_po_ids TEXT DEFAULT ''",
        "ALTER TABLE proforma_invoices ADD COLUMN IF NOT EXISTS related_po_nos TEXT DEFAULT ''",
        "CREATE TABLE IF NOT EXISTS pi_po_allocations (id TEXT PRIMARY KEY, pi_id TEXT NOT NULL, po_id TEXT NOT NULL, po_no TEXT NOT NULL, sku_code TEXT NOT NULL, allocated_qty INTEGER NOT NULL, created_at TEXT DEFAULT NOW())",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_pi_po_allocations ON pi_po_allocations(pi_id, po_id, sku_code)",
        "CREATE INDEX IF NOT EXISTS idx_pi_po_allocations_po ON pi_po_allocations(po_id)",
        "ALTER TABLE pi_po_allocations ADD COLUMN IF NOT EXISTS pi_unit_price NUMERIC(18,4)",
        "ALTER TABLE pi_po_allocations ADD COLUMN IF NOT EXISTS pi_discount NUMERIC(18,6)",
        // DATA-SCOPE: 用户数据权限表（已废弃，迁移到 role_data_scope；保留用于兼容旧数据迁移）
        "CREATE TABLE IF NOT EXISTS user_data_scope (user_id TEXT PRIMARY KEY, countries TEXT DEFAULT '[]', brands TEXT DEFAULT '[]', warehouses TEXT DEFAULT '[]', updated_at TEXT DEFAULT NOW())",
        // DATA-SCOPE: 角色数据权限表（替代 user_data_scope，符合 RBAC 模型）
        "CREATE TABLE IF NOT EXISTS role_data_scope (role_id TEXT PRIMARY KEY, countries TEXT DEFAULT '[]', brands TEXT DEFAULT '[]', warehouses TEXT DEFAULT '[]', updated_at TEXT DEFAULT NOW())",
        // AUTH: oauth_states 表（飞书 OAuth state 存储）；db-pg.js initDatabase 在 worker_threads 模式下不执行，须在此补建
        "CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, created_at TEXT DEFAULT NOW(), expires_at TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at)",
        // AUTH: sessions 表（会话管理）；同上，补建以防新部署/数据库重置后缺失
        "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, ip_address TEXT DEFAULT '', user_agent TEXT DEFAULT '')",
        "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)",
        // WAC-V2: ci_cost_items 新增 logistics_batch_id，追溯费用来自哪个物流单
        "ALTER TABLE ci_cost_items ADD COLUMN IF NOT EXISTS logistics_batch_id TEXT DEFAULT ''",
        // LOGISTICS-COST-LINK-V2: ci_cost_items 新增 payable_item_id，关联 payable_items（成本流→资金流桥接）
        // nullable / no default：历史 ci_cost_items 的 linkage 未知时为 NULL，不伪造 ''
        "ALTER TABLE ci_cost_items ADD COLUMN IF NOT EXISTS payable_item_id TEXT",
        // WAC-V2: wac_history 新增 logistics_batch_id，标记 WAC 确认来自哪个物流批次
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS logistics_batch_id TEXT",
        // WAC-HISTORY-IMPORT-01：生产 DB_DRIVER=pg 使用 worker_threads，同步迁移必须登记在此数组。
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS last_inbound_date TEXT DEFAULT ''",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS effective_end_date TEXT DEFAULT ''",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS local_currency TEXT DEFAULT ''",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS rmb_to_local_rate NUMERIC(24,8)",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS fx_rate_date TEXT DEFAULT ''",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS source_type TEXT DEFAULT 'system'",
        "ALTER TABLE wac_history ADD COLUMN IF NOT EXISTS import_batch_id TEXT DEFAULT ''",
        // WAC-FX-CORRECTION-01：已锁定WAC保持不可变；汇率元数据更正通过独立追加记录呈现。
        "CREATE TABLE IF NOT EXISTS wac_fx_snapshot_corrections (id TEXT PRIMARY KEY, wac_history_id TEXT NOT NULL, rmb_to_local_rate NUMERIC(24,8), fx_rate_date TEXT NOT NULL, reason TEXT DEFAULT '', source_reference TEXT DEFAULT '', corrected_by TEXT DEFAULT '', corrected_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS idx_wac_fx_snapshot_corrections_latest ON wac_fx_snapshot_corrections(wac_history_id, corrected_at DESC, id DESC)",
        // WAC-BATCH-EXCLUSION-01：可恢复的无需计算记录，只影响WAC待确认队列，不修改物流/库存事实。
        "CREATE TABLE IF NOT EXISTS wac_batch_exclusions (id TEXT PRIMARY KEY, logistics_batch_id TEXT NOT NULL UNIQUE, batch_no TEXT DEFAULT '', reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'excluded', excluded_by TEXT DEFAULT '', excluded_by_name TEXT DEFAULT '', excluded_at TEXT DEFAULT '', restored_by TEXT DEFAULT '', restored_by_name TEXT DEFAULT '', restored_at TEXT DEFAULT '', created_at TEXT DEFAULT '', updated_at TEXT DEFAULT '')",
        "CREATE INDEX IF NOT EXISTS idx_wac_batch_exclusions_status ON wac_batch_exclusions(status, excluded_at)",
        // WAC-COST-NOTIFICATION-01：生产 DB_DRIVER=pg 使用 worker_threads，必须在本同步迁移入口建通知记录表。
        // db-pg.js 的 async initDatabase 在该模式下不会执行；仅在那里声明表会导致生产确认 WAC 时查表失败。
        // 幂等建表 + 索引，不触碰任何既有 WAC/库存记录。
        "CREATE TABLE IF NOT EXISTS wac_notification_logs (id TEXT PRIMARY KEY, logistics_batch_id TEXT NOT NULL, recipient_user_id TEXT NOT NULL, recipient_name TEXT DEFAULT '', part_no INTEGER NOT NULL DEFAULT 1, part_count INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'pending', attempt_count INTEGER NOT NULL DEFAULT 0, report_payload TEXT NOT NULL DEFAULT '{}', last_error TEXT DEFAULT '', sent_at TEXT DEFAULT '', created_at TEXT DEFAULT NOW(), updated_at TEXT DEFAULT NOW())",
        // WAC-CC-REPEAT-01：允许同一批次向同一人员/群组重复 CC；每次发送保留独立通知日志。
        "DO $$ DECLARE constraint_name TEXT; BEGIN FOR constraint_name IN SELECT c.conname FROM pg_constraint c WHERE c.conrelid = 'wac_notification_logs'::regclass AND c.contype = 'u' AND (SELECT array_agg(a.attname::text ORDER BY key_column.ordinality) FROM unnest(c.conkey) WITH ORDINALITY AS key_column(attnum, ordinality) JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=key_column.attnum) = ARRAY['logistics_batch_id','recipient_user_id','part_no']::text[] LOOP EXECUTE format('ALTER TABLE wac_notification_logs DROP CONSTRAINT %I', constraint_name); END LOOP; END $$",
        "CREATE INDEX IF NOT EXISTS idx_wac_notification_batch_status ON wac_notification_logs(logistics_batch_id, status)",
        // SCHEMA-BOOTSTRAP-P0: packing_lists 基础表 + 状态/物流关联/更新时间列迁移。
        // 该 CREATE TABLE + ALTER 原本只写在 db-pg.js 的 initDatabase（worker_threads 模式下是死代码、生产从未执行），
        // 导致空白/重置 PG 库 bootstrap 后 packing_lists 表从未创建，updateInventoryTransitData 引用的
        // packing_lists.logistics_batch_id 列缺失 → transit 刷新在空白库失败。
        // 补到此处的生产实际执行入口（db.js initDatabase 硬编码列表），使生产库补齐缺失表/列。
        // 全部幂等（CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS）：生产已有该表则 no-op、零数据风险；
        // 空白库则补齐 ⇒ 关闭 TRANSIT-P0。不改动 transit SQL、不动 packing_list_items、不动其它 schema drift。
        "CREATE TABLE IF NOT EXISTS packing_lists (id TEXT PRIMARY KEY, pl_no TEXT NOT NULL UNIQUE, related_po_id TEXT DEFAULT '', related_po_no TEXT DEFAULT '', related_pi_id TEXT DEFAULT '', related_pi_no TEXT DEFAULT '', related_ci_id TEXT DEFAULT '', related_ci_no TEXT DEFAULT '', supplier_id TEXT DEFAULT '', supplier_name TEXT DEFAULT '', brand TEXT DEFAULT '', country TEXT DEFAULT '', target_warehouse TEXT DEFAULT '', pl_date TEXT DEFAULT '', total_qty INTEGER DEFAULT 0, total_cartons INTEGER DEFAULT 0, total_gross_weight DOUBLE PRECISION DEFAULT 0, total_net_weight DOUBLE PRECISION DEFAULT 0, total_cbm DOUBLE PRECISION DEFAULT 0, attachment TEXT DEFAULT '', remark TEXT DEFAULT '', created_at TEXT DEFAULT NOW())",
        "ALTER TABLE packing_lists ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'draft'",
        "ALTER TABLE packing_lists ADD COLUMN IF NOT EXISTS logistics_batch_id TEXT DEFAULT ''",
        "ALTER TABLE packing_lists ADD COLUMN IF NOT EXISTS updated_at TEXT DEFAULT NOW()",
        // PAYMENT-FX-PRECISION-01：付款汇率快照与 exchange_rates 同步保留 12 位小数，防止大额 IDR→RMB 付款被截断。
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payment_settlement_logs' AND column_name IN ('local_rate','rmb_rate') AND data_type='numeric' AND numeric_scale < 12) THEN ALTER TABLE public.payment_settlement_logs ALTER COLUMN local_rate TYPE NUMERIC(24,12) USING local_rate::numeric, ALTER COLUMN rmb_rate TYPE NUMERIC(24,12) USING rmb_rate::numeric; END IF; END $$",
        // CI/PL PERF-01：CI 付款链路与筛选列索引（全部幂等 CREATE INDEX IF NOT EXISTS，零数据触碰）。
        // 此前 payable_items(source)/pri/alloc/settlement/tx 索引只存在于 db-sqlite.js initDatabase，
        // PG 生产从未拥有 → 历史/运营 CI 列表付款事实 N+1 查询在生产全表扫描。
        // 命名与 db-sqlite.js 既有索引保持一致（SQLite 端同名 no-op，PG 端新建），双端行为对齐。
        "CREATE INDEX IF NOT EXISTS ix_payable_src ON payable_items(source_type, source_id)",
        "CREATE INDEX IF NOT EXISTS ix_payable_items_source_ci_fee ON payable_items(source_ci_id, fee_type)",
        "CREATE INDEX IF NOT EXISTS ix_pri_item ON payment_request_items(payable_item_id)",
        "CREATE INDEX IF NOT EXISTS ix_pri_req ON payment_request_items(payment_request_id)",
        "CREATE INDEX IF NOT EXISTS ix_payment_settlement_request ON payment_settlement_logs(payment_request_id, event_type, status)",
        "CREATE INDEX IF NOT EXISTS ix_alloc_item ON payment_allocations(payment_request_item_id, status)",
        "CREATE INDEX IF NOT EXISTS ix_tx_req ON payment_transactions(payment_request_id)",
        // PAYMENT-EVIDENCE-DUPLICATE-01：生产实际执行入口（worker_threads）补齐付款凭证附件、指纹与查重索引。
        "ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS voucher_attachment TEXT DEFAULT ''",
        "ALTER TABLE payment_transactions ADD COLUMN IF NOT EXISTS voucher_fingerprint TEXT DEFAULT ''",
        "CREATE INDEX IF NOT EXISTS ix_tx_voucher_fingerprint ON payment_transactions(voucher_fingerprint) WHERE voucher_fingerprint <> '' AND trans_status = 'reconciled'",
        "CREATE INDEX IF NOT EXISTS ix_tx_bank_ref_active ON payment_transactions(LOWER(TRIM(payment_account)), LOWER(TRIM(bank_ref_no))) WHERE TRIM(bank_ref_no) <> '' AND trans_status = 'reconciled'",
        "CREATE INDEX IF NOT EXISTS ix_ci_brand ON commercial_invoices(brand)",
        "CREATE INDEX IF NOT EXISTS ix_ci_country ON commercial_invoices(country)",
        "CREATE INDEX IF NOT EXISTS ix_ci_warehouse ON commercial_invoices(target_warehouse)",
        "CREATE INDEX IF NOT EXISTS ix_ci_created_at ON commercial_invoices(created_at)",
        "CREATE INDEX IF NOT EXISTS ix_hci_brand_name ON historical_commercial_invoices(brand_name)",
        "CREATE INDEX IF NOT EXISTS idx_ci_items_ci_id ON commercial_invoice_items(ci_id)",
        "CREATE INDEX IF NOT EXISTS idx_ci_brand_normalized ON commercial_invoices(LOWER(TRIM(brand)))",
        "CREATE INDEX IF NOT EXISTS idx_hci_brand_normalized ON historical_commercial_invoices(LOWER(TRIM(brand_name)))",
        "CREATE INDEX IF NOT EXISTS idx_skus_normalized_brand_code ON skus(UPPER(TRIM(sku_code)), LOWER(TRIM(brand)))",
        "CREATE INDEX IF NOT EXISTS ix_hci_country ON historical_commercial_invoices(country)",
        // SCHEMA-CONSOLIDATION-01：生产带外 schema 对象收编（一）—— 索引。
        // 以下对象在生产 pg_indexes 实测存在（2026-09-06 只读探针），但生产生效迁移入口
        // （本硬编码列表）与 db-pg.js 死代码之外均无 DDL 源头 → DB 重建时会静默缺失：
        //   - uq_inventory_key：inventory 业务键唯一约束（并发重复键防线，reverse guard A
        //     的数据库级兜底；生产为带外 UNIQUE 约束，底层即同名唯一索引）
        //   - sales_records 6 索引（含 idx_sales_records_unique 唯一索引）与
        //     sales_import_runs 2 索引：销售导入查询/幂等依赖
        // 生产同名对象已存在 → IF NOT EXISTS no-op（零 DDL 零锁）；空白/重建库 → 补齐。
        // 表不存在时（极端环境）由逐条 try/catch 记录并继续，与其他条目行为一致。
        // SQLite 端（db-sqlite.js）已有同名索引，不在本收编范围、保持不动。
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_key ON inventory(sku_code, country, warehouse)",
        // SALES-PLATFORM-STORE: production runs this synchronous migration list (not db-pg.js async init).
        // Keep source marketplace/store separate from online/offline channel and recover only explicit legacy remark values.
        "ALTER TABLE sales_records ADD COLUMN IF NOT EXISTS platform TEXT DEFAULT ''",
        "ALTER TABLE sales_records ADD COLUMN IF NOT EXISTS platform_store TEXT DEFAULT ''",
        "UPDATE sales_records SET platform = CASE WHEN COALESCE(platform, '') = '' THEN COALESCE(NULLIF(BTRIM(substring(remark from '平台=([^；;]*)')), ''), '') ELSE platform END, platform_store = CASE WHEN COALESCE(platform_store, '') = '' THEN COALESCE(NULLIF(BTRIM(substring(remark from '店铺=([^；;]*)')), ''), '') ELSE platform_store END WHERE (COALESCE(platform, '') = '' AND remark LIKE '%平台=%') OR (COALESCE(platform_store, '') = '' AND remark LIKE '%店铺=%')",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_platform_store ON sales_records(country, platform, platform_store)",
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_records_unique ON sales_records(source_system, order_no, sku_code, COALESCE(shop_platform, ''))",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_sku ON sales_records(sku_code)",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_date ON sales_records(order_date)",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_valid ON sales_records(is_valid_order)",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_batch ON sales_records(import_batch_id)",
        "CREATE INDEX IF NOT EXISTS idx_sales_records_country ON sales_records(country)",
        // PRICE-PERF-02: production worker_threads migration path; covering index avoids 15k heap reads per price-scheme load.
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sales_records_price_history_cover ON sales_records(country, sku_code, order_date) INCLUDE (quantity) WHERE is_valid_order = 1",
        "DROP INDEX CONCURRENTLY IF EXISTS idx_sales_records_price_history",
        "CREATE INDEX IF NOT EXISTS idx_sales_import_runs_status ON sales_import_runs(status)",
        "CREATE INDEX IF NOT EXISTS idx_sales_import_runs_updated ON sales_import_runs(updated_at)"
      ];
      for (var i = 0; i < migrations.length; i++) {
        try {
          // SALES-PLATFORM-STORE backfill is a one-time data migration, not recurring schema work.
          // A persistent system_config marker prevents scanning the full sales_records table on every restart.
          if (migrations[i].indexOf('UPDATE sales_records SET platform = CASE') === 0) {
            var salesBackfillKey = '__internal_sales_platform_store_backfill_v1';
            var salesBackfillMarker = syncRequest(
              'query',
              'SELECT value FROM system_config WHERE key = $1',
              [salesBackfillKey]
            );
            var salesBackfillDone = salesBackfillMarker.rows && salesBackfillMarker.rows[0] && salesBackfillMarker.rows[0].value;
            if (salesBackfillDone) {
              console.log('[DB] migration SKIP: sales platform/store backfill already completed');
              continue;
            }
            syncRequest('query', migrations[i]);
            var salesBackfillNow = new Date().toISOString();
            syncRequest(
              'query',
              'INSERT INTO system_config (key, value, description, updated_at) VALUES ($1, $2, $3, $4) ' +
                'ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = EXCLUDED.updated_at',
              [salesBackfillKey, salesBackfillNow, 'One-time backfill of legacy sales platform/store values', salesBackfillNow]
            );
            console.log('[DB] migration OK: sales platform/store backfill completed and recorded');
          } else {
            syncRequest('query', migrations[i]);
            console.log('[DB] migration OK: ' + migrations[i].substring(0, 60) + '...');
          }
        } catch (e) {
          console.error('[DB] migration FAILED: ' + e.message);
        }
      }
      // PI-DOMESTIC-VAT-01：生产 PG 使用 worker_threads 同步入口，db-pg.js 的 async initDatabase 不会执行。
      // PI/CI 创建接口直接依赖这些列；单独 fail-closed，避免数据库 schema 未就绪时服务继续对外提供不完整功能。
      var domesticPiVatMigrations = [
        "ALTER TABLE proforma_invoices ADD COLUMN IF NOT EXISTS trade_mode TEXT DEFAULT 'international'",
        "ALTER TABLE proforma_invoices ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(18,4) DEFAULT 0",
        "ALTER TABLE proforma_invoices ADD COLUMN IF NOT EXISTS domestic_ci_id TEXT DEFAULT ''",
        "ALTER TABLE commercial_invoices ADD COLUMN IF NOT EXISTS trade_mode TEXT DEFAULT 'international'",
        "ALTER TABLE commercial_invoices ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(18,4) DEFAULT 0",
        "ALTER TABLE commercial_invoices ADD COLUMN IF NOT EXISTS ci_logistics_status TEXT DEFAULT ''",
        "ALTER TABLE commercial_invoices ADD COLUMN IF NOT EXISTS actual_arrival_date TEXT DEFAULT ''"
      ];
      for (var dpvi = 0; dpvi < domesticPiVatMigrations.length; dpvi++) {
        syncRequest('query', domesticPiVatMigrations[dpvi]);
        console.log('[DB] domestic PI VAT migration OK: ' + domesticPiVatMigrations[dpvi]);
      }
      syncRequest('query', "UPDATE commercial_invoices SET clearance_type = 'domestic' WHERE trade_mode = 'domestic' AND COALESCE(clearance_type, '') <> 'domestic'");
      console.log('[DB] domestic PI VAT schema migration verified.');
      console.log('[DB] CI logistics schema migration verified.');

      // 合并派送费生产实际迁移（DB_DRIVER=pg 的 worker_threads 同步入口）。
      // 单据表只有 FK 至既有的 logistics_batches，0 历史数据回填。
      // Fail-closed: 任意 DDL 失败禁止继续启动可能使用新费用接口的版本。
      var sharedFeeMigrations = [
        "CREATE TABLE IF NOT EXISTS shared_logistics_fees (id TEXT PRIMARY KEY,ci_id TEXT NOT NULL,ci_no TEXT NOT NULL,bill_no TEXT NOT NULL,fee_type TEXT NOT NULL DEFAULT 'delivery',payee_name TEXT NOT NULL,currency TEXT NOT NULL,amount_minor BIGINT NOT NULL CHECK(amount_minor>0),payment_request_id TEXT NOT NULL UNIQUE,remark TEXT DEFAULT '',created_at TEXT NOT NULL DEFAULT (NOW()::TEXT),UNIQUE(ci_id,bill_no))",
        "CREATE TABLE IF NOT EXISTS shared_logistics_fee_batches (fee_id TEXT NOT NULL REFERENCES shared_logistics_fees(id),batch_id TEXT NOT NULL REFERENCES logistics_batches(id),mode TEXT NOT NULL,basis TEXT NOT NULL,basis_value DOUBLE PRECISION NOT NULL,amount_minor BIGINT NOT NULL CHECK(amount_minor>=0),PRIMARY KEY(fee_id,batch_id))",
        "CREATE INDEX IF NOT EXISTS idx_shared_logistics_ci ON shared_logistics_fees(ci_id)"
      ];
      for(var sfi=0;sfi<sharedFeeMigrations.length;sfi++){
        syncRequest('query',sharedFeeMigrations[sfi]);
      }
      console.log('[DB] shared-logistics-fees schema migration verified.');
      // SCHEMA-CONSOLIDATION-01：生产带外 schema 对象收编（二）—— WAC trigger guard。
      // wac_history 双触发器与守卫函数当年带外创建（本列表/死代码均无源头），DB 重建时
      // WAC 锁保护会静默消失。启动时按现状收敛（与 Wave 1 ensureGuardInTx 同一 SQL 来源，
      // 复用 db-migrations/wac-trigger-guard.cjs 单一出处）：
      //   - 守卫函数缺失或为旧版（prosrc 不含 app.wac_unlock）→ CREATE OR REPLACE 升级为
      //     fail-secure 新守卫（幂等；生产已升级则跳过，零 DDL）
      //   - wac_history 表存在且触发器缺失 → 补建（生产已就位 → 仅 1 次 catalog SELECT，零 DDL 零锁）
      // 失败仅告警不阻塞启动：boot 期 fail-open，但运行时护栏仍在 —— 每条 reverse 事务内的
      // ensureGuardInTx 会再次自愈（fail-closed）。
      try {
        var WAC_TRIGGER_GUARD = require('./db-migrations/wac-trigger-guard.cjs');
        var wacFnRes = syncRequest('query', "SELECT prosrc FROM pg_proc WHERE proname = 'trg_block_wac_history_update'");
        var wacFnRows = wacFnRes.rows || [];
        var needsGuardFn = (wacFnRows.length === 0) || wacFnRows.every(function (r) {
          return String(r.prosrc || '').indexOf('app.wac_unlock') === -1;
        });
        if (needsGuardFn) {
          syncRequest('query', WAC_TRIGGER_GUARD.GUARD_UPDATE_FN_SQL);
          console.log('[DB] WAC guard function created/upgraded (fail-secure).');
        }
        var wacDelRes = syncRequest('query', "SELECT to_regproc('trg_block_wac_history_delete') AS f");
        if (!(wacDelRes.rows && wacDelRes.rows[0] && wacDelRes.rows[0].f)) {
          syncRequest('query', WAC_TRIGGER_GUARD.GUARD_DELETE_FN_SQL);
          console.log('[DB] WAC delete guard function created.');
        }
        var wacTblRes = syncRequest('query', "SELECT to_regclass('wac_history') AS t");
        if (wacTblRes.rows && wacTblRes.rows[0] && wacTblRes.rows[0].t) {
          var wacTrgRes = syncRequest('query', "SELECT tgname FROM pg_trigger WHERE tgrelid = 'wac_history'::regclass AND NOT tgisinternal");
          var haveTrg = {};
          (wacTrgRes.rows || []).forEach(function (r) { haveTrg[r.tgname] = true; });
          WAC_TRIGGER_GUARD.GUARD_TRIGGERS.forEach(function (t) {
            if (!haveTrg[t.name]) {
              syncRequest('query', t.drop);
              syncRequest('query', t.create);
              console.log('[DB] WAC guard trigger created: ' + t.name);
            }
          });
        }
      } catch (e) {
        console.error('[DB] WAC guard bootstrap skipped (non-fatal): ' + e.message);
      }
      // ==========================================================================
      // PAY-SCHEMA-CORRECTION-01: payable_items permanent identity uniqueness
      //
      // canonical index name（db.js / db-pg.js / db-sqlite.js 三处 source-of-truth 完全一致）：
      //   uq_payable_identity
      // 目标定义（无 partial predicate —— identity 与 lifecycle 完全分离）：
      //   UNIQUE (source_type, source_id, COALESCE(source_ci_id, ''), fee_type)
      //
      // 严格迁移顺序：
      //   Step 0  metadata check（已收敛 → 零 DDL，Render 每次 restart 都不重建索引）
      //   Step 1  CREATE UNIQUE INDEX CONCURRENTLY uq_payable_identity
      //   Step 2  验证 indisvalid / indisready / indisunique / COALESCE / predicate IS NULL
      //   Step 3  仅当 Step 2 全通过 → DROP INDEX CONCURRENTLY uq_payable_active
      //   不 rename：保留 uq_payable_identity 名称
      //
      // dual-index 期间旧 3-field index 比新 business key 更严格（同 PI 多 CI 仍被阻塞），
      // 因此旧索引未 DROP 完成前 Wave 2A 不得解冻。任一步失败立即中止 —— 旧索引保留。
      // CONCURRENTLY 不能在 transaction block → 走 syncRequest('query')（autocommit 模式）。
      //
      // rollback 时间边界（重要）：
      //   旧 uq_payable_active 是错误 business key（缺 source_ci_id），只能作为
      //   【Wave 2A 上线之前、生产尚未产生合法 multi-CI payable 数据】的临时 schema 应急回滚目标。
      //   一旦 Wave 2A 上线并产出「同 PI + CI-A / CI-B 两条 payable」，旧 3-field index
      //   可能因重复键而无法重新 CREATE。
      //   ⇒ Wave 2A 上线之后：schema 不回滚到旧 business key；
      //     只允许「保留正确的 uq_payable_identity + 回滚 Wave 2A 应用代码」。
      // ==========================================================================
      try {
        var PAY_NEW_IDX = 'uq_payable_identity';
        var PAY_OLD_IDX = 'uq_payable_active';

        // 读取索引 catalog 现状（不存在 → null）
        var payReadIndex = function (name) {
          var res = syncRequest('query', [
            "SELECT i.indisvalid, i.indisready, i.indisunique,",
            "  pg_get_expr(i.indpred, i.indrelid) AS predicate,",
            "  pg_get_indexdef(i.indexrelid) AS indexdef",
            "FROM pg_index i",
            "JOIN pg_class c ON c.oid = i.indexrelid",
            "WHERE c.relname = $1"
          ].join(' '), [name]);
          return (res.rows && res.rows[0]) || null;
        };

        // 目标定义判定：valid + ready + unique + COALESCE(source_ci_id, ...) + 无 partial predicate
        var payIndexIsTarget = function (r) {
          if (!r) return false;
          if (r.indisvalid !== true || r.indisready !== true || r.indisunique !== true) return false;
          var def = String(r.indexdef || '');
          if (def.indexOf('COALESCE') === -1 || def.indexOf('source_ci_id') === -1) return false;
          if (def.toLowerCase().indexOf(' where ') !== -1) return false;
          var pred = r.predicate;
          if (pred !== null && pred !== undefined && String(pred).trim() !== '') return false;
          return true;
        };

        var payOld = payReadIndex(PAY_OLD_IDX);
        var payNew = payReadIndex(PAY_NEW_IDX);

        if (payIndexIsTarget(payNew) && !payOld) {
          // 已收敛：新索引为目标定义 + 旧索引不存在 → 零 DDL（不重建、不重建、不重建）
          console.log('[DB] PAY-SCHEMA-CORRECTION-01: already converged — uq_payable_identity valid，旧索引不存在，零 DDL');
        } else {
          if (payNew && !payIndexIsTarget(payNew)) {
            // 存在但 INVALID（前次 CREATE CONCURRENTLY 失败遗留）或定义漂移 → DROP 后重建。
            // 此时旧索引仍完整保护（未删除前永远优先保护旧索引）
            console.log('[DB] PAY-SCHEMA-CORRECTION-01: uq_payable_identity 存在但 INVALID 或定义不符 — DROP 后重建');
            syncRequest('query', 'DROP INDEX CONCURRENTLY IF EXISTS ' + PAY_NEW_IDX);
            payNew = null;
          }

          if (!payNew) {
            // Step 1
            console.log('[DB] PAY-SCHEMA-CORRECTION-01: Step 1 — CREATE UNIQUE INDEX CONCURRENTLY ' + PAY_NEW_IDX);
            syncRequest('query', [
              'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ' + PAY_NEW_IDX,
              "ON payable_items (source_type, source_id, COALESCE(source_ci_id, ''), fee_type)"
            ].join(' '));
            payNew = payReadIndex(PAY_NEW_IDX);
          }

          // Step 2
          if (!payIndexIsTarget(payNew)) {
            console.error('[DB] PAY-SCHEMA-CORRECTION-01: Step 2 verify FAILED — ' + JSON.stringify({
              indisvalid: payNew && payNew.indisvalid,
              indisready: payNew && payNew.indisready,
              indisunique: payNew && payNew.indisunique,
              indexdef: payNew && payNew.indexdef,
              predicate: payNew && payNew.predicate
            }) + ' — 中止迁移（旧索引保留，Wave 2A 不得解冻）');
          } else {
            console.log('[DB] PAY-SCHEMA-CORRECTION-01: Step 2 OK — valid + ready + unique + COALESCE + 无 partial predicate');
            // Step 3：仅当新索引就绪才移除旧索引
            if (payOld) {
              console.log('[DB] PAY-SCHEMA-CORRECTION-01: Step 3 — DROP INDEX CONCURRENTLY ' + PAY_OLD_IDX);
              syncRequest('query', 'DROP INDEX CONCURRENTLY IF EXISTS ' + PAY_OLD_IDX);
              var payOldAfter = payReadIndex(PAY_OLD_IDX);
              if (payOldAfter) {
                console.error('[DB] PAY-SCHEMA-CORRECTION-01: 旧索引 DROP 后仍存在（可能仍被查询占用）— 需人工复查');
              } else {
                console.log('[DB] PAY-SCHEMA-CORRECTION-01: Step 3 OK — 旧索引已删除（Wave 2A 解冻前置条件满足）');
              }
            } else {
              console.log('[DB] PAY-SCHEMA-CORRECTION-01: 旧索引不存在 — 无需 Step 3');
            }
          }
        }
      } catch (e) {
        console.error('[DB] PAY-SCHEMA-CORRECTION-01: migration FAILED: ' + e.message + ' — 旧索引保留');
      }

      console.log('[DB] PG migrations completed.');
    },
    getDB: function () { throw new Error('getDB() not available in worker_threads mode'); }
  };
} else {
  impl = require('./db-sqlite');
  console.log('[DB] 驱动 = SQLite (DB_DRIVER=sqlite)');
}

// 重导出统一接口；genId 用适配层定义，确保两驱动生成策略一致。
module.exports = {
  genId,
  query: impl.query,
  queryOne: impl.queryOne,
  run: impl.run,
  transaction: impl.transaction,
  initDatabase: impl.initDatabase,
  getDB: impl.getDB || (() => { throw new Error('getDB() 未由驱动 ' + driver + ' 提供'); })
};