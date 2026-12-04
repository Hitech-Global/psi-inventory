'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repoRoot = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(repoRoot, 'assets/ci-single-date-filter.js'), 'utf8');
const index = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');

function makeContext() {
  const fields = {
    'ci-date-filter-from': { value: '' },
    'ci-date-filter-to': { value: '' },
    'ci-date-filter-calendar': { innerHTML: '' },
    'ci-date-filter-value': { textContent: '', title: '' },
    'ci-purchase-summary': { innerHTML: '' },
    'ci-table': { innerHTML: '' }
  };
  const context = {
    document: {
      readyState: 'loading',
      getElementById(id) { return fields[id] || null; },
      addEventListener() {}
    },
    renderUnifiedCITable(operational, historical) {
      context.lastTableArgs = { operational, historical };
      return 'rendered:' + operational.length + '/' + historical.length;
    },
    renderPurchaseAmountSummary(summary) {
      context.lastSummary = summary;
      return 'summary';
    },
    lang: 'zh',
    getLang() { return this.lang; },
    t(key, fallback) {
      const translations = {
        en: {
          'field.ci_date': 'CI Date',
          'common.all': 'All',
          'common.clear_date': 'Clear dates',
          'common.done': 'Done',
          'ci.date_range.start': 'Start date',
          'ci.date_range.end': 'End date',
          'ci.date_range.start_placeholder': 'Select start date',
          'ci.date_range.end_placeholder': 'Select end date',
          'ci.date_range.not_selected': 'Not selected',
          'ci.date_range.previous_year': 'Previous year',
          'ci.date_range.previous_month': 'Previous month',
          'ci.date_range.next_month': 'Next month',
          'ci.date_range.next_year': 'Next year',
          'ci.date_range.dialog': 'CI date range'
        },
        id: {
          'field.ci_date': 'Tanggal CI',
          'common.all': 'Semua',
          'common.clear_date': 'Hapus tanggal',
          'common.done': 'Selesai',
          'ci.date_range.start': 'Tanggal mulai',
          'ci.date_range.end': 'Tanggal akhir',
          'ci.date_range.start_placeholder': 'Pilih tanggal mulai',
          'ci.date_range.end_placeholder': 'Pilih tanggal akhir',
          'ci.date_range.not_selected': 'Belum dipilih',
          'ci.date_range.previous_year': 'Tahun sebelumnya',
          'ci.date_range.previous_month': 'Bulan sebelumnya',
          'ci.date_range.next_month': 'Bulan berikutnya',
          'ci.date_range.next_year': 'Tahun berikutnya',
          'ci.date_range.dialog': 'Rentang tanggal CI'
        }
      };
      return (translations[this.lang] && translations[this.lang][key]) || fallback;
    },
    loadCI() {}
  };
  context.window = context;
  vm.runInNewContext(script, context);
  return { context, fields };
}

test('CI list uses a compact dual-month WAC-style range calendar', () => {
  assert.ok(index.includes('assets/ci-single-date-filter.js?v=20261203-1'));
  assert.ok(script.includes('ci-date-filter-panel'));
  assert.ok(script.includes('ci-date-calendar-months'));
  assert.ok(script.includes('ci-date-calendar-selection'));
  assert.ok(script.includes('data-ci-month-delta'));
  assert.ok(script.includes('data-ci-date'));
  assert.ok(script.includes('width:min(640px'));
  assert.ok(script.includes('grid-template-columns:repeat(2,minmax(0,1fr))'));
  assert.ok(script.includes("].join('\\n')"));
  assert.equal(script.includes("].join('\\\\n')"), false);
  assert.ok(script.includes('function selectDate(value)'));
  assert.ok(script.includes('function clearDateRange()'));
  assert.equal(script.includes('type="date"'), false);
  assert.equal(script.includes('showPicker'), false);
  assert.equal(script.includes('.filter-form {'), false);
  assert.equal(script.includes('.filter-group {'), false);
});


test('CI date filter observer only mounts for a new CI form and ignores mutations inside the mounted picker', () => {
  assert.ok(index.includes('assets/ci-single-date-filter.js?v=20261204-1'));
  assert.ok(script.includes('new global.MutationObserver(function (records) {'));
  assert.ok(script.includes("if (form.querySelector('#ci-date-filter-group')) {"));
  assert.ok(script.includes("node.id === 'ci-date-filter-group'"));
  assert.ok(script.includes('record.removedNodes'));
  assert.doesNotMatch(script, /new global\\.MutationObserver\\(function \\(\\) \\{ mount\\(\\); \\}\\)/);
});

test('CI date filter locale refresh does not rewrite unchanged DOM labels', () => {
  const { context, fields } = makeContext();
  function trackedText(initial) {
    let value = initial;
    let writes = 0;
    return {
      get textContent() { return value; },
      set textContent(next) { writes++; value = String(next); },
      get writes() { return writes; }
    };
  }
  const label = trackedText('CI Date');
  const clear = trackedText('Clear dates');
  const done = trackedText('Done');
  const attrs = { 'aria-label': 'CI Date' };
  const trigger = {
    getAttribute(name) { return attrs[name] || null; },
    setAttribute(name, value) { attrs[name] = String(value); }
  };
  const panelAttrs = { 'aria-label': 'CI date range' };
  const panel = {
    style: { display: 'none' },
    getAttribute(name) { return panelAttrs[name] || null; },
    setAttribute(name, value) { panelAttrs[name] = String(value); }
  };
  fields['ci-date-filter-value'].textContent = 'All';
  fields['ci-date-filter-value'].title = 'All';
  fields['ci-date-filter-group'] = {
    querySelector(selector) {
      return {
        'label[for="ci-date-filter-trigger"]': label,
        '#ci-date-filter-trigger': trigger,
        '#ci-date-filter-panel': panel,
        '#ci-date-filter-clear': clear,
        '#ci-date-filter-done': done
      }[selector] || null;
    }
  };

  context.lang = 'en';
  context.__ciDateRangeFilterV2.refreshLocale();
  context.__ciDateRangeFilterV2.refreshLocale();

  assert.equal(label.writes, 0);
  assert.equal(clear.writes, 0);
  assert.equal(done.writes, 0);
  assert.equal(fields['ci-date-filter-calendar'].innerHTML, '');
});

test('forecast date picker exposes localized quick ranges with inclusive and calendar-based dates', () => {
  const { context } = makeContext();
  const actual = JSON.parse(JSON.stringify(
    context.__ciDateRangeFilterV2.buildQuickRanges('2026-12-01', 'zh')
  ));
  assert.deepEqual(actual, [
    { key: 'today', label: '今天', from: '2026-12-01', to: '2026-12-01' },
    { key: 'yesterday', label: '昨天', from: '2026-11-30', to: '2026-11-30' },
    { key: 'last7', label: '最近7天', from: '2026-11-25', to: '2026-12-01' },
    { key: 'last14', label: '最近14天', from: '2026-11-18', to: '2026-12-01' },
    { key: 'last30', label: '最近30天', from: '2026-11-02', to: '2026-12-01' },
    { key: 'thisMonth', label: '本月', from: '2026-12-01', to: '2026-12-01' },
    { key: 'lastMonth', label: '上月', from: '2026-11-01', to: '2026-11-30' },
    { key: 'last6Months', label: '最近半年', from: '2026-06-01', to: '2026-12-01' },
    { key: 'lastYear', label: '最近1年', from: '2025-12-01', to: '2026-12-01' }
  ]);

  const monthEnd = JSON.parse(JSON.stringify(
    context.__ciDateRangeFilterV2.buildQuickRanges('2026-08-31', 'en')
  ));
  assert.equal(monthEnd.find(item => item.key === 'last6Months').from, '2026-02-28');
  assert.equal(monthEnd.find(item => item.key === 'lastYear').from, '2025-08-31');
  assert.equal(monthEnd[0].label, 'Today');

  const indonesian = JSON.parse(JSON.stringify(
    context.__ciDateRangeFilterV2.buildQuickRanges('2026-12-01', 'id')
  ));
  assert.equal(indonesian[0].label, 'Hari ini');
  assert.equal(indonesian[8].label, '1 tahun terakhir');
});

test('CI date picker calendar and trigger labels follow Chinese, English, and Indonesian', () => {
  const { context, fields } = makeContext();
  vm.runInNewContext('window._ciDateCalendarMonth = new Date(2026, 11, 1);', context);

  const groupNodes = {
    'label[for="ci-date-filter-trigger"]': { textContent: '' },
    '#ci-date-filter-trigger': { setAttribute(name, value) { this[name] = value; } },
    '#ci-date-filter-panel': {
      style: { display: 'block' },
      setAttribute(name, value) { this[name] = value; }
    },
    '#ci-date-filter-clear': { textContent: '' },
    '#ci-date-filter-done': { textContent: '' }
  };
  fields['ci-date-filter-group'] = {
    querySelector(selector) { return groupNodes[selector] || null; }
  };

  context.lang = 'en';
  context.__ciDateRangeFilterV2.refreshLocale();
  let html = fields['ci-date-filter-calendar'].innerHTML;
  assert.equal(groupNodes['label[for="ci-date-filter-trigger"]'].textContent, 'CI Date');
  assert.equal(groupNodes['#ci-date-filter-trigger']['aria-label'], 'CI Date');
  assert.equal(groupNodes['#ci-date-filter-panel']['aria-label'], 'CI date range');
  assert.equal(groupNodes['#ci-date-filter-clear'].textContent, 'Clear dates');
  assert.equal(groupNodes['#ci-date-filter-done'].textContent, 'Done');
  for (const label of ['Start date', 'End date', 'Select start date', 'Not selected', 'December 2026', 'January 2027', 'Sun', 'Mon', 'Previous year', 'Next year']) {
    assert.ok(html.includes(label), 'English calendar should include ' + label);
  }
  context.__ciDateRangeFilterV2.updateDateRangeLabel();
  assert.equal(fields['ci-date-filter-value'].textContent, 'All');
  fields['ci-date-filter-from'].value = '2026-12-03';
  context.__ciDateRangeFilterV2.updateDateRangeLabel();
  assert.equal(fields['ci-date-filter-value'].textContent, 'From 2026-12-03');

  fields['ci-date-filter-from'].value = '';
  fields['ci-date-filter-to'].value = '';
  context.lang = 'id';
  context.__ciDateRangeFilterV2.refreshLocale();
  html = fields['ci-date-filter-calendar'].innerHTML;
  assert.equal(groupNodes['#ci-date-filter-clear'].textContent, 'Hapus tanggal');
  assert.equal(groupNodes['#ci-date-filter-done'].textContent, 'Selesai');
  for (const label of ['Tanggal mulai', 'Tanggal akhir', 'Pilih tanggal mulai', 'Belum dipilih', 'Desember 2026', 'Januari 2027', 'Min', 'Sen', 'Tahun sebelumnya', 'Bulan berikutnya']) {
    assert.ok(html.includes(label), 'Indonesian calendar should include ' + label);
  }
  fields['ci-date-filter-from'].value = '2026-12-03';
  context.__ciDateRangeFilterV2.updateDateRangeLabel();
  assert.equal(fields['ci-date-filter-value'].textContent, 'Mulai 2026-12-03');

  fields['ci-date-filter-from'].value = '';
  context.lang = 'zh';
  context.__ciDateRangeFilterV2.renderCalendar();
  html = fields['ci-date-filter-calendar'].innerHTML;
  for (const label of ['开始日期', '结束日期', '选择开始日期', '未选择', '2026 年 12 月', '2027 年 1 月', '日', '一', '上一年', '下个月']) {
    assert.ok(html.includes(label), 'Chinese calendar should include ' + label);
  }
  fields['ci-date-filter-from'].value = '2026-12-03';
  context.__ciDateRangeFilterV2.updateDateRangeLabel();
  assert.equal(fields['ci-date-filter-value'].textContent, '2026-12-03 起');
});

test('date range filters operational and historical CI rows inclusively and syncs totals', () => {
  const { context, fields } = makeContext();
  const operational = [
    { id: 'op-1', ci_date: '2026-11-05', currency: 'RMB', goods_amount: 100, ci_status: 'completed' },
    { id: 'op-2', ci_date: '2026-11-06', currency: 'RMB', goods_amount: 300, ci_status: 'completed' },
    { id: 'op-3', ci_date: '2026-11-05T12:00:00Z', currency: 'USD', goods_amount: 20, ci_status: 'completed' },
    { id: 'op-4', ci_date: '2026-11-05', currency: 'RMB', goods_amount: 999, ci_status: 'cancelled' },
    { id: 'op-5', ci_date: '', currency: 'RMB', goods_amount: 50, ci_status: 'completed' }
  ];
  const historical = [
    { id: 'hist-1', ci_date: '2026-11-05', currency: 'USD', gross_goods_amount: 40 },
    { id: 'hist-2', ci_date: '2026-11-06', currency: 'RMB', gross_goods_amount: 60 }
  ];

  context.renderUnifiedCITable(operational, historical);
  context.renderPurchaseAmountSummary({
    operationalRows: operational,
    historicalRows: historical,
    rmb_note: 'test note'
  });

  fields['ci-date-filter-from'].value = '2026-11-05';
  fields['ci-date-filter-to'].value = '2026-11-06';
  context.__ciDateRangeFilterV2.renderLatest();

  assert.deepEqual(Array.from(context.lastTableArgs.operational, row => row.id), ['op-1', 'op-2', 'op-3', 'op-4']);
  assert.deepEqual(Array.from(context.lastTableArgs.historical, row => row.id), ['hist-1', 'hist-2']);
  assert.equal(context.lastSummary.operational.count, 3);
  assert.equal(context.lastSummary.historical.count, 2);
  assert.deepEqual(Array.from(context.lastSummary.operationalRows, row => row.id), ['op-1', 'op-2', 'op-3']);
  assert.deepEqual(Array.from(context.lastSummary.historicalRows, row => row.id), ['hist-1', 'hist-2']);
  assert.equal(context.lastSummary.rmb_note, 'test note');
  assert.equal(context.lastSummary.total.count, 5);
  assert.deepEqual(
    Array.from(context.lastSummary.total.by_currency, item => [item.currency, item.amount]),
    [['RMB', 460], ['USD', 60]]
  );

  fields['ci-date-filter-to'].value = '2026-11-05';
  context.__ciDateRangeFilterV2.renderLatest();
  assert.deepEqual(Array.from(context.lastTableArgs.operational, row => row.id), ['op-1', 'op-3', 'op-4']);
  assert.deepEqual(Array.from(context.lastTableArgs.historical, row => row.id), ['hist-1']);
  assert.equal(context.lastSummary.operational.count, 2);
  assert.equal(context.lastSummary.total.count, 3);
  assert.deepEqual(Array.from(context.lastSummary.operationalRows, row => row.id), ['op-1', 'op-3']);
  assert.deepEqual(Array.from(context.lastSummary.historicalRows, row => row.id), ['hist-1']);
  assert.deepEqual(
    Array.from(context.lastSummary.total.by_currency, item => [item.currency, item.amount]),
    [['RMB', 100], ['USD', 60]]
  );
});

test('open-ended date ranges work and choosing an earlier end date orders the range', () => {
  const { context, fields } = makeContext();
  const operational = [
    { id: 'before', ci_date: '2026-11-04', currency: 'RMB', goods_amount: 10, ci_status: 'completed' },
    { id: 'start', ci_date: '2026-11-05', currency: 'RMB', goods_amount: 20, ci_status: 'completed' },
    { id: 'end', ci_date: '2026-11-06', currency: 'RMB', goods_amount: 30, ci_status: 'completed' },
    { id: 'after', ci_date: '2026-11-07', currency: 'RMB', goods_amount: 40, ci_status: 'completed' }
  ];
  context.renderUnifiedCITable(operational, []);
  context.renderPurchaseAmountSummary(operational, []);

  fields['ci-date-filter-from'].value = '2026-11-06';
  context.__ciDateRangeFilterV2.renderLatest();
  assert.deepEqual(Array.from(context.lastTableArgs.operational, row => row.id), ['end', 'after']);

  fields['ci-date-filter-from'].value = '';
  fields['ci-date-filter-to'].value = '2026-11-05';
  context.__ciDateRangeFilterV2.renderLatest();
  assert.deepEqual(Array.from(context.lastTableArgs.operational, row => row.id), ['before', 'start']);

  fields['ci-date-filter-from'].value = '';
  fields['ci-date-filter-to'].value = '';
  context.__ciDateRangeFilterV2.selectDate('2026-11-06');
  context.__ciDateRangeFilterV2.selectDate('2026-11-05');
  assert.equal(fields['ci-date-filter-from'].value, '2026-11-05');
  assert.equal(fields['ci-date-filter-to'].value, '2026-11-06');
  assert.equal(fields['ci-date-filter-value'].textContent, '2026-11-05 至 2026-11-06');

  context.__ciDateRangeFilterV2.selectDate('2026-11-08');
  assert.equal(fields['ci-date-filter-from'].value, '2026-11-08');
  assert.equal(fields['ci-date-filter-to'].value, '');
});

test('clearing the range restores all currently loaded CI rows and totals', () => {
  const { context, fields } = makeContext();
  const operational = [
    { id: 'op-1', ci_date: '2026-11-05', currency: 'RMB', goods_amount: 100, ci_status: 'completed' },
    { id: 'op-2', ci_date: '2026-11-06', currency: 'RMB', goods_amount: 300, ci_status: 'completed' }
  ];
  const historical = [
    { id: 'hist-1', ci_date: '2026-11-05', currency: 'USD', gross_goods_amount: 40 }
  ];
  context.renderUnifiedCITable(operational, historical);
  context.renderPurchaseAmountSummary({
    operationalRows: operational,
    historicalRows: historical,
    rmb_note: 'test note'
  });

  fields['ci-date-filter-from'].value = '2026-11-05';
  fields['ci-date-filter-to'].value = '2026-11-05';
  context.__ciDateRangeFilterV2.renderLatest();
  assert.equal(context.lastSummary.total.count, 2);

  context.__ciDateRangeFilterV2.clearDateRange();
  assert.equal(fields['ci-date-filter-from'].value, '');
  assert.equal(fields['ci-date-filter-to'].value, '');
  assert.deepEqual(Array.from(context.lastTableArgs.operational, row => row.id), ['op-1', 'op-2']);
  assert.deepEqual(Array.from(context.lastTableArgs.historical, row => row.id), ['hist-1']);
  assert.equal(context.lastSummary.total.count, 3);
  assert.deepEqual(Array.from(context.lastSummary.operationalRows, row => row.id), ['op-1', 'op-2']);
  assert.deepEqual(Array.from(context.lastSummary.historicalRows, row => row.id), ['hist-1']);
  assert.deepEqual(
    Array.from(context.lastSummary.total.by_currency, item => [item.currency, item.amount]),
    [['RMB', 400], ['USD', 40]]
  );
});

test('amount visibility permission is preserved', () => {
  const { context, fields } = makeContext();
  context.renderUnifiedCITable(
    [{ ci_date: '2026-11-05', currency: 'RMB', goods_amount: 100, ci_status: 'completed' }],
    []
  );
  const result = context.renderPurchaseAmountSummary({ amount_view_allowed: false });
  assert.equal(result, '');
  const prior = context.lastSummary;
  fields['ci-date-filter-from'].value = '2026-11-05';
  fields['ci-date-filter-to'].value = '2026-11-05';
  context.__ciDateRangeFilterV2.renderLatest();
  assert.equal(context.lastSummary, prior);
});
