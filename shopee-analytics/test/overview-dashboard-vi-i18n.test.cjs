'use strict';

/**
 * 越南语模式翻译契约。
 *
 * 2026-12-29 二次排查：英文模式修好后，越南语模式下截图里仍出现
 * "Shopee Orders / Key metrics / Today / Live ad data" 等英文。根因是
 * translateCoreInner 对非英文语言缺译文时会回退英文，而上一轮只补了
 * EN_EXTRA，LANG_VI 没有对应词条。这里用真实引擎锁定这批词条在 vi
 * 下必须给出越南语译文，避免只修英文、其他语言静默吃英文兜底。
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
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
    NodeFilter: { SHOW_TEXT: 4 }, document,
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

// 国家名在越南语里与英文同形，不算「吃到英文兜底」。
const SAME_AS_EN = new Set(['印度尼西亚', '马来西亚', '新加坡', '菲律宾', '巴西', '印尼',
  '印度尼西亚（ID）', '马来西亚（MY）', '菲律宾（PH）', '新加坡（SG）', '巴西（BR）', '墨西哥（MX）',
  '直播', '视频', '直播与视频', '视频 GMV',
  // 店铺名 / 地图地区名：国家名在越南语与英文同形，整体译文自然与英文一致。
  'Shop 1326456001（印度尼西亚）', 'Redragon Malaysia Local（马来西亚）', '印尼 Jawa Barat']);

// 线上越南语模式实际残留的英文文案所对应的中文原文（含反查歧义键）。
const CASES = [
  'Shopee订单', 'TikTok订单', 'API 明细', '实时销售数据', '综合指标', '今日', '昨日',
  '销售额(CNY)', '有效销售额(CNY)', '有效订单量占比', '昨日有效销售额', '今日有效销售额',
  '今日待办事项', '商品监控', '销量暴跌', '销量暴涨', '低销商品', '高退款率', '利润偏低',
  '广告监控', '点击率暴跌', '无转化', 'ROAS偏低', 'ROAS偏高', '转化率偏低', '点击量偏低',
  '订单监控', '无商品成本', '物流监控', '发货超时', '未履约偏高', '物流未更新',
  '退货监控', '退货总订单', '退货中订单', '已完成退货订单', '评论统计', '评论数量',
  '中差评数量', '回评数量', '中差评未回复', '目标进度', '当前有效销售额',
  '目标销售额 未设置', '实时广告数据', '广告销售额', '广告订单量', '城市', '排行榜',
  '销售榜', '利润榜', '退货榜', '分析', '利润(CNY)', '利润率',
  '目标进度暂按当月时间进度展示; 月度销售额目标可在后续配置.',
  '利润与利润率依赖商品成本配置; 未配置成本时显示「—」, 不做估算.',
  '详细经营分析（经营变化诊断 / 国家 × 品牌汇总 / 店铺经营矩阵）',
  '月度业绩(12月)', '距离月底还有 2 天', '订单分布(近7天)',
  'Shop 1326456001（印度尼西亚）', 'Redragon Malaysia Local（马来西亚）', '印尼 Jawa Barat',
  // 反查歧义键（英文译文相同但中文原文不同）
  '直播销售额', '关键指标', '销售额（折人民币）', '广告支出回报率',
];

async function main() {
  const sandbox = makeSandbox();
  vm.runInNewContext(i18n, sandbox, { filename: 'web/i18n-v1.js' });
  const api = sandbox.window.ShopeeI18n;
  api.setLocale('vi');
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
  assert.ok(sandbox.window.ShopeeI18nLangs, '切越南语应加载补全词典');

  const leaked = [];
  for (const zh of CASES) {
    const vi = api.translate(zh, 'vi');
    const en = api.translate(zh, 'en');
    if (vi === en && !SAME_AS_EN.has(zh)) leaked.push(`${zh} => ${vi}`);
    if (/[\u3400-\u9fff]/.test(vi) && !SAME_AS_EN.has(zh)) leaked.push(`${zh} => ${vi} (残留中文)`);
  }
  assert.deepStrictEqual(leaked, [], `以下文案越南语模式仍吃英文兜底:\n${leaked.join('\n')}`);

  // 几条高频文案锁定具体译文，防止被误改成英文。
  assert.strictEqual(api.translate('Shopee订单', 'vi'), 'Đơn hàng Shopee');
  assert.strictEqual(api.translate('实时销售数据', 'vi'), 'Doanh số trực tiếp');
  assert.strictEqual(api.translate('综合指标', 'vi'), 'Chỉ số tổng hợp');
  assert.strictEqual(api.translate('今日', 'vi'), 'Hôm nay');
  assert.strictEqual(api.translate('今日待办事项', 'vi'), 'Việc cần làm hôm nay');
  assert.strictEqual(api.translate('实时广告数据', 'vi'), 'Dữ liệu quảng cáo trực tiếp');
  assert.strictEqual(api.translate('排行榜', 'vi'), 'Bảng xếp hạng');

  console.log(`Overview dashboard Vietnamese coverage: ok (${CASES.length} cases)`);
}

main().catch(err => { console.error(err); process.exit(1); });
