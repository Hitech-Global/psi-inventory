'use strict';

/**
 * 一次传好几份，按文件名认店。
 *
 * ★ 卖家中心一次能导出好几家店的报表 ——
 *   一家一家传太慢。
 *
 * ★ 店名认出来 —— 但**认错了比不猜更坏**：
 *   不猜他还会看一眼，
 *   猜错他根本不知道那家的数跑去了别处。
 *   所以不够像就不认，把候选摆出来让他选。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const router = read('src/http-router.js');
const ui = read('web/shop-traffic-import-ui.js');
const index = read('web/index.html');

// ── 接口：可以不指定店 ──
// ★ 不指定就按文件名认 ——
//   卖家中心的店铺数据报表里没有店铺 ID，
//   店名只在文件名里。
assert(
  router.includes('identifyShopFromFileName'),
  'the endpoint must be able to find the shop by the file name',
);
assert(
  router.includes('SHOP_NOT_RECOGNISED'),
  'and must say so when it cannot',
);
assert(
  router.includes('listShopsForIdentification'),
  'it needs the shops to compare the name against',
);
// ★ 显式指定了还是照他说的走 ——
//   认错了的时候他还能自己定。
assert(
  router.includes("req.query.target_shop_id !== undefined"),
  'an explicit shop must still win',
);
assert(
  router.includes('recognition'),
  'the preview must say how the shop was decided',
);

// ── 页面：一次好几份 ──
assert(index.includes('multiple'), 'the file input must take several files');
assert(
  index.includes('按文件名自动认店'),
  'and the default must be to find the shop by the file name',
);
assert(ui.includes('Array.from(fileInput.files || [])'), 'every file must be read');
assert(ui.includes('data-pick'), 'the ones that cannot be found must be offered a choice');
assert(ui.includes('识别') || ui.includes('认的'), 'and it must say how it was decided');

// ★ 换了店，之前那份预览就不作数了 ——
//   那是给另一家店的数。
assert(
  ui.includes('targetSelect') && ui.includes('forced'),
  'choosing one shop for all of them must be possible',
);

console.log('Several reports at once, and the shop is found in the name: ok');
