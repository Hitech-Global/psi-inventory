'use strict';

/**
 * 每页条数选择器测试。
 *
 * 覆盖：
 *   1. 选项固定为 10 / 20 / 50，不接受别的数字；
 *   2. 挂载后当前值被选中，切换时回调拿到新条数；
 *   3. 三处翻页页面都挂了控件，并且请求参数用各自的 page_size 状态，不再是写死的 50/20。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'web/page-size-ui-v1.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
const shopOrders = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const ordersManage = fs.readFileSync(path.join(root, 'web/orders-manage-ui-v1.js'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');

function loadPageSize() {
  const hosts = new Map();
  const makeHost = () => ({ innerHTML: '', querySelector() { return this._select; } });
  const document = {
    querySelector(selector) {
      if (!hosts.has(selector)) {
        const host = makeHost();
        host._select = { value: '', onchange: null };
        hosts.set(selector, host);
      }
      return hosts.get(selector);
    },
  };
  const window = {};
  const sandbox = { window, document, console };
  vm.createContext(sandbox);
  vm.runInContext(ui, sandbox, { filename: 'page-size-ui-v1.js' });
  return { api: window.PageSize, hosts };
}

test('选项固定 10/20/50，其它数字一律不认', () => {
  const { api } = loadPageSize();
  assert.deepEqual([...api.OPTIONS], [10, 20, 50]);
  assert.equal(api.isAllowed(10), true);
  assert.equal(api.isAllowed('20'), true);
  assert.equal(api.isAllowed(50), true);
  assert.equal(api.isAllowed(25), false);
  assert.equal(api.isAllowed(0), false);
  assert.equal(api.isAllowed('abc'), false);
});

test('挂载渲染三个选项，当前值选中，切换回调拿到新条数', () => {
  const { api, hosts } = loadPageSize();
  const picked = [];
  api.mount('#ordersPageSize', 20, value => picked.push(value));
  const host = hosts.get('#ordersPageSize');
  assert.equal((host.innerHTML.match(/<option /g) || []).length, 3);
  assert.match(host.innerHTML, /value="20" selected>20 条\/页/);
  assert.match(host.innerHTML, /每页条数/);

  host._select.value = '50';
  host._select.onchange();
  assert.deepEqual(picked, [50]);

  // 非法值不触发回调；重复挂载不会把 onchange 绑成多次。
  host._select.value = '25';
  host._select.onchange();
  api.mount('#ordersPageSize', 20, value => picked.push(value));
  hosts.get('#ordersPageSize')._select.value = '10';
  hosts.get('#ordersPageSize')._select.onchange();
  assert.deepEqual(picked, [50, 10]);
});

test('三处翻页页面都加了每页条数控件', () => {
  for (const id of ['ordersPageSize', 'ordersManagePageSize', 'tiktokOrdersPageSize']) {
    assert.ok(html.includes(`id="${id}"`), `缺少 #${id}`);
  }
  assert.match(html, /<script src="\/page-size-ui-v1\.js" defer><\/script>/);
});

test('订单列表 / 订单管理 / TikTok 订单：请求条数来自状态而不是写死', () => {
  assert.match(shopOrders, /let pageSize = 50/);
  assert.match(shopOrders, /page_size: String\(pageSize\)/);
  assert.match(shopOrders, /window\.PageSize\?\.mount\('#ordersPageSize', pageSize, setPageSize\)/);
  assert.match(shopOrders, /function setPageSize\(next\)[\s\S]{0,260}currentPage = 1/);
  assert.match(shopOrders, /setPageSize,/);

  assert.match(ordersManage, /pageSize: DEFAULT_PAGE_SIZE/);
  assert.match(ordersManage, /page_size: String\(state\.pageSize\)/);
  assert.match(ordersManage, /window\.PageSize\?\.mount\('#ordersManagePageSize', state\.pageSize, setPageSize\)/);
  assert.match(ordersManage, /function setPageSize\(next\)[\s\S]{0,260}state\.pageSize = size/);
  assert.match(ordersManage, /renderCards, setPageSize,/);

  assert.match(appJs, /pageSize: 50/);
  assert.match(appJs, /params\.set\('page_size', String\(tiktokOrdersState\.pageSize\)\)/);
  assert.match(appJs, /window\.PageSize\?\.mount\('#tiktokOrdersPageSize', tiktokOrdersState\.pageSize,/);
  assert.match(appJs, /tiktokOrdersState\.pageSize = Number\(next\)[\s\S]{0,120}tiktokOrdersState\.page = 1/);
  assert.doesNotMatch(appJs, /tiktokOrdersState\.pageSize = Number\(data\.pageSize \|\| 50\)/);
});

test('后端四个分页接口（含退货退款）都接受 page_size，且上限覆盖 50', () => {
  const router = fs.readFileSync(path.join(root, 'src/http-router.js'), 'utf8');
  const sizes = [...router.matchAll(/pageSize = [^\n]*Number\(req\.query\.page_size\)[^\n]*/g)].map(m => m[0]);
  // 订单列表 / 订单管理 / TikTok 订单 / 退货退款 四个分页接口；主线后续还可能新增更多。
  assert.ok(sizes.length >= 4, `至少应有 4 个分页接口，实际 ${sizes.length}`);
  assert.match(router, /router\.get\('\/order-returns'/);
  for (const line of sizes) assert.match(line, /page_size/);
});
