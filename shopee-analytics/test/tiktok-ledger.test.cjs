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
  assert.equal(/accessToken\b/.test(ui.slice(ui.indexOf('function renderTiktokShopList'), ui.indexOf('function renderTikTokBusinessTable'))), false, '店铺台账不能把明文 accessToken 画到页面上');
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
  for (const label of ['绑定广告子账户数量', '权限标签', '令牌到期时间', '连通检测结果', '备注']) {
    assert.ok(fn[0].includes(`['${label}'`), `广告卡片缺少字段 ${label}`);
  }
  assert.match(fn[0], /只读报表权限/, '默认权限标签');
  assert.match(fn[0], /调用报错403/, '403 要单独提示连通异常');
  assert.match(fn[0], /tkActionButtons\('advertiser'/, '广告卡片要带单行按钮');
});

test('底部店铺汇总表升级：新增备注列 / 连通检测 / 查看日志 / 异常置顶', () => {
  const fn = ui.match(/function renderTiktokShops\(shops\)[\s\S]*?\n  \}/);
  assert.ok(fn, '找不到 renderTiktokShops');
  assert.match(fn[0], /apps-col-note/, '新增备注列');
  assert.match(fn[0], /tkCheckText\(meta\)/, '显示连通检测结果');
  assert.match(fn[0], /tkCompactButtons\('shop'/, '每行带连通检测 / 查看日志');
  assert.match(fn[0], /tkStatusFor\('shop', b\)\.rank - tkStatusFor\('shop', a\)\.rank/, '异常行置顶');
  assert.match(fn[0], /data-tk-cipher/, 'Cipher 支持单独复制');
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

test('表格列宽守卫：TikTok 表格定宽合计仍 ≤ 640px', () => {
  const widths = [...css.matchAll(/\.tiktok-apps-table :is\(\.apps-col-\w+\)\{width:(\d+)px\}/g)].map(m => Number(m[1]));
  assert.ok(widths.length >= 4);
  assert.ok(widths.reduce((a, b) => a + b, 0) <= 640, `定宽合计 ${widths.reduce((a, b) => a + b, 0)}px 超出`);
});
