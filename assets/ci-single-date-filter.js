/* CI-SINGLE-DATE-FILTER-01
 * Adds one compact single-day filter to the existing CI filter row.
 * Filters the already-loaded CI rows locally and keeps the procurement
 * summary in sync with exactly the rows shown in the table.
 */
(function (global) {
  // CI-PL-DATE-RANGE-LOCALE-V1
  'use strict';

  if (!global || global.__ciDateRangeFilterV2) return;

  var doc = global.document;
  var originalTableRenderer = global.renderUnifiedCITable;
  var originalSummaryRenderer = global.renderPurchaseAmountSummary;
  var originalRenderCI = global.renderCI;
  var latestRows = null;
  var amountPermission = null;
  var lastServerSummary = null;
  var currentForm = null;
  var STYLE_ID = 'ci-date-range-filter-style';

  function selectedRange() {
    var fromInput = doc && doc.getElementById('ci-date-filter-from');
    var toInput = doc && doc.getElementById('ci-date-filter-to');
    return {
      from: fromInput ? String(fromInput.value || '').trim() : '',
      to: toInput ? String(toInput.value || '').trim() : ''
    };
  }

  function rowDate(row) {
    var raw = String(row && row.ci_date || '').trim();
    var match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
    return match ? match[1] : '';
  }

  function filterRows(rows) {
    var range = selectedRange();
    var source = Array.isArray(rows) ? rows : [];
    if (!range.from && !range.to) return source.slice();
    return source.filter(function (row) {
      var date = rowDate(row);
      if (!date) return false;
      if (range.from && date < range.from) return false;
      if (range.to && date > range.to) return false;
      return true;
    });
  }

  function roundMoney(value) {
    var number = Number(value || 0);
    if (!Number.isFinite(number)) return 0;
    return Math.round((number + Number.EPSILON) * 100) / 100;
  }

  function amountScope(rows, amountKey) {
    var byCurrency = Object.create(null);
    var count = 0;
    var source = Array.isArray(rows) ? rows : [];
    source.forEach(function (row) {
      var currency = String(row && row.currency || '').trim() || 'UNKNOWN';
      byCurrency[currency] = roundMoney((byCurrency[currency] || 0) + roundMoney(row && row[amountKey]));
      count++;
    });
    return {
      count: count,
      by_currency: Object.keys(byCurrency).sort().map(function (currency) {
        return { currency: currency, amount: byCurrency[currency] };
      }),
      rmb_known_amount: byCurrency.RMB || 0,
      rmb_pending_count: source.filter(function (row) {
        return String(row && row.currency || '').trim() !== 'RMB';
      }).length
    };
  }

  function buildSummary(operationalRows, historicalRows) {
    var operational = filterRows(operationalRows).filter(function (row) {
      // Match the existing purchase-amount-summary endpoint: cancelled CI is excluded.
      return row && row.ci_status != null && String(row.ci_status) !== 'cancelled';
    });
    var historical = filterRows(historicalRows);
    var totalRows = operational.map(function (row) {
      return { currency: row.currency, amount: row.goods_amount };
    }).concat(historical.map(function (row) {
      return { currency: row.currency, amount: row.gross_goods_amount };
    }));

    return {
      operational: amountScope(operational, 'goods_amount'),
      historical: amountScope(historical, 'gross_goods_amount'),
      total: amountScope(totalRows, 'amount'),
      operationalRows: operational,
      historicalRows: historical,
      rmb_note: lastServerSummary && lastServerSummary.rmb_note || ''
    };
  }

  function updateSummary() {
    if (amountPermission !== true || !latestRows || typeof originalSummaryRenderer !== 'function') return;
    var target = doc && doc.getElementById('ci-purchase-summary');
    if (!target) return;
    target.innerHTML = originalSummaryRenderer.call(global, buildSummary(latestRows.operational, latestRows.historical));
  }

  function renderLatest() {
    if (!latestRows) {
      if (typeof global.loadCI === 'function') global.loadCI();
      return;
    }
    var html = global.renderUnifiedCITable(latestRows.operational, latestRows.historical);
    var table = doc && doc.getElementById('ci-table');
    if (table) table.innerHTML = html;
  }

  if (typeof originalRenderCI === 'function') {
    global.renderCI = function () {
      // Reset the cached CI rows before the page rebuilds; loadCI may render synchronously from cache.
      latestRows = null;
      amountPermission = null;
      lastServerSummary = null;
      currentForm = null;
      return originalRenderCI.apply(this, arguments);
    };
  }

  if (typeof originalTableRenderer === 'function') {
    global.renderUnifiedCITable = function (operationalData, historicalData) {
      latestRows = {
        operational: Array.isArray(operationalData) ? operationalData.slice() : [],
        historical: Array.isArray(historicalData) ? historicalData.slice() : []
      };
      var filteredOperational = filterRows(latestRows.operational);
      var filteredHistorical = filterRows(latestRows.historical);
      var html = originalTableRenderer.call(this, filteredOperational, filteredHistorical);
      updateSummary();
      return html;
    };
  }

  if (typeof originalSummaryRenderer === 'function') {
    global.renderPurchaseAmountSummary = function (summary, historicalRows) {
      if (Array.isArray(summary) && Array.isArray(historicalRows)) {
        amountPermission = true;
        latestRows = { operational: summary.slice(), historical: historicalRows.slice() };
        return originalSummaryRenderer.call(this, buildSummary(latestRows.operational, latestRows.historical));
      }
      if (summary && summary.amount_view_allowed === false) {
        amountPermission = false;
        lastServerSummary = null;
        return '';
      }
      // The live CI summary renderer receives raw rows in operationalRows /
      // historicalRows. Recognize that production payload before falling back to
      // the older pre-aggregated operational / historical / total shape.
      if (summary && Array.isArray(summary.operationalRows) && Array.isArray(summary.historicalRows)) {
        amountPermission = true;
        lastServerSummary = summary;
        latestRows = {
          operational: summary.operationalRows.slice(),
          historical: summary.historicalRows.slice()
        };
      } else if (summary && summary.operational && summary.historical && summary.total) {
        amountPermission = true;
        lastServerSummary = summary;
      }
      if (amountPermission === true && latestRows) {
        return originalSummaryRenderer.call(this, buildSummary(latestRows.operational, latestRows.historical));
      }
      return originalSummaryRenderer.call(this, summary);
    };
  }
  function translate(key, fallback) {
    try {
      return typeof global.t === 'function' ? global.t(key, fallback) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function dateString(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function monthStart(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function currentLanguage() {
    var lang = typeof global.getLang === 'function' ? global.getLang() : '';
    if (!lang && doc && doc.documentElement) lang = doc.documentElement.lang || '';
    lang = String(lang || 'zh').toLowerCase();
    return lang.indexOf('en') === 0 ? 'en' : (lang.indexOf('id') === 0 ? 'id' : 'zh');
  }

  function monthLabel(date) {
    var month = date.getMonth();
    var year = date.getFullYear();
    var lang = currentLanguage();
    if (lang === 'en') {
      return ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month] + ' ' + year;
    }
    if (lang === 'id') {
      return ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'][month] + ' ' + year;
    }
    return year + ' 年 ' + (month + 1) + ' 月';
  }

  function weekdayLabels() {
    var lang = currentLanguage();
    if (lang === 'en') return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    if (lang === 'id') return ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    return ['日', '一', '二', '三', '四', '五', '六'];
  }

  function parseDate(value) {
    var match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return dateString(date) === value ? date : null;
  }

  function buildCIDateQuickRanges(referenceDate, language) {
    var today;
    if (typeof referenceDate === 'string') today = parseDate(referenceDate);
    else if (referenceDate && typeof referenceDate.getFullYear === 'function') {
      today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
    } else today = new Date();
    if (!today) today = new Date();
    today = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    var lang = String(language || (typeof global.getLang === 'function' ? global.getLang() : 'zh')).toLowerCase();
    lang = lang.indexOf('en') === 0 ? 'en' : (lang.indexOf('id') === 0 ? 'id' : 'zh');
    var labels = {
      zh: {
        today: '今天', yesterday: '昨天', last7: '最近7天', last14: '最近14天',
        last30: '最近30天', thisMonth: '本月', lastMonth: '上月',
        last6Months: '最近半年', lastYear: '最近1年'
      },
      en: {
        today: 'Today', yesterday: 'Yesterday', last7: 'Last 7 days', last14: 'Last 14 days',
        last30: 'Last 30 days', thisMonth: 'This month', lastMonth: 'Last month',
        last6Months: 'Last 6 months', lastYear: 'Last year'
      },
      id: {
        today: 'Hari ini', yesterday: 'Kemarin', last7: '7 hari terakhir', last14: '14 hari terakhir',
        last30: '30 hari terakhir', thisMonth: 'Bulan ini', lastMonth: 'Bulan lalu',
        last6Months: '6 bulan terakhir', lastYear: '1 tahun terakhir'
      }
    }[lang];

    function format(date) {
      return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' +
        String(date.getDate()).padStart(2, '0');
    }
    function daysAgo(days) {
      var date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      date.setDate(date.getDate() - Number(days || 0));
      return date;
    }
    function monthsAgo(months) {
      var first = new Date(today.getFullYear(), today.getMonth() - Number(months || 0), 1);
      var lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      return new Date(first.getFullYear(), first.getMonth(), Math.min(today.getDate(), lastDay));
    }
    function item(key, from, to) {
      return { key: key, label: labels[key], from: format(from), to: format(to) };
    }

    var previousMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    var previousMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    return [
      item('today', today, today),
      item('yesterday', daysAgo(1), daysAgo(1)),
      item('last7', daysAgo(6), today),
      item('last14', daysAgo(13), today),
      item('last30', daysAgo(29), today),
      item('thisMonth', new Date(today.getFullYear(), today.getMonth(), 1), today),
      item('lastMonth', previousMonthStart, previousMonthEnd),
      item('last6Months', monthsAgo(6), today),
      item('lastYear', monthsAgo(12), today)
    ];
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, function (char) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
    });
  }

  function calendarMonthMarkup(monthDate, side, from, to) {
    var first = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
    var firstCell = new Date(first.getFullYear(), first.getMonth(), 1 - first.getDay());
    var today = dateString(new Date());
    var nav = side === 'left'
      ? '<div class="ci-date-calendar-nav">' +
          '<button type="button" class="ci-date-calendar-nav-btn" data-ci-month-delta="-12" title="' + escapeHtml(translate('ci.date_range.previous_year', '上一年')) + '">«</button>' +
          '<button type="button" class="ci-date-calendar-nav-btn" data-ci-month-delta="-1" title="' + escapeHtml(translate('ci.date_range.previous_month', '上个月')) + '">‹</button>' +
        '</div>'
      : '<div class="ci-date-calendar-nav">' +
          '<button type="button" class="ci-date-calendar-nav-btn" data-ci-month-delta="1" title="' + escapeHtml(translate('ci.date_range.next_month', '下个月')) + '">›</button>' +
          '<button type="button" class="ci-date-calendar-nav-btn" data-ci-month-delta="12" title="' + escapeHtml(translate('ci.date_range.next_year', '下一年')) + '">»</button>' +
        '</div>';
    var weekdays = weekdayLabels().map(function (day) {
      return '<div class="ci-date-calendar-weekday">' + day + '</div>';
    }).join('');
    var days = '';
    for (var i = 0; i < 42; i++) {
      var date = new Date(firstCell.getFullYear(), firstCell.getMonth(), firstCell.getDate() + i);
      var value = dateString(date);
      var inMonth = date.getFullYear() === monthDate.getFullYear() && date.getMonth() === monthDate.getMonth();
      var isStart = !!from && value === from;
      var isEnd = !!to && value === to;
      var isRange = !!from && !!to && value > from && value < to;
      var classes = [
        'ci-date-calendar-day',
        inMonth ? '' : 'is-outside',
        isRange ? 'is-range' : '',
        isStart || isEnd ? 'is-selected' : '',
        value === today ? 'is-today' : ''
      ].filter(Boolean).join(' ');
      days += '<button type="button" class="' + classes + '" data-ci-date="' + value + '" aria-pressed="' +
        (isStart || isEnd ? 'true' : 'false') + '" aria-label="' + value + '">' + date.getDate() + '</button>';
    }
    var header = side === 'left'
      ? nav + '<strong>' + monthLabel(monthDate) + '</strong><span class="ci-date-calendar-nav-spacer"></span>'
      : '<span class="ci-date-calendar-nav-spacer"></span><strong>' + monthLabel(monthDate) + '</strong>' + nav;
    return '<section class="ci-date-calendar-month">' +
      '<div class="ci-date-calendar-month-header">' + header + '</div>' +
      '<div class="ci-date-calendar-weekdays">' + weekdays + '</div>' +
      '<div class="ci-date-calendar-days">' + days + '</div>' +
    '</section>';
  }

  function renderCalendar() {
    var calendar = doc && doc.getElementById('ci-date-filter-calendar');
    if (!calendar) return;
    var range = selectedRange();
    if (!(global._ciDateCalendarMonth instanceof Date)) {
      global._ciDateCalendarMonth = monthStart(parseDate(range.from) || new Date());
    }
    var firstMonth = monthStart(global._ciDateCalendarMonth);
    var secondMonth = new Date(firstMonth.getFullYear(), firstMonth.getMonth() + 1, 1);
    var startLabel = range.from || translate('ci.date_range.start_placeholder', '选择开始日期');
    var endLabel = range.to || (range.from
      ? translate('ci.date_range.end_placeholder', '选择结束日期')
      : translate('ci.date_range.not_selected', '未选择'));
    calendar.innerHTML =
      '<div class="ci-date-calendar-selection">' +
        '<div class="ci-date-calendar-selection-item"><span>' + escapeHtml(translate('ci.date_range.start', '开始日期')) + '</span><strong>' + escapeHtml(startLabel) + '</strong></div>' +
        '<div class="ci-date-calendar-selection-item"><span>' + escapeHtml(translate('ci.date_range.end', '结束日期')) + '</span><strong>' + escapeHtml(endLabel) + '</strong></div>' +
      '</div>' +
      '<div class="ci-date-calendar-months">' +
        calendarMonthMarkup(firstMonth, 'left', range.from, range.to) +
        calendarMonthMarkup(secondMonth, 'right', range.from, range.to) +
      '</div>';
  }

  function moveCalendar(monthDelta) {
    var current = global._ciDateCalendarMonth instanceof Date ? global._ciDateCalendarMonth : monthStart(new Date());
    global._ciDateCalendarMonth = new Date(current.getFullYear(), current.getMonth() + Number(monthDelta || 0), 1);
    renderCalendar();
  }

  function setTextIfChanged(element, value) {
    if (!element) return false;
    var next = String(value == null ? '' : value);
    if (element.textContent === next) return false;
    element.textContent = next;
    return true;
  }

  function setAttributeIfChanged(element, name, value) {
    if (!element) return false;
    var next = String(value == null ? '' : value);
    var current = typeof element.getAttribute === 'function' ? element.getAttribute(name) : element[name];
    if (current === next) return false;
    if (typeof element.setAttribute === 'function') element.setAttribute(name, next);
    else element[name] = next;
    return true;
  }

  function updateDateRangeLabel() {
    var range = selectedRange();
    var lang = currentLanguage();
    var label = translate('common.all', '全部');
    if (range.from && range.to) label = range.from + (lang === 'zh' ? ' 至 ' : ' – ') + range.to;
    else if (range.from) label = lang === 'zh' ? range.from + ' 起' : (lang === 'en' ? 'From ' : 'Mulai ') + range.from;
    else if (range.to) label = lang === 'zh' ? '截至 ' + range.to : (lang === 'en' ? 'Through ' : 'Sampai ') + range.to;
    var value = doc && doc.getElementById('ci-date-filter-value');
    var changed = setTextIfChanged(value, label);
    if (value && value.title !== label) {
      value.title = label;
      changed = true;
    }
    return changed;
  }

  function refreshLocale() {
    var group = doc && doc.getElementById('ci-date-filter-group');
    if (!group) return;
    var label = group.querySelector('label[for="ci-date-filter-trigger"]');
    var trigger = group.querySelector('#ci-date-filter-trigger');
    var panel = group.querySelector('#ci-date-filter-panel');
    var clearButton = group.querySelector('#ci-date-filter-clear');
    var doneButton = group.querySelector('#ci-date-filter-done');
    var dateLabel = translate('field.ci_date', 'CI日期');
    var changed = false;
    changed = setTextIfChanged(label, dateLabel) || changed;
    changed = setAttributeIfChanged(trigger, 'aria-label', dateLabel) || changed;
    changed = setAttributeIfChanged(panel, 'aria-label', translate('ci.date_range.dialog', 'CI日期范围')) || changed;
    changed = setTextIfChanged(clearButton, translate('common.clear_date', '清空日期')) || changed;
    changed = setTextIfChanged(doneButton, translate('common.done', '完成')) || changed;
    changed = updateDateRangeLabel() || changed;
    if (panel && panel.style.display === 'block' && changed) renderCalendar();
  }

  function selectDate(value) {
    var fromInput = doc && doc.getElementById('ci-date-filter-from');
    var toInput = doc && doc.getElementById('ci-date-filter-to');
    var selected = parseDate(value);
    if (!fromInput || !toInput || !selected) return;
    if (!fromInput.value || toInput.value) {
      fromInput.value = value;
      toInput.value = '';
    } else if (value < fromInput.value) {
      toInput.value = fromInput.value;
      fromInput.value = value;
    } else {
      toInput.value = value;
    }
    var selectedMonth = monthStart(selected);
    var currentMonth = monthStart(global._ciDateCalendarMonth || new Date());
    var selectedIndex = selectedMonth.getFullYear() * 12 + selectedMonth.getMonth();
    var firstIndex = currentMonth.getFullYear() * 12 + currentMonth.getMonth();
    if (selectedIndex < firstIndex || selectedIndex > firstIndex + 1) global._ciDateCalendarMonth = selectedMonth;
    updateDateRangeLabel();
    renderCalendar();
    renderLatest();
  }

  function clearDateRange() {
    var fromInput = doc && doc.getElementById('ci-date-filter-from');
    var toInput = doc && doc.getElementById('ci-date-filter-to');
    if (fromInput) fromInput.value = '';
    if (toInput) toInput.value = '';
    updateDateRangeLabel();
    renderCalendar();
    renderLatest();
  }

  function closeDateRange() {
    var panel = doc && doc.getElementById('ci-date-filter-panel');
    var trigger = doc && doc.getElementById('ci-date-filter-trigger');
    if (panel) panel.style.display = 'none';
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
  }

  function toggleDateRange() {
    var panel = doc && doc.getElementById('ci-date-filter-panel');
    var trigger = doc && doc.getElementById('ci-date-filter-trigger');
    if (!panel) return;
    var shouldOpen = panel.style.display !== 'block';
    closeDateRange();
    if (shouldOpen) {
      var range = selectedRange();
      if (!(global._ciDateCalendarMonth instanceof Date)) {
        global._ciDateCalendarMonth = monthStart(parseDate(range.from) || new Date());
      }
      renderCalendar();
      panel.style.display = 'block';
      if (trigger) trigger.setAttribute('aria-expanded', 'true');
    }
    updateDateRangeLabel();
  }

  function ensureStyle() {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.ci-date-filter-group{position:relative;width:142px;min-width:132px;max-width:150px;flex:0 0 auto;z-index:20;}',
      '.ci-date-filter-control{position:relative;width:100%;height:30px;overflow:visible;}',
      '.ci-date-filter-trigger{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;height:30px;box-sizing:border-box;padding:4px 9px;border:1px solid var(--border);border-radius:6px;background:var(--card-bg);color:var(--text,#1d1d1f);font-family:inherit;font-size:12px;font-weight:400;line-height:20px;text-align:left;white-space:nowrap;overflow:hidden;box-shadow:none;cursor:pointer;}',
      '.ci-date-filter-trigger:hover{border-color:#b8b8bd;background:var(--bg-hover,#f5f5f7);}',
      '.ci-date-filter-trigger:focus-visible{outline:2px solid rgba(0,122,255,.35);outline-offset:1px;}',
      '.ci-date-filter-value{min-width:0;overflow:hidden;text-overflow:ellipsis;}',
      '.ci-date-filter-chevron{flex:0 0 auto;color:var(--text-secondary,#86868b);font-size:14px;line-height:1;}',
      '.ci-date-filter-panel{position:absolute;top:calc(100% + 6px);right:0;z-index:1100;width:min(640px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);box-sizing:border-box;padding:12px;background:rgba(255,255,255,.99);border:1px solid #d2d2d7;border-radius:11px;box-shadow:0 12px 32px rgba(0,0,0,.16);color:#1d1d1f;overflow:auto;}',
      '.ci-date-calendar-selection{display:flex;align-items:center;gap:18px;padding:1px 5px 9px;border-bottom:1px solid #e5e5ea;}',
      '.ci-date-calendar-selection-item{display:flex;align-items:center;gap:7px;font-size:11px;color:#6e6e73;white-space:nowrap;}',
      '.ci-date-calendar-selection-item strong{font-size:12px;font-weight:600;color:#1d1d1f;}',
      '.ci-date-calendar-months{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:8px 0 2px;}',
      '.ci-date-calendar-month{min-width:0;padding:0 5px;}',
      '.ci-date-calendar-month+.ci-date-calendar-month{border-left:1px solid #e5e5ea;padding-left:15px;}',
      '.ci-date-calendar-month-header{height:30px;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;margin-bottom:3px;}',
      '.ci-date-calendar-month-header strong{font-size:15px;font-weight:600;color:#1d1d1f;white-space:nowrap;text-align:center;}',
      '.ci-date-calendar-nav{display:flex;align-items:center;gap:3px;}',
      '.ci-date-calendar-nav-btn{width:22px;height:22px;border:0;border-radius:5px;background:transparent;color:#4b5563;font-size:18px;line-height:1;cursor:pointer;padding:0;}',
      '.ci-date-calendar-nav-btn:hover{background:#f0f2f5;color:#007aff;}',
      '.ci-date-calendar-nav-spacer{width:1px;}',
      '.ci-date-calendar-weekdays,.ci-date-calendar-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));text-align:center;}',
      '.ci-date-calendar-weekdays{height:24px;align-items:center;border-bottom:1px solid #e5eaf1;margin-bottom:4px;}',
      '.ci-date-calendar-weekday{font-size:10px;color:#6e6e73;}',
      '.ci-date-calendar-days{grid-template-rows:repeat(6,28px);gap:1px 0;}',
      '.ci-date-calendar-day{align-self:center;justify-self:center;width:27px;height:26px;border:0;border-radius:6px;background:transparent;color:#1d1d1f;font:inherit;font-size:11px;cursor:pointer;padding:0;}',
      '.ci-date-calendar-day:hover{background:#eaf2ff;color:#0066d6;}',
      '.ci-date-calendar-day.is-outside{color:#c1c7d0;}',
      '.ci-date-calendar-day.is-range{width:100%;border-radius:0;background:#f0f4fa;}',
      '.ci-date-calendar-day.is-selected{width:27px;background:#007aff;color:#fff;border-radius:6px;font-weight:600;}',
      '.ci-date-calendar-day.is-today:not(.is-selected){outline:1px solid #007aff;outline-offset:-1px;}',
      '.ci-date-calendar-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid #e5e5ea;margin-top:8px;padding-top:8px;}',
      '.ci-date-calendar-footer button{height:26px;padding:0 9px;border-radius:6px;font-size:11px;}',
      '.ci-date-filter-panel.rp-shared-date-range-panel{width:min(790px,calc(100vw - 24px));max-width:calc(100vw - 24px);}',
      '.rp-shared-date-range-body{display:grid;grid-template-columns:126px minmax(0,1fr);gap:12px;align-items:start;}',
      '.rp-shared-date-range-quick{display:flex;flex-direction:column;gap:3px;padding-right:10px;border-right:1px solid #e5e5ea;}',
      '.rp-shared-date-range-quick-btn{display:block;width:100%;min-height:28px;border:0;border-radius:6px;background:transparent;color:#4b5563;text-align:left;padding:4px 8px;font:inherit;font-size:12px;white-space:nowrap;cursor:pointer;}',
      '.rp-shared-date-range-quick-btn:hover{background:#f0f4fa;color:#007aff;}',
      '.rp-shared-date-range-quick-btn.is-active{background:#eef4ff;color:#007aff;font-weight:600;}',
      '.rp-shared-date-range-calendar-wrap{min-width:0;}',
      '.rp-shared-date-range-panel .ci-date-calendar-months{gap:8px;}',
      '@media(max-width:640px){.ci-date-filter-panel{left:0;right:auto;width:calc(100vw - 24px);max-height:78vh}.ci-date-calendar-months{grid-template-columns:1fr;gap:8px}.ci-date-calendar-month+.ci-date-calendar-month{border-left:0;border-top:1px solid #e5e5ea;padding:10px 5px 0}.rp-shared-date-range-body{grid-template-columns:1fr;gap:8px}.rp-shared-date-range-quick{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-right:0;border-bottom:1px solid #e5e5ea;padding-right:0;padding-bottom:8px}.rp-shared-date-range-quick-btn{text-align:center;white-space:normal}}'
    ].join('\n');
    doc.head.appendChild(style);
  }

  // Shared range-picker factory: forecast tables reuse the exact same two-month calendar
  // and visual treatment as the CI list without coupling forecast filtering to CI rows.
  function mountCIDateRangePicker(trigger, options) {
    if (!doc || !doc.body || !trigger) return null;
    options = options || {};
    ensureStyle();

    function normalizeRange(value) {
      value = value || {};
      var from = String(value.from || '').trim();
      var to = String(value.to || '').trim();
      if (!parseDate(from)) from = '';
      if (!parseDate(to)) to = '';
      if (from && to && from > to) {
        var swap = from; from = to; to = swap;
      }
      return { from: from, to: to };
    }

    function defaultRange() {
      var value = typeof options.defaultRange === 'function' ? options.defaultRange() : options.defaultRange;
      var range = normalizeRange(value);
      if (range.from && !range.to) range.to = range.from;
      if (!range.from && range.to) range.from = range.to;
      if (!range.from || !range.to) {
        var today = dateString(new Date());
        range = { from: today, to: today };
      }
      return range;
    }

    var state = normalizeRange(options.initialRange);
    if (!state.from && !state.to) state = defaultRange();
    var calendarMonth = monthStart(parseDate(state.from) || new Date());
    var panel = doc.createElement('div');
    panel.className = 'ci-date-filter-panel rp-shared-date-range-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', options.dialogLabel || translate('ci.date_range.dialog', '日期范围'));
    panel.style.cssText = 'display:none;position:fixed;left:12px;right:auto;top:12px;z-index:12000;';
    panel.innerHTML = '<div class="rp-shared-date-range-body">' +
      '<nav class="rp-shared-date-range-quick" aria-label="' + escapeHtml(translate('ci.date_range.quick', '快速日期范围')) + '"></nav>' +
      '<div class="rp-shared-date-range-calendar-wrap"><div id="rp-shared-date-range-calendar"></div></div>' +
      '</div>' +
      '<div class="ci-date-calendar-footer">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-rp-range-clear>' +
          escapeHtml(options.clearLabel || translate('common.reset_period', '恢复默认周期')) +
        '</button>' +
        '<button type="button" class="btn btn-primary btn-sm" data-rp-range-done>' +
          escapeHtml(options.doneLabel || translate('common.done', '完成')) +
        '</button>' +
      '</div>';
    doc.body.appendChild(panel);

    var alive = true;
    var calendar = panel.querySelector('#rp-shared-date-range-calendar');
    var quickNav = panel.querySelector('.rp-shared-date-range-quick');

    function updateTrigger() {
      if (typeof options.renderTrigger === 'function') {
        options.renderTrigger(trigger, { from: state.from, to: state.to });
      } else {
        var lang = typeof global.getLang === 'function' ? global.getLang() : 'zh';
        var separator = lang === 'zh' ? ' 至 ' : ' – ';
        var label = state.from && state.to ? state.from + separator + state.to : (state.from || state.to || '');
        trigger.title = label;
      }
    }

    function renderCalendar() {
      if (!calendar) return;
      var range = state;
      var presets = buildCIDateQuickRanges(new Date());
      if (quickNav) {
        quickNav.innerHTML = presets.map(function (preset) {
          var active = preset.from === range.from && preset.to === range.to;
          return '<button type="button" class="rp-shared-date-range-quick-btn' +
            (active ? ' is-active' : '') + '" data-rp-quick-range="' + preset.key +
            '" aria-pressed="' + (active ? 'true' : 'false') + '">' + escapeHtml(preset.label) + '</button>';
        }).join('');
      }
      var firstMonth = monthStart(calendarMonth || parseDate(range.from) || new Date());
      var secondMonth = new Date(firstMonth.getFullYear(), firstMonth.getMonth() + 1, 1);
      var startLabel = range.from || options.startPlaceholder || translate('ci.date_range.start_placeholder', '选择开始日期');
      var endLabel = range.to || (range.from
        ? (options.endPlaceholder || translate('ci.date_range.end_placeholder', '选择结束日期'))
        : (options.emptyPlaceholder || translate('ci.date_range.not_selected', '未选择')));
      calendar.innerHTML =
        '<div class="ci-date-calendar-selection">' +
          '<div class="ci-date-calendar-selection-item"><span>' + escapeHtml(options.startLabel || translate('ci.date_range.start', '开始日期')) +
            '</span><strong>' + escapeHtml(startLabel) + '</strong></div>' +
          '<div class="ci-date-calendar-selection-item"><span>' + escapeHtml(options.endLabel || translate('ci.date_range.end', '结束日期')) +
            '</span><strong>' + escapeHtml(endLabel) + '</strong></div>' +
        '</div>' +
        '<div class="ci-date-calendar-months">' +
          calendarMonthMarkup(firstMonth, 'left', range.from, range.to) +
          calendarMonthMarkup(secondMonth, 'right', range.from, range.to) +
        '</div>';
    }

    function updatePosition() {
      if (panel.style.display !== 'block') return;
      var rect = trigger.getBoundingClientRect();
      var viewportWidth = Number(global.innerWidth || 1024);
      var viewportHeight = Number(global.innerHeight || 768);
      var panelWidth = panel.getBoundingClientRect().width || 640;
      var panelHeight = panel.getBoundingClientRect().height || 460;
      var left = Math.max(12, Math.min(rect.left, viewportWidth - panelWidth - 12));
      var top = rect.bottom + 6;
      if (top + panelHeight > viewportHeight - 12) top = Math.max(12, rect.top - panelHeight - 6);
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
    }

    function close() {
      if (!alive) return;
      panel.style.display = 'none';
      trigger.setAttribute('aria-expanded', 'false');
    }

    function open() {
      if (!alive) return;
      calendarMonth = monthStart(parseDate(state.from) || new Date());
      renderCalendar();
      panel.style.display = 'block';
      trigger.setAttribute('aria-expanded', 'true');
      updatePosition();
    }

    function toggle(event) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (panel.style.display === 'block') close();
      else open();
    }

    function move(monthDelta) {
      calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + Number(monthDelta || 0), 1);
      renderCalendar();
      updatePosition();
    }

    function select(value) {
      var selected = parseDate(value);
      if (!selected) return;
      if (!state.from || state.to) {
        state.from = value;
        state.to = '';
      } else if (value < state.from) {
        state.to = state.from;
        state.from = value;
      } else {
        state.to = value;
      }
      var selectedMonth = monthStart(selected);
      var currentIndex = calendarMonth.getFullYear() * 12 + calendarMonth.getMonth();
      var selectedIndex = selectedMonth.getFullYear() * 12 + selectedMonth.getMonth();
      if (selectedIndex < currentIndex || selectedIndex > currentIndex + 1) calendarMonth = selectedMonth;
      renderCalendar();
      updatePosition();
    }

    function apply() {
      var next = normalizeRange(state);
      if (next.from && !next.to) next.to = next.from;
      if (!next.from && next.to) next.from = next.to;
      if (!next.from || !next.to) next = defaultRange();
      state = next;
      updateTrigger();
      close();
      if (typeof options.onChange === 'function') options.onChange({ from: state.from, to: state.to });
    }

    function clear() {
      state = defaultRange();
      calendarMonth = monthStart(parseDate(state.from) || new Date());
      renderCalendar();
      updateTrigger();
      close();
      if (typeof options.onChange === 'function') options.onChange({ from: state.from, to: state.to });
    }

    function onPanelClick(event) {
      event.stopPropagation();
      var quick = event.target && event.target.closest ? event.target.closest('[data-rp-quick-range]') : null;
      if (quick) {
        var quickKey = quick.getAttribute('data-rp-quick-range');
        var preset = buildCIDateQuickRanges(new Date()).filter(function (item) { return item.key === quickKey; })[0];
        if (preset) {
          state = { from: preset.from, to: preset.to };
          calendarMonth = monthStart(parseDate(state.from) || new Date());
          renderCalendar();
          updatePosition();
        }
        return;
      }
      var nav = event.target && event.target.closest ? event.target.closest('[data-ci-month-delta]') : null;
      if (nav) {
        move(Number(nav.getAttribute('data-ci-month-delta')));
        return;
      }
      var day = event.target && event.target.closest ? event.target.closest('[data-ci-date]') : null;
      if (day) {
        select(day.getAttribute('data-ci-date'));
        return;
      }
      if (event.target && event.target.closest && event.target.closest('[data-rp-range-clear]')) {
        clear();
        return;
      }
      if (event.target && event.target.closest && event.target.closest('[data-rp-range-done]')) apply();
    }

    function onDocumentClick(event) {
      if (!panel.contains(event.target) && !trigger.contains(event.target)) close();
    }
    function onKeydown(event) {
      if (event && event.key === 'Escape') close();
    }
    function onScroll() {
      if (panel.style.display === 'block') close();
    }

    trigger.addEventListener('click', toggle);
    panel.addEventListener('click', onPanelClick);
    doc.addEventListener('click', onDocumentClick);
    doc.addEventListener('keydown', onKeydown);
    global.addEventListener('scroll', onScroll, true);
    updateTrigger();

    return {
      open: open,
      close: close,
      getRange: function () { return { from: state.from, to: state.to }; },
      setRange: function (value) {
        state = normalizeRange(value);
        if (!state.from && !state.to) state = defaultRange();
        if (state.from && !state.to) state.to = state.from;
        if (!state.from && state.to) state.from = state.to;
        calendarMonth = monthStart(parseDate(state.from) || new Date());
        renderCalendar();
        updateTrigger();
      },
      destroy: function () {
        if (!alive) return;
        alive = false;
        trigger.removeEventListener('click', toggle);
        panel.removeEventListener('click', onPanelClick);
        doc.removeEventListener('click', onDocumentClick);
        doc.removeEventListener('keydown', onKeydown);
        global.removeEventListener('scroll', onScroll, true);
        if (panel.parentNode) panel.parentNode.removeChild(panel);
        trigger.setAttribute('aria-expanded', 'false');
      }
    };
  }

  function mount() {
    if (!doc || !doc.body) return;
    var mode = doc.getElementById('ci-source-mode');
    var form = mode && mode.closest ? mode.closest('.filter-form') : doc.querySelector('#content-inner .filter-form');
    if (!form || !mode) {
      currentForm = null;
      return;
    }
    if (form !== currentForm) currentForm = form;
    if (form.querySelector('#ci-date-filter-group')) return;

    ensureStyle();
    var group = doc.createElement('div');
    group.className = 'filter-group ci-date-filter-group';
    group.id = 'ci-date-filter-group';
    group.innerHTML =
      '<label for="ci-date-filter-trigger">' + translate('field.ci_date', 'CI日期') + '</label>' +
      '<div class="ci-date-filter-control">' +
        '<button class="ci-date-filter-trigger" id="ci-date-filter-trigger" type="button" aria-label="' + translate('field.ci_date', 'CI日期') + '" aria-haspopup="dialog" aria-expanded="false">' +
          '<span class="ci-date-filter-value" id="ci-date-filter-value">' + translate('common.all', '全部') + '</span>' +
          '<span class="ci-date-filter-chevron" aria-hidden="true">⌄</span>' +
        '</button>' +
        '<div class="ci-date-filter-panel" id="ci-date-filter-panel" style="display:none" role="dialog" aria-label="' + translate('ci.date_range.dialog', 'CI日期范围') + '">' +
          '<input id="ci-date-filter-from" type="hidden" value="">' +
          '<input id="ci-date-filter-to" type="hidden" value="">' +
          '<div id="ci-date-filter-calendar"></div>' +
          '<div class="ci-date-calendar-footer">' +
            '<button type="button" class="btn btn-secondary btn-sm" id="ci-date-filter-clear">' + translate('common.clear_date', '清空日期') + '</button>' +
            '<button type="button" class="btn btn-primary btn-sm" id="ci-date-filter-done">' + translate('common.done', '完成') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    var actions = form.querySelector('.filter-actions');
    if (actions) form.insertBefore(group, actions);
    else form.appendChild(group);

    var trigger = group.querySelector('#ci-date-filter-trigger');
    var panel = group.querySelector('#ci-date-filter-panel');
    var calendar = group.querySelector('#ci-date-filter-calendar');
    var clearButton = group.querySelector('#ci-date-filter-clear');
    var doneButton = group.querySelector('#ci-date-filter-done');

    if (trigger) trigger.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      toggleDateRange();
    });
    if (panel) panel.addEventListener('click', function (event) { event.stopPropagation(); });
    if (calendar) calendar.addEventListener('click', function (event) {
      var nav = event.target && event.target.closest ? event.target.closest('[data-ci-month-delta]') : null;
      if (nav) {
        moveCalendar(Number(nav.getAttribute('data-ci-month-delta')));
        return;
      }
      var day = event.target && event.target.closest ? event.target.closest('[data-ci-date]') : null;
      if (day) selectDate(day.getAttribute('data-ci-date'));
    });
    if (clearButton) clearButton.addEventListener('click', clearDateRange);
    if (doneButton) doneButton.addEventListener('click', closeDateRange);
    updateDateRangeLabel();
  }

  global.mountCIDateRangePicker = mountCIDateRangePicker;

  global.__ciDateRangeFilterV2 = {
    filterRows: filterRows,
    amountScope: amountScope,
    buildSummary: buildSummary,
    buildQuickRanges: buildCIDateQuickRanges,
    renderLatest: renderLatest,
    selectDate: selectDate,
    clearDateRange: clearDateRange,
    moveCalendar: moveCalendar,
    renderCalendar: renderCalendar,
    refreshLocale: refreshLocale,
    updateDateRangeLabel: updateDateRangeLabel,
    monthLabel: monthLabel,
    weekdayLabels: weekdayLabels
  };

  function start() {
    if (!doc || !doc.body) return;
    mount();
    if (doc.addEventListener) {
      doc.addEventListener('click', function (event) {
        var group = doc.getElementById('ci-date-filter-group');
        if (group && !group.contains(event.target)) closeDateRange();
      });
      doc.addEventListener('keydown', function (event) {
        if (event && event.key === 'Escape') closeDateRange();
      });
    }
    if (typeof global.MutationObserver === 'function') {
      // Only mount when the CI filter form is newly inserted/replaced, or when
      // its date-filter group is removed. Mutations inside the mounted picker
      // (calendar rendering, table updates, labels) must never re-enter mount().
      var observer = new global.MutationObserver(function (records) {
        var mode = doc.getElementById('ci-source-mode');
        var form = mode && mode.closest
          ? mode.closest('.filter-form')
          : doc.querySelector('#content-inner .filter-form');
        if (!form || !mode) {
          currentForm = null;
          return;
        }
        if (form.querySelector('#ci-date-filter-group')) {
          currentForm = form;
          return;
        }
        var shouldMount = form !== currentForm;
        if (!shouldMount) {
          (records || []).some(function (record) {
            var nodes = Array.prototype.slice.call(record.addedNodes || [])
              .concat(Array.prototype.slice.call(record.removedNodes || []));
            var relevant = nodes.some(function (node) {
              return !!node && (
                node.id === 'ci-date-filter-group' ||
                (typeof node.contains === 'function' && node.contains(form))
              );
            });
            if (relevant) shouldMount = true;
            return relevant;
          });
        }
        if (shouldMount) mount();
      });
      observer.observe(doc.body, { childList: true, subtree: true });
      if (doc.documentElement) {
        var localeObserver = new global.MutationObserver(function () { refreshLocale(); });
        localeObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
      }
    }
  }

  if (doc && doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})(typeof window !== 'undefined' ? window : this);

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]