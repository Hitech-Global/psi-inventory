'use strict';

/**
 * 订单明细的「商品明细」表：长商品名不许压到隔壁列上。
 *
 * 用户截图里的问题（2026-12-07）：
 *   平台返回的商品名是 180 个字符的英文长句（"Netac Flashdisk U185 USB 2.0
 *   Flash Drive 8GB/16GB/... In-vehicle media players and Digital media players"），
 *   固定列宽的表格里它不换行，横着铺过去，
 *   把 SKU、数量、金额几列的字全压在一起 —— 一眼看不清哪个数配哪个商品。
 *   表头下方还多出一排 ▲/▼，是全局排序脚本给每一张表都塞的按钮。
 *
 * 这里锁三件事：
 *   1. 商品明细表不进全局排序（表头带 data-no-sort）；
 *   2. 商品名保留 title 全文，夹行显示也不丢信息；
 *   3. 表有专用类与显式列宽，长名允许断行、首列横向固定。
 */

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildOrderDetail } = require('../src/order-detail');

const root = path.join(__dirname, '..');
const ordersSource = fs.readFileSync(path.join(root, 'web/shop-orders-ui-v1.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8');
const sortSource = fs.readFileSync(path.join(root, 'web/table-sort-v1.js'), 'utf8');

const LONG_NAME = 'Netac Flashdisk U185 USB 2.0 Flash Drive 8GB/16GB/32GB/64GB/128GB '
  + 'Flash Disk Jump Drive Support PC Smart TV In-vehicle media players and Digital media players';

function makeNode() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', textContent: '', className: '', dataset: {}, style: {},
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
    },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    closest() { return null; }, setAttribute() {}, removeAttribute() {},
    querySelectorAll() { return []; },
    disabled: false,
  };
}

function createSandbox(fetchImpl) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      if (!nodes[selector]) nodes[selector] = makeNode();
      return nodes[selector];
    },
    addEventListener() {}, createElement() { return makeNode(); }, body: makeNode(),
  };
  const window = { addEventListener() {} };
  window.window = window;
  const sandbox = { window, document, console, URLSearchParams, fetch: fetchImpl };
  vm.createContext(sandbox);
  vm.runInContext(source(ordersSource), sandbox, { filename: 'shop-orders-ui-v1.js' });
  assert.ok(window.ShopeeOrders, 'ShopeeOrders 没有暴露出来');
  return { nodes, api: window.ShopeeOrders };
}

function source(text) { return text; }

const ORDER = {
  shop_id: '1326456001', order_sn: '26120679JYVFWE', order_status: 'READY_TO_SHIP',
  create_time: 1764930000, update_time: 1764930000,
  currency: 'IDR', total_amount: '64399',
  raw_json: { currency: 'IDR', region: 'ID', cod: false },
};
const DB_ITEMS = [{
  item_id: 1, model_id: 2, item_sku: 'SKU-1', model_sku: 'N1301B5K-808C-20WH',
  quantity: 1, original_price: 103800, unit_price: 103100, raw_json: {},
}];
const ESCROW = {
  order_income: {
    buyer_total_amount: 64399,
    escrow_amount: 88446,
    commission_fee: 3254,
    seller_transaction_fee: 0,
    order_ams_commission_fee: 0,
    buyer_payment_method: 'Cash on Delivery',
    buyer_paid_shipping_fee: 3500,
    items: [{
      item_id: 1, model_id: 2, item_name: LONG_NAME, model_sku: 'N1301B5K-808C-20WH',
      quantity_purchased: 1, original_price: 103800, selling_price: 103100,
      discounted_price: 103100, seller_discount: 5900, shopee_discount: 0,
      voucher_from_seller: 39700, voucher_from_shopee: 0, ams_commission_fee: 0,
    }],
  },
  buyer_payment_info: { buyer_paid_shipping_fee: 3500 },
};

function detail() {
  return buildOrderDetail({
    order: ORDER,
    dbItems: DB_ITEMS,
    escrow: ESCROW,
    detail: { payment_method: 'Cash on Delivery' },
    fetchedAt: '2026-12-07T03:05:00.000Z',
  });
}

test('商品明细表退出全局排序：表头都带 data-no-sort', async () => {
  const { nodes, api } = createSandbox(async () => ({ ok: true, status: 200, json: async () => detail() }));
  await api.openOrderDetail(1326456001, '26120679JYVFWE', 'Netac Indonesia Official');
  const html = nodes['#orderDetailBody'].innerHTML;
  const table = html.slice(html.indexOf('order-detail-items-table'));
  assert.ok(table.length, '商品明细表要带自己的类');
  const heads = table.slice(0, table.indexOf('</thead>')).match(/<th\b[^>]*>/g) || [];
  assert.equal(heads.length, 12, '商品明细是 12 列');
  for (const th of heads) {
    assert.match(th, /data-no-sort/, `表头必须带 data-no-sort，否则全局排序会塞进 ▲/▼：${th}`);
  }
});

test('全局排序脚本尊重 data-no-sort（这正是上面那条能生效的原因）', () => {
  assert.match(sortSource, /th:not\(\[data-no-sort\]\)/);
});

test('长商品名带 title 全文：夹行显示也不丢信息', async () => {
  const { nodes, api } = createSandbox(async () => ({ ok: true, status: 200, json: async () => detail() }));
  await api.openOrderDetail(1326456001, '26120679JYVFWE', 'Netac Indonesia Official');
  const html = nodes['#orderDetailBody'].innerHTML;
  assert.match(html, /<strong title="Netac Flashdisk U185/, '商品名要带 title 全文');
  assert.ok(html.includes('N1301B5K-808C-20WH'), 'SKU 也要在');
});

test('商品明细表有专用列宽与断行规则，长名不会压到隔壁列', () => {
  assert.match(css, /\.order-detail-items-table/, '要有专用类');
  assert.match(css, /\.order-detail-items-table th:nth-child\(1\)\{width:\d+px\}/, '第一列要有显式宽度');
  assert.match(css, /\.order-detail-table-wrap \.order-detail-items-table\{min-width:\d+px\}/, '整表要有最小宽度');
  assert.match(css, /\.order-detail-items-table tbody td\{[^}]*overflow-wrap:anywhere/, '单元格要允许断行');
  assert.match(css, /\.order-detail-items-table thead th:first-child\{position:sticky;left:0/, '商品列横向固定');
  assert.match(css, /\.order-detail-items-table tbody td:first-child\{position:sticky;left:0/, '商品列横向固定');
  assert.doesNotMatch(css, /\.order-detail-items-table \.order-detail-item strong\{[^}]*-webkit-line-clamp/,
    '商品名不夹行：实测夹行会把长英文名截在词中间（“…Flash Driv”后面直接跳到“8GB”，中间一截没了）');
});

test('★ 表格内容必须撤掉继承来的 white-space:nowrap', () => {
  // 弹窗容器带着 nowrap（防止按钮折行），white-space 会继承下来：
  //   nowrap 之下 overflow-wrap:anywhere 完全无效，
  //   平台返回的长商品名就一个字不换地横着铺，把 SKU、数量、金额全压住。
  //   这是「信息重叠」真正的根因，必须由表自己把 nowrap 撤掉。
  assert.match(css, /\.order-detail-items-table tbody td,[^}]*\{white-space:normal\}/,
    '商品明细表的单元格要显式写 white-space:normal');
  assert.match(css, /\.order-detail-items-table \.order-detail-item strong,[^}]*\{white-space:normal\}/,
    '商品名也要 white-space:normal');
});

/**
 * 商品行要有商品图 —— 按 Shopee 订单后台「Payment Information」那一块的排法：
 * 左边一张缩略图，右边商品名与规格（灰色小字）。
 *
 * 用户截图（2026-12-14）：我们的付款信息里「商品」列只有一段文字，
 * 而 Shopee 后台那一块左边有一张缩略图 —— 核对订单时图比名字更快认出来。
 *
 * 图是平台给的 image_info.image_url（订单明细 get_order_detail 的原样存档），
 * 不是我们自己拼的链接；取不到就空着，不拿别处的图凑。
 */
test('★ 商品行按后台格式带上缩略图', () => {
  const { buildItemRows } = require('../src/order-detail');
  const mk = raw => buildItemRows(
    [{ item_id: 1, model_id: 2, item_sku: 'X', quantity: 1, raw_json: raw }], [])[0];

  // 平台的 image_info 有两种形状，外加两处备选
  assert.equal(mk({ image_info: { image_url: 'https://cf.shopee.com.my/file/a_tn' } }).imageUrl,
    'https://cf.shopee.com.my/file/a_tn');
  assert.equal(mk({ image_info: { image_url: ['https://a/1_tn', 'https://a/2_tn'] } }).imageUrl,
    'https://a/1_tn');
  assert.equal(mk({ model_info: { model_image: ['https://a/m_tn'] } }).imageUrl, 'https://a/m_tn');
  // 没有图就是没有 —— 不能拿别处的图凑
  assert.equal(mk({ item_name: 'T' }).imageUrl, '');
  assert.equal(mk({ image_info: { image_url: '' } }).imageUrl, '');

  // 前端：窄表与宽表都要画出来
  assert.match(ordersSource, /order-detail-item-thumb/, '商品行要画缩略图');
  assert.match(ordersSource, /referrerpolicy="no-referrer"/, '图片要带 referrerpolicy，图床常查来源');
  assert.match(ordersSource, /onerror="this\.remove\(\)"/, '图加载不出来时移除，别留碎图标');
  // 样式：固定尺寸 + 裁切填满
  assert.match(css, /\.order-detail-item-thumb\{[^}]*width:40px[^}]*height:40px/, '缩略图要固定尺寸');
  assert.match(css, /\.order-detail-item-thumb\{[^}]*object-fit:cover/, '缩略图要裁切填满');
  // 排法：图在左、文字在右（横向）
  assert.match(css, /\.order-detail-item\{[^}]*flex-direction:row/, '商品行要横排：图在左、文字在右');
});
