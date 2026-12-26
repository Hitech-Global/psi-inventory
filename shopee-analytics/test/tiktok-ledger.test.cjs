'use strict';

/**
 * TikTok 平台接入台账（2026-12-25 增量）的契约与行为测试。
 *
 * 覆盖三层：
 *   1. 后端台账服务：连通检测分类（401/403/其他）、回写台账、操作日志、
 *      长期令牌跳过刷新（不算失败）、解绑必须二次确认（confirm: 'UNBIND'）、
 *      备注长度与权限标签白名单；
 *   2. 路由层权限：连通检测 / 刷新 / 日志普通运营可用；解绑 / 复制 Cipher / 编辑备注仅超管；
 *   3. 前端契约：顶部 8 张统计卡（可点筛选）、统一状态色标与异常置顶排序、
 *      管理员才显示解绑 / Cipher 复制、脱敏展示、scope 业务化标签与告警文案、
 *      导出文件名与 Shopee 台账风格一致。
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');

const { TikTokLedgerService, CHECK_RESULT, classifyCheckError } = require('../src/tiktok-ledger-service');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web', 'platform-connections-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');
const router = fs.readFileSync(path.join(root, 'src', 'http-router.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'src', 'standalone-server.js'), 'utf8');
const schemaScript = fs.readFileSync(path.join(root, 'scripts', 'apply-schema.cjs'), 'utf8');

// ---------------------------------------------------------------------------
// 内存里的最小 pg 替身：只认台账服务用到的几种 SQL
// ---------------------------------------------------------------------------
function makePool({ tokens = new Set() } = {}) {
  const meta = new Map();
  const logs = [];
  let logSeq = 0;
  const pool = {
    async query(sql, params = []) {
      const text = String(sql).replace(/\s+/g, ' ').trim();
      if (/^CREATE TABLE|^CREATE INDEX/i.test(text)) return { rows: [] };
      if (/^SELECT target_kind, target_id/.test(text)) {
        return { rows: [...meta.values()] };
      }
      if (/^SELECT \* FROM tiktok_ledger_meta WHERE/.test(text)) {
        const row = meta.get(`${params[0]}:${params[1]}`);
        return { rows: row ? [row] : [] };
      }
      if (/^INSERT INTO tiktok_ledger_meta/.test(text)) {
        const [target_kind, target_id, remark, permission_tag, sub_accounts, check_result, check_code, check_message, checked_at] = params;
        meta.set(`${target_kind}:${target_id}`, {
          target_kind, target_id, remark, permission_tag, sub_accounts,
          check_result, check_code, check_message, checked_at, updated_at: checked_at,
        });
        return { rows: [] };
      }
      if (/^DELETE FROM tiktok_ledger_meta WHERE/.test(text)) {
        meta.delete(`${params[0]}:${params[1]}`);
        return { rows: [] };
      }
      if (/^INSERT INTO tiktok_ledger_logs/.test(text)) {
        logSeq += 1;
        logs.push({
          id: logSeq, target_kind: params[0], target_id: params[1], action: params[2], actor: params[3],
          actor_role: params[4], result: params[5], detail: params[6], created_at: params[7],
        });
        return { rows: [] };
      }
      if (/^SELECT id, action, actor, actor_role, result, detail, created_at FROM tiktok_ledger_logs/.test(text)) {
        const rows = logs
          .filter(item => item.target_kind === params[0] && item.target_id === params[1])
          .sort((a, b) => b.id - a.id)
          .map(item => ({ ...item, actor_role: item.actor_role }));
        return { rows };
      }
      const del = text.match(/^DELETE FROM (tiktok_shop_tokens|tiktok_marketing_tokens|tiktok_account_tokens) WHERE/);
      if (del) {
        const key = `${del[1]}:${params[0]}`;
        if (tokens.has(key)) { tokens.delete(key); return { rowCount: 1 }; }
        return { rowCount: 0 };
      }
      throw new Error(`unexpected sql: ${text}`);
    },
  };
  return { pool, meta, logs, tokens };
}

function makeService(pool, overrides = {}) {
  return new TikTokLedgerService({
    pool,
    env: { TIKTOK_APP_KEY: 'app-key', TIKTOK_REGION_GROUP: 'ROW' },
    tokenRepository: {
      async load({ shopId }) {
        if (overrides.cipherByShop && overrides.cipherByShop[shopId]) return { shopId, shopCipher: overrides.cipherByShop[shopId], accessToken: 'AT' };
        return null;
      },
    },
    tokenManager: {
      async getAccessToken() {
        if (overrides.getToken) return overrides.getToken();
        return { accessToken: 'AT' };
      },
      async refresh() {
        if (overrides.refreshShop) return overrides.refreshShop();
        return { expiresAt: new Date('2027-01-01T00:00:00Z') };
      },
    },
    oauthService: {
      async fetchAuthorizedShops() {
        if (overrides.shops) return overrides.shops();
        return [{ shopId: '1001' }, { shopId: '1002' }];
      },
    },
    marketingService: {
      appId: () => 'mkt-app',
      async advertiserInfo() {
        if (overrides.advertiserInfo) return overrides.advertiserInfo();
        return { list: [{ advertiser_id: '7001' }] };
      },
      async gmvMaxStores() {
        if (overrides.gmvMaxStores) return overrides.gmvMaxStores();
        return { store_list: [{ store_id: 's1' }, { store_id: 's2' }] };
      },
      async refresh() {
        if (overrides.refreshAdvertiser) return overrides.refreshAdvertiser();
        return { expiresAt: new Date('2027-01-01T00:00:00Z') };
      },
    },
    accountService: {
      async getBusinessInsights() {
        if (overrides.businessGet) return overrides.businessGet();
        return { display_name: 'Redragon MY' };
      },
      async refresh() {
        if (overrides.refreshAccount) return overrides.refreshAccount();
        return { expiresAt: new Date('2027-01-01T00:00:00Z') };
      },
    },
  });
}

// ---------------------------------------------------------------------------
// 1. 分类与台账行为
// ---------------------------------------------------------------------------

test('连通错误分类：401 → 调用报错401，403 / scope → 调用报错403，其余 → 其他异常', () => {
  assert.equal(classifyCheckError({ status: 401, message: 'unauthorized' }).result, CHECK_RESULT.E401);
  assert.equal(classifyCheckError({ code: 40105, message: 'Access token is invalid' }).result, CHECK_RESULT.E401);
  assert.equal(classifyCheckError({ status: 403, message: 'forbidden' }).result, CHECK_RESULT.E403);
  assert.equal(classifyCheckError({ code: 40130, message: 'scope required' }).result, CHECK_RESULT.E403);
  assert.equal(classifyCheckError({ status: 500, message: 'internal error' }).result, CHECK_RESULT.OTHER);
  const net = classifyCheckError({ message: 'fetch failed', cause: { code: 'ECONNRESET' } });
  assert.equal(net.result, CHECK_RESULT.OTHER);
  assert.match(net.message, /网络不可达/, '网络被重置要明确说明是网络问题');
  assert.match(net.message, /ECONNRESET/, '要带出底层网络错误码');
  assert.equal(classifyCheckError({ message: 'fetch failed' }).code, 'NETWORK_UNREACHABLE');
});

test('店铺连通检测：成功回写台账 + 记日志；不在授权列表时如实报错', async () => {
  const { pool, meta, logs } = makePool();
  const service = makeService(pool);
  const ok = await service.check({ kind: 'shop', id: '1001', actor: '张三', actorRole: 'SUPER_ADMIN' });
  assert.equal(ok.ok, true);
  assert.equal(ok.result, CHECK_RESULT.OK);
  assert.equal(ok.meta.checkResult, CHECK_RESULT.OK);
  assert.equal(meta.get('shop:1001').check_result, CHECK_RESULT.OK);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, '连通检测');
  assert.equal(logs[0].actor, '张三');
  assert.equal(logs[0].result, '成功');

  const missing = makeService(pool, { shops: () => [{ shopId: '9999' }] });
  const bad = await missing.check({ kind: 'shop', id: '1001' });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'SHOP_NOT_IN_AUTHORIZED_LIST');
  assert.equal(meta.get('shop:1001').check_code, 'SHOP_NOT_IN_AUTHORIZED_LIST');
});

test('广告连通检测：403 标记为调用报错403（橙色连通异常），并顺带回写绑定子账户数', async () => {
  const { pool, meta, logs } = makePool();
  const service = makeService(pool);
  const ok = await service.check({ kind: 'advertiser', id: '7001' });
  assert.equal(ok.ok, true);
  assert.equal(meta.get('advertiser:7001').sub_accounts, 2, 'GMV Max 店铺数作为绑定子账户数');

  const denied = makeService(pool, {
    advertiserInfo: async () => { throw Object.assign(new Error('permission denied'), { status: 403, code: 40001 }); },
  });
  const fail = await denied.check({ kind: 'advertiser', id: '7001' });
  assert.equal(fail.ok, false);
  assert.equal(fail.result, CHECK_RESULT.E403);
  assert.equal(meta.get('advertiser:7001').check_result, CHECK_RESULT.E403);
  assert.equal(logs[logs.length - 1].result, '失败');
});

test('长期令牌刷新返回「无需刷新」不算失败；真实失败返回 ok:false 并记日志', async () => {
  const { pool, logs } = makePool();
  const longLived = makeService(pool, {
    refreshAdvertiser: async () => { throw Object.assign(new Error('long lived token'), { code: 'TIKTOK_MARKETING_REFRESH_NOT_REQUIRED' }); },
  });
  const skipped = await longLived.refresh({ kind: 'advertiser', id: '7001' });
  assert.equal(skipped.ok, true);
  assert.equal(skipped.skipped, true);
  assert.equal(logs[logs.length - 1].result, '跳过');

  const failing = makeService(pool, {
    refreshShop: async () => { throw Object.assign(new Error('invalid refresh token'), { status: 401, code: 105002 }); },
  });
  const failed = await failing.refresh({ kind: 'shop', id: '1001' });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, '105002');
  assert.equal(logs[logs.length - 1].result, '失败');
});

test('解绑必须二次确认（confirm: UNBIND），删除令牌行并保留日志；找不到凭证返回 404', async () => {
  const { pool, meta, tokens } = makePool({ tokens: new Set(['tiktok_shop_tokens:1001']) });
  const service = makeService(pool);
  await assert.rejects(
    () => service.unbind({ kind: 'shop', id: '1001', confirm: 'yes' }),
    (error) => error.code === 'TIKTOK_LEDGER_CONFIRM_REQUIRED' && error.status === 400,
  );
  const result = await service.unbind({ kind: 'shop', id: '1001', confirm: 'UNBIND', actor: '管理员' });
  assert.equal(result.ok, true);
  assert.equal(result.removed, 1);
  assert.equal(tokens.has('tiktok_shop_tokens:1001'), false);
  await assert.rejects(
    () => service.unbind({ kind: 'shop', id: '1001', confirm: 'UNBIND' }),
    (error) => error.code === 'TIKTOK_LEDGER_NOT_FOUND' && error.status === 404,
  );
});

test('备注：长度超 200 拒绝；广告账户权限标签只接受白名单两项；保存后写日志', async () => {
  const { pool, meta, logs } = makePool();
  const service = makeService(pool);
  await assert.rejects(
    () => service.saveRemark({ kind: 'shop', id: '1001', remark: 'x'.repeat(201) }),
    (error) => error.code === 'TIKTOK_LEDGER_REMARK_TOO_LONG',
  );
  await assert.rejects(
    () => service.saveRemark({ kind: 'advertiser', id: '7001', remark: 'ok', permissionTag: '全权限' }),
    (error) => error.code === 'TIKTOK_LEDGER_TAG_INVALID',
  );
  const saved = await service.saveRemark({ kind: 'advertiser', id: '7001', remark: '马来西亚投流户', permissionTag: '报表+投放权限' });
  assert.equal(saved.meta.remark, '马来西亚投流户');
  assert.equal(saved.meta.permissionTag, '报表+投放权限');
  assert.equal(meta.get('advertiser:7001').permission_tag, '报表+投放权限');
  assert.equal(logs[logs.length - 1].action, '保存备注');
});

test('操作日志：按时间倒序返回，字段含操作人 / 操作类型 / 结果 / 详情', async () => {
  const { pool } = makePool();
  const service = makeService(pool);
  await service.check({ kind: 'shop', id: '1001', actor: '张三' });
  await service.saveRemark({ kind: 'shop', id: '1001', remark: '主店', actor: '李四' });
  const payload = await service.logs({ kind: 'shop', id: '1001' });
  assert.equal(payload.logs.length, 2);
  assert.equal(payload.logs[0].action, '保存备注');
  assert.equal(payload.logs[0].actor, '李四');
  assert.equal(payload.logs[1].action, '连通检测');
});

test('复制 Cipher：管理员可取到完整值且日志不记明文；无 cipher 返回 404', async () => {
  const { pool, logs } = makePool();
  const service = makeService(pool, { cipherByShop: { 1001: 'ROW_SECRET_CIPHER_VALUE' } });
  const payload = await service.getShopCipher({ shopId: '1001', actor: '管理员' });
  assert.equal(payload.cipher, 'ROW_SECRET_CIPHER_VALUE');
  assert.equal(logs[logs.length - 1].action, '复制凭证');
  assert.equal(logs[logs.length - 1].detail.includes('ROW_SECRET_CIPHER_VALUE'), false, '日志不得出现明文 cipher');
  await assert.rejects(
    () => service.getShopCipher({ shopId: '9999' }),
    (error) => error.code === 'TIKTOK_LEDGER_NOT_FOUND',
  );
});

// ---------------------------------------------------------------------------
// 2. 路由与装配
// ---------------------------------------------------------------------------

test('路由：检测 / 刷新 / 日志开放给运营；解绑 / Cipher / 备注仅超管', () => {
  for (const route of ['/tiktok/ledger/meta', '/tiktok/ledger/check', '/tiktok/ledger/refresh', '/tiktok/ledger/logs']) {
    assert.ok(router.includes(`'${route}'`), `缺少路由 ${route}`);
  }
  for (const route of ['/tiktok/ledger/unbind', '/tiktok/ledger/cipher', '/tiktok/ledger/remark']) {
    const index = router.indexOf(`'${route}'`);
    assert.ok(index > 0, `缺少路由 ${route}`);
    const slice = router.slice(index, index + 700);
    assert.match(slice, /requireSuperAdminForLedger\(req/, `${route} 必须是超管操作`);
  }
  // 这些 POST 路由必须各自挂 express.json：router 没有全局 JSON 解析，漏挂会让 req.body 恒为空，
  // 线上表现就是「自动补检全部报 kind must be shop, advertiser or account，台账永远停在未检测」。
  for (const route of ['/tiktok/ledger/check', '/tiktok/ledger/refresh', '/tiktok/ledger/remark', '/tiktok/ledger/unbind', '/tiktok/ledger/shop']) {
    assert.ok(
      router.includes(`router.post('${route}', express.json(`),
      `${route} 必须挂 express.json 解析 JSON body`,
    );
  }
  const check = router.slice(router.indexOf("'/tiktok/ledger/check'"), router.indexOf("'/tiktok/ledger/check'") + 500);
  assert.equal(/requireSuperAdminForLedger/.test(check), false, '连通检测不能让普通运营吃 403');
  assert.match(server, /new TikTokLedgerService\(/, '台账服务必须装配进 standalone-server');
  assert.match(server, /tiktokLedgerService,/, '台账服务必须注入 router');
  assert.match(schemaScript, /schema-tiktok-ledger\.sql/, '建表脚本要包含台账两张表');
});

// ---------------------------------------------------------------------------
// 3. 前端契约
// ---------------------------------------------------------------------------

test('顶部 8 张统计卡存在且可点击筛选', () => {
  for (const key of ['all-shop', 'ok-shop', 'expiring-shop', 'expired-shop', 'all-advertiser', 'bad-advertiser', 'all-account', 'gap-account']) {
    assert.ok(ui.includes(`key: '${key}'`), `统计卡缺少 ${key}`);
  }
  for (const label of ['店铺总数', '正常店铺', '即将到期店铺', '失效店铺', '广告账户总数', '异常广告账户', '达人账号总数', '权限不全账号']) {
    assert.ok(ui.includes(`label: '${label}'`), `统计卡缺少标签 ${label}`);
  }
  assert.match(ui, /data-tk-kpi/, '统计卡要可点击');
  assert.match(ui, /closest\('\[data-tk-kpi\]'\)/, '统计卡点击要走事件委托');
  assert.ok(ui.includes('id="tkRefreshAll"') && ui.includes('id="tkExportLedger"'), '右上角要有刷新全部状态 / 导出台账');
  assert.ok(ui.includes('id="tkSiteFilter"') && ui.includes('id="tkKindFilter"') && ui.includes('id="tkStatusFilter"') && ui.includes('id="tkKeyword"'), '筛选栏四项要齐');
});

test('统一状态色标与异常置顶：红 > 橙 > 黄 > 绿', () => {
  const fn = ui.match(/function tkStatusOf\(kind, item, meta\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 tkStatusOf');
  assert.match(fn[0], /已过期\/平台撤销[\s\S]*rank: 4/, '红色（已过期/撤销）排最前');
  assert.match(fn[0], /权限不全[\s\S]*rank: 3/, '橙色（权限不全）');
  assert.match(fn[0], /连通异常[\s\S]*rank: 3/, '橙色（连通异常 / 403）');
  assert.match(fn[0], /即将到期预警[\s\S]*rank: 2/, '黄色（≤30 天）');
  assert.match(fn[0], /正常已授权[\s\S]*rank: 1/, '绿色（正常）');
  assert.match(fn[0], /30 \* 24 \* 3600 \* 1000/, '黄色预警阈值是 30 天');
  assert.match(fn[0], /调用报错401/, '401 判红');
  assert.match(fn[0], /调用报错403/, '403 判橙');
  assert.match(ui, /\.sort\(\(a, b\) => tkStatusFor\(kind, b\)\.rank - tkStatusFor\(kind, a\)\.rank\)/, '异常行置顶排序');
  assert.match(css, /\.platform-state\.warn\{/, '黄色徽标样式缺失');
  assert.match(css, /\.platform-state\.orange\{/, '橙色徽标样式缺失');
});

test('角色权限：解绑 / 复制 Cipher / 备注仅管理员可见，普通运营仍可检测、刷新、查看日志', () => {
  const actions = ui.match(/function tkActionButtons\(kind, id\)[\s\S]*?\n  \}/);
  assert.ok(actions, '找不到 tkActionButtons');
  assert.match(actions[0], /isTikTokAdmin\(\) \? .*data-tk-remark/, '备注按钮要按管理员隐藏');
  assert.match(actions[0], /isTikTokAdmin\(\) \? .*data-tk-unbind/, '解绑按钮要按管理员隐藏');
  assert.match(actions[0], /data-tk-check/, '连通检测对运营开放');
  assert.match(actions[0], /data-tk-refresh/, '刷新对运营开放');
  assert.match(actions[0], /data-tk-logs/, '查看日志对运营开放');
  assert.match(ui, /data-tk-cipher[\s\S]{0,80}/, 'Cipher 独立复制按钮');
  const cipherBtn = ui.slice(ui.indexOf('data-tk-cipher'), ui.indexOf('data-tk-cipher') + 400);
  assert.match(ui, /shop\.cipherBound && isTikTokAdmin\(\)/, 'Cipher 复制仅管理员显示');
  assert.ok(cipherBtn.length >= 0);
  assert.match(ui, /function isTikTokAdmin\(\)/, '管理员判定函数缺失');
});

test('脱敏：访问令牌页面只显示掩码，不渲染明文', () => {
  assert.match(ui, /\*{8}/, '令牌掩码展示缺失');
  assert.ok(ui.includes('tk-masked'), '令牌掩码样式类缺失');
  assert.equal(/accessToken\b/.test(ui.slice(ui.indexOf('function renderTiktokShopList'), ui.indexOf('function renderTiktokLedger'))), false, '店铺台账不能把明文 accessToken 画到页面上');
});

test('达人 scope 业务化标签与告警文案', () => {
  for (const pair of [
    ['user.info.basic', '账号基础档案'],
    ['video.list', '作品列表'],
    ['user.info.stats', '粉丝数量、粉丝增长'],
    ['user.insights', '主页流量、账号自然洞察'],
    ['video.insights', '视频播放、完播、互动明细'],
  ]) {
    assert.ok(ui.includes(`key: '${pair[0]}'`) && ui.includes(`label: '${pair[1]}'`), `scope 映射缺少 ${pair[0]} → ${pair[1]}`);
  }
  assert.match(ui, /title="\$\{esc\(tip\)\}"/, 'scope 标签要有 hover Tooltip');
  const gap = ui.match(/function tkScopeGapText\(missing\)[\s\S]*?\n  \}/);
  assert.ok(gap, '找不到 tkScopeGapText');
  assert.match(gap[0], /当前缺失【\$\{names\}权限】，下游达人短视频看板、自然流量报表无法采集数据，请重新授权并勾选全部权限/, '告警文案要与需求一致');
  assert.match(ui, /is-granted/, '已获取 scope 要有绿色标记');
  assert.match(css, /\.biz-scope\.is-granted\{/, '已获取 scope 绿色样式缺失');
});

test('广告账户字段：子账户数量 / 权限标签 / 令牌到期 / 连通检测 / 单行按钮；403 说明 BC 回收权限', () => {
  const fn = ui.match(/function marketingAccountHtml\(advertiser, meta\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 marketingAccountHtml');
  for (const label of ['绑定广告子账户数量', '权限标签', '连通检测结果', '备注']) {
    assert.ok(fn[0].includes(`'${label}'`), `广告卡片缺少字段 ${label}`);
  }
  // 访问令牌列已经写明「长期有效 / 自动续期至某日」，不再重复一列「令牌到期时间」
  assert.equal(fn[0].includes('令牌到期时间'), false, '广告卡片不应重复展示令牌到期时间列');
  assert.match(fn[0], /tkCheckText\(m\)/, '连通检测结果要用带颜色的徽标渲染');
  assert.match(fn[0], /只读报表权限/, '默认权限标签');
  assert.match(fn[0], /调用报错403/, '403 要单独提示连通异常');
  assert.match(fn[0], /tkActionButtons\('advertiser'/, '广告卡片要带单行按钮');
});

test('广告与账号业务线：有表头列名，并有「新增授权」入口按钮', () => {
  const headFn = ui.match(/function bizTableHeadHtml\(isMarketing\)[\s\S]*?\n  \}/);
  assert.ok(headFn, '找不到 bizTableHeadHtml');
  for (const label of ['广告账户', '绑定广告子账户数量', '权限标签', '连通检测结果', '备注', '操作']) {
    assert.ok(headFn[0].includes(`'${label}'`), `营销表头缺少 ${label}`);
  }
  for (const key of ["t('advertiserStores')", "t('authorizedAt')", "t('accessTokenLabel')", "t('lastRefreshLabel')"]) {
    assert.ok(headFn[0].includes(key), `营销表头缺少 ${key}`);
  }
  for (const label of ['账号', '连通检测结果', '备注', '操作']) {
    assert.ok(headFn[0].includes(`'${label}'`), `账号表头缺少 ${label}`);
  }
  for (const key of ["t('refreshTokenExpiresLabel')", "t('accessTokenLabel')", "t('scopesLabel')", "t('authorizedAt')", "t('lastRefreshLabel')"]) {
    assert.ok(headFn[0].includes(key), `账号表头缺少 ${key}`);
  }
  assert.equal(headFn[0].includes('令牌到期时间'), false, '访问令牌列已含到期信息，表头不重复令牌到期时间');
  assert.match(ui, /bizTableOpenHtml\(isMarketing\)/, '列表必须用带表头的表格容器');
  // 静态资源自动加载版本号：platform-connections-ui-v1.js 是 app.js 客户端拼 URL 懒加载，
  // 必须随前端改动同步改 ?v=，否则旧 URL 被 immutable 缓存一年，用户永远看不到新表头。
  const appJs = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-console-v15'), false, 'app.js 不得继续引用已被缓存的旧版平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v16'), false, 'app.js 不得继续引用已被缓存的 v16 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v17'), false, 'app.js 不得继续引用已被缓存的 v17 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v18'), false, 'app.js 不得继续引用已被缓存的 v18 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v19'), false, 'app.js 不得继续引用已被缓存的 v19 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v20'), false, 'app.js 不得继续引用已被缓存的 v20 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v21'), false, 'app.js 不得继续引用已被缓存的 v21 平台接入脚本');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v22'), false, 'app.js 不得继续引用已被缓存的 v22 平台接入脚本');
  assert.ok(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v23'), 'app.js 需要引用新版平台接入脚本');
  // 表格优化：列多时横向滚动 + 首列吸附 + 提示文案，避免被压成一条缝
  const cssText = fs.readFileSync(path.join(root, 'web', 'styles.css'), 'utf8');
  assert.match(cssText, /\.biz-table-wrap\{[^}]*overflow-x:auto/, '业务线表格容器要能横向滚动');
  assert.match(cssText, /\.biz-table\.is-marketing\{min-width:\d+px\}/, '营销表格要有最小宽度，列不被压扁');
  assert.match(cssText, /\.biz-table\.is-account\{min-width:\d+px\}/, '账号表格要有最小宽度，列不被压扁');
  assert.match(cssText, /\.biz-table th\.biz-col-account,[^{]*\.biz-table td\.biz-col-account\{[^}]*position:sticky/, '首列要吸附，横向滚动时仍能看见账户');
  assert.match(ui, /class="biz-table-wrap" tabindex="0"/, '滚动容器可聚焦以支持键盘横向滚动');
  assert.match(ui, /t\('tableScrollHint'\)/, '表格上方要有左右滑动提示');
  assert.equal((ui.match(/^\s*tableScrollHint:/gm) || []).length, 5, 'tableScrollHint 文案必须在 zh / en / pt / es / ja 各定义一次');
  // 账号行的列顺序必须和表头一致：授权范围在连通检测结果之后、备注之前
  const acc = ui.match(/function accountAccountHtml\(account, meta\)[\s\S]*?\n  \}/);
  assert.ok(acc, '找不到 accountAccountHtml');
  const idxCheck = acc[0].indexOf("bizCell('连通检测结果'");
  const idxScopes = acc[0].indexOf("bizCell(t('scopesLabel')");
  const idxNote = acc[0].indexOf("bizCell('备注'");
  assert.ok(idxCheck > 0 && idxScopes > idxCheck && idxNote > idxScopes, '账号表格行内列顺序必须与表头一致（授权范围在备注之前）');
  assert.equal(acc[0].includes('令牌到期时间'), false, '账号行不重复令牌到期时间列');
  // 检测失败原因要直接显示在行内，不能只藏在 title 里
  assert.match(ui, /m\.checkMessage \|\| '接口调用失败，请稍后重试'/, '检测失败原因需要在行内可见');
  assert.match(ui, /<thead><tr>/, '表头必须是真正的 thead');
  // 新增授权入口：Marketing / Accounts 卡片头部各一个，复用 OAuth 自检 + 跳转逻辑
  assert.match(ui, /id="platformMarketingAddAuth" data-business-reauth="marketing"/, '营销卡片缺少新增授权按钮');
  assert.match(ui, /id="platformAccountAddAuth" data-business-reauth="account"/, '账号卡片缺少新增授权按钮');
  assert.match(ui, /marketingAddAuth\) marketingAddAuth\.textContent = t\('addAuth'\)/, '新增授权按钮要接四语言文案');
  assert.equal((ui.match(/^\s*addAuth:/gm) || []).length, 5, 'addAuth 文案必须在 zh / en / pt / es / ja 各定义一次');
  // 行内不再重复展示字段名称，值列由表头说明
  const fn = ui.match(/function marketingAccountHtml\(advertiser, meta\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 marketingAccountHtml');
  assert.match(fn[0], /<tr class="biz-account-row"/, '广告账户要按表格行渲染');
});

test('底部重复的「已接入的 TikTok 店铺」已删除，只保留 TikTok Shop 卡片内的一份台账', () => {
  // 底部区块和 TikTok Shop Open API 卡片台账同源（/tiktok/status + tiktok_ledger_meta）、同一批店，已整体删除
  assert.equal(ui.includes('platformTiktokApps'), false, '底部重复容器必须删除');
  assert.equal(/function renderTiktokShops\b/.test(ui), false, '底部旧渲染函数必须删除');
  assert.equal(/function renderTikTokBusinessTable\b/.test(ui), false, '底部广告 / 达人简表必须删除');
  assert.equal(/function tkCompactButtons\b/.test(ui), false, '只服务于底部表的紧凑按钮组必须删除');
  // 卡片里的单店台账是唯一一份
  assert.match(ui, /<div class="tk-shop-list" id="platformTiktokShopList"><\/div>/, '卡片台账容器缺失');
  const ledger = ui.match(/function renderTiktokLedger\(\)[\s\S]*?\n  \}/);
  assert.ok(ledger, '找不到 renderTiktokLedger');
  assert.match(ledger[0], /renderTiktokKpis\(\)/, '统计卡仍保留');
  assert.match(ledger[0], /renderTiktokShopList\(tkFilter\('shop', TK\.shopRows\)\)/, '台账只画一份');
  assert.doesNotMatch(ledger[0], /advertisers|accounts|renderTiktokShops|renderTikTokBusinessTable/, '不再画任何底部简表');
  // 原底部表独有的「更新于」信息迁到卡片台账的令牌到期列，删表不丢字段
  const fn = ui.match(/function renderTiktokShopList\(shops\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 renderTiktokShopList');
  assert.match(fn[0], /updatedAtLabel/, '「更新于」要迁进卡片台账');
  assert.match(fn[0], /data-tk-cipher/, 'Cipher 支持单独复制');
  assert.match(fn[0], /tkCheckText\(meta\)/, '显示连通检测结果');
});

test('导出与弹窗：文件名 TikTok授权台账-YYYY-MM-DD.csv，日志弹窗读后端台账日志表', () => {
  assert.match(ui, /TikTok授权台账-\$\{formatDay\(new Date\(\)\.toISOString\(\)\)\}\.csv/, '导出文件名');
  assert.match(ui, /'\\uFEFF', lines\.join\('\\r\\n'\)/, 'CSV 要带 BOM 与 CRLF（与 Shopee 导出一致）');
  assert.match(ui, /\/tiktok\/ledger\/logs\?kind=/, '日志弹窗要读后端日志');
  assert.match(ui, /\/tiktok\/ledger\/unbind/, '解绑要走台账接口');
  assert.match(ui, /confirm: 'UNBIND'/, '解绑要带二次确认标记');
  assert.match(ui, /\/tiktok\/ledger\/remark/, '备注要走台账接口');
  assert.match(ui, /\/tiktok\/ledger\/cipher\?shop_id=/, 'Cipher 复制要走后端（日志不记明文）');
});

test('旧底部表的 TikTok 专用样式随表一起清理（Shopee 列宽规则不受影响）', () => {
  assert.equal(css.includes('tiktok-apps-table'), false, '旧底部表样式必须清理');
  assert.equal(css.includes('apps-token-cell'), false, '旧令牌单元格样式必须清理');
  const shopeeWidths = [...css.matchAll(/\.apps-col-(?:shop|app|note|state|action)\{width:(\d+)px\}/g)];
  assert.strictEqual(shopeeWidths.length, 4, 'Shopee 五列的定宽声明仍应恰好 4 条');
});

// ---------------------------------------------------------------------------
// 2026-12-25 增量：状态口径（自动续期不误报黄）+ 自动补检 + 手动新增授权店铺
// ---------------------------------------------------------------------------

function makeShopWriterService({ fetchShops, existing } = {}) {
  const saved = [];
  const rows = new Map();
  const repository = {
    saved,
    rows,
    async load({ shopId }) {
      if (rows.has(shopId)) return rows.get(shopId);
      if (existing && existing[shopId]) return { shopId, shopCipher: existing[shopId] };
      return null;
    },
    async save(record) {
      saved.push(record);
      rows.set(record.shopId, { ...record, accessToken: 'AT' });
    },
  };
  let fetchCalls = 0;
  const service = new TikTokLedgerService({
    pool: makePool().pool,
    env: { TIKTOK_APP_KEY: 'app-key', TIKTOK_REGION_GROUP: 'ROW' },
    tokenRepository: repository,
    tokenManager: {
      async getAccessToken() { return { accessToken: 'AT' }; },
      async refresh() { return { expiresAt: new Date('2027-01-01T00:00:00Z') }; },
    },
    oauthService: {
      async fetchAuthorizedShops() {
        fetchCalls += 1;
        if (fetchShops) return fetchShops(fetchCalls);
        return [{ shopId: '7494571248313010153', shopCipher: 'CIPHER-A', region: 'MY', sellerType: 'LOCAL' }];
      },
    },
    marketingService: { appId: () => 'mkt-app' },
    accountService: {},
    appKey: 'app-key',
  });
  return { service, saved, rows, getCalls: () => fetchCalls };
}

const VALID_SHOP_INPUT = {
  shopId: '7494571248313010153',
  region: 'MY',
  sellerType: 'LOCAL',
  shopCipher: 'CIPHER-A',
  accessToken: 'AT-SECRET-123',
  refreshToken: 'RT-SECRET-456',
  expiresAt: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
  actor: '管理员甲',
  actorRole: 'SUPER_ADMIN',
};

test('新增授权店铺：先向平台校验，通过后加密落库并自动连通检测，明文不回显/不入日志', async () => {
  const { service, saved } = makeShopWriterService();
  const result = await service.addShop(VALID_SHOP_INPUT);
  assert.equal(result.ok, true);
  assert.equal(result.id, VALID_SHOP_INPUT.shopId);
  assert.equal(result.check.ok, true, '新增后自动跑一次连通检测');
  assert.equal(saved.length, 1, '只写一次令牌表');
  assert.equal(saved[0].shopCipher, 'CIPHER-A');
  assert.equal(saved[0].region, 'MY');
  assert.equal(saved[0].sellerType, 'LOCAL');
  assert.equal(saved[0].appKey, 'app-key');
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('AT-SECRET-123'), false, '响应不能回显 access_token');
  assert.equal(serialized.includes('RT-SECRET-456'), false, '响应不能回显 refresh_token');
  const logs = await service.logs({ kind: 'shop', id: VALID_SHOP_INPUT.shopId });
  const actions = logs.logs.map(item => item.action);
  assert.ok(actions.includes('新增授权店铺'), '要记「新增授权店铺」日志');
  assert.ok(actions.includes('连通检测'), '自动检测也要留日志');
  assert.equal(JSON.stringify(logs).includes('AT-SECRET-123'), false, '日志不能写明文令牌');
  assert.equal(JSON.stringify(logs).includes('RT-SECRET-456'), false, '日志不能写明文令牌');
});

test('新增授权店铺：参数与平台校验不通过时一律拒绝，不写令牌表', async () => {
  const cases = [
    [{ ...VALID_SHOP_INPUT, shopId: 'abc' }, 'TIKTOK_LEDGER_SHOP_ID_INVALID'],
    [{ ...VALID_SHOP_INPUT, region: 'US' }, 'TIKTOK_LEDGER_REGION_INVALID'],
    [{ ...VALID_SHOP_INPUT, sellerType: 'POP' }, 'TIKTOK_LEDGER_SELLER_INVALID'],
    [{ ...VALID_SHOP_INPUT, shopCipher: '' }, 'TIKTOK_LEDGER_CIPHER_INVALID'],
    [{ ...VALID_SHOP_INPUT, accessToken: '' }, 'TIKTOK_LEDGER_ACCESS_TOKEN_INVALID'],
    [{ ...VALID_SHOP_INPUT, refreshToken: '' }, 'TIKTOK_LEDGER_REFRESH_TOKEN_INVALID'],
    [{ ...VALID_SHOP_INPUT, expiresAt: new Date(Date.now() - 60000).toISOString() }, 'TIKTOK_LEDGER_EXPIRES_PAST'],
  ];
  for (const [input, code] of cases) {
    const { service, saved } = makeShopWriterService();
    await assert.rejects(() => service.addShop(input), error => {
      assert.equal(error.code, code);
      return true;
    });
    assert.equal(saved.length, 0, `${code} 不能落库`);
  }

  // 令牌失效：平台 401
  const rejected = makeShopWriterService({
    fetchShops: async () => { throw Object.assign(new Error('unauthorized'), { status: 401 }); },
  });
  await assert.rejects(() => rejected.service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_TOKEN_INVALID' && error.status === 422);
  assert.equal(rejected.saved.length, 0);

  // 令牌有效但授权列表里没这家店
  const notMine = makeShopWriterService({ fetchShops: async () => [{ shopId: '9999', shopCipher: 'CIPHER-X' }] });
  await assert.rejects(() => notMine.service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_SHOP_NOT_AUTHORIZED');
  assert.equal(notMine.saved.length, 0);

  // cipher 与平台返回不一致（串店风险）
  const wrongCipher = makeShopWriterService({
    fetchShops: async () => [{ shopId: VALID_SHOP_INPUT.shopId, shopCipher: 'CIPHER-OTHER', region: 'MY', sellerType: 'LOCAL' }],
  });
  await assert.rejects(() => wrongCipher.service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_SHOP_CIPHER_MISMATCH');
  assert.equal(wrongCipher.saved.length, 0);

  // 站点 / 卖家类型与平台返回不一致
  const wrongRegion = makeShopWriterService({
    fetchShops: async () => [{ shopId: VALID_SHOP_INPUT.shopId, shopCipher: 'CIPHER-A', region: 'TH', sellerType: 'LOCAL' }],
  });
  await assert.rejects(() => wrongRegion.service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_SHOP_REGION_MISMATCH');
  const wrongSeller = makeShopWriterService({
    fetchShops: async () => [{ shopId: VALID_SHOP_INPUT.shopId, shopCipher: 'CIPHER-A', region: 'MY', sellerType: 'CROSS_BORDER' }],
  });
  await assert.rejects(() => wrongSeller.service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_SHOP_SELLER_MISMATCH');
});

test('新增授权店铺：已在台账里的店铺返回 409，不覆盖原凭据', async () => {
  const { service, saved } = makeShopWriterService({ existing: { [VALID_SHOP_INPUT.shopId]: 'CIPHER-OLD' } });
  await assert.rejects(() => service.addShop(VALID_SHOP_INPUT), error => error.code === 'TIKTOK_LEDGER_SHOP_EXISTS' && error.status === 409);
  assert.equal(saved.length, 0);
});

test('店铺连通检测：本地 cipher 与平台返回不一致时标出串店风险', async () => {
  const pool = makePool().pool;
  const service = new TikTokLedgerService({
    pool,
    env: { TIKTOK_APP_KEY: 'app-key', TIKTOK_REGION_GROUP: 'ROW' },
    tokenRepository: { async load() { return { shopId: '1001', shopCipher: 'CIPHER-LOCAL' }; } },
    tokenManager: { async getAccessToken() { return { accessToken: 'AT' }; } },
    oauthService: { async fetchAuthorizedShops() { return [{ shopId: '1001', shopCipher: 'CIPHER-PLATFORM' }]; } },
    appKey: 'app-key',
  });
  const result = await service.check({ kind: 'shop', id: '1001' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'SHOP_CIPHER_MISMATCH');
});

test('状态口径：能自动续期的令牌 ≤30 天不误报「即将到期预警」；只有不能续期才黄/红', () => {
  const fn = ui.match(/function tkStatusOf\(kind, item, meta\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 tkStatusOf');
  assert.match(fn[0], /autoRenew/, '状态判定要带 autoRenew');
  assert.match(fn[0], /expires - now <= 30 \* 24 \* 3600 \* 1000 && !autoRenew/, '到期预警必须排除可自动续期的令牌');
  assert.match(fn[0], /refreshError/, '刷新错误单独归类');
  assert.match(fn[0], /label: '刷新失败'/, '非撤销类刷新失败标橙色「刷新失败」');
  assert.match(ui, /function tkStatusChip\(status\)/, '徽标要能附带自动续期标记');
  assert.match(ui, /tk-renew/, '自动续期标记样式类');
  assert.match(css, /\.tk-renew\{/, '缺少 .tk-renew 样式');
});

test('自动补检：打开页签串行检测未检测或超过 6 小时的凭证，失败不循环重试', () => {
  assert.match(ui, /TK_CHECK_STALE_MS = 6 \* 3600 \* 1000/, '补检阈值 6 小时');
  assert.match(ui, /function scheduleTikTokAutoCheck\(\)/, '缺少自动补检调度');
  const load = ui.match(/async function loadTiktok\(\)[\s\S]*?\n  \}/);
  assert.ok(load && load[0].includes('scheduleTikTokAutoCheck()'), 'loadTiktok 结束后要触发自动补检');
  const runner = ui.match(/async function runTikTokAutoCheck\(\)[\s\S]*?\n  \}/);
  assert.ok(runner, '找不到 runTikTokAutoCheck');
  assert.match(runner[0], /TK\.autoTried\[/, '同一次会话失败过的不要反复重试');
  assert.match(runner[0], /\/tiktok\/ledger\/check/, '自动补检走连通检测接口');
  assert.match(runner[0], /renderTiktokLedger\(\)/, '补检后要重画台账状态');
  // 旧版检测失败只落了 Node 原始报错 fetch failed：要视为过期重跑，才能把可读原因写回台账
  const stale = ui.match(/function tkStaleTargets\(\)[\s\S]*?\n  \}/);
  assert.ok(stale, '找不到 tkStaleTargets');
  assert.match(stale[0], /legacyRawError/, '旧版原始报错要单独识别为过期');
  assert.match(stale[0], /fetch failed/, '识别 fetch failed 这类无信息量的原始报错');
});

test('新增授权店铺：路由仅超管 + 前端仅管理员可见的弹窗录入', () => {
  const route = router.match(/router\.post\('\/tiktok\/ledger\/shop'[\s\S]*?\n  \}\);/);
  assert.ok(route, '缺少 POST /tiktok/ledger/shop 路由');
  assert.match(route[0], /requireSuperAdminForLedger/, '新增授权店铺仅超管');
  assert.match(route[0], /service\.addShop\(/, '路由要调 addShop');
  assert.match(ui, /\/tiktok\/ledger\/shop/, '前端要提交到新增接口');
  assert.match(ui, /function tkOpenAddShop\(\)/, '缺少新增弹窗');
  assert.match(ui, /新增授权店铺/, '缺少新增授权店铺入口文案');
  const open = ui.match(/function tkOpenAddShop\(\)[\s\S]*?\n  \}/);
  assert.match(open[0], /isTikTokAdmin\(\)/, '非管理员不能打开新增弹窗');
  for (const field of ['tkAddShopId', 'tkAddRegion', 'tkAddSellerType', 'tkAddCipher', 'tkAddAccessToken', 'tkAddRefreshToken', 'tkAddExpires']) {
    assert.ok(ui.includes(field), `新增弹窗缺少字段 ${field}`);
  }
  assert.match(ui, /isTikTokAdmin\(\)\s*\?\s*'<button[^']*data-tk-add-shop/, '店铺台账头部的「新增授权店铺」按钮仅管理员可见');
  assert.match(ui, /addBtn\.classList\.toggle\('hidden', !isTikTokAdmin\(\)\)/, '顶部工具栏按钮按管理员显隐');
});

test('页面空白收敛：台账按内容自适应列宽、按钮紧凑两行、可横向滑动', () => {
  // 店铺台账：不再 table-layout:fixed 把列撑成大片空白；按内容排 + 最小宽度触发横向滚动
  assert.match(css, /\.tk-shop-ledger\{min-width:\d+px;table-layout:auto\}/, '店铺台账按内容自适应列宽');
  assert.equal(css.includes('.tk-shop-ledger th:nth-child(1)'), false, '不再写死每列固定宽度');
  assert.match(css, /\.tk-shop-ledger th,\.tk-shop-ledger td\{[^}]*white-space:nowrap/, '店铺台账默认单行');
  assert.match(css, /\.tk-shop-ledger td\.tk-col-action\{width:\d+px;min-width:\d+px/, '台账操作列定宽');
  assert.match(css, /\.biz-col-actions \.tk-ledger-actions,\n\.tk-shop-ledger \.tk-ledger-actions\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/, '台账/业务线操作按钮 3 列网格整齐两行');
  // 横向滚动：可见滚动条 + 可聚焦 + 提示文案 + 首列吸附
  assert.match(css, /\.tk-ledger-wrap\{[^}]*overflow-x:auto/, '店铺台账容器要能横向滚动');
  assert.match(css, /\.tk-ledger-wrap::-webkit-scrollbar\{height:9px\}/, '滚动条要可见');
  assert.match(css, /\.tk-shop-ledger th:first-child,\.tk-shop-ledger td:first-child\{[^}]*position:sticky/, '首列店铺吸附');
  const shopList = ui.match(/function renderTiktokShopList\(shops\)[\s\S]*?\n  \}/);
  assert.ok(shopList, '找不到 renderTiktokShopList');
  assert.match(shopList[0], /class="tk-ledger-wrap" tabindex="0" role="region"/, '滚动容器可聚焦');
  assert.match(shopList[0], /t\('tableScrollHint'\)/, '台账上方提示可左右滑动');
  // 店铺列把 Cipher 与卖家类型合并一行，不再堆三行把行高撑高
  assert.ok(
    shopList[0].includes("Cipher：${cipherCell}${sellerLine ? ` · ${esc(sellerLine)}` : ''}"),
    'Cipher 与卖家类型同行',
  );
  // 业务线：操作列定宽，按钮 3 列网格整齐两行（每枚 20px 高），行高只比单行文字高一点
  assert.match(css, /\.biz-col-actions\{width:\d+px;min-width:\d+px\}/, '业务线操作列限宽');
  assert.match(css, /\.biz-col-actions \.tk-mini-btn,\n\.tk-shop-ledger \.tk-mini-btn\{width:100%;height:\d+px;padding:0 \d+px;font-size:10px;text-align:center\}/, '表内按钮等宽铺满 3 列网格、20px 高、10px 字号');
  assert.match(css, /\.biz-table td\.biz-col-actions\{white-space:nowrap/, '操作列不换行');
  // 表内状态徽标收成小胶囊（27px 大胶囊会让每行凭空高 9px）
  assert.match(css, /\.biz-table \.platform-state,\n\.tk-shop-ledger \.platform-state\{padding:1px 6px;font-size:10\.5px/, '表内状态徽标用小号胶囊');
  // 账号首列：名称 + 状态徽标同行（名称超长省略，完整名在 title），ID 第二行 → 固定两行高
  assert.match(css, /\.biz-account-line\{display:flex;align-items:center;gap:\d+px;min-width:0\}/, '账号名称与状态徽标同一行');
  assert.match(css, /\.biz-account-line \.biz-account-name\{[^}]*text-overflow:ellipsis/, '账号名过长时省略不折行');
  assert.match(css, /\.biz-table\.is-account th\.biz-col-account,\n\.biz-table\.is-account td\.biz-col-account\{width:\d+px;min-width:\d+px/, '账号表格首列加宽到能放下 35 位 openId + 复制按钮，不再折成 3 行');
  // 单元格垂直居中 + 紧凑内边距，行高不被单行文字以外的东西撑高
  assert.match(css, /\.biz-table td\{padding:6px 8px;vertical-align:middle/, '业务线单元格垂直居中、内边距收紧');
  // 账号行内不再重复一遍权限缺口红字（卡片底部橙色告警已说一次，带「重新授权」）
  const accFn = ui.match(/function accountAccountHtml\(account, meta\)[\s\S]*?\n  \}/);
  assert.ok(accFn, '找不到 accountAccountHtml');
  assert.match(accFn[0], /class="biz-account-line"/, '账号行使用名称+状态同行结构');
  assert.match(accFn[0], /<span class="biz-account-status">\$\{tkStatusChip\(status\)\}<\/span>/, '账号行状态徽标跟在名称后面');
  assert.equal(accFn[0].includes('tkScopeGapText(missing)'), false, '权限缺口文案不在行内重复');
  // 已连接后底部重复的「重新授权」整行收起（按钮仍在 DOM 里，头部「新增授权」的点击转发照常工作）
  const render = ui.match(/function renderBusinessStatus\([\s\S]*?\n  \}/);
  assert.ok(render, '找不到 renderBusinessStatus');
  assert.match(render[0], /actions\.classList\.toggle\('hidden', connected\)/, '已连接时收起底部重复按钮');
});

test('页面宽度固定：卡片网格轨道可收缩，表格过宽只在表格容器内左右滑动', () => {
  // 关键：grid-template-columns:1fr 的自动最小轨道会被表格 min-width 撑宽，必须用 minmax(0,1fr)
  assert.match(css, /\.connect-grid\{display:grid;gap:18px;grid-template-columns:minmax\(0,1fr\)\}/, 'connect-grid 轨道允许收缩到 0，不再被表格内容撑宽');
  assert.match(css, /\.platform-card\{[^}]*min-width:0;max-width:100%\}/, '平台卡片不超出容器宽度');
  assert.match(css, /\.platform-modal \.connect-grid\{grid-template-columns:minmax\(0,1fr\);min-width:0;max-width:100%\}/, '内嵌平台接入页网格轨道锁定在容器内');
  assert.match(css, /\.platform-modal \.platform-card > \*\{min-width:0;max-width:100%\}/, '卡片内直接子项不得撑宽卡片');
  assert.match(css, /\.platform-modal \.biz-table-wrap,\n\.platform-modal \.tk-ledger-wrap\{max-width:100%;overflow-x:auto\}/, '业务线/店铺台账在各自容器内横向滚动');
});

test('台账表头：新增授权店铺按钮靠右，表头内容居中', () => {
  const appJs = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  // 新增授权按钮带独立类名，通过 margin-left:auto 推到列表头最右侧
  assert.match(ui, /class="tk-mini-btn is-primary tk-list-add" data-tk-add-shop="1"/, '新增授权店铺按钮需带 tk-list-add 类');
  assert.match(css, /\.tk-list-head \.tk-list-add\{margin-left:auto\}/, '新增授权店铺按钮靠右对齐');
  assert.match(css, /\.tk-list-head\{display:flex;align-items:center;flex-wrap:wrap/, '列表头垂直居中排布');
  // 表头居中（覆盖全局 table thead th 的 text-align:left!important）
  assert.match(css, /\.platform-modal \.tk-ledger-table thead th,\n\.platform-modal \.biz-table thead th\{text-align:center !important\}/, '店铺台账与业务线表头内容居中');
  assert.equal(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v22'), false, '已改前端脚本，不能再引用 v22');
  assert.ok(appJs.includes('platform-connections-ui-v1.js?v=20261225-platform-connections-v23'), '改前端脚本后必须 bump 到 v23');
});

test('台账表体：除首列外单元格内容与表头同轴居中', () => {
  // 覆盖全局 table tbody td{text-align:left!important}，把数据列拉到表头中线
  assert.match(css, /\.platform-modal \.tk-shop-ledger td:not\(:first-child\),\n\.platform-modal \.biz-table td:not\(\.biz-col-account\)\{text-align:center !important\}/, '店铺台账与业务线表体数据列水平居中');
  // 首列（店铺 / 账号两行标识）保持左对齐
  const firstColCentered = /\.platform-modal \.tk-shop-ledger td:first-child[^{]*\{[^}]*text-align:center/.test(css);
  assert.equal(firstColCentered, false, '首列店铺/账号标识仍左对齐');
  assert.match(css, /\.platform-modal \.tk-shop-ledger td\{vertical-align:middle\}/, '店铺台账单元格垂直居中');
  assert.match(css, /\.platform-modal \.biz-table td\.biz-col-scopes \.biz-scopes\{justify-content:center\}/, '授权范围标签整组水平居中');
});
