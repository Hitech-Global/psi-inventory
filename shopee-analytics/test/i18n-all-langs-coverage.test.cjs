'use strict';

/**
 * 六语言翻译覆盖契约（2027-01-02 三次排查）。
 *
 * 背景：前两轮只分别补了英文与越南语，id/th/ja/pt/es 的新词条仍会
 * 由 translateCoreInner 回退英文；同时 PATTERNS 与各语言替换串数组靠
 * 索引一一对应，任一侧插入规则而另一侧没跟上就会整体错位，导致动态
 * 拼接文案被翻成完全无关的句子（例如「3 天」→ "vs. 3 anterior"）。
 *
 * 这里用真实引擎锁定：
 *   1. 6 组替换串数组与 PATTERNS 逐位对齐且全为字符串；
 *   2. 新增词条在 6 种语言下都不吃英文兜底；
 *   3. 若干动态拼接文案的具体译文归位。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const i18n = read('web/i18n-v1.js');
const langs = read('web/i18n-langs-v1.js');
const ptes = read('web/i18n-pt-es-v1.js');

function makeEl() {
  return {
    nodeType: 1, lang: '', textContent: '', dataset: {},
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    appendChild() {}, querySelectorAll() { return []; },
  };
}
function makeSandbox() {
  const scripts = { '/i18n-langs-v1.js': langs, '/i18n-pt-es-v1.js': ptes };
  const document = {
    nodeType: 9, title: '电商运营系统', readyState: 'loading',
    documentElement: makeEl(), body: makeEl(),
    head: {
      appendChild(s) {
        const code = scripts[s.src.split('?')[0]];
        if (code) vm.runInNewContext(code, sandbox, { filename: s.src });
        if (s.onload) s.onload();
      },
    },
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement() { return { _src: '', set src(v) { this._src = v; }, get src() { return this._src; }, onload: null, onerror: null }; },
    createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 }, NodeFilter: { SHOW_TEXT: 4 }, document,
    localStorage: { getItem(k) { return storage.has(k) ? storage.get(k) : null; }, setItem(k, v) { storage.set(k, String(v)); } },
    sessionStorage: { getItem() { return null; }, setItem() {} },
    navigator: { language: 'zh-CN' },
    MutationObserver: function () { this.observe = () => {}; },
    CustomEvent: function (t, i) { this.type = t; this.detail = i && i.detail; },
    setTimeout: () => 0, clearTimeout() {}, queueMicrotask(fn) { Promise.resolve().then(fn); },
    console, location: { search: '', href: '' }, Promise,
  };
  sandbox.window = sandbox;
  sandbox.dispatchEvent = () => {};
  return sandbox;
}

// 与英文同形、不算「吃到英文兜底」的词条：国家名 / 通用缩写。
const SAME_AS_EN = {
  '印尼': ['id', 'th', 'vi', 'ja', 'pt', 'es'],
  '排行榜': ['pt', 'es'],
};

// 上一轮新增英文词条对应的中文原文（驾驶舱、静态说明文案、组合词根）。
const NEW_KEYS = [
  'Shopee订单', 'TikTok订单', 'API 明细', '更多列', '店铺明细', '省份',
  '覆盖范围与口径', '同步扩展数据', 'Marketing API 全量数据',
  '优惠券与商品折扣明细；数据概览与平台能力已并入「系统设置 → 平台接入 → Shopee」。',
  '店铺券与商品券的面额、门槛、有效期及使用进度；日期按有效期与筛选区间交集匹配。',
  '活动与规格价格、折扣、库存及限购；无需领券，按商品反查请前往「产品管理 → 折扣活动」。',
  '取数范围：上方 TikTok 店铺与日期筛选。销售额只算非取消订单，且按币种分开显示；TikTok 当前订单存档未提供退货退款字段，相关指标显示为「—」。',
  '有效订单口径 · 仅营收订单（取消单列，金额按币种分开）',
  '每月一行，金额按币种分开、不相加。',
  '点一个状态，订单管理卡片就只看该状态。金额是该状态自己的金额，取消订单金额不计入营业额。',
  '取消订单不算营业额；TikTok 未提供退货退款字段，因此不展示退款估算。',
  '地区分布来自 TikTok 订单收货地址；地址被平台清空的取消 / 未付款订单按店铺国家回填。销售额按币种分开，不相加。',
  '取数范围与订单统计一致。TikTok 当前订单接口未提供退货退款、买家留言和物流单号，本页不展示这些字段，也不提供改单 / 发货操作。',
  '实时销售数据', '综合指标', '今日', '昨日', '销售额(CNY)', '有效销售额(CNY)',
  '有效订单量占比', '昨日有效销售额', '今日有效销售额', '今日待办事项',
  '商品监控', '销量暴跌', '销量暴涨', '低销商品', '高退款率', '利润偏低',
  '广告监控', '点击率暴跌', '无转化', 'ROAS偏低', 'ROAS偏高', '转化率偏低',
  '点击量偏低', '订单监控', '无商品成本', '物流监控', '发货超时', '未履约偏高',
  '物流未更新', '退货监控', '退货总订单', '退货中订单', '已完成退货订单',
  '评论统计', '评论数量', '中差评数量', '回评数量', '中差评未回复',
  '目标进度', '当前有效销售额', '目标销售额 未设置',
  '目标进度暂按当月时间进度展示; 月度销售额目标可在后续配置.',
  '实时广告数据', '广告销售额', '广告订单量', '城市', '排行榜', '销售榜',
  '利润榜', '退货榜', '分析', '利润(CNY)', '利润率',
  '利润与利润率依赖商品成本配置; 未配置成本时显示「—」, 不做估算.',
  '详细经营分析（经营变化诊断 / 国家 × 品牌汇总 / 店铺经营矩阵）',
  '总览里的销售额 / 订单来自「店铺 BI 报表或订单汇总」, 访客 / 点击只有卖家中心导出才有（API 取不到）.  每个数都标了来源: API 同步会自己更新, 导出导入只到导入那天. 来源等级 A（一手）/ B（官方端点）/ C（页面核对）.',
  '目标销售额', '未设置', '月度业绩', '订单分布', '距离月底还有',
  'ERP 同步 Daily Price · TikTok 平台暂无折扣活动数据',
  'TikTok 商品档案 · 名称、状态、价格区间、SKU 与库存快照，与日期无关',
  'TikTok 平台暂未接入折扣活动数据。',
  '一行一个 TikTok 店铺 · 点击行下钻该店商品明细 · 金额保留店铺币种',
  '优惠券与促销码的面额、门槛、有效期及领取 / 核销上限。',
  '优惠券与商品折扣明细；列表未返回的商品 / SKU 折扣可点「补全详情」按需获取。',
  '券名 / 码', '卖家停售', '复制商品 ID', '导入历史', '已冻结',
  '店铺级直播日报只有 Brand Portal 的接口能给，普通店只能从卖家中心导出后导入。',
  '折扣活动来自 ERP 同步的 Daily Price，当前仅 Shopee 店铺可用；TikTok 店铺暂无对应的活动与毛利口径。',
  '按国家分组，组头是该国家的合计。点一个状态，下方订单明细就只看该状态；金额是该状态自己的金额，取消订单金额不计入营业额。',
  '活动详情', '访客数据只能从卖家中心的导出进来 —— 平台的接口取不到。',
  '访客数据只能从卖家中心的导出进来，直播报表只有 Brand Portal 的接口能给。这里记着每一次导入：哪个文件、盖掉了多少天。',
  '日本語',
];

async function main() {
  const sandbox = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'i18n' });
  const api = sandbox.window.ShopeeI18n;
  assert.ok(api && typeof api.translate === 'function', '翻译引擎应导出 translate');

  for (const loc of ['en', 'id', 'th', 'vi', 'ja', 'pt', 'es']) {
    api.setLocale(loc);
    await new Promise(r => setTimeout(r, 0));
  }
  const LANGS = sandbox.window.ShopeeI18nLangs;
  const PTES = sandbox.window.ShopeeI18nPtEs;
  assert.ok(LANGS, '切到 id/th/vi/ja 应加载补全词典');
  assert.ok(PTES, '切到 pt/es 应加载葡西词典');

  // 1) 模式替换串与 PATTERNS 逐位对齐（错位会让整批动态文案翻错）。
  const engineSb = makeSandbox();
  vm.runInNewContext(
    i18n.replace(/\}\)\(\);\s*$/, 'window.__PATTERNS = PATTERNS;\n})();'),
    engineSb, { filename: 'i18n-patterns' });
  const patternCount = engineSb.window.__PATTERNS.length;
  const groups = {
    id: LANGS.PATTERNS.id, th: LANGS.PATTERNS.th, vi: LANGS.PATTERNS.vi, ja: LANGS.PATTERNS.ja,
    pt: PTES.PATTERNS_PT, es: PTES.PATTERNS_ES,
  };
  assert.ok(patternCount > 700, `PATTERNS 应有完整规则集，实际 ${patternCount}`);
  for (const [loc, arr] of Object.entries(groups)) {
    assert.strictEqual(arr.length, patternCount,
      `${loc} 替换串 ${arr.length} 条应对齐 PATTERNS ${patternCount} 条`);
    const bad = [];
    for (let i = 0; i < arr.length; i++) if (typeof arr[i] !== 'string') bad.push(i);
    assert.strictEqual(bad.length, 0, `${loc} 替换串数组混入了非字符串元素（规则对）: ${bad.join(',')}`);
  }

  // 2) 新词条在 6 种语言下不吃英文兜底；非日语不得残留中文。
  for (const loc of ['id', 'th', 'vi', 'ja', 'pt', 'es']) {
    const leaked = [];
    for (const zh of NEW_KEYS) {
      const out = api.translate(zh, loc);
      const en = api.translate(zh, 'en');
      const sameOk = (SAME_AS_EN[zh] || []).includes(loc);
      if (out === en && !sameOk) leaked.push(`${zh} => ${out}`);
      if (loc !== 'ja' && /[\u3400-\u9fff]/.test(out) && !sameOk) leaked.push(`${zh} => ${out} (残留中文)`);
    }
    assert.deepStrictEqual(leaked, [], `${loc} 模式仍吃英文兜底或残留中文:\n${leaked.join('\n')}`);
  }

  // 3) 具体译文锁定，防止只补英文或索引再次错位。
  const EXPECTED = {
    'Shopee订单': { id: 'Pesanan Shopee', th: 'คำสั่งซื้อ Shopee', vi: 'Đơn hàng Shopee', ja: 'Shopee注文', pt: 'Pedidos Shopee', es: 'Pedidos de Shopee' },
    '实时销售数据': { id: 'Penjualan langsung', th: 'ยอดขายแบบเรียลไทม์', ja: 'リアルタイム売上データ', pt: 'Vendas em tempo real', es: 'Ventas en tiempo real' },
    '今日待办事项': { id: 'Tugas hari ini', th: 'งานที่ต้องทำวันนี้', ja: '本日の対応事項', pt: 'Tarefas de hoje', es: 'Tareas de hoy' },
    '访客数据只能从卖家中心的导出进来 —— 平台的接口取不到。': {
      id: 'Data pengunjung hanya bisa masuk dari ekspor Seller Centre — API platform tidak menyediakannya.',
      pt: 'Os dados de visitantes só podem vir das exportações do Seller Centre — a API da plataforma não os fornece.',
      es: 'Los datos de visitantes solo pueden venir de las exportaciones del Seller Centre — la API de la plataforma no los proporciona.',
    },
  };
  for (const [zh, byLocale] of Object.entries(EXPECTED)) {
    for (const [loc, expected] of Object.entries(byLocale)) {
      assert.strictEqual(api.translate(zh, loc), expected, `${loc}: ${zh}`);
    }
  }

  // 4) 动态拼接文案归位（含 pt/es，上一轮末尾 9 条规则没同步导致翻错）。
  const PATTERN_CASES = {
    '3 天': { pt: '3 dias', es: '3 días', id: '3 hari', ja: '3 日' },
    '已授权店铺数 3': { pt: '3 lojas autorizadas', es: '3 tiendas autorizadas' },
    '12 个商品 / 30 个规格': { pt: '12 produtos / 30 variações', es: '12 productos / 30 variaciones' },
    '第 1 / 3 页 · 共 12 个有折扣商品': { pt: 'Página 1/3 · 12 produtos com desconto', es: 'Página 1/3 · 12 productos con descuento' },
    '昨日 ¥1,234': { pt: 'Ontem ¥1,234', es: 'Ayer ¥1,234', id: 'Kemarin ¥1,234' },
    '月度业绩(12月)': { pt: 'Desempenho mensal (mês 12)', es: 'Rendimiento mensual (mes 12)' },
    '距离月底还有 2 天': { pt: 'Faltam 2 dias para o fim do mês', es: 'Quedan 2 días para fin de mes' },
    '销售额(CNY)': { pt: 'Vendas (CNY)', es: 'Ventas (CNY)', id: 'Penjualan (CNY)' },
  };
  for (const [zh, byLocale] of Object.entries(PATTERN_CASES)) {
    for (const [loc, expected] of Object.entries(byLocale)) {
      assert.strictEqual(api.translate(zh, loc), expected, `${loc} 动态文案: ${zh}`);
    }
  }

  console.log(`Six-language i18n coverage: ok (${NEW_KEYS.length} keys, ${patternCount} patterns)`);
}

main().catch(err => { console.error(err); process.exit(1); });
