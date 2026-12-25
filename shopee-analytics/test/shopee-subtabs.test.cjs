'use strict';

/**
 * 平台接入 → Shopee 子页签内的二级分区：
 * 授权与店铺 / 数据概览 / 数据健康矩阵 / 能力边界与说明，
 * 四块内容必须各归其位、一次只展示一块，不能又平铺成一条长页。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const connections = read('web/platform-connections-ui-v1.js');
const optimization = read('web/optimization-ui.js');
const css = read('web/styles.css');

const start = connections.indexOf('modal.innerHTML = `');
assert(start >= 0, 'the modal template is missing');
const bodyStart = start + 'modal.innerHTML = `'.length;
const end = connections.indexOf('`;', bodyStart);
const html = connections.slice(bodyStart, end);

// 用与结构测试相同的标签栈确认各合并块落在哪个分区里。
const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
const TAG = /<(\/?)(div|section|details|button|p|span|ul|dl|nav|header|article|main|h[1-6]|label|select)\b([^>]*)>/gi;
const ID = /\bid="([^"]+)"/;
const parents = new Map();
const stack = [];
let match;
while ((match = TAG.exec(html)) !== null) {
  const closing = match[1] === '/';
  const tag = match[2].toLowerCase();
  if (VOID.has(tag)) continue;
  if (!closing) {
    const idMatch = ID.exec(match[3]);
    const id = idMatch ? idMatch[1] : null;
    parents.set(id || `@${TAG.lastIndex}`, stack.length ? stack[stack.length - 1].id : null);
    stack.push({ tag, id });
  } else {
    assert(stack.length > 0, `unexpected </${tag}>`);
    const top = stack.pop();
    assert.strictEqual(top.tag, tag, `</${tag}> closes <${top.tag}>`);
  }
}
assert.deepStrictEqual(stack, [], 'unclosed elements in the modal template');

const subs = ['auth', 'overview', 'matrix', 'guide'];
for (const sub of subs) {
  assert(parents.has(`shopeeSubTab${sub[0].toUpperCase()}${sub.slice(1)}`), `#shopeeSubTab${sub} button missing`);
  assert.strictEqual(parents.get(`shopeeSub${sub[0].toUpperCase()}${sub.slice(1)}`), 'platformPanelShopee',
    `#shopeeSub${sub} must be a direct child of the Shopee panel`);
}
assert.strictEqual(parents.get('shopeeSubAuth'), 'platformPanelShopee');
assert.strictEqual(parents.get('shopeeSubOverview'), 'platformPanelShopee');
assert.strictEqual(parents.get('shopeeSubMatrix'), 'platformPanelShopee');
assert.strictEqual(parents.get('shopeeSubGuide'), 'platformPanelShopee');

// 四块合并内容分别落在对应分区内，不再平铺在同一层。
for (const [id, parent] of [
  ['shopeeErpOverview', 'shopeeSubOverview'],
  ['shopeeSubMatrix', 'platformPanelShopee'],
  ['shopeeCapabilityGuide', 'shopeeSubGuide'],
]) {
  assert.strictEqual(parents.get(id), parent, `#${id} must be inside #${parent}`);
}
const shopeeStart = html.indexOf('id="platformPanelShopee"');
const tiktokStart = html.indexOf('id="platformPanelTiktok"');
const shopeeHtml = html.slice(shopeeStart, tiktokStart);
assert.match(shopeeHtml, /<section class="shopee-subpanel"[^>]*data-shopee-subpanel="auth"/, 'auth is visible by default');
assert.match(shopeeHtml, /<section class="shopee-subpanel hidden"[^>]*data-shopee-subpanel="overview"/);
assert.match(shopeeHtml, /<section class="shopee-subpanel hidden"[^>]*data-shopee-subpanel="matrix"/);
assert.match(shopeeHtml, /<section class="shopee-subpanel hidden"[^>]*data-shopee-subpanel="guide"/);

// 切换逻辑：hidden / aria-selected / sessionStorage / 按需加载。
assert(connections.includes('function showShopeeSub(name)'), 'secondary tab switcher must exist');
assert(connections.includes("panel.classList.toggle('hidden', panel.dataset.shopeeSubpanel !== tab)"), 'switcher must hide other subpanels');
assert(connections.includes("sessionStorage.setItem('shopeeConnectionsSubTab', tab)"), 'switcher must remember the selected subpanel');
assert(connections.includes("const shopeeSubTab = event.target.closest('[data-shopee-subtab]');"), 'click delegation for subpanels must exist');
assert(connections.includes('showShopeeSub(rememberedSub)'), 'opening Shopee must restore the remembered subpanel');

// 数据健康矩阵动态挂载到 matrix 分区，而不是平铺在面板里。
assert(optimization.includes("panel.querySelector('#shopeeSubMatrix')"), 'matrix host must mount inside the matrix subpanel');
assert(optimization.includes('sub.appendChild(host)'), 'matrix host must be appended to the matrix subpanel');
assert(css.includes('.platform-modal .shopee-subtabs{'), 'secondary tab strip needs styles');
assert(css.includes('.platform-modal .shopee-subpanel.hidden{display:none}'), 'hidden subpanels must not take space');

console.log('shopee subtabs: four sections, balanced markup, switcher and styles present');
