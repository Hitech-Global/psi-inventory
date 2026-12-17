'use strict';

/**
 * TikTok 周期同步接入调度器的测试。
 *
 * ★ 锁住的约束（数据真实性铁律 + 生产安全）
 *   1. 默认关闭：没有显式 YES 就一个任务都不跑，行为与改动前一致；
 *   2. 只在 daily 窗口触发，hourly 不碰；
 *   3. 只有 PRODUCTION 部署模式才允许，其它模式一律跳过；
 *   4. Marketing 报表必须有合法的「广告主 → (shopId, shopCipher)」映射；
 *      缺映射时显式产出「未同步 · ...」告警，绝不臆造 shopId；
 *   5. 映射条目缺 shopCipher / storeIds[0] 时必须拒绝（runner 会拿 advertiserId
 *      冒充 shopId，属于伪造口径）；
 *   6. 人工映射标注来源，不冒充 API 抓取结果；
 *   7. 调度器对 TikTok 做双层失败隔离，不影响 Shopee 主同步成败标记。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  ADVERTISER_STORE_MAP_KEY,
  MAPPING_SOURCE,
  SCHEDULED_SYNC_ENABLE_KEY,
  parseAdvertiserStoreMap,
  planTiktokScheduledSync,
} = require('../src/tiktok-scheduled-sync');

const scheduler = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-scheduler.cjs'), 'utf8');
const shopScript = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-tiktok.cjs'), 'utf8');
const marketingScript = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sync-tiktok-marketing.cjs'), 'utf8');
const tokenScript = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'refresh-tiktok-marketing-tokens.cjs'), 'utf8');
const envExample = fs.readFileSync(path.join(__dirname, '..', 'deploy', 'desktop', 'runtime.env.example'), 'utf8');

const validMap = JSON.stringify({
  adv1: { storeIds: ['shop-1'], shopCipher: 'CIPHER-1', regionGroup: 'ROW' },
});

// ---- 1. 默认关闭 -----------------------------------------------------------

const off = planTiktokScheduledSync({}, { mode: 'daily' });
assert.strictEqual(off.enabled, false, '默认必须关闭');
assert.deepStrictEqual(off.jobs, [], '默认不能产生任何任务');
assert.ok(off.skips.some(s => s.reason.includes(SCHEDULED_SYNC_ENABLE_KEY)), '跳过原因要点名开关');

// 未设置 / 空值 / 非 YES 的值，一律不开启。
for (const value of ['NO', 'no', '', '  ', undefined]) {
  const env = { SHOPEE_ANALYTICS_DEPLOYMENT_MODE: 'PRODUCTION' };
  if (value !== undefined) env[SCHEDULED_SYNC_ENABLE_KEY] = value;
  assert.deepStrictEqual(
    planTiktokScheduledSync(env, { mode: 'daily' }).jobs,
    [],
    `只有 YES 才开启，${JSON.stringify(value)} 不应开启`,
  );
}
// 显式 YES 开启；首尾空格由 .trim() 容错，避免 env 里多打一个空格就静默失效。
for (const value of ['YES', ' YES ']) {
  const jobs = planTiktokScheduledSync(
    { SHOPEE_ANALYTICS_DEPLOYMENT_MODE: 'PRODUCTION', [SCHEDULED_SYNC_ENABLE_KEY]: value },
    { mode: 'daily' },
  ).jobs;
  assert.ok(jobs.length > 0, `${JSON.stringify(value)} 应开启周期同步`);
}

// ---- 2. 只在 daily 触发 ----------------------------------------------------

const hourly = planTiktokScheduledSync(
  { [SCHEDULED_SYNC_ENABLE_KEY]: 'YES' },
  { mode: 'hourly' },
);
assert.deepStrictEqual(hourly.jobs, [], 'hourly 增量不跑 TikTok');
assert.ok(hourly.skips.some(s => s.reason.includes('daily')), '跳过原因要说明只在 daily');

// ---- 3. 部署模式闸门 -------------------------------------------------------

for (const mode of ['OFFLINE_BASELINE', 'PILOT_GMV_MAX']) {
  const gated = planTiktokScheduledSync(
    { [SCHEDULED_SYNC_ENABLE_KEY]: 'YES', SHOPEE_ANALYTICS_DEPLOYMENT_MODE: mode },
    { mode: 'daily' },
  );
  assert.deepStrictEqual(gated.jobs, [], `${mode} 不能跑 TikTok 周期同步`);
  assert.ok(gated.skips.some(s => s.reason.includes(mode)), `${mode} 跳过原因要点名模式`);
}

// ---- 4. 开启后：缺映射 → 报表显式跳过，其它两项照常 ----------------------

const enabledNoMap = planTiktokScheduledSync(
  { [SCHEDULED_SYNC_ENABLE_KEY]: 'YES', SHOPEE_ANALYTICS_DEPLOYMENT_MODE: 'PRODUCTION' },
  { mode: 'daily' },
);
assert.strictEqual(enabledNoMap.enabled, true);
assert.deepStrictEqual(
  enabledNoMap.jobs.map(j => j.name),
  ['shop-data', 'marketing-token-refresh', 'account-token-refresh'],
  '缺映射时仍跑 Shop 数据与两类 token 刷新，但不跑报表',
);
const reportSkip = enabledNoMap.skips.find(s => s.name === 'marketing-reports');
assert.ok(reportSkip, '报表必须有显式跳过项');
assert.match(reportSkip.reason, /未同步/, '跳过原因必须是显式的「未同步」缺口');
assert.match(reportSkip.reason, /advertiserId|映射|advertiser_id/, '跳过原因要说明缺什么');
assert.deepStrictEqual(enabledNoMap.advertiserStoreMap, {}, '缺映射时不能造出任何映射');

// ---- 5. 映射校验：缺 shopCipher / storeIds[0] 一律拒绝 --------------------

const badMaps = [
  { label: '缺 shopCipher', raw: JSON.stringify({ adv1: { storeIds: ['shop-1'] } }) },
  { label: 'shopCipher 空', raw: JSON.stringify({ adv1: { storeIds: ['shop-1'], shopCipher: '' } }) },
  { label: '缺 storeIds', raw: JSON.stringify({ adv1: { shopCipher: 'C' } }) },
  { label: 'storeIds 空数组', raw: JSON.stringify({ adv1: { storeIds: [], shopCipher: 'C' } }) },
  { label: 'storeIds[0] 为空', raw: JSON.stringify({ adv1: { storeIds: ['  '], shopCipher: 'C' } }) },
  { label: 'entry 不是对象', raw: JSON.stringify({ adv1: 'oops' }) },
  { label: '非法 regionGroup', raw: JSON.stringify({ adv1: { storeIds: ['s'], shopCipher: 'C', regionGroup: 'EU' } }) },
];
for (const { label, raw } of badMaps) {
  const parsed = parseAdvertiserStoreMap(raw);
  assert.deepStrictEqual(parsed.map, {}, `${label}: 不能留下任何可用映射`);
  assert.ok(parsed.warnings.length > 0, `${label}: 必须产出 warning`);
  assert.ok(
    parsed.warnings.some(w => /advertiserId|shopId|shopCipher|storeIds|regionGroup|object/.test(w.reason)),
    `${label}: warning 要说明拒绝原因`,
  );
  const planned = planTiktokScheduledSync(
    { [SCHEDULED_SYNC_ENABLE_KEY]: 'YES', SHOPEE_ANALYTICS_DEPLOYMENT_MODE: 'PRODUCTION', [ADVERTISER_STORE_MAP_KEY]: raw },
    { mode: 'daily' },
  );
  assert.ok(
    !planned.jobs.some(j => j.name === 'marketing-reports'),
    `${label}: 不能触发报表同步`,
  );
}

// 非法 JSON / 顶层非对象 → 显式 error，不臆造映射
assert.ok(parseAdvertiserStoreMap('{not json').error, '非法 JSON 要报错');
assert.ok(parseAdvertiserStoreMap('[1,2]').error, '数组顶层要报错');
assert.strictEqual(parseAdvertiserStoreMap('').configured, false, '空配置应标记为未配置');

// 合法映射 → 允许报表同步
const validParsed = parseAdvertiserStoreMap(validMap);
assert.deepStrictEqual(validParsed.map, {
  adv1: { storeIds: ['shop-1'], shopCipher: 'CIPHER-1', regionGroup: 'ROW' },
});
assert.deepStrictEqual(validParsed.warnings, []);
const withMap = planTiktokScheduledSync(
  {
    [SCHEDULED_SYNC_ENABLE_KEY]: 'YES',
    SHOPEE_ANALYTICS_DEPLOYMENT_MODE: 'PRODUCTION',
    [ADVERTISER_STORE_MAP_KEY]: validMap,
  },
  { mode: 'daily' },
);
assert.deepStrictEqual(
  withMap.jobs.map(j => j.name),
  ['shop-data', 'marketing-token-refresh', 'account-token-refresh', 'marketing-reports'],
);
assert.deepStrictEqual(withMap.advertiserStoreMap, validParsed.map);

// ---- 6. 人工映射必须标注来源 -----------------------------------------------

assert.match(MAPPING_SOURCE, /manual|not an API result/i, '来源标注要点明人工配置、非 API 结果');
assert.match(marketingScript, /MAPPING_SOURCE|mappingSource/, '报表脚本日志要带来源标注');
assert.match(scheduler, /tiktok-scheduled-mapping-source/, '调度器要输出映射来源事件');

// ---- 7. 脚本自身的防伪造约束 -----------------------------------------------

// Shop 数据脚本必须保留显式开关 + 上线操作闸门 + 只读端点。
assert.match(shopScript, /TIKTOK_ANALYTICS_ENABLE_SYNC/, 'Shop 同步要保留显式开关');
assert.match(shopScript, /assertOnlineOperationAllowed/, 'Shop 同步要尊重部署模式');
assert.match(shopScript, /tiktok-sync-skipped/, '无授权店铺时要显式跳过');

// 报表脚本绝不能拿 advertiserId 当 shopId，且必须显式控制范围、标注缺口。
assert.match(marketingScript, /syncAdvertiser/, '报表脚本应显式逐个同步，不用 syncAll 遍历全部广告主');
assert.doesNotMatch(marketingScript, /runner\.syncAll/, '不能用 syncAll（会对无映射广告主传空 cipher 并误报失败）');
assert.match(marketingScript, /未同步/, '报表脚本要输出显式缺口');
assert.match(marketingScript, /parseAdvertiserStoreMap/, '报表脚本要用同一套严格映射校验');
assert.match(marketingScript, /resolveSyncWindow/, '报表窗口要与 Shop 侧一致');
assert.match(marketingScript, /MAPPING_SOURCE/, '报表脚本要标注人工映射来源');

// token 刷新脚本只换凭据，不写业务数据。
assert.match(tokenScript, /refreshExpiring/, 'token 刷新要调用 refreshExpiring');
assert.match(tokenScript, /未同步/, '没授权时要显式跳过');
assert.match(tokenScript, /assertOnlineOperationAllowed/, 'token 刷新要尊重部署模式');

// ---- 8. 调度器的失败隔离与 daily 限定 --------------------------------------

assert.match(scheduler, /planTiktokScheduledSync/, '调度器要引用统一计划层');
assert.match(scheduler, /job\.mode === 'daily'[\s\S]{0,400}runTiktokScheduledJobs/, 'TikTok 只在 daily 触发');
assert.match(scheduler, /tiktok-scheduled-plan-failure/, '计划层异常要被兜住，不影响主同步');
assert.match(scheduler, /tiktok-scheduled-failure/, '子任务失败要独立记录');
assert.match(scheduler, /TIKTOK_ANALYTICS_ENABLE_SYNC: 'YES'/, '要给 Shop 同步脚本透传显式开关');
// 调用位置必须在 sync-success 之后，且不在 catch 里。
const successIdx = scheduler.indexOf("event: 'sync-success'");
const tiktokIdx = scheduler.indexOf('await runTiktokScheduledJobs');
assert.ok(successIdx > 0 && tiktokIdx > successIdx, 'TikTok 调用必须排在 sync-success 之后');

// ---- 9. env 示例要写清默认关闭与映射来源 -----------------------------------

assert.match(envExample, new RegExp(`${SCHEDULED_SYNC_ENABLE_KEY}=NO`), '示例里开关默认必须为 NO');
assert.match(envExample, new RegExp(ADVERTISER_STORE_MAP_KEY), '示例里要有映射变量');
assert.match(envExample, /绝不拿 advertiser_id 冒充 shop_id|绝不拿 advertiserId/, '示例要写明禁止伪造口径');

console.log('tiktok scheduled sync tests: ok');
