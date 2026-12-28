'use strict';

/**
 * 日语（ja）翻译契约：
 * - LANG_JA 词典可加载，动态文案补充模式 PATTERNS_EXTRA.ja 生效
 * - 关键历史错译（店铺→費用、订单→メッセージ 等）不再出现
 * - 独立模块（平台接入 / 指标标签 / 登录 / 偏好）都带 ja 且不残留简体中文
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

// 只出现在简体中文里的常用字（日文汉字不使用这些写法）
const SIMP = /[们这说时对发从还让种样过么车东买专职产单货营销贝规库编删页导设显隐确认关开总统计图据细筛选项顺须预录连动态欢应该无虽创办]/;

function makeEl() {
  return {
    nodeType: 1, lang: '', textContent: '', dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    appendChild() {}, querySelectorAll() { return []; },
  };
}

function loadI18n() {
  const document = {
    nodeType: 9, title: '', readyState: 'loading',
    documentElement: makeEl(), body: makeEl(), head: { appendChild() {} },
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement: makeEl, createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: { getItem(k) { return storage.has(k) ? storage.get(k) : null; }, setItem(k, v) { storage.set(k, String(v)); } },
    navigator: { language: 'zh-CN' },
    MutationObserver: function () { this.observe = () => {}; },
    CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
    setTimeout, console, location: { search: '', href: '' },
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = () => {};
  vm.runInNewContext(read('web/i18n-langs-v1.js'), sandbox, { filename: 'i18n-langs-v1.js' });
  vm.runInNewContext(read('web/i18n-pt-es-v1.js'), sandbox, { filename: 'i18n-pt-es-v1.js' });
  vm.runInNewContext(read('web/i18n-v1.js'), sandbox, { filename: 'i18n-v1.js' });
  return { api: sandbox.window.ShopeeI18n, langs: sandbox.window.ShopeeI18nLangs };
}

const { api, langs } = loadI18n();

// 1. 词典与动态模式
assert.ok(langs.DICTS.ja && langs.DICTS.ja.size > 4400, 'ja 词典规模异常');
const extra = langs.PATTERNS_EXTRA && langs.PATTERNS_EXTRA.ja;
assert.ok(Array.isArray(extra) && extra.length > 70, '缺少 PATTERNS_EXTRA.ja');
for (const pair of extra) {
  assert.ok(Array.isArray(pair) && Object.prototype.toString.call(pair[0]) === '[object RegExp]' && typeof pair[1] === 'string', 'PATTERNS_EXTRA.ja 每项必须是 [RegExp, string]');
}

// 2. 历史错译修复
assert.strictEqual(api.translate('店铺 TEST', 'ja'), '店舗 TEST');
assert.strictEqual(api.translate('订单 3', 'ja'), '注文 3');
assert.strictEqual(api.translate('切换：店铺 × 数据域', 'ja'), '切替: 店舗 × データドメイン');
assert.strictEqual(api.translate('平台接入 · 使用说明', 'ja'), 'プラットフォーム接続 · 使用説明');
assert.strictEqual(api.translate('处罚（2）', 'ja'), 'ペナルティ（2）');
assert.strictEqual(api.translate('备货 3 天', 'ja'), '入荷準備 3 日');
assert.ok(!api.translate('读取店铺失败：timeout', 'ja').includes('ストレージ'), '读取店铺失败 不应译成存储');
assert.ok(!api.translate('Direct ROAS 1.2，低于商品保本 ROAS 2.0。', 'ja').includes('Direct ROAS 1.2、損益分岐 ROAS 2.0'), '商品保本语义要保留');

// 2b. 日文 → 中文反向还原：字符节点被业务模块重建后，切回中文也不能残留日文。
const zhIntro = '国家 × 品牌 × 店铺统一管理；先看经营，再下钻广告组与 SKU。';
const jaIntro = api.translate(zhIntro, 'ja');
assert.notStrictEqual(jaIntro, zhIntro, '测试句必须真的被译成日文');
assert.strictEqual(api.translate(jaIntro, 'zh'), zhIntro, '日文界面文案必须能反查回中文');
assert.strictEqual(api.translate(api.translate('订单总数', 'ja'), 'zh'), '订单总数', 'KPI 标签必须能反查回中文');

// 3. 补齐的静态文案
const samples = [
  '当前筛选下的商品数；点击卡片清除快捷筛选',
  '已按成功落库的数据刷新；失败步骤可再次点「读取数据」重试。',
  '店铺 ShopID 应为 5~25 位数字',
  '若授权页打不开或提示「连接已重置」，可复制链接到能访问 TikTok 的浏览器打开：',
  '达人账号昵称、头像与主页基础信息；缺失时账号卡片无法显示档案',
  'Shopee 店铺评分低于 4.50 影响搜索权重与活动报名资格。',
];
for (const s of samples) {
  const t = api.translate(s, 'ja');
  assert.notStrictEqual(t, s, `未翻译: ${s}`);
  assert.ok(!SIMP.test(t), `译文残留简体字: ${s} => ${t}`);
}

// 4. 平台接入模块 TEXT.ja 键齐全、无简体残留（含函数型词条）
const pc = read('web/platform-connections-ui-v1.js');
const start = pc.indexOf('const TEXT = {');
let i = pc.indexOf('{', start), depth = 0, end = -1;
for (let j = i; j < pc.length; j += 1) {
  if (pc[j] === '{') depth += 1;
  else if (pc[j] === '}') { depth -= 1; if (depth === 0) { end = j + 1; break; } }
}
assert.ok(start >= 0 && end > start, '未找到 TEXT 定义');
const TEXT = eval('(' + pc.slice(start, end).replace('const TEXT =', '') + ')');
const zhKeys = Object.keys(TEXT.zh);
assert.ok(zhKeys.length > 150, 'TEXT.zh 键数异常');
for (const key of zhKeys) {
  assert.ok(TEXT.ja[key] !== undefined, `TEXT.ja 缺少 ${key}`);
  assert.strictEqual(typeof TEXT.ja[key], typeof TEXT.zh[key], `TEXT.ja.${key} 类型不一致`);
  if (typeof TEXT.ja[key] === 'string') assert.ok(!SIMP.test(TEXT.ja[key]), `TEXT.ja.${key} 残留中文: ${TEXT.ja[key].slice(0, 40)}`);
}
assert.ok(pc.includes("if (lang.startsWith('ja')) return 'ja';"), 'platform locale 要识别 ja');

// 5. 其它独立模块都带 ja
assert.ok(pc.includes('ja: {'), 'platform 缺少 ja 词典');
const ml = read('web/shopee-metric-labels.js');
assert.ok(ml.includes('ja: {') && ml.includes("if (lang.startsWith('ja')) return 'ja';"), '指标标签模块缺少 ja');
const auth = read('web/auth-ui-v1.js');
assert.ok(auth.includes('ja: {') && auth.includes("if (l.startsWith('ja')) return 'ja';"), '登录模块缺少 ja');
const prefs = read('web/workspace-preferences-ui-v1.js');
assert.ok(prefs.includes('ja: { expand:') && prefs.includes("'ja'"), '侧栏偏好缺少 ja');
const card = read('web/product-card-ui-v2.js');
assert.ok(card.includes("locale === 'ja'"), '商品卡广告搜索框缺少 ja');

// 6. 第二轮补齐：平台接入状态/选项、健康口径、商品分页与活动、TikTok 指标说明
const exactJa = [
  ['刷新全部状态', 'すべてのステータスを更新'],
  ['全部已连通', 'すべて接続済み'],
  ['按国家站点分组视图', '国・サイト別グループビュー'],
  ['列显示', '列表示'],
  ['净额口径（结算账单）', '純額基準（決済明細）'],
  ['默认规格', 'デフォルト規格'],
  ['✓ 基础档案', '✓ 基本情報'],
  ['✕ 粉丝数据', '✕ フォロワーデータ'],
  ['🇮🇩 印度尼西亚 (ID)', '🇮🇩 インドネシア (ID)'],
  ['🇲🇾 MY 马来西亚', '🇲🇾 MY マレーシア'],
  ['API 同步数据截止', 'API 同期データの締め日'],
  ['以下数据源尚未就绪：', '以下のデータソースはまだ準備されていません：'],
  ['参考信息: 能力分组 / 应用目录 / 回调域名', '参考情報: 機能グループ / アプリディレクトリ / コールバックドメイン'],
  ['本次会话的后台任务记录: 任务 ID、进度、返回状态与耗时. 抓取执行明细由 /data/sync-jobs 提供.', 'このセッションのバックグラウンドタスク記録: タスク ID、進捗、返却ステータス、所要時間. 取得実行明細は /data/sync-jobs で提供されます.'],
  ['异常置顶（红 > 橙 > 黄 > 绿）', '異常を最上部に表示（赤 > 橙 > 黄 > 緑）'],
  ['切换：数据域 × 店铺', '切替: データドメイン × 店舗'],
  ['以下数据源尚未就绪:', '以下のデータソースはまだ準備されていません：'],
  // 术语标准化：产品管理→商品管理、广告 Campaign→キャンペーン、Seller Centre→セラーセンター
  ['产品管理', '商品管理'],
  ['商品明细', '商品詳細'],
  ['商品管理', '商品管理'],
  ['广告 Campaign', '広告キャンペーン'],
  ['Campaign 明细', 'キャンペーン明細'],
  ['Campaign 号', 'キャンペーン番号'],
  ['全店推 Campaign', '全店舗推しキャンペーン'],
  ['选择卖家中心导出的广告报告（XLSX / CSV）', 'セラーセンターからエクスポートした広告レポート（XLSX／CSV）を選択'],
];
for (const [zh, ja] of exactJa) assert.strictEqual(api.translate(zh, 'ja'), ja, `静态词条: ${zh}`);

const dynamicJa = [
  ['显示 10 / 10 家店铺 · 告警分级：P0 阻断 / P1 待办 / P2 异常', '10 / 10 店舗を表示 · アラート等級: P0 遮断 / P1 対応待ち / P2 異常'],
  ['6/7 件已连通，缺失：Shopee Brand Portal', '6/7 件接続済み、不足: Shopee Brand Portal'],
  ['全部 10 店 · 金额按系统汇率折算为人民币（CNY）后汇总', '全 10 店 · 金額はシステム為替レートで人民元（CNY）に換算して集計'],
  ['峰值 10:00 · 花费 CNY 422.69 · 订单 54', 'ピーク 10:00 · 費用 CNY 422.69 · 注文 54'],
  ['985 个商品 · 本页 21 个 SKU · 第 1 / 50 页', '985 商品 · このページ 21 SKU · 1 / 50 ページ'],
  ['查看1 个未开始 · 2 个已结束活动', '未開始 1 件 · 終了 2 件 キャンペーンを表示'],
  ['⛔ 处罚 1', '⛔ ペナルティ 1'],
  ['良好 4 / 需关注 6 / 需改进 0', '良好 4 / 要注意 6 / 要改善 3'],
  ['选择 Kimia Farma OS', 'Kimia Farma OS を選択'],
  ['Asia/Jakarta · 按国家推断，档案未单独钉死；如需固定在编辑店铺中填写', 'Asia/Jakarta · 国から推定、プロフィールは未固定；固定する場合は店舗編集で入力'],
  ['10 件应用未授权 + 0 家店配置缺失', '10 件のアプリが未認可 + 0 店舗で設定不足'],
  ['店铺接口可用（该令牌已授权 1 家店铺）', '店舗 API 利用可能（このトークンは 1 店舗を認可済み）'],
  ['Netac Indonesia Official · Affiliate Marketing 授权未回跳', 'Netac Indonesia Official · Affiliate Marketing 認可がコールバックされていません'],
  ['共 11 家 · 异常置顶（红 > 橙 > 黄 > 绿）', '計 11 店舗 · 異常を最上部に表示（赤 > 橙 > 黄 > 緑）'],
  ['来源等级 A · 数据库一手统计', 'ソース等級 A · データベース一次統計'],
  ['user.info.basic · 已获取｜下游报表影响：达人账号昵称、头像与主页基础信息；缺失时账号卡片无法显示档案', 'user.info.basic · 取得済み｜下流レポートへの影響: クリエイターのニックネーム、アバター、プロフィールの基本情報；欠落時はアカウントカードにプロフィールを表示できません'],
  ['user.info.stats · 缺失｜下游报表影响: 粉丝总数、每日新增与流失趋势; 缺失时粉丝增长报表无法采集', 'user.info.stats · 不足｜下流レポートへの影響: フォロワー総数、日別の新規・離脱トレンド; 欠落時はフォロワー成長レポートを収集できません'],
  ['当前缺失【粉丝数据、账号流量洞察、短视频深度数据权限】，下游达人短视频看板、自然流量报表无法采集数据，请重新授权并勾选全部权限', '現在【フォロワーデータ、アカウント流入インサイト、ショート動画詳細データ 権限】が不足しているため、下流のクリエイターショート動画ダッシュボードと自然流入レポートのデータを収集できません。再認証してすべての権限にチェックを入れてください'],
  ['985商品 · 本页 21 SKU · ページ 1/50', '985 商品 · このページ 21 SKU · 1 / 50 ページ'],
  ['、不自动更新, 两类口径不可直接对比. 当前筛选区间: 2026-12-19 ～ 2026-12-25.', '、自動更新されません. 2 種類の数値基準は直接比較できません. 現在の絞り込み期間: 2026-12-19 ～ 2026-12-25'],
  ['24 个时段', '24 時間帯'],
  ['商品广告 CNY 5,895.70 (22.9%)', '商品広告 CNY 5,895.70 (22.9%)'],
  ['未归因 CNY 12,786.66 (49.8%)', '未帰属 CNY 12,786.66 (49.8%)'],
  ['全店推 GMS CNY 1,000.00 (5.0%)', '全店舗推しGMS CNY 1,000.00 (5.0%)'],
  ['10 家未满配', '10 店舗で不足'],
  ['10 个全店覆盖', '10 件が全店をカバー'],
  ['3 个高风险权限包未全店覆盖', '3 件の高リスク権限パッケージが全店をカバーしていません'],
  ['点击率 = 商品点击 ÷ 商品曝光，下单转化率 = 订单数 ÷ 店铺访客，均为同日相邻两级相除；分母缺失时留空，不当作 0。TikTok 没有开放商品级访客与流量来源，这部分拿不到。', 'CTR = 商品クリック ÷ 商品インプレッション、注文コンバージョン率 = 注文数 ÷ 店舗訪問者、いずれも同日の隣接する2段階で除算しています。分母が欠けている場合は空欄とし、0 としては扱いません。TikTok は商品レベルの訪問者とトラフィックソースを公開していないため、この部分は取得できません。'],
  ['点击率 = 商品点击 ÷ 商品曝光，下单转化率 = 订单数 ÷ 店铺访客，均为同日相邻两级相除；分母缺失时留空，不按 0 计算。客单价、会话率由平台直接给出，不自行计算。', 'CTR = 商品クリック ÷ 商品インプレッション、注文コンバージョン率 = 注文数 ÷ 店舗訪問者、いずれも同日の隣接する2段階で除算しています。分母が欠けている場合は空欄とし、0 としては計算しません。客単価とセッション率はプラットフォームから直接提供されるため、独自には計算しません。'],
  ['386 缺货 SKU / 1,553 SKU', '386 欠品SKU / 1,553 SKU'],
  ['Shopee ERP:已连通, Product Management:已连通', 'Shopee ERP: 接続済み, Product Management: 接続済み'],
  ['金额按订单原币显示; 在系统设置里录入汇率后可切换人民币.', '金額は注文の原通貨で表示されます。システム設定で為替レートを入力すると人民元に切り替えられます。'],
  ['优惠券与商品折扣明细; 数据概览与平台能力已并入「系统设置 → 平台接入 → Shopee」.', 'クーポンと商品割引の明細; データ概要とプラットフォーム機能は「システム設定 → プラットフォーム接続 → Shopee」に統合されました.'],
  ['TikTok Shop Open API 数据明细', 'TikTok Shop Open API データ明細'],
  ['覆盖目录 19只读端点: 可接入明细一键同步、查看原始响应与导出 CSV; 受 scope 或站点限制的端点如实标注原因.', 'カタログ収録の読み取り専用エンドポイント 19 件：接続可能な明細は一括同期、生レスポンスの確認と CSV エクスポートに対応。scope または地域制限のあるエンドポイントは理由をそのまま表示します。'],
  ['1 个历史', '1 件の履歴'],
  ['3 个已有页面 + 8 个明细补齐', '3 件の既存ページ + 8 件の明細補完'],
  ['退货', '返品'],
  ['售卖方式', '販売方法'],
  ['Daily Price', '通常価格'],
  ['有广告投放', '広告配信あり'],
  ['库存断货缺货', '在庫切れ・欠品'],
  ['SKU 库存 = 0（平台上报）', 'SKU 在庫 = 0（プラットフォーム報告）'],
  ['核对实物库存，补货或下架该 SKU，避免超卖', '実在庫を確認し、当該 SKU を補充または掲載停止にして過剰販売を回避'],
  ['近 14 天销量 = 0，当前库存 83', '直近 14 日間の販売数 = 0、現在在庫 83'],
  ['跳转商品', '商品へ移動'],
  ['广告低效亏损', '広告効率が悪く赤字'],
  ['未配置成本', '原価未設定'],
  ['输入页码后回车或点跳转', 'ページ番号を入力して Enter キーまたは「移動」をクリック'],
  ['ERP 同步 Daily Price · 活动期销量与 ROAS 按活动时间与全局日期求交 · 未配置成本不计算毛利', 'ERP 通常価格同期 · キャンペーン売上とROASはキャンペーン日と全体日付の交差を使用 · 原価未設定の間は粗利を計算しません'],
  ['售价 12.5 < 成本 15', '販売価格 12.5 < 原価 15'],
  ['商品状态为 BANNED', '商品ステータスは BANNED'],
];
for (const [zh, ja] of dynamicJa) {
  const got = api.translate(zh, 'ja');
  if (zh.startsWith('良好')) assert.ok(!SIMP.test(got) && got.startsWith('良好 4'), `动态模式: ${zh} => ${got}`);
  else assert.strictEqual(got, ja, `动态模式: ${zh}`);
}
// 7a. 健康大盘数据源说明：带日期、双空格的动态长句也应整段译出
const healthSrc = 'API 同步指标来自 Shopee ERP 接口, 截止 2026-12-26, 会随同步任务更新;  商品流量明细来自卖家中心导出后手工导入, 截止 2026-10-01, 导入后不会自动更新.  两者统计窗口不同, 环比与交叉对比请在同一数据源内完成.';
const healthJa = api.translate(healthSrc, 'ja');
assert.ok(!SIMP.test(healthJa) && healthJa.includes('API同期指標'), '健康大盘数据源说明未译: ' + healthJa.slice(0, 140));

// 7b. 捕获组带前导标点的长说明（应用 tooltip）：剥掉「：」后应整段译出，不再残留中文
const tipSrc = 'Livestream · 直播表现 · 平台实测无法获取数据，不可授权：这个应用能按 session_id 查单场直播（get_session_detail / get_session_metric / get_session_item_metric 三个端点都在），但平台上没有「列出这家店播过哪几场」的端点，所以拿不到店铺直播总览（几场·几小时·多少人看·多少单）；那要走 Brand Portal 的 get_shop_livestream_performance';
const tipJa = api.translate(tipSrc, 'ja');
assert.ok(tipJa.startsWith('Livestream · ライブ配信パフォーマンス · プラットフォームで実測取得不可・認可不可：'), '长说明 tooltip 外壳未译: ' + tipJa.slice(0, 80));
assert.ok(!/这个应用|查单场直播|店铺直播总览/.test(tipJa), '长说明 tooltip 捕获组不应残留中文: ' + tipJa.slice(0, 160));

// 6b. 漏斗页：后端指标定义里流量/直播/售后/广告/联盟几组的 label 是英文，日文界面按行 key 给日文标签
const funnelUi = read('web/funnel-ui-v1.js');
assert.ok(funnelUi.includes('const JA_LABELS = {') && funnelUi.includes('function localizedLabel('), '漏斗页缺少日文指标标签');
for (const [key, ja] of [
  ['productViews', '商品閲覧数'], ['conversionRate', 'コンバージョン率'], ['liveSessions', 'ライブ配信セッション'],
  ['refundOrder', '返金注文数'], ['adsExpense', '広告費用'], ['adsOrderShare', '広告注文 / 総注文'], ['affiliateCommission', 'AMS コミッション'],
  ['visitor', '訪問者数'], ['orderDelta', '注文の前期比'],
]) {
  assert.ok(funnelUi.includes(key + ": '" + ja + "'"), '漏斗页日文标签缺失或不对: ' + key);
}
assert.ok(funnelUi.includes("currentLocale() === 'ja' && JA_LABELS[key]"), '漏斗页日文标签只应在 ja 下生效');

// 7. 词典与懒加载脚本都带资源版本号（避免 CDN 长缓存返回旧译文）
const engine = read('web/i18n-v1.js');
assert.ok(engine.includes("app-script-revision"), 'i18n-v1.js 要读取资源版本号');
assert.ok(/versionedDictUrl\('\/i18n-langs-v1\.js'\)/.test(engine), '词典懒加载要带版本号');
assert.ok(/versionedDictUrl\('\/i18n-pt-es-v1\.js'\)/.test(engine), 'pt/es 词典懒加载要带版本号');
const appSrc = read('web/app.js');
assert.ok(appSrc.includes('versionedScriptSrc') && appSrc.includes("app-script-revision"), 'app.js 懒加载脚本要带资源版本号');
assert.ok(/refreshDicts\(\)[\s\S]*?CORE_CACHE\.clear\(\)/.test(engine), '词典加载完成后要清空翻译缓存，避免词典到位前缓存的未翻译结果永久命中');
assert.ok(engine.includes('if (translated === current && CJK_RE.test(current) && !KANA_RE.test(current))'), '文本节点要支持「旧中文→新中文」归一化，但不能把日文当作中文原文');
assert.ok(engine.includes('if (translated === value && CJK_RE.test(value) && !KANA_RE.test(value))'), '属性节点要支持「旧中文→新中文」归一化，但不能把日文当作中文原文');
assert.ok(engine.includes('function guardWrite(') && engine.includes('NODE_WRITE_GUARD'), '翻译写回必须有上限保护，避免 observer 来回写回卡死主线程');
assert.ok(engine.includes('mixedKey'), '标点别名要覆盖「分隔符带空格、句号不带空格」的半角格式');

// 8. TikTok Shop 日本本地应用审核：登录页 ja 支持 + 诊断结论/标签日文覆盖
const loginHtml = read('web/login.html');
assert.ok(/const SUPPORTED = \[[^\]]*'ja'\]/.test(loginHtml), '登录页 SUPPORTED 缺少 ja');
assert.ok(/ja: 'ja-JP'/.test(loginHtml), '登录页 HTML_LANG 缺少 ja-JP');
assert.ok(/ja: \{\s*title: 'EC運営システム · Feishuログイン'/.test(loginHtml), '登录页 STR 缺少 ja 文案');
assert.ok(/reason_unauthorized: '[^']*スーパー管理者/.test(loginHtml), '登录页 ja 缺少错误提示文案');
const zhAttrCount = (loginHtml.match(/data-zh="/g) || []).length;
const jaAttrCount = (loginHtml.match(/data-ja="/g) || []).length;
assert.ok(zhAttrCount > 0 && jaAttrCount === zhAttrCount, `登录页 data-ja 数量应与 data-zh 一致: ${jaAttrCount}/${zhAttrCount}`);

const diagCases = [
  ['API 明细', 'API 詳細'],
  ['已覆盖 7/7 天', 'カバー済み 7 / 7 日'],
  ['已覆盖 7 / 7 天', 'カバー済み 7 / 7 日'],
  ['取消占订单数的 15.8%。', 'キャンセルは注文数の 15.8% を占めています。'],
  ['增量 ROAS', '増分ROAS'],
  ['花费占 GMV 比例', '広告費のGMVに占める割合'],
  [
    '净收益为负或为零，说明当前卖出的每单都在亏钱。先查成本结构（定价、佣金、物流），再谈投放。',
    '純収益がマイナスまたはゼロの場合、現状では販売ごとに赤字です。まず原価構成（価格、手数料、配送費）を確認し、その後に広告配信を検討してください。',
  ],
  [
    '先在「平台接入」里完成 TikTok 店铺授权，再触发一次数据同步；确认有数据后再回来看诊断。',
    'まず「プラットフォーム接続」でTikTokストアを認可し、データ同期を実行してください。データが確認できてから診断をご覧ください。',
  ],
  [
    '花费占平台归因 GMV 的 25.0%。这个 GMV 含自然流量，所以它反映的是投放强度，而不是广告效率。',
    'プラットフォーム帰属GMVの 25.0% を広告費が占めています。このGMVには自然トラフィックが含まれるため、広告効率ではなく配信強度を示します。',
  ],
  [
    '每投入 1 元广告费，结算后净收益 3.45 元。分子分母同源（结算口径 ÷ 纯付费花费），口径成立。',
    '広告費1単位あたり、決済後純収益は 3.45単位。分子と分母が同一基準（決済基準 ÷ 純有料広告費）のため、基準が成立します。',
  ],
];
const diagSIMP = /[们这说时对发从还让种样过么车东买专职产单货营销贝规库编删页导设显隐确认关开总统计图据细筛选项顺须预录连动态欢应该无虽创办订铺额币账权证许备质评价仓储存运输递换处监测护报险辑复签栏执跃访问览击转归净补齐错误尝试骤盖范围增费卖购]/;
for (const [zh, expected] of diagCases) {
  const got = api.translate(zh, 'ja');
  assert.strictEqual(got, expected, `TikTok 诊断日文: ${zh}`);
  assert.ok(!diagSIMP.test(got), `TikTok 诊断译文残留简体字: ${zh} => ${got}`);
}

// 9. 2026-12-28 五张日文截图标注：地图英文国名、折扣按钮/表头、共 N 件、店铺诊断整行、商品详情标签
const screenshotCases = [
  ['印度尼西亚 488', 'インドネシア 488'],
  ['泰国 45', 'タイ 45'],
  ['马来西亚 30', 'マレーシア 30'],
  ['刷新', '再読み込み'],
  ['查看全部', 'すべて表示'],
  ['查看全部（另 17 条）', 'すべて表示（他 17 件）'],
  ['活动商品 / 规格数', 'キャンペーン商品 / バリエーション数'],
  ['起止时间', '開始・終了日時'],
  ['共 78 件', '合計 78 件'],
  [
    '印度尼西亚 · JOYPEER · 店铺 ID 1200242732 · 数据日期 2026-12-28',
    'インドネシア · JOYPEER · 店舗ID 1200242732 · データ日付 2026-12-28',
  ],
  [
    '2026-12-21 ~ 2026-12-27 · ストア #1200242732 · 共 78 件',
    '2026-12-21 ~ 2026-12-27 · ストア #1200242732 · 合計 78 件',
  ],
  ['Shopee 后台 ↗', 'Shopee セラーセンター ↗'],
  ['经营表现', '販売実績'],
  ['规格数', 'バリエーション数'],
  ['Shopee订单', 'Shopee注文'],
  ['Shopee 订单', 'Shopee注文'],
  ['TikTok订单', 'TikTok注文'],
  ['TikTok 订单', 'TikTok注文'],
  ['实时销售数据', 'リアルタイム売上データ'],
  ['综合指标', '総合指標'],
  ['今日待办事项', '本日の対応事項'],
  ['月度业绩(12月)', '月次実績（12月）'],
  ['实时广告数据', 'リアルタイム広告データ'],
  ['订单分布(近7天)', '注文分布（直近7日）'],
  ['有效销售额 (CNY)', '有効売上高 (CNY)'],
  ['昨日 ¥11,520.67', '前日 ¥11,520.67'],
  ['环比 ↑ 27.06%', '前期比 ↑ 27.06%'],
  ['距离月底还有 3 天', '月末まで残り 3 日'],
  ['销售榜', '売上ランキング'],
  ['详细经营分析（经营变化诊断 / 国家 × 品牌汇总 / 店铺经营矩阵）', '詳細経営分析（経営変化診断 / 国 × ブランド集計 / ストア経営マトリクス）'],
];
for (const [zh, expected] of screenshotCases) {
  assert.strictEqual(api.translate(zh, 'ja'), expected, `日文截图残留修复: ${zh}`);
}
const insightsUi = read('web/orders-insights-ui-v1.js');
assert.ok(insightsUi.includes("ja: 'ja'"), '地图底图语言应支持 ja');
assert.ok(insightsUi.includes('COUNTRY_LABEL_JA') && insightsUi.includes("ID: 'インドネシア'"), '地图国家标签应有日文映射');
assert.ok(/locale === 'zh' \|\| locale === 'ja'/.test(insightsUi), '地图动态文案在日文语境下应走中文原文再翻日文');
const productUi = read('web/product-management-ui-v1.js');
assert.ok(productUi.includes("detailTabs[0].label = '商品概要'"), '商品详情概览页签日文应为「商品概要」');

console.log('Japanese (ja) translation contract: ok');
