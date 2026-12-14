(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RPSalesPeriod = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  var DAY_MS = 24 * 60 * 60 * 1000;

  function parseYmd(value) {
    var match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date;
  }

  function formatYmd(date) {
    return date.getUTCFullYear() + '-' +
      String(date.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(date.getUTCDate()).padStart(2, '0');
  }

  function shiftYmd(value, days) {
    var date = parseYmd(value);
    if (!date) return null;
    date.setUTCDate(date.getUTCDate() + Number(days || 0));
    return formatYmd(date);
  }

  // The comparison window is the immediately preceding period with exactly
  // the same inclusive number of calendar days as the selected period.
  function previousEqualRange(start, end) {
    var startDate = parseYmd(start);
    var endDate = parseYmd(end);
    if (!startDate || !endDate || startDate.getTime() > endDate.getTime()) return null;
    var days = Math.floor((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
    return {
      start: shiftYmd(start, -days),
      end: shiftYmd(start, -1),
      days: days
    };
  }

  function toQuantity(value) {
    var number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  // Contribution is calculated across unique SKU + country pairs, not table
  // rows, so the same SKU shown in multiple warehouses is never double-counted.
  function buildMetrics(rows, salesMap) {
    var unique = Object.create(null);
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || !row.sku_code) return;
      var key = String(row.sku_code) + '|' + String(row.country || '');
      if (Object.prototype.hasOwnProperty.call(unique, key)) return;
      var raw = (salesMap && salesMap[key]) || {};
      unique[key] = {
        current: toQuantity(raw.current_qty != null ? raw.current_qty : raw.current),
        previous: toQuantity(raw.previous_qty != null ? raw.previous_qty : raw.previous)
      };
    });

    var keys = Object.keys(unique);
    var decreaseTotal = 0;
    var increaseTotal = 0;
    var totalCurrent = 0;
    var totalPrevious = 0;

    keys.forEach(function (key) {
      var item = unique[key];
      var delta = item.current - item.previous;
      totalCurrent += item.current;
      totalPrevious += item.previous;
      if (delta < 0) decreaseTotal += Math.abs(delta);
      else if (delta > 0) increaseTotal += delta;
    });

    var byKey = Object.create(null);
    keys.forEach(function (key) {
      var item = unique[key];
      var delta = item.current - item.previous;
      var direction = 'flat';
      var contribution = null;
      var sortValue = null;
      if (delta < 0) {
        direction = 'down';
        contribution = decreaseTotal > 0 ? Math.abs(delta) / decreaseTotal * 100 : 0;
        // Negative values sort declining contributors first in ascending order.
        sortValue = -contribution;
      } else if (delta > 0) {
        direction = 'up';
        contribution = increaseTotal > 0 ? delta / increaseTotal * 100 : 0;
        // Positive values sort growing contributors first in descending order.
        sortValue = contribution;
      }
      byKey[key] = {
        current: item.current,
        previous: item.previous,
        delta: delta,
        direction: direction,
        contribution: contribution,
        sortValue: sortValue
      };
    });

    return {
      byKey: byKey,
      summary: {
        current: totalCurrent,
        previous: totalPrevious,
        delta: totalCurrent - totalPrevious
      },
      decreaseTotal: decreaseTotal,
      increaseTotal: increaseTotal,
      uniqueCount: keys.length
    };
  }

  // Display-only average over the same inclusive calendar dates as period sales.
  function dailyAverage(current, range) {
    var period = range && previousEqualRange(range.from, range.to);
    return period ? toQuantity(current) / period.days : null;
  }

  function dailyAverageHtml(current, range, lang) {
    var average = dailyAverage(current, range);
    if (average === null) return '';
    var suffix = { zh: '/天', en: '/day', id: '/hari' }[lang] || '/天';
    var label = { zh: '日均销量', en: 'Average daily sales', id: 'Rata-rata penjualan harian' }[lang] || '日均销量';
    return '<span class="sales-period-daily-average" title="' + label + '" style="font-size:10px;font-weight:400;color:var(--text-secondary,#8a8a8a);white-space:nowrap;margin-top:2px"><span aria-hidden="true" style="opacity:.6;margin:0 4px">|</span>' + average.toFixed(1) + suffix + '</span>';
  }

  function comparison(current, previous) {
    var currentQty = toQuantity(current);
    var previousQty = toQuantity(previous);
    if (previousQty <= 0) {
      return { kind: currentQty > 0 ? 'new' : 'flat', percent: null };
    }
    var percent = Math.round(((currentQty - previousQty) / previousQty) * 1000) / 10;
    return {
      kind: percent > 0 ? 'up' : percent < 0 ? 'down' : 'flat',
      percent: percent
    };
  }

  return {
    parseYmd: parseYmd,
    shiftYmd: shiftYmd,
    previousEqualRange: previousEqualRange,
    buildMetrics: buildMetrics,
    comparison: comparison,
    dailyAverage: dailyAverage,
    dailyAverageHtml: dailyAverageHtml
  };
});
