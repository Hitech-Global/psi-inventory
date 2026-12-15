'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ui = fs.readFileSync(path.join(__dirname, '..', 'web', 'ad-channel-ui-v3.js'), 'utf8');
const server = fs.readFileSync(path.join(__dirname, '..', 'src', 'standalone-server.js'), 'utf8');

for (const label of ['Product Card', 'Shop+ Ads', 'Brand Ads', 'Live Ads']) {
  assert(ui.includes(label), `top-level ad channel must include ${label}`);
}

// ★ 这一条以前写的是「徽章上必须有『接口状态待确认』」——
//   那时确实还没查过平台，标一句「待确认」是为了不假装有数据。
// ★ 现在查过了（2026-12-05 用真令牌逐个问过），
//   「待确认」反而成了最没用的三个字：
//   读者不知道下一步该做什么。
// → 不假装有数据的规矩没变，
//   变的是从「待确认」换成了**确定状态 + 下一步**。
assert(ui.includes('不伪造数据'), 'placeholder must explicitly preserve data integrity');
assert(!ui.includes('接口状态待确认'), 'the status has been confirmed — the badge must not still say "pending"');
assert(ui.includes('/api/shopee-analytics/ads/channel-status'), 'the page must read the confirmed status from the server');
assert(ui.includes('读取状态中'), 'while the status is loading it must say so, not pretend to have a conclusion');
// ★ 拿不到数据的两个页签，要把「为什么」用小字备注写在页面上 ——
//   只画一排「—」而不说原因，读者不知道是自己没选好还是平台没接口。
assert(ui.includes('ad-channel-why-note'), 'the placeholder must render a small why-note next to the empty metrics');
assert(ui.includes('为什么拿不到'), 'the why-note must be explicitly labelled');
assert(ui.includes('21 条品牌广告候选路径'), 'Brand Ads must say how the no-endpoint conclusion was verified');
assert(ui.includes('10 条「列出店铺场次」的候选路径'), 'Live Ads must say how the no-endpoint conclusion was verified');
assert(ui.includes('error_not_found'), 'the note must distinguish a missing endpoint from missing permission');
assert(ui.includes('product-card'), 'Product Card must remain the active default channel');
assert(ui.includes("$('.ads-filter-toolbar') || $('.ads-type-tabs')"), 'channel switching must treat the Product Card toolbar as one top-level shell');
assert(ui.includes("const anchor = $('#adsGmsPanel') || $('.ads-filter-toolbar') || productCardParent"), 'channel tabs must anchor at the ads-view level, not inside the Product Card toolbar');
assert(ui.includes('adsView.insertBefore(tabs, anchor)'), 'channel tabs must remain a direct ads-view child');
assert(server.includes('/ad-channel-ui-v3.js'), 'entry HTML must load ad channel UI layer');

console.log('top-level Shopee ad channel UI contract: ok');
