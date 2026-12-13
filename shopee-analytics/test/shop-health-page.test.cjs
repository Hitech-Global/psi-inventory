'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const webDir = path.join(__dirname, '..', 'web');
const srcDir = path.join(__dirname, '..', 'src');

test('the page is wired into the shell', () => {
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  const serverJs = fs.readFileSync(path.join(srcDir, 'standalone-server.js'), 'utf8');

  assert.ok(indexHtml.includes('data-view="health"'), 'the tab must exist');
  assert.ok(indexHtml.includes('id="view-health"'), 'the view must exist');
  assert.ok(indexHtml.includes('/shop-health-ui-v1.js'), 'the page script must be loaded');
  assert.ok(appJs.includes("'health'"), 'the view must be one the shell knows');
  assert.ok(appJs.includes('loadShopHealth()'), 'the view must load');
  assert.ok(appJs.includes('/api/shopee-analytics/shop-health'), 'the view must call the endpoint');
  assert.ok(serverJs.includes('/shop-health-ui-v1.js'), 'the script must be served');
});

test('the endpoint is registered and answers for every visible shop', () => {
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');
  assert.ok(router.includes("router.get('/shop-health'"), 'the route must exist');
  // An operator sees only the shops assigned to them.
  assert.ok(router.includes('req.auth.shopIds'), 'the route must narrow to the shops the reader may see');
});

test('the route is given the repository it uses', () => {
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');
  const server = fs.readFileSync(path.join(srcDir, 'standalone-server.js'), 'utf8');
  // A route that uses something the router was not given fails at runtime
  // with a name nobody recognises, and the page it belongs to simply stays
  // empty.
  const factory = router.slice(router.indexOf('function createShopeeAnalyticsRouter'));
  const parameters = factory.slice(0, factory.indexOf('}) {') + 2);
  assert.ok(parameters.includes('shopHealthRepository'), 'the router must be given the health registry');
  assert.ok(server.includes('shopHealthRepository,'), 'the server must pass the health registry on');
  assert.ok(server.includes('new ShopeeShopHealthRepository({ pool })'), 'the server must build it');
});

test('the page tells the platform\'s standard from the figure', () => {
  const healthUi = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');
  assert.ok(healthUi.includes('target'), 'the standard must be shown with the figure');
  // The detail names the measure as the page names it, in the heading
  // above it — not by the key it is stored under, and not again in every
  // row of it.
  assert.ok(healthUi.includes('metricLabel(metricKey)'), 'the detail must name the measure the way the page names it');
  // The summary counts the shops, the table lists them; the two must not
  // claim the same thing under different names.
  assert.ok(healthUi.includes("label: '店铺总数'"), 'the summary must count the shops');
  // The standard is written the same way as the figure: a standard of five
  // per cent must not be shown as a fifth of a per cent, or the two cannot
  // be read against each other.
  assert.ok(healthUi.includes('formatValue(measure.target, measure.kind)'), 'the standard must be written the way the figure is');
  assert.ok(healthUi.includes('exportCsv'), 'the page must offer an export');
  assert.ok(healthUi.includes('text/csv'), 'the export must be a csv');
});

test('the page lists every shop, whether or not it has been read yet', () => {
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');
  // The page is about the shops. A shop that has not been read yet is part
  // of the answer, not an omission from it — and a table of gaps would read
  // as a shop that was measured and found wanting.
  assert.ok(router.includes('rows: allShops'), 'the table must list the shops without readings too');
  assert.ok(router.includes("status: 'unconnected'"), 'a shop without a reading must say so');
});

test('what the products drew is shown on the funnel page', () => {
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const funnelUi = fs.readFileSync(path.join(webDir, 'funnel-ui-v1.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  assert.ok(indexHtml.includes('id="funnelProductsPanel"'), 'the panel must exist');
  assert.ok(indexHtml.includes('id="funnelProductsBody"'), 'the table must exist');
  assert.ok(funnelUi.includes('renderProducts'), 'the panel must be filled');
  assert.ok(funnelUi.includes('addToCartVisitors'), 'the basket must be shown');
  assert.ok(funnelUi.includes('productPageViews'), 'the pages must be shown');
  assert.ok(funnelUi.includes('likes'), 'what was saved must be shown');
  assert.ok(appJs.includes('/api/shopee-analytics/product-traffic'), 'the panel must ask for them');
  // These are the figures for the whole period, not for each day, and the
  // page has to say so — otherwise they are read against the days above.
  assert.ok(funnelUi.includes('不是逐日数据'), 'the page must say the figures are for the period');
});

test('the products can be put in order, and the ones that were lost are named', () => {
  const indexHtml = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  const funnelUi = fs.readFileSync(path.join(webDir, 'funnel-ui-v1.js'), 'utf8');
  const evaluation = require('../src/shop-health-evaluation');

  assert.ok(indexHtml.includes('id="funnelDropoffs"'), 'the list must have somewhere to go');
  assert.ok(funnelUi.includes('data-sort-key'), 'the headings must be clickable');
  assert.ok(funnelUi.includes('toggleProductSort'), 'clicking must change the order');
  assert.ok(funnelUi.includes('renderDropoffs'), 'the lost ones must be shown');

  // A figure the shop did not report is not a zero, so it goes to the end
  // whichever way the order runs.
  assert.ok(funnelUi.includes('leftMissing'), 'a missing figure must go to the end');

  // The rule: enough people put it in the basket for it to be a pattern,
  // and too few of them bought it for it to count as having been lost.
  const found = evaluation.findAddToCartDropoffs([
    { itemId: 'A', addToCartVisitors: 2367, buyers: 710 },
    { itemId: 'B', addToCartVisitors: 397, buyers: 75 },
    { itemId: 'C', addToCartVisitors: 20, buyers: 1 },
    { itemId: 'D', addToCartVisitors: 300, buyers: null },
  ]);
  const ids = found.map(row => row.itemId);
  assert.deepEqual(ids, ['A', 'B'], 'only the ones with enough in the basket and too few buying');
  assert.equal(found[0].lostVisitors, 1657);
  assert.equal(found[1].buyerRate < 0.4, true);
});

test('the products people looked at and left are named', () => {
  const evaluation = require('../src/shop-health-evaluation');
  const found = evaluation.findHighBounceLowConversion([
    // Drawn a crowd and sent it away again: 520 came, 211 left, two sold.
    { itemId: 'A', productVisitors: 520, bounceRate: 0.406, bounceVisitors: 211, unitsSold: 2 },
    // High bounce, but it sells: the rate is not the fault here.
    { itemId: 'B', productVisitors: 11619, bounceRate: 0.158, bounceVisitors: 1839, unitsSold: 1563 },
    // Two people and a high rate is not a pattern.
    { itemId: 'C', productVisitors: 50, bounceRate: 0.5, bounceVisitors: 25, unitsSold: 1 },
    // Nothing reported is not a fault either.
    { itemId: 'D', productVisitors: 800, bounceRate: null, unitsSold: null },
  ]);
  assert.deepEqual(found.map(row => row.itemId), ['A'],
    'only the one that drew a crowd and sent it away again');
  assert.equal(found[0].bounceVisitors, 211);
});

test('the products can be read as families, and the diagnosis says what they say', () => {
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');
  const repository = fs.readFileSync(path.join(srcDir, 'shop-health-repository.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(webDir, 'app.js'), 'utf8');
  const diagnosis = require('../src/portfolio-diagnosis');

  assert.ok(repository.includes('async listProductTrafficByParentSku'), 'the families must be readable');
  assert.ok(router.includes('by_parent'), 'the route must offer them');
  assert.ok(appJs.includes('by_parent=1'), 'the page must ask for them');
  // The figures come from the products' own rows: a product's row already
  // says what its variations said together, so adding both counts twice.
  assert.ok(repository.includes('rowKind: \'PRODUCT\''), 'the families must be built from the products\' rows');

  // What the products say reaches the diagnosis, and it is said without
  // guessing why.
  const result = diagnosis.diagnoseRow({ sales: 100 }, { sales: 80 }, {
    products: [
      { itemId: 'A', itemName: 'A', addToCartVisitors: 2367, buyers: 710 },
      { itemId: 'B', itemName: 'B', productVisitors: 520, bounceRate: 0.406, bounceVisitors: 211, unitsSold: 2 },
    ],
  });
  const codes = result.signals.map(entry => entry.code);
  assert.ok(codes.includes('ADD_TO_CART_NOT_CONVERTED'), 'the basket that was not bought must be said');
  assert.ok(codes.includes('HIGH_BOUNCE_LOW_CONVERSION'), 'the pages that sent people away must be said');
  assert.ok(result.productDiagnosis, 'the products themselves must be named');
});


test('the detail is held against the figure it belongs to and shown on request', () => {
  const healthUi = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');
  // The detail used to be listed below the table for every shop at once.
  // It now belongs to the figure it explains.
  assert.ok(healthUi.includes('function groupEvents'), 'the detail must be held against the figure');
  assert.ok(healthUi.includes('data-metric='), 'a figure with detail must say which figure');
  assert.ok(healthUi.includes('function toggleDetail'), 'clicking must open the detail');
  assert.ok(healthUi.includes('health-detail-row'), 'the detail must open in a row beneath');
  // And it is not laid out on the page before it is wanted.
  assert.ok(!healthUi.includes('class=\"health-events\"'), 'the detail must not be a block of its own');
});

test('the country is the first column', () => {
  const healthUi = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');
  const router = fs.readFileSync(path.join(srcDir, 'http-router.js'), 'utf8');

  // ★ 这一页有十三列，横向拖很长 —— 一开始就知道这家店在哪个市场，
  //   比先拖到最左边看店名省事，所以国家排在第一列。
  const head = healthUi.match(/<th scope="col">国家<\/th>[\s\S]*?<th scope="col">店铺<\/th>/);
  assert.ok(head, 'the country column must come before the shop column');
  const row = healthUi.match(/<td class="health-country">[\s\S]*?<th scope="row">/);
  assert.ok(row, 'the row must start with the country cell');
  assert.ok(healthUi.includes('function countryOf('), 'the country must be named, not left as a code');

  // The name comes from the one table of country names.
  assert.ok(healthUi.includes('CountryNames.countryLabel'), 'the country name must come from the shared table');
  assert.ok(router.includes('countryName: countryName(reading.countryCode)'), 'the row must carry the country name');

  // The export says the same thing as the table.
  assert.ok(healthUi.includes("const head = ['国家', '店铺', '店铺ID', '状态'"), 'the export must start with the country');
  // And the empty-state row has to span every column, including the new one.
  assert.ok(healthUi.includes('colspan="${measures.length + 6}"'), 'the empty row must span the country column too');
});

test('an empty figure says why it is empty', () => {
  const healthUi = fs.readFileSync(path.join(webDir, 'shop-health-ui-v1.js'), 'utf8');

  // ★ 平台在 metric_list 里把这项指标列出来了、但 current_period 是 null ——
  //   那是「平台没给读数」。而「这家店还没读到读数」是另一回事。
  //   两者在页面上都是一个破折号，不说清楚读者只能猜。
  assert.ok(healthUi.includes('function missingReason('), 'there must be a reason for an empty figure');
  // ★ 要匹配**调用点**，不是函数定义 ——
  //   `includes('missingReason(row, measure)')` 也会匹配
  //   `function missingReason(row, measure)`，把调用删了照样通过。
  assert.match(
    healthUi,
    /reason\s*=\s*[^;]*missingReason\(row,\s*measure\)/,
    'the reason must reach the cell',
  );
  assert.ok(healthUi.includes('平台这次没有返回'), 'the reason must say the platform gave no reading');

  // The violation column has its own reason: the platform's violation
  // counters came back empty, which is not the same as "no violations".
  assert.ok(healthUi.includes('平台这次没有返回违规计数'), 'the violation column must say why it is empty');
});
