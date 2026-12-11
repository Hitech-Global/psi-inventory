// CI list presentation patch.
// Adds "总运费 / 运费占比" immediately after CI amount for operational CI rows.
// Removes the redundant "入库状态" column because logistics status already covers the list-level flow state.
// Freight display prefers RMB using immutable actual-payment FX snapshots. Before payment, retain original currency; never guess a rate.
(function (global) {
  'use strict';
  if (!global || typeof document === 'undefined') return;

  var freightCache = { ts: 0, rows: null, inflight: null };
  var FREIGHT_TTL_MS = 30000;

  function clearFreightCache() {
    freightCache.ts = 0;
    freightCache.rows = null;
    freightCache.inflight = null;
  }

  function fetchFreightRows() {
    var now = Date.now();
    if (freightCache.rows && now - freightCache.ts < FREIGHT_TTL_MS) return Promise.resolve(freightCache.rows);
    if (freightCache.inflight) return freightCache.inflight;
    if (typeof global.api !== 'function') return Promise.reject(new Error('api unavailable'));
    freightCache.inflight = global.api('/api/logistics-batches').then(function (rows) {
      freightCache.rows = Array.isArray(rows) ? rows : [];
      freightCache.ts = Date.now();
      freightCache.inflight = null;
      return freightCache.rows;
    }, function (err) {
      freightCache.inflight = null;
      throw err;
    });
    return freightCache.inflight;
  }

  function ciRowsById() {
    var out = {};
    try {
      var entry = global.AppStore && global.AppStore.page && global.AppStore.page.get('ci');
      var opRows = entry && entry.data && Array.isArray(entry.data[0]) ? entry.data[0] : [];
      opRows.forEach(function (c) { if (c && c.id) out[String(c.id)] = c; });
    } catch (e) {}
    return out;
  }

  function aggregateByCI(rows) {
    var seenBatch = {};
    var byCI = {};
    (rows || []).forEach(function (b) {
      if (!b || !b.id || !b.related_ci_id || seenBatch[b.id]) return;
      seenBatch[b.id] = true; // old logistics list can duplicate one batch for multiple PLs
      var ciId = String(b.related_ci_id);
      var a = byCI[ciId];
      if (!a) a = byCI[ciId] = { hasBatch: true, total: 0, currencies: {}, unknownPositiveCurrency: false };
      var amount = Number(b.total_freight) || 0;
      a.total += amount;
      var cur = String(b.freight_currency || '').trim().toUpperCase();
      if (amount !== 0) {
        if (cur) a.currencies[cur] = true;
        else a.unknownPositiveCurrency = true;
      }
    });
    return byCI;
  }

  function parseCIId(row) {
    if (!row) return '';
    var raw = row.getAttribute('onclick') || '';
    var m = raw.match(/viewCI['"]?,?\s*['"]([^'"]+)['"]/);
    if (m) return m[1];
    var el = row.querySelector('[onclick*="viewCI"]');
    raw = el ? (el.getAttribute('onclick') || '') : '';
    m = raw.match(/viewCI\(\s*['"]([^'"]+)['"]\s*\)/);
    return m ? m[1] : '';
  }

  function isOperationalTable(table) {
    var row = table && table.querySelector('tbody tr');
    var raw = row ? (row.getAttribute('onclick') || '') : '';
    return raw.indexOf('viewCI') !== -1 && raw.indexOf('viewHistoricalCI') === -1;
  }

  function localeText(zh, en, id) {
    var lang = typeof global.getLang === 'function' ? global.getLang() : 'zh';
    return lang === 'en' ? en : (lang === 'id' ? id : zh);
  }

  function localizedCountryLabel(value) {
    var map = {
      '印度尼西亚': localeText('印度尼西亚', 'Indonesia', 'Indonesia'),
      '泰国': localeText('泰国', 'Thailand', 'Thailand'),
      '马来西亚': localeText('马来西亚', 'Malaysia', 'Malaysia')
    };
    return map[value] || value;
  }

  function localizeFreightMessage(value) {
    var text = String(value || '');
    var phrases = [
      ['物流批次运费存在未知或多币种，未做汇率猜测', 'The logistics batch has unknown or multiple freight currencies; no exchange rate was assumed.', 'Batch logistik memiliki mata uang ongkir yang tidak diketahui atau lebih dari satu; kurs tidak diasumsikan.'],
      ['运费与CI金额币种不同，未做汇率换算', 'Freight and CI amount use different currencies; no FX conversion was applied.', 'Mata uang ongkir dan nilai CI berbeda; konversi kurs tidak dilakukan.'],
      ['已付款运费按实际付款汇率折算RMB；未付款运费暂按原币种显示', 'Paid freight is converted to RMB using the actual payment FX rate; unpaid freight remains in its original currency.', 'Ongkir yang telah dibayar dikonversi ke RMB menggunakan kurs pembayaran aktual; ongkir yang belum dibayar tetap ditampilkan dalam mata uang asal.'],
      ['运费或CI货值尚未统一为RMB，暂不计算运费占比', 'Freight and CI goods value are not both normalized to RMB; the freight ratio is not calculated.', 'Ongkir dan nilai barang CI belum sama-sama dikonversi ke RMB; rasio ongkir belum dihitung.']
    ];
    phrases.forEach(function (item) { text = text.split(item[0]).join(localeText(item[0], item[1], item[2])); });
    return text;
  }

  function localizeOperationalRow(row) {
    if (!row || typeof global.getLang !== 'function') return;
    var lang = global.getLang();
    if (lang !== 'en' && lang !== 'id') return;
    var cells = row.children;
    if (cells[1]) {
      var typeText = String(cells[1].textContent || '').trim().replace(/\s+/g, '');
      if (typeText === '运营CI') cells[1].textContent = localeText('运营CI', 'Operations CI', 'CI Operasional');
    }
    if (cells[3]) {
      var country = String(cells[3].textContent || '').trim();
      cells[3].textContent = localizedCountryLabel(country);
    }
  }

  function removeInboundColumn(table) {
    var heads = table.querySelectorAll('thead th');
    if (!heads.length) return;
    var inboundLabel = '入库状态';
    try {
      if (typeof global.t === 'function') inboundLabel = global.t('ci.col.inbound_status', '入库状态');
    } catch (e) {}
    var idx = -1;
    for (var i = 0; i < heads.length; i++) {
      var label = String(heads[i].textContent || '').trim();
      if (label === inboundLabel || label === '入库状态' || label.toLowerCase() === 'inbound status' || label.toLowerCase() === 'status barang masuk') {
        idx = i;
        break;
      }
    }
    // Guarded fallback for the current base operational schema before freight columns are injected.
    if (idx < 0 && heads.length === 19) idx = 16;
    if (idx < 0) return;
    if (heads[idx] && heads[idx].parentNode) heads[idx].parentNode.removeChild(heads[idx]);
    Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (row) {
      var cell = row.children[idx];
      if (cell && cell.parentNode) cell.parentNode.removeChild(cell);
    });
  }


  function normalizeCIListColumns(table) {
    if (!table) return;
    // Remove the redundant inbound-state column; logistics status remains the list-level status.
    removeInboundColumn(table);

    var heads = table.querySelectorAll('thead th');
    if (!heads.length) return;
    var dueIndex = -1;
    var balanceIndex = -1;
    var dueLabels = ['到期日', '尾款到期日', 'duedate', 'payabledate', 'finalbalanceduedate', 'tanggaljatuhtempo', 'tanggaljatuhtempopelunasan'];
    var balanceLabels = ['未结金额', '应付尾款', 'payablebalance', 'outstandingamount', 'sisayangharusdibayar'];

    for (var i = 0; i < heads.length; i++) {
      var label = String(heads[i].textContent || '').replace(/\s+/g, '').toLowerCase();
      if (dueIndex < 0 && dueLabels.indexOf(label) !== -1) dueIndex = i;
      if (balanceIndex < 0 && balanceLabels.indexOf(label) !== -1) balanceIndex = i;
    }
    if (dueIndex < 0 || balanceIndex < 0 || dueIndex === balanceIndex) return;

    var headerRow = heads[0].parentNode;
    var dueHead = heads[dueIndex];
    var balanceHead = heads[balanceIndex];
    headerRow.insertBefore(dueHead, balanceHead.nextSibling);

    Array.prototype.forEach.call(table.querySelectorAll('tbody tr'), function (row) {
      var cells = row.children;
      if (!cells || cells.length <= Math.max(dueIndex, balanceIndex)) return;
      var dueCell = cells[dueIndex];
      var balanceCell = cells[balanceIndex];
      if (!dueCell || !balanceCell || dueCell === balanceCell) return;
      row.insertBefore(dueCell, balanceCell.nextSibling);
    });

    var lang = typeof global.getLang === 'function' ? global.getLang() : 'zh';
    dueHead.textContent = lang === 'en'
      ? 'Final Balance Due Date'
      : (lang === 'id' ? 'Tanggal Jatuh Tempo Pelunasan' : '尾款到期日');
  }

  function normalizeCIPaidAmountHeader(table) {
    var heads = table && table.querySelectorAll ? table.querySelectorAll('thead th') : [];
    var lang = typeof global.getLang === 'function' ? String(global.getLang() || 'zh').toLowerCase().slice(0, 2) : 'zh';
    var aliases = ['已付金额', 'ci已付金额', 'paid amount', 'ci paid amount', 'jumlah dibayar', 'ci telah dibayar'];
    for (var i = 0; i < heads.length; i++) {
      var label = String(heads[i].textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (aliases.indexOf(label) === -1) continue;
      heads[i].textContent = lang === 'en'
        ? 'CI Paid Amount'
        : (lang === 'id' ? 'CI Telah Dibayar' : 'CI已付金额');
      return;
    }
  }

  function ensureColumnsAndCells() {
    var root = document.getElementById('ci-table');
    if (!root) return [];
    var ciMap = ciRowsById();
    var targets = [];
    Array.prototype.forEach.call(root.querySelectorAll('table'), function (table) {
      if (!isOperationalTable(table)) return;
      // Apply the shared final-balance column order and remove inbound status on the unified table.
      normalizeCIListColumns(table);
      normalizeCIPaidAmountHeader(table);
      var heads = table.querySelectorAll('thead th');
      if (heads.length < 10) return;
      // Unified CI table: locate CI amount by header label, not the legacy fixed index.
      var ciAmountIndex = -1;
      Array.prototype.forEach.call(heads, function (th, index) {
        var label = String(th.textContent || '').replace(/\s+/g, '').toLowerCase();
        if (label === 'ci金额' || label === 'ciamount' || label === '总货款' || label === 'grossamount') ciAmountIndex = index;
      });
      if (ciAmountIndex < 0) return;
      var headerRow = heads[ciAmountIndex].parentNode;
      if (!headerRow.querySelector('[data-ci-freight-head="total"]')) {
        var thTotal = document.createElement('th');
        thTotal.setAttribute('data-ci-freight-head', 'total');
        thTotal.textContent = typeof global.t === 'function' ? global.t('ci.col.total_freight', '总运费') : '总运费';
        var thRatio = document.createElement('th');
        thRatio.setAttribute('data-ci-freight-head', 'ratio');
        thRatio.textContent = typeof global.t === 'function' ? global.t('ci.col.freight_ratio', '运费占比') : '运费占比';
        var nextHead = heads[ciAmountIndex].nextSibling;
        headerRow.insertBefore(thTotal, nextHead);
        headerRow.insertBefore(thRatio, nextHead);
      }
      Array.prototype.forEach.call(table.querySelectorAll('tbody tr.clickable-detail-row'), function (row) {
        var rawClick = row.getAttribute('onclick') || '';
        if (rawClick.indexOf('viewHistoricalCI') !== -1) return;
        localizeOperationalRow(row);
        var id = parseCIId(row);
        var c = ciMap[id];
        if (!c) return;
        var cells = row.children;
        if (!row.querySelector('[data-ci-freight-cell="total"]')) {
          var tdTotal = document.createElement('td');
          tdTotal.className = 'text-right';
          tdTotal.setAttribute('data-ci-freight-cell', 'total');
          tdTotal.setAttribute('data-ci-id', id);
          tdTotal.textContent = '…';
          var tdRatio = document.createElement('td');
          tdRatio.className = 'text-right';
          tdRatio.setAttribute('data-ci-freight-cell', 'ratio');
          tdRatio.setAttribute('data-ci-id', id);
          tdRatio.textContent = '…';
          var anchor = cells[ciAmountIndex] && cells[ciAmountIndex].nextSibling;
          row.insertBefore(tdTotal, anchor);
          row.insertBefore(tdRatio, anchor);
        }
        targets.push({ id: id, ci: c, row: row });
      });
    });
    return targets;
  }

  function fillFreightCells(targets, logisticsRows) {
    var agg = aggregateByCI(logisticsRows);
    targets.forEach(function (x) {
      var totalCell = x.row.querySelector('[data-ci-freight-cell="total"]');
      var ratioCell = x.row.querySelector('[data-ci-freight-cell="ratio"]');
      if (!totalCell || !ratioCell) return;
      totalCell.removeAttribute('title');
      ratioCell.removeAttribute('title');
      var a = agg[x.id];
      if (!a || !a.hasBatch) {
        totalCell.textContent = '—';
        ratioCell.textContent = '—';
        return;
      }
      var currencies = Object.keys(a.currencies);
      if (a.unknownPositiveCurrency || currencies.length > 1) {
        totalCell.textContent = '—';
        ratioCell.textContent = '—';
        totalCell.title = localeText('物流批次运费存在未知或多币种，未做汇率猜测', 'The logistics batch has unknown or multiple freight currencies; no exchange rate was assumed.', 'Batch logistik memiliki mata uang ongkir yang tidak diketahui atau lebih dari satu; kurs tidak diasumsikan.');
        ratioCell.title = totalCell.title;
        return;
      }
      var freightCurrency = currencies.length === 1 ? currencies[0] : String(x.ci.currency || '').trim().toUpperCase();
      var fmtMoneyFn = typeof global.fmtMoney === 'function' ? global.fmtMoney : function (v, c) { return (c ? c + ' ' : '') + Number(v || 0).toFixed(2); };
      totalCell.textContent = fmtMoneyFn(a.total, freightCurrency);
      var ciCurrency = String(x.ci.currency || '').trim().toUpperCase();
      var goods = Number(x.ci.goods_amount) || 0;
      if (goods > 0 && freightCurrency && ciCurrency && freightCurrency === ciCurrency) {
        ratioCell.textContent = (a.total / goods * 100).toFixed(2) + '%';
      } else {
        ratioCell.textContent = '—';
        if (freightCurrency && ciCurrency && freightCurrency !== ciCurrency) ratioCell.title = localeText('运费与CI金额币种不同，未做汇率换算', 'Freight and CI amount use different currencies; no FX conversion was applied.', 'Mata uang ongkir dan nilai CI berbeda; konversi kurs tidak dilakukan.');
      }
    });
  }

  function hydrateCIFreightColumns() {
    var modeEl = document.getElementById('ci-source-mode');
    var mode = modeEl ? modeEl.value : '';
    if (mode !== 'operational' && mode !== 'all') return;
    var targets = ensureColumnsAndCells();
    if (!targets.length) return;
    // Render existing historical freight first, then override ONLY CIs with a new shared bill.
    var legacyReady=fetchFreightRows().then(function(rows){
      if(document.getElementById('ci-table'))fillFreightCells(targets,rows);
    }).catch(function(){
      targets.forEach(function(x){
        if(!x.row.isConnected)return;
        var a=x.row.querySelector('[data-ci-freight-cell="total"]');
        var b=x.row.querySelector('[data-ci-freight-cell="ratio"]');
        if(a)a.textContent='—';if(b)b.textContent='—';
      });
    });
    var ids=targets.map(function(x){return x.id;}).filter(Boolean);
    // Bound each request to backend's 200-ID limit; hydrate asynchronously without blocking CI table.
    var chunks=[];
    for(var ci=0;ci<ids.length;ci+=100)chunks.push(ids.slice(ci,ci+100));
    Promise.all(chunks.map(function(chunk){
      return global.api('/api/ci-freight-summaries?ids='+encodeURIComponent(chunk.join(',')));
    })).then(function (parts) {
      return legacyReady.then(function(){
      var summary={};
      parts.forEach(function(p){Object.assign(summary,p||{});});
      if (!document.getElementById('ci-table')) return;
      targets.forEach(function(x){
        if(!x.row.isConnected)return;
        var totalCell=x.row.querySelector('[data-ci-freight-cell="total"]');
        var ratioCell=x.row.querySelector('[data-ci-freight-cell="ratio"]');
        if(!totalCell||!ratioCell)return;
        var row=summary[x.id];
        if(!row||!row.has_batch)return;
        var displayTotals=row.display_totals||{};
        var displayCurrencies=Object.keys(displayTotals);
        var displayParts=displayCurrencies.map(function(currency){
          return global.fmtMoney(Number(displayTotals[currency]),currency);
        });
        if(row.display_pending_fx)displayParts.push(localeText('待折算', 'Pending FX', 'Menunggu kurs'));
        totalCell.textContent=displayParts.length?displayParts.join(' + '):'—';
        totalCell.title=localizeFreightMessage((row.errors||[]).join('\n') || '已付款运费按实际付款汇率折算RMB；未付款运费暂按原币种显示');
        ratioCell.textContent=row.freight_ratio==null?'—':Number(row.freight_ratio).toFixed(2)+'%';
        if(row.freight_ratio==null)ratioCell.title=localeText('运费或CI货值尚未统一为RMB，暂不计算运费占比', 'Freight and CI goods value are not both normalized to RMB; the freight ratio is not calculated.', 'Ongkir dan nilai barang CI belum sama-sama dikonversi ke RMB; rasio ongkir belum dihitung.');
      });
      });
    }).catch(function () { /* Legacy freight remains visible if new endpoint is unavailable. */ });
  }

  function install() {
    if (typeof global.loadCI === 'function' && !global.loadCI.__ciFreightWrapped) {
      var originalLoadCI = global.loadCI;
      var wrappedLoadCI = async function () {
        var result = await originalLoadCI.apply(this, arguments);
        hydrateCIFreightColumns();
        return result;
      };
      wrappedLoadCI.__ciFreightWrapped = true;
      global.loadCI = wrappedLoadCI;
    }
    try {
      if (global.AppStore && typeof global.AppStore.onMutation === 'function' && !global.AppStore.onMutation.__ciFreightWrapped) {
        var originalOnMutation = global.AppStore.onMutation;
        var wrappedMutation = function (method, url, body) {
          if (method && method !== 'GET' && (String(url || '').indexOf('/api/logistics-batches') !== -1 || String(url || '').indexOf('/shared-logistics-fees') !== -1)) clearFreightCache();
          return originalOnMutation.call(this, method, url, body);
        };
        wrappedMutation.__ciFreightWrapped = true;
        global.AppStore.onMutation = wrappedMutation;
      }
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true });
  else install();
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]