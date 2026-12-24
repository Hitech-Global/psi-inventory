'use strict';

// 英文覆盖契约：截图中反馈"切到英文后仍是中文"的高频词，以及首屏/各面板的
// 静态中文，必须作为英文词条键存在于 i18n-langs-v1.js 的 EN_EXTRA 中。
// 用源码断言而非 DOM，避免引入 jsdom 依赖。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

const langs = read('web/i18n-langs-v1.js');
const index = read('web/index.html');

// 把 EN_EXTRA 里所有 ['中文', '英文'] / ["中文", "英文"] 的键抽出来。
// 生成器会按引号风格混用两种格式；只识别单引号会制造假缺口。
const keys = new Set();
const re = /^\s+\[(['"])((?:\\.|(?!\1).)*)\1,\s*['"]/gm;
let m;
while ((m = re.exec(langs))) {
  try {
    const literal = m[1] === '"'
      ? `"${m[2]}"`
      : `"${m[2].replace(/\\'/g, "'").replace(/"/g, '\\"')}"`;
    keys.add(JSON.parse(literal));
  } catch { /* skip malformed source literals */ }
}

// 用户截图直接标红 / 高频可见的词
const mustHave = [
  '产品管理', '商品信息', '系统设置', '显示说明',
  '导出 CSV', '刷新', '等待加载数据。', '等待商品数据。',
  '每页条数', '20 条/页', '转化订单', '开放推广', '定向活动',
  '优化建议', '结算账单', '活动关键指标', '按店铺看', '风险诊断',
  '退出登录', '添加用户', '印度尼西亚', '马来西亚', '泰国',
  '这个区间还没有 TikTok 数据。', '暂时没有可诊断的结论。',
  '还没有健康数据。', '还没有商品基础信息。', '请检查 Key 是否有效、域名白名单是否包含本站。',
  '每个视频看了多少、带来多少生意，带封面缩略图、时长与完播率。视频属于主播（user），所以授权的是 Video 应用而不是店铺应用。',
];
for (const key of mustHave) {
  assert.ok(keys.has(key), `英文词典缺少高频词条: ${key}`);
}

// index.html 里出现的中文文本节点，绝大部分都应被覆盖（少数含代码/插值的除外）。
// 抽取文本节点，剥掉首尾空白，统计未覆盖比例。
const textNodes = [];
const tagRe = />([^<>]+)</g;
let t;
while ((t = tagRe.exec(index))) {
  const s = t[1].trim();
  if (/[\u3400-\u9fff]/.test(s) && s.length <= 120 && !s.includes('${') && !/<[a-z]/.test(s)) textNodes.push(s);
}
const uncovered = [...new Set(textNodes)].filter(s => !keys.has(s));
// 允许少量含代码残留/特殊符号的节点未覆盖
assert.ok(uncovered.length <= 8,
  `英文词典对 index.html 静态中文覆盖不足，未覆盖 ${uncovered.length} 条: ${uncovered.slice(0, 12).join(' | ')}`);

console.log(`English coverage contract: ok (${keys.size} keys, ${uncovered.length} static nodes uncovered)`);
