'use strict';

/**
 * 经营总览英文翻译契约。
 *
 * 2026-12-29 用真实浏览器在英文模式下扫出 92 条可见中文残留，几乎全部来自
 * 经营总览驾驶舱（overview-dashboard-v1.js）的动态文案：这批文案既不在 EN_EXTRA
 * 里，也没有覆盖动态拼接的模式规则。这里用真实翻译引擎逐条复核，避免再次回归。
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
        const base = s.src.split('?')[0];
        const code = scripts[base];
        if (code) vm.runInNewContext(code, sandbox, { filename: base });
        if (s.onload) s.onload();
      },
    },
    addEventListener() {}, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    createElement() { return { _src: '', set src(v) { this._src = v; }, get src() { return this._src; }, onload: null, onerror: null }; },
    createTreeWalker() { return { nextNode() { return false; } }; },
  };
  const storage = new Map();
  const session = new Map();
  const sandbox = {
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 },
    document,
    localStorage: { getItem(k) { return storage.has(k) ? storage.get(k) : null; }, setItem(k, v) { storage.set(k, String(v)); } },
    sessionStorage: { getItem(k) { return session.has(k) ? session.get(k) : null; }, setItem(k, v) { session.set(k, String(v)); } },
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

const CJK = /[\u3400-\u9fff]/;

// 线上英文模式实际残留的可见文案（高德地图自带的版权编号 "- GS(2019)756号" 属第三方图层，不在此列）。
const CASES = [
  'Shopee订单', 'TikTok订单', 'API 明细', '实时销售数据', '综合指标', '今日',
  '销售额(CNY)', '有效销售额(CNY)', '有效订单量占比', '昨日有效销售额', '今日有效销售额',
  '今日待办事项', '商品监控', '销量暴跌', '销量暴涨', '低销商品', '高退款率', '利润偏低',
  '广告监控', '点击率暴跌', '无转化', 'ROAS偏低', 'ROAS偏高', '转化率偏低', '点击量偏低',
  '订单监控', '无商品成本', '物流监控', '发货超时', '未履约偏高', '物流未更新',
  '退货监控', '退货总订单', '退货中订单', '已完成退货订单', '评论统计', '评论数量',
  '中差评数量', '回评数量', '中差评未回复', '目标进度', '当前有效销售额',
  '目标销售额 未设置', '实时广告数据', '广告销售额', '广告订单量', '城市', '排行榜',
  '销售榜', '利润榜', '退货榜', '分析', '利润(CNY)', '利润率', '印尼',
  '昨日 ¥18,029.17', '昨日 204', '昨日 CNY 819.48', '昨日 3.25%', '昨日 76',
  '月度业绩(12月)', '距离月底还有 2 天', '订单分布(近7天)',
  'Shop 1326456001（印度尼西亚）', 'Redragon Malaysia Local（马来西亚）',
  'Kimia Farma OS（印尼）', '印尼 Jawa Barat', '印尼 West Java',
  '目标进度暂按当月时间进度展示; 月度销售额目标可在后续配置.',
  '利润与利润率依赖商品成本配置; 未配置成本时显示「—」, 不做估算.',
  '详细经营分析（经营变化诊断 / 国家 × 品牌汇总 / 店铺经营矩阵）',
  '总览里的销售额 / 订单来自「店铺 BI 报表或订单汇总」, 访客 / 点击只有卖家中心导出才有（API 取不到）.  每个数都标了来源: API 同步会自己更新, 导出导入只到导入那天. 来源等级 A（一手）/ B（官方端点）/ C（页面核对）.',
];

async function main() {
  const sandbox = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('en');
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  assert.ok(sandbox.window.ShopeeI18nLangs, '切英文应加载补全词典');

  const failed = [];
  for (const zh of CASES) {
    const en = api.translate(zh, 'en');
    if (CJK.test(en) || en === zh) failed.push(`${zh} => ${en}`);
  }
  assert.deepStrictEqual(failed, [], `以下文案英文模式仍残留中文:\n${failed.join('\n')}`);

  // 「有 X」宽松模式不能把「有效销售额」这类词切成 "There are ..."。
  assert.strictEqual(api.translate('有效销售额(CNY)', 'en'), 'Effective sales (CNY)');
  assert.strictEqual(api.translate('有效订单量占比', 'en'), 'Share of valid orders');
  assert.ok(!/^There are [\u3400-\u9fff]/.test(api.translate('有效销售额(CNY)', 'en')));
  // 兜底模式收紧后，连未收录的「有效…」词也不能被切成 "There are 效…"。
  const loose = api.translate('有效订单量趋势', 'en');
  assert.ok(!/^There are /.test(loose), `不应命中「有 X」兜底模式: ${loose}`);

  console.log(`Overview dashboard English coverage: ok (${CASES.length} cases)`);
}

main().catch(err => { console.error(err); process.exit(1); });
