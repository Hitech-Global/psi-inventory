'use strict';
/**
 * WAC-TRIGGER-GUARD-01（Wave 1 / CI Reverse）
 * =========================================================================
 * 目的：消除 CI reverse 事务内的 `ALTER TABLE wac_history DISABLE/ENABLE TRIGGER`
 * （每次冲销在 wac_history 上拿表级 AccessExclusiveLock，且 ALTER 排队时与持有
 * inventory 行锁的事务存在死锁环风险）。
 *
 * 机制：把 `trg_block_wac_history_update()` 的函数体替换为 fail-secure 守卫版：
 *   - 默认（current_setting 缺失 / 值非 '1'）→ locked 行仍然拒绝 UPDATE（保护不降级）
 *   - 仅当本事务先执行 set_config('app.wac_unlock','1',true)（SET LOCAL 语义，
 *     COMMIT/ROLLBACK 自动消失，其他会话完全不受影响）→ 本事务允许受控解锁
 *   - 错误串 'LOCKED_WAC_HISTORY_UPDATE_FORBIDDEN' 逐字符不变（对齐 P1-03-C 约定）
 *
 * 部署形态（红线）：
 *   - 仅 CREATE OR REPLACE FUNCTION（幂等）；【绝不】重建/DROP trigger 本体，
 *     不需要任何表级 DDL → 本 migration 自身不拿 wac_history 的 AccessExclusiveLock
 *   - trg_block_wac_history_delete() 保持无条件拒绝（比守卫更强，不动）
 *   - 生产事实：触发器当年为带外创建（db.js 生产迁移列表与 db-pg.js 死代码 initDatabase
 *     均不含它），且无任何 bootstrap 会在重启时回写函数体 → reverse 事务内
 *     "查 pg_proc → 缺守卫则补" 的自愈式确保是安全且必要的
 *
 * Rollback 兼容（Wave 1 gate 十五）：
 *   - 新函数 + 旧 server.js：旧 reverse 走 DISABLE TRIGGER（触发器整体禁用，函数体
 *     不参与）→ 旧路径照常工作；普通业务守卫不降级（旧事务从不设置 app.wac_unlock）
 *   - 旧函数 + 新 server.js：新 reverse 的 UPDATE 会撞旧函数无条件拒绝 → 整体回滚、
 *     reverse 功能暂时失败（fail-closed，数据保护不失效）；下一条 reverse 的自愈 ensure
 *     会自动补上守卫函数后恢复
 */

const GUARD_FN_NAME = 'trg_block_wac_history_update';

/**
 * 守卫函数的 catalog 查询（单一出处）。
 *
 * ★ 必须限定到 wac_history 所在的 schema
 *   不带 schema 限定时会把其它 schema 的同名函数一起捞出来，
 *   与触发器侧（'wac_history'::regclass，跟随 search_path）口径不一致，
 *   导致本 schema 缺守卫函数时被误判为"不需要建"。
 *
 *   用 to_regclass 而不是 'wac_history'::regclass：
 *   后者在表不存在时会直接抛 42P01，把整个 bootstrap 打断；
 *   to_regclass 返回 NULL，查询结果为空数组，判断为"需要建"（正确）。
 */
const GUARD_FN_LOOKUP_SQL = `
SELECT p.prosrc
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.proname = '${GUARD_FN_NAME}'
   AND n.nspname = (
        SELECT nn.nspname
          FROM pg_class c
          JOIN pg_namespace nn ON nn.oid = c.relnamespace
         WHERE c.oid = to_regclass('wac_history')
       )`;

// fail-secure 守卫函数（仅替换 UPDATE 守卫函数体；幂等，无表级 DDL）
const GUARD_UPDATE_FN_SQL = `
CREATE OR REPLACE FUNCTION trg_block_wac_history_update() RETURNS trigger AS $wacguard$
DECLARE
  v_unlock text;
BEGIN
  IF OLD.is_locked = 1 THEN
    BEGIN
      v_unlock := current_setting('app.wac_unlock', true);
    EXCEPTION WHEN OTHERS THEN
      v_unlock := NULL;
    END;
    IF v_unlock IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'LOCKED_WAC_HISTORY_UPDATE_FORBIDDEN';
    END IF;
  END IF;
  RETURN NEW;
END;
$wacguard$ LANGUAGE plpgsql;
`;

// DELETE 守卫函数（生产现状语义：locked 行无条件禁止 DELETE，无解锁通道 —— 比 UPDATE 守卫更强）
const GUARD_DELETE_FN_SQL = `
CREATE OR REPLACE FUNCTION trg_block_wac_history_delete() RETURNS trigger AS $wacguard$
BEGIN
  IF OLD.is_locked = 1 THEN
    RAISE EXCEPTION 'LOCKED_WAC_HISTORY_DELETE_FORBIDDEN';
  END IF;
  RETURN OLD;
END;
$wacguard$ LANGUAGE plpgsql;
`;

// 触发器 DDL 单一来源（SCHEMA-CONSOLIDATION-01）：boot 时仅对缺失的触发器执行
// drop+create（幂等）；生产已就位时 catalog 检查跳过，零 DDL 零锁。
const GUARD_TRIGGERS = [
  {
    name: 'trg_wac_history_block_update',
    drop: 'DROP TRIGGER IF EXISTS trg_wac_history_block_update ON wac_history',
    create: 'CREATE TRIGGER trg_wac_history_block_update BEFORE UPDATE ON wac_history FOR EACH ROW EXECUTE FUNCTION trg_block_wac_history_update()'
  },
  {
    name: 'trg_wac_history_block_delete',
    drop: 'DROP TRIGGER IF EXISTS trg_wac_history_block_delete ON wac_history',
    create: 'CREATE TRIGGER trg_wac_history_block_delete BEFORE DELETE ON wac_history FOR EACH ROW EXECUTE FUNCTION trg_block_wac_history_delete()'
  }
];

// reverse 事务开始时调用：查询 pg_proc 判断守卫是否已应用；缺失则幂等补齐。
// 正常热路径成本 = 1 次 catalog SELECT。
//   aq / run：withGenerateClient 提供的 async 执行器（SQL 经 _normalizeSql，兼容）
//
// ★ 查询必须限定到 wac_history 所在的 schema
//   `SELECT prosrc FROM pg_proc WHERE proname = '...'` 不带 schema 限定时，
//   会把**其它 schema** 的同名函数也一起捞出来。
//   而触发器侧的查询用的是 'wac_history'::regclass（跟随 search_path）——
//   两边口径不一致，判断就会失真：
//     · 本 schema 的守卫函数缺失，但别的 schema 有旧的/旧的函数体
//       → 误判为"不需要建" → 本 schema 的守卫函数永远建不出来
//       → is_locked=1 的行可以被人 UPDATE，WAC 锁保护静默失效。
//
//   实测：pay01_* / w2b_* 这几个 schema 就是这个状态（缺 update 守卫函数）。
function ensureGuardInTx(aq, run) {
  return (async () => {
    const fnRows = await aq(GUARD_FN_LOOKUP_SQL);
    const guardOk = fnRows.length > 0 && fnRows.every((r) => String(r.prosrc || '').indexOf('app.wac_unlock') >= 0);
    if (!guardOk) {
      await run(GUARD_UPDATE_FN_SQL);
      return { applied: true };
    }
    return { applied: false };
  })();
}

module.exports = {
  GUARD_FN_NAME,
  GUARD_FN_LOOKUP_SQL,
  GUARD_UPDATE_FN_SQL,
  GUARD_DELETE_FN_SQL,
  GUARD_TRIGGERS,
  ensureGuardInTx,
};
