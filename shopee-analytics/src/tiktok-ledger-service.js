'use strict';

/**
 * TikTok 平台接入台账服务（平台接入页 · TikTok Shop 页签增量，2026-12-25）。
 * ============================================================================================
 * 解决两件此前没有承载的事：
 *   1. **连通检测** —— 用最小代价的只读调用验证三条授权线是否仍然可用，
 *      把结果（连通成功 / 调用报错401 / 调用报错403 / 其他异常）与原因写回台账，
 *      页面据此把「令牌在、但平台已经不认 / 权限被回收」标成对应状态色（见前端 tiktokStatusOf）。
 *   2. **操作留痕** —— 连通检测、刷新令牌、解绑凭证、保存备注、复制 cipher 都写操作日志；
 *      每行台账的「查看日志」弹窗读的就是这张日志表。
 *
 * 另有两个辅助：备注（含广告账户权限标签）与解绑。解绑由路由层限定为管理员操作，
 * 并在调用前要求显式二次确认（confirm: 'UNBIND'）。
 *
 * 重要口径（不编造数据）：
 *   - 连通检测只做只读校验：店铺线调「已授权店铺列表」，广告线调「广告账户信息」，
 *     账号线调「账号基础资料」。这些成功只能证明读权限可用；
 *     「广告权限标签」默认按已验证的「只读报表权限」展示，管理员可在备注里改标为「报表+投放权限」。
 *   - 广告账户「绑定子账户」数来自 GMV Max 店铺列表接口，取不到就留空，不填猜测值。
 *   - 任何日志都不写明文 token / cipher。
 */

const { TikTokTokenManager } = require('./tiktok-token-manager');

const CHECK_RESULT = Object.freeze({
  OK: '连通成功',
  E401: '调用报错401',
  E403: '调用报错403',
  OTHER: '其他异常',
  UNCHECKED: '未检测',
});

const KIND = Object.freeze({ SHOP: 'shop', ADVERTISER: 'advertiser', ACCOUNT: 'account' });
const PERMISSION_TAGS = Object.freeze(['只读报表权限', '报表+投放权限']);
const LEDGER_SITES = Object.freeze(['MY', 'TH', 'ID', 'SG']);
const SELLER_TYPES = Object.freeze(['LOCAL', 'CROSS_BORDER']);
const REMARK_MAX = 200;
const LOG_DEFAULT_LIMIT = 60;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS tiktok_ledger_meta (
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  permission_tag TEXT,
  sub_accounts INTEGER,
  check_result TEXT,
  check_code TEXT,
  check_message TEXT,
  checked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (target_kind, target_id)
);

CREATE TABLE IF NOT EXISTS tiktok_ledger_logs (
  id BIGSERIAL PRIMARY KEY,
  target_kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '成功',
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tiktok_ledger_logs_target
  ON tiktok_ledger_logs(target_kind, target_id, created_at DESC);
`;

function ledgerError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function normalizeKind(kind) {
  const value = String(kind || '').trim();
  if (!Object.values(KIND).includes(value)) throw ledgerError('TIKTOK_LEDGER_KIND_INVALID', 'kind must be shop, advertiser or account', 400);
  return value;
}

function normalizeTargetId(id) {
  const value = String(id || '').trim();
  if (!value || value.length > 120) throw ledgerError('TIKTOK_LEDGER_ID_REQUIRED', 'id is required', 400);
  return value;
}

/**
 * 把平台 / 网络错误归类成台账的四种连通结果。
 *
 * 只看证据：HTTP 状态、平台错误码、错误文案里的关键词。
 * 说明：TikTok Marketing 的 40105 / 40001、账号线的 40130（scope 不足）都归到 401/403 两类里，
 * 前者是「令牌/授权不可用」，后者是「有令牌但没权限」。
 */
function classifyCheckError(error) {
  const status = Number(error && error.status) || 0;
  const code = error && error.code !== undefined && error.code !== null ? String(error.code) : '';
  const codeNum = Number(code);
  const message = String((error && error.message) || error || '').slice(0, 300);
  // 401：令牌无效 / 过期 / 撤销（按状态码、平台错误码精确匹配，避免 "40130" 被 "401" 子串误伤）
  if (status === 401 || codeNum === 401 || codeNum === 40105 || codeNum === 105001 || codeNum === 105002
    || /unauthor|invalid[_\s-]?(access[_\s-]?)?token|token[_\s-]?(invalid|expired|revoked)|access[_\s-]?token[_\s-]?(expired|invalid)|refresh[_\s-]?token/i.test(message)) {
    return { result: CHECK_RESULT.E401, code: code || (status ? String(status) : ''), message };
  }
  // 403：有令牌但没权限 —— scope 不足 / BC 回收子账户权限 / 被禁止访问
  if (status === 403 || codeNum === 403 || codeNum === 40130 || codeNum === 40001
    || /forbidden|permission|scope|not[_\s-]?authori[sz]ed|no[_\s-]?access|access[_\s-]?denied/i.test(message)) {
    return { result: CHECK_RESULT.E403, code: code || (status ? String(status) : ''), message };
  }
  // 网络不可达：服务器出口到 TikTok 接口被重置 / 超时 / DNS 失败（如 business-api.tiktok.com 的 TLS 被 reset）。
  // 这不是令牌或权限问题，单独把原因说清楚，避免页面只显示一句「其他异常 · fetch failed」。
  const causeCode = String((error && error.cause && error.cause.code) || '').toUpperCase();
  if (/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|socket hang up|TLS|SSL/i.test(message)
    || ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(causeCode)) {
    const suffix = causeCode ? `（${causeCode}）` : '';
    return {
      result: CHECK_RESULT.OTHER,
      code: code || causeCode || 'NETWORK_UNREACHABLE',
      message: `网络不可达：服务器访问 TikTok 接口失败${suffix}，请检查服务器出口网络后重试`,
    };
  }
  return { result: CHECK_RESULT.OTHER, code: code || (status ? String(status) : ''), message };
}

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

class TikTokLedgerService {
  /**
   * @param {object} options
   * @param {object} options.pool             pg Pool
   * @param {object} [options.env]
   * @param {object} [options.tokenRepository] TikTokTokenRepository（读 cipher、做默认刷新器）
   * @param {object} [options.tokenManager]    TikTokTokenManager（店铺线取令牌 / 刷新）
   * @param {object} [options.oauthService]    TikTokOAuthService（fetchAuthorizedShops）
   * @param {object} [options.marketingService] TikTokMarketingOAuthService
   * @param {object} [options.accountService]   TikTokAccountOAuthService
   * @param {string} [options.appKey]
   * @param {string} [options.regionGroup]
   * @param {Function} [options.now]
   */
  constructor({
    pool,
    env = process.env,
    tokenRepository = null,
    tokenManager = null,
    oauthService = null,
    marketingService = null,
    accountService = null,
    appKey = '',
    regionGroup = '',
    now = () => new Date(),
  } = {}) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
    this.pool = pool;
    this.env = env;
    this.tokenRepository = tokenRepository;
    this.tokenManager = tokenManager || (tokenRepository
      ? new TikTokTokenManager({ tokenRepository, env })
      : null);
    this.oauthService = oauthService;
    this.marketingService = marketingService;
    this.accountService = accountService;
    this.appKey = String(appKey || env.TIKTOK_APP_KEY || '').trim();
    this.regionGroup = String(regionGroup || env.TIKTOK_REGION_GROUP || 'ROW').trim().toUpperCase() || 'ROW';
    this.now = now;
    this._schemaPromise = null;
  }

  /** 建台账两张表（幂等）；首次调用执行一次，后续共用同一个 Promise。 */
  async ensureTables() {
    if (!this._schemaPromise) {
      this._schemaPromise = this.pool.query(SCHEMA_SQL).catch((error) => {
        this._schemaPromise = null;
        throw error;
      });
    }
    await this._schemaPromise;
  }

  async _rows(sql, params) {
    await this.ensureTables();
    const result = await this.pool.query(sql, params);
    return (result && result.rows) || [];
  }

  async _exec(sql, params) {
    await this.ensureTables();
    return this.pool.query(sql, params);
  }

  async addLog({ kind, id, action, actor = '', actorRole = '', result = '成功', detail = '' }) {
    if (!kind || !id) return;
    try {
      await this._exec(
        `INSERT INTO tiktok_ledger_logs (target_kind, target_id, action, actor, actor_role, result, detail, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [String(kind), String(id), String(action || '操作'), String(actor || '').slice(0, 80),
          String(actorRole || '').slice(0, 40), String(result || '成功'), String(detail || '').slice(0, 600), this.now()],
      );
    } catch (_error) {
      // 日志失败不阻断主业务
    }
  }

  _toMeta(row) {
    return {
      remark: row.remark || '',
      permissionTag: row.permission_tag || '',
      subAccounts: row.sub_accounts === null || row.sub_accounts === undefined ? null : Number(row.sub_accounts),
      checkResult: row.check_result || CHECK_RESULT.UNCHECKED,
      checkCode: row.check_code || '',
      checkMessage: row.check_message || '',
      checkedAt: iso(row.checked_at),
      updatedAt: iso(row.updated_at),
    };
  }

  /** 读取全部台账补充信息，按 target_kind 分组。 */
  async listMeta() {
    const rows = await this._rows(
      `SELECT target_kind, target_id, remark, permission_tag, sub_accounts,
              check_result, check_code, check_message, checked_at, updated_at
         FROM tiktok_ledger_meta`,
      [],
    );
    const meta = { shop: {}, advertiser: {}, account: {} };
    for (const row of rows) {
      if (!meta[row.target_kind]) continue;
      meta[row.target_kind][String(row.target_id)] = this._toMeta(row);
    }
    return { ok: true, meta };
  }

  async _upsertMeta(kind, id, fields) {
    await this.ensureTables();
    const existing = (await this.pool.query(
      'SELECT * FROM tiktok_ledger_meta WHERE target_kind=$1 AND target_id=$2',
      [kind, id],
    )).rows[0] || null;
    const merged = {
      remark: existing ? existing.remark || '' : '',
      permission_tag: existing ? existing.permission_tag : null,
      sub_accounts: existing ? existing.sub_accounts : null,
      check_result: existing ? existing.check_result : null,
      check_code: existing ? existing.check_code : null,
      check_message: existing ? existing.check_message : null,
      checked_at: existing ? existing.checked_at : null,
    };
    for (const [key, value] of Object.entries(fields || {})) {
      if (value !== undefined) merged[key] = value;
    }
    await this._exec(
      `INSERT INTO tiktok_ledger_meta
         (target_kind, target_id, remark, permission_tag, sub_accounts, check_result, check_code, check_message, checked_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (target_kind, target_id) DO UPDATE SET
         remark=EXCLUDED.remark, permission_tag=EXCLUDED.permission_tag, sub_accounts=EXCLUDED.sub_accounts,
         check_result=EXCLUDED.check_result, check_code=EXCLUDED.check_code, check_message=EXCLUDED.check_message,
         checked_at=EXCLUDED.checked_at, updated_at=EXCLUDED.updated_at`,
      [kind, id, merged.remark || '', merged.permission_tag || null, merged.sub_accounts,
        merged.check_result || null, merged.check_code || null, merged.check_message || null,
        merged.checked_at || null, this.now()],
    );
    return this._toMeta({
      remark: merged.remark, permission_tag: merged.permission_tag, sub_accounts: merged.sub_accounts,
      check_result: merged.check_result, check_code: merged.check_code, check_message: merged.check_message,
      checked_at: merged.checked_at, updated_at: this.now(),
    });
  }

  /** 保存备注（及广告账户权限标签）。 */
  async saveRemark({ kind, id, remark, permissionTag, actor = '', actorRole = '' }) {
    const targetKind = normalizeKind(kind);
    const targetId = normalizeTargetId(id);
    const text = String(remark === undefined || remark === null ? '' : remark).trim();
    if (text.length > REMARK_MAX) throw ledgerError('TIKTOK_LEDGER_REMARK_TOO_LONG', `备注不能超过 ${REMARK_MAX} 个字符`, 400);
    const fields = { remark: text };
    if (targetKind === KIND.ADVERTISER && permissionTag !== undefined) {
      const tag = String(permissionTag || '').trim();
      if (tag && !PERMISSION_TAGS.includes(tag)) throw ledgerError('TIKTOK_LEDGER_TAG_INVALID', '权限标签只能是 只读报表权限 / 报表+投放权限', 400);
      fields.permission_tag = tag || null;
    }
    const meta = await this._upsertMeta(targetKind, targetId, fields);
    await this.addLog({
      kind: targetKind, id: targetId, action: '保存备注', actor, actorRole,
      result: '成功', detail: text ? `更新备注：${text.slice(0, 80)}` : '清空备注',
    });
    return { ok: true, kind: targetKind, id: targetId, meta };
  }

  /** 店铺线连通检测：取有效访问令牌 → 调「已授权店铺列表」，确认店铺仍在授权范围内。 */
  async _checkShop(id) {
    if (!this.tokenManager) throw ledgerError('TIKTOK_LEDGER_SHOP_TOKEN_UNAVAILABLE', '店铺授权服务不可用', 503);
    const { accessToken } = await this.tokenManager.getAccessToken({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
    let shops;
    if (this.oauthService && typeof this.oauthService.fetchAuthorizedShops === 'function') {
      shops = await this.oauthService.fetchAuthorizedShops(accessToken);
    } else if (this.tokenRepository) {
      const row = await this.tokenRepository.load({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
      if (!row) throw ledgerError('TIKTOK_CREDENTIAL_MISSING', 'No TikTok credential stored for this shop', 404);
      shops = [{ shopId: row.shopId, shopCipher: row.shopCipher }];
    } else {
      throw ledgerError('TIKTOK_LEDGER_SHOP_CHECK_UNAVAILABLE', '缺少店铺授权客户端', 503);
    }
    const list = Array.isArray(shops) ? shops : [];
    const matched = list.find(item => String((item && (item.shopId || item.shop_id)) || '') === String(id));
    if (matched) {
      // cipher 与 shop_id 必须成对：本地存的 cipher 和平台当前返回的不一致时，继续调用会串店。
      if (this.tokenRepository && matched.shopCipher) {
        try {
          const row = await this.tokenRepository.load({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
          if (row && row.shopCipher && String(row.shopCipher) !== String(matched.shopCipher)) {
            return { ok: false, code: 'SHOP_CIPHER_MISMATCH', message: '令牌有效，但本地保存的 shop_cipher 与平台返回不一致（可能串店，请重新授权）' };
          }
        } catch (_error) {
          // 读取本地 cipher 失败不当作连通失败（tokenManager 已成功取到令牌）
        }
      }
      return { ok: true, message: `店铺接口可用（该令牌已授权 ${list.length} 家店铺）` };
    }
    return { ok: false, code: 'SHOP_NOT_IN_AUTHORIZED_LIST', message: '令牌有效，但已授权店铺列表中不包含该店铺（可能已被平台取消授权）' };
  }

  /** 广告线连通检测：调「广告账户信息」；顺带读取 GMV Max 绑定店铺数（取不到留空）。 */
  async _checkAdvertiser(id) {
    if (!this.marketingService) throw ledgerError('TIKTOK_LEDGER_MARKETING_UNAVAILABLE', '广告授权服务不可用', 503);
    await this.marketingService.advertiserInfo({ advertiserId: id });
    let subAccounts;
    if (typeof this.marketingService.gmvMaxStores === 'function') {
      try {
        const data = await this.marketingService.gmvMaxStores({ advertiserId: id });
        const list = data && (data.store_list || data.stores || data.list || data.store_ids);
        if (Array.isArray(list)) subAccounts = list.length;
      } catch (_error) {
        // 绑定店铺数属于附加信息：读不到就留空，不让整次连通检测失败。
      }
    }
    return { ok: true, message: '广告接口可用（可读取广告账户信息）', subAccounts };
  }

  /** 账号线连通检测：调账号基础资料（user.info.basic 范围内的只读字段）。 */
  async _checkAccount(id) {
    if (!this.accountService) throw ledgerError('TIKTOK_LEDGER_ACCOUNT_UNAVAILABLE', '自有账号授权服务不可用', 503);
    await this.accountService.getBusinessInsights({ openId: id, fields: ['display_name'] });
    return { ok: true, message: '账号接口可用（可读取账号基础资料）' };
  }

  /**
   * 连通检测：调用轻量只读接口 → 把结果与原因写回台账 → 记一条操作日志。
   */
  async check({ kind, id, actor = '', actorRole = '' }) {
    const targetKind = normalizeKind(kind);
    const targetId = normalizeTargetId(id);
    const started = Date.now();
    let outcome;
    try {
      if (targetKind === KIND.SHOP) outcome = await this._checkShop(targetId);
      else if (targetKind === KIND.ADVERTISER) outcome = await this._checkAdvertiser(targetId);
      else outcome = await this._checkAccount(targetId);
    } catch (error) {
      const classified = classifyCheckError(error);
      outcome = { ok: false, code: classified.code, message: classified.message, result: classified.result };
    }
    const elapsedMs = Date.now() - started;
    const checkedAt = this.now();
    const result = outcome.ok ? CHECK_RESULT.OK : (outcome.result
      || (outcome.code === 'SHOP_NOT_IN_AUTHORIZED_LIST' ? CHECK_RESULT.OTHER : classifyCheckError({ code: outcome.code, message: outcome.message }).result));
    const message = String(outcome.message || '').slice(0, 300);
    const fields = {
      check_result: result,
      check_code: outcome.code ? String(outcome.code).slice(0, 80) : null,
      check_message: message,
      checked_at: checkedAt,
    };
    if (outcome.ok && outcome.subAccounts !== undefined && outcome.subAccounts !== null) fields.sub_accounts = outcome.subAccounts;
    const meta = await this._upsertMeta(targetKind, targetId, fields);
    await this.addLog({
      kind: targetKind, id: targetId, action: '连通检测', actor, actorRole,
      result: outcome.ok ? '成功' : '失败',
      detail: `${result}${outcome.code ? `（${outcome.code}）` : ''}${message ? ` · ${message}` : ''} · 耗时 ${elapsedMs}ms`,
    });
    return { ok: Boolean(outcome.ok), kind: targetKind, id: targetId, result, code: outcome.code || '', message, elapsedMs, checkedAt: iso(checkedAt), meta };
  }

  async _refreshShop(id) {
    if (!this.tokenManager) throw ledgerError('TIKTOK_LEDGER_SHOP_TOKEN_UNAVAILABLE', '店铺授权服务不可用', 503);
    const result = await this.tokenManager.refresh({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
    return { ok: true, message: `已刷新店铺访问令牌${result && result.expiresAt ? `，新到期时间 ${iso(result.expiresAt)}` : ''}`, expiresAt: iso(result && result.expiresAt) };
  }

  async _refreshAdvertiser(id) {
    if (!this.marketingService) throw ledgerError('TIKTOK_LEDGER_MARKETING_UNAVAILABLE', '广告授权服务不可用', 503);
    const appId = typeof this.marketingService.appId === 'function'
      ? this.marketingService.appId()
      : String(this.env.TIKTOK_MARKETING_APP_ID || '').trim();
    try {
      const result = await this.marketingService.refresh({ appId, advertiserId: id });
      return { ok: true, message: `已刷新广告访问令牌${result && result.expiresAt ? `，新到期时间 ${iso(result.expiresAt)}` : ''}`, expiresAt: iso(result && result.expiresAt) };
    } catch (error) {
      // 长期令牌没有 refresh_token，平台不需要刷新 —— 这不是失败，如实说明即可。
      if (error && error.code === 'TIKTOK_MARKETING_REFRESH_NOT_REQUIRED') {
        return { ok: true, skipped: true, message: '该广告账户为长期令牌，无需刷新' };
      }
      throw error;
    }
  }

  async _refreshAccount(id) {
    if (!this.accountService) throw ledgerError('TIKTOK_LEDGER_ACCOUNT_UNAVAILABLE', '自有账号授权服务不可用', 503);
    const result = await this.accountService.refresh({ openId: id });
    return { ok: true, message: `已刷新账号访问令牌${result && result.expiresAt ? `，新到期时间 ${iso(result.expiresAt)}` : ''}` };
  }

  /** 刷新令牌 / 刷新状态：按三条授权线分别调用各自的刷新器，结果记日志。 */
  async refresh({ kind, id, actor = '', actorRole = '' }) {
    const targetKind = normalizeKind(kind);
    const targetId = normalizeTargetId(id);
    let outcome;
    try {
      if (targetKind === KIND.SHOP) outcome = await this._refreshShop(targetId);
      else if (targetKind === KIND.ADVERTISER) outcome = await this._refreshAdvertiser(targetId);
      else outcome = await this._refreshAccount(targetId);
    } catch (error) {
      const message = String((error && error.message) || error || '刷新失败').slice(0, 300);
      const code = error && error.code ? String(error.code) : '';
      await this.addLog({ kind: targetKind, id: targetId, action: '刷新状态', actor, actorRole, result: '失败', detail: `${code ? `（${code}）` : ''}${message}` });
      return { ok: false, kind: targetKind, id: targetId, code, message };
    }
    await this.addLog({
      kind: targetKind, id: targetId, action: '刷新状态', actor, actorRole,
      result: outcome.skipped ? '跳过' : '成功', detail: outcome.message || '',
    });
    return { ok: true, skipped: Boolean(outcome.skipped), kind: targetKind, id: targetId, message: outcome.message || '已刷新', expiresAt: outcome.expiresAt || null };
  }

  /** 解绑凭证：删除对应授权线里的令牌行，清掉台账补充信息（日志保留），需要管理员 + 二次确认。 */
  async unbind({ kind, id, confirm, actor = '', actorRole = '' }) {
    const targetKind = normalizeKind(kind);
    const targetId = normalizeTargetId(id);
    if (String(confirm || '') !== 'UNBIND') throw ledgerError('TIKTOK_LEDGER_CONFIRM_REQUIRED', '需要二次确认后才能解绑（confirm: UNBIND）', 400);
    let result;
    if (targetKind === KIND.SHOP) {
      result = await this._exec('DELETE FROM tiktok_shop_tokens WHERE shop_id=$1', [targetId]);
    } else if (targetKind === KIND.ADVERTISER) {
      result = await this._exec('DELETE FROM tiktok_marketing_tokens WHERE advertiser_id=$1', [targetId]);
    } else {
      result = await this._exec('DELETE FROM tiktok_account_tokens WHERE open_id=$1', [targetId]);
    }
    const removed = Number(result && (result.rowCount || 0));
    if (!removed) throw ledgerError('TIKTOK_LEDGER_NOT_FOUND', '未找到该凭证（可能已解绑）', 404);
    await this._exec('DELETE FROM tiktok_ledger_meta WHERE target_kind=$1 AND target_id=$2', [targetKind, targetId]);
    await this.addLog({
      kind: targetKind, id: targetId, action: '解绑凭证', actor, actorRole,
      result: '成功', detail: '管理员二次确认解绑，已删除本地令牌记录（平台侧授权需到开放平台后台撤销）',
    });
    return { ok: true, kind: targetKind, id: targetId, removed };
  }

  /** 读某个目标的最近操作日志。 */
  async logs({ kind, id, limit = LOG_DEFAULT_LIMIT }) {
    const targetKind = normalizeKind(kind);
    const targetId = normalizeTargetId(id);
    const size = Math.min(Math.max(Number(limit) || LOG_DEFAULT_LIMIT, 1), 200);
    const rows = await this._rows(
      `SELECT id, action, actor, actor_role, result, detail, created_at
         FROM tiktok_ledger_logs
        WHERE target_kind=$1 AND target_id=$2
        ORDER BY created_at DESC, id DESC
        LIMIT ${size}`,
      [targetKind, targetId],
    );
    return {
      ok: true,
      kind: targetKind,
      id: targetId,
      logs: rows.map(row => ({
        id: Number(row.id),
        action: row.action,
        actor: row.actor || '',
        actorRole: row.actor_role || '',
        result: row.result || '',
        detail: row.detail || '',
        createdAt: iso(row.created_at),
      })),
    };
  }

  /**
   * 用刚拿到的 access_token 先校验：令牌有效、shop_id 在授权列表里、cipher / 站点 / 卖家类型与平台一致。
   * 任一项不一致直接拒绝入库，不把错误凭据写进令牌表。
   */
  async _validateNewShop({ shopId, region, sellerType, shopCipher, accessToken }) {
    if (!this.oauthService || typeof this.oauthService.fetchAuthorizedShops !== 'function') {
      throw ledgerError('TIKTOK_LEDGER_SHOP_CHECK_UNAVAILABLE', '缺少店铺授权服务，无法校验新授权店铺', 503);
    }
    let shops;
    try {
      shops = await this.oauthService.fetchAuthorizedShops(accessToken);
    } catch (error) {
      const classified = classifyCheckError(error);
      throw ledgerError(
        classified.result === CHECK_RESULT.E401 ? 'TIKTOK_LEDGER_TOKEN_INVALID' : 'TIKTOK_LEDGER_TOKEN_UNVERIFIED',
        `access_token 校验失败：${classified.message || '平台未通过该令牌'}`,
        422,
      );
    }
    const match = (Array.isArray(shops) ? shops : [])
      .find(item => String((item && (item.shopId || item.shop_id)) || '') === String(shopId));
    if (!match) {
      throw ledgerError('TIKTOK_LEDGER_SHOP_NOT_AUTHORIZED', '该 access_token 的已授权店铺列表中不包含此 shop_id（令牌与店铺不匹配，或店铺已被取消授权）', 422);
    }
    if (match.shopCipher && String(match.shopCipher) !== String(shopCipher)) {
      throw ledgerError('TIKTOK_LEDGER_SHOP_CIPHER_MISMATCH', 'shop_cipher 与平台返回的该店铺 cipher 不一致', 422);
    }
    if (match.region && String(match.region).toUpperCase() !== region) {
      throw ledgerError('TIKTOK_LEDGER_SHOP_REGION_MISMATCH', `站点与平台返回不一致（平台：${String(match.region).toUpperCase()}）`, 422);
    }
    if (match.sellerType && String(match.sellerType).toUpperCase() !== sellerType) {
      throw ledgerError('TIKTOK_LEDGER_SHOP_SELLER_MISMATCH', `卖家类型与平台返回不一致（平台：${String(match.sellerType).toUpperCase()}）`, 422);
    }
    return match;
  }

  /**
   * 管理员手动新增授权店铺：录入外部已拿到的店铺凭据 → 先向平台校验 → 加密写入 tiktok_shop_tokens
   * → 自动跑一次连通检测并回写台账。明文 token 只在内存里用于校验与加密，不回显、不写日志。
   */
  async addShop({
    shopId, region, sellerType, shopCipher, accessToken, refreshToken, expiresAt,
    actor = '', actorRole = '',
  }) {
    if (!this.tokenRepository) throw ledgerError('TIKTOK_LEDGER_SHOP_TOKEN_UNAVAILABLE', '店铺授权服务不可用', 503);
    if (!this.appKey) throw ledgerError('TIKTOK_LEDGER_APP_KEY_MISSING', '未配置 TIKTOK_APP_KEY，无法保存店铺授权', 503);
    const id = String(shopId === undefined || shopId === null ? '' : shopId).trim();
    if (!/^\d{5,25}$/.test(id)) throw ledgerError('TIKTOK_LEDGER_SHOP_ID_INVALID', '店铺 ShopID 应为 5~25 位数字', 400);
    const site = String(region || '').trim().toUpperCase();
    if (!LEDGER_SITES.includes(site)) throw ledgerError('TIKTOK_LEDGER_REGION_INVALID', `站点只支持 ${LEDGER_SITES.join(' / ')}`, 400);
    const type = String(sellerType || '').trim().toUpperCase();
    if (!SELLER_TYPES.includes(type)) throw ledgerError('TIKTOK_LEDGER_SELLER_INVALID', `卖家类型只能是 ${SELLER_TYPES.join(' 或 ')}`, 400);
    const cipher = String(shopCipher || '').trim();
    if (!cipher || cipher.length > 256 || /\s/.test(cipher)) {
      throw ledgerError('TIKTOK_LEDGER_CIPHER_INVALID', 'shop_cipher 必填，且不能包含空白字符', 400);
    }
    const access = String(accessToken || '').trim();
    if (!access || access.length > 2048 || /\s/.test(access)) {
      throw ledgerError('TIKTOK_LEDGER_ACCESS_TOKEN_INVALID', 'access_token 必填，且不能包含空白字符', 400);
    }
    const refresh = String(refreshToken || '').trim();
    if (!refresh || refresh.length > 2048 || /\s/.test(refresh)) {
      throw ledgerError('TIKTOK_LEDGER_REFRESH_TOKEN_INVALID', 'refresh_token 必填，且不能包含空白字符', 400);
    }
    const expires = new Date(expiresAt);
    if (!expiresAt || !Number.isFinite(expires.getTime())) {
      throw ledgerError('TIKTOK_LEDGER_EXPIRES_INVALID', '令牌到期时间格式不正确', 400);
    }
    if (expires.getTime() <= this.now().getTime()) {
      throw ledgerError('TIKTOK_LEDGER_EXPIRES_PAST', '令牌到期时间必须晚于当前时间', 400);
    }
    let existing = null;
    try {
      existing = await this.tokenRepository.load({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
    } catch (_error) {
      existing = { shopId: id };
    }
    if (existing) {
      throw ledgerError('TIKTOK_LEDGER_SHOP_EXISTS', '该店铺已在授权台账中（如需更换凭据，请先解绑或走「重新授权」）', 409);
    }
    await this._validateNewShop({ shopId: id, region: site, sellerType: type, shopCipher: cipher, accessToken: access });
    await this.tokenRepository.save({
      appKey: this.appKey,
      regionGroup: this.regionGroup,
      shopId: id,
      shopCipher: cipher,
      accessToken: access,
      refreshToken: refresh,
      expiresAt: expires,
      lastRefreshAt: null,
      refreshError: null,
      sellerType: type,
      region: site,
    });
    await this.addLog({
      kind: KIND.SHOP, id, action: '新增授权店铺', actor, actorRole, result: '成功',
      detail: `管理员手动录入店铺授权（${site} · ${type}），先经平台接口校验后加密写入令牌表，明文不回显`,
    });
    const checked = await this.check({ kind: KIND.SHOP, id, actor, actorRole });
    return {
      ok: true,
      kind: KIND.SHOP,
      id,
      shop: { shopId: id, region: site, sellerType: type, cipherBound: true, tokenExpiresAt: iso(expires) },
      check: { ok: checked.ok, result: checked.result, code: checked.code, message: checked.message, checkedAt: checked.checkedAt },
      meta: checked.meta,
    };
  }

  /** 管理员复制店铺 cipher（日志只记动作，不记明文）。 */
  async getShopCipher({ shopId, actor = '', actorRole = '' }) {
    const id = normalizeTargetId(shopId);
    if (!this.tokenRepository) throw ledgerError('TIKTOK_LEDGER_SHOP_TOKEN_UNAVAILABLE', '店铺授权服务不可用', 503);
    const row = await this.tokenRepository.load({ appKey: this.appKey, regionGroup: this.regionGroup, shopId: id });
    if (!row || !row.shopCipher) throw ledgerError('TIKTOK_LEDGER_NOT_FOUND', '未找到该店铺的 cipher', 404);
    await this.addLog({
      kind: KIND.SHOP, id, action: '复制凭证', actor, actorRole,
      result: '成功', detail: '管理员复制店铺 cipher（日志不记录明文）',
    });
    return { ok: true, shopId: id, cipher: row.shopCipher };
  }
}

module.exports = {
  TikTokLedgerService,
  CHECK_RESULT,
  KIND,
  PERMISSION_TAGS,
  classifyCheckError,
};
