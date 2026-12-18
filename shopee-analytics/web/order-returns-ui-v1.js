(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const state = { page: 1, pageSize: 20, total: 0, totalPages: 1, loading: false, data: null, seq: 0 };
  // 订单页退货退款页签自己的表体 / 计数节点，避免与 ERP 页的退货表撞 id。
  const ORDER_RETURN_TARGET = { standalone: true, rowsSelector: '#ordersReturnRows', countSelector: '#ordersReturnCount' };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const iso = date => date.toISOString().slice(0, 10);

  function defaultRange() {
    const end = new Date();
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 29);
    return { start: iso(start), end: iso(end) };
  }

  function query(override = {}) {
    const filters = window.currentFilters ? currentFilters() : {};
    const range = defaultRange();
    const params = new URLSearchParams();
    if (filters.country) params.set('country', filters.country);
    if (filters.brand) params.set('brand', filters.brand);
    if (filters.shopId || filters.shop_id) params.set('shop_id', filters.shopId || filters.shop_id);
    const start = $('#ordersReturnStart')?.value || filters.startDate || range.start;
    const end = $('#ordersReturnEnd')?.value || filters.endDate || range.end;
    if (start) params.set('start_date', start);
    if (end) params.set('end_date', end);
    const search = override.search !== undefined ? override.search : ($('#ordersReturnSearch')?.value || '').trim();
    const status = override.status !== undefined ? override.status : ($('#ordersReturnStatus')?.value || '');
    if (search) params.set('search', search);
    if (status) params.set('status', status);
    params.set('page', String(override.page || state.page));
    params.set('page_size', String(override.pageSize || state.pageSize));
    return params;
  }

  function notice(message, kind = 'warn') {
    const host = $('#ordersReturnNotice');
    if (!host) return;
    host.className = `data-sync-notice ${kind}`;
    host.textContent = message;
  }

  async function request(params) {
    const response = await fetch(`/api/shopee-analytics/order-returns?${params.toString()}`, { headers: { accept: 'application/json' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.message || `HTTP ${response.status}`);
    return data;
  }

  async function load(filters = {}, override = {}) {
    if (filters.startDate && $('#ordersReturnStart')) $('#ordersReturnStart').value = String(filters.startDate).slice(0, 10);
    if (filters.endDate && $('#ordersReturnEnd')) $('#ordersReturnEnd').value = String(filters.endDate).slice(0, 10);
    if (Object.keys(override).length) Object.assign(state, override);
    const seq = ++state.seq;
    state.loading = true;
    const exportBtn = $('#ordersReturnExportBtn');
    if (exportBtn) exportBtn.disabled = true;
    try {
      const data = await request(query());
      if (seq !== state.seq) return;
      state.data = data;
      state.total = Number(data.pagination?.total) || 0;
      state.totalPages = Math.max(1, Number(data.pagination?.totalPages) || 1);
      if (state.page > state.totalPages) { state.page = state.totalPages; return load({}, {}); }
      window.renderErpReturnsInto({ shops: data.shops || [], returns: data.returns || [], total: state.total, totals: { fx: data.fx || {} } }, ORDER_RETURN_TARGET);
      const count = $('#ordersReturnCount');
      if (count) count.textContent = `共 ${state.total} 单`;
      const info = $('#ordersReturnInfo');
      if (info) info.textContent = `第 ${state.page} / ${state.totalPages} 页 · 共 ${state.total} 条`;
      if ($('#ordersReturnPrev')) $('#ordersReturnPrev').disabled = state.page <= 1;
      if ($('#ordersReturnNext')) $('#ordersReturnNext').disabled = state.page >= state.totalPages;
      notice('', 'hidden');
    } catch (error) {
      if (seq !== state.seq) return;
      const rows = $('#ordersReturnRows');
      if (rows) rows.innerHTML = `<tr><td class="empty" colspan="8">${esc(String(error.message || error))}</td></tr>`;
      const count = $('#ordersReturnCount');
      if (count) count.textContent = '';
      notice(`退货退款未取到：${String(error.message || error)}`);
    } finally {
      if (seq === state.seq) {
        state.loading = false;
        if (exportBtn) exportBtn.disabled = false;
      }
    }
  }

  function reset() {
    const range = defaultRange();
    if ($('#ordersReturnStart')) $('#ordersReturnStart').value = range.start;
    if ($('#ordersReturnEnd')) $('#ordersReturnEnd').value = range.end;
    if ($('#ordersReturnSearch')) $('#ordersReturnSearch').value = '';
    if ($('#ordersReturnStatus')) $('#ordersReturnStatus').value = '';
    load({}, { page: 1 });
  }

  function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+@-]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  async function exportCsv() {
    const button = $('#ordersReturnExportBtn');
    if (button) button.disabled = true;
    notice('正在整理当前筛选的全部退货记录…', 'hidden');
    try {
      const base = query({ page: 1, pageSize: 100 });
      let page = 1;
      let totalPages = 1;
      const rows = [];
      do {
        base.set('page', String(page));
        const data = await request(base);
        totalPages = Math.max(1, Number(data.pagination?.totalPages) || 1);
        rows.push(...(data.returns || []));
        if (rows.length > 10000 || page >= totalPages) break;
        page += 1;
      } while (page <= 100);
      const shops = new Map((state.data?.shops || []).map(shop => [Number(shop.shopId), shop]));
      const header = ['国家', '店铺', '退货单号', '订单号', '状态', '原因', '原因说明', '币种', '退款原币', '退款人民币', '退货商品', 'SKU', '商品数量', '商品退款', '申请日期', '更新日期'];
      const lines = [header.map(csvCell).join(',')];
      for (const row of rows) {
        const shop = shops.get(Number(row.shopId)) || {};
        const items = Array.isArray(row.items) && row.items.length ? row.items : [{}];
        for (const item of items) {
          const date = seconds => seconds ? new Date(Number(seconds) * 1000).toISOString().slice(0, 10) : '';
          lines.push([
            shop.countryCode || '', shop.operatorLabel || shop.displayName || row.shopId,
            row.returnSn, row.orderSn, row.status, row.reason, row.textReason,
            row.currency, row.refundAmount, row.refundCny, item.name || '', item.variationSku || item.itemSku || '',
            item.quantity, item.refundAmount, date(row.createTime), date(row.updateTime),
          ].map(csvCell).join(','));
        }
      }
      const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `退货退款_${base.get('start_date') || '全部'}_${base.get('end_date') || '全部'}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice(`已导出 ${rows.length} 条退货记录。`, 'hidden');
    } catch (error) {
      notice(`导出失败：${String(error.message || error)}`);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function init() {
    const range = defaultRange();
    if ($('#ordersReturnStart')) $('#ordersReturnStart').value = range.start;
    if ($('#ordersReturnEnd')) $('#ordersReturnEnd').value = range.end;
    $('#ordersReturnQueryBtn')?.addEventListener('click', () => load({}, { page: 1 }));
    $('#ordersReturnSearch')?.addEventListener('keydown', event => { if (event.key === 'Enter') load({}, { page: 1 }); });
    $('#ordersReturnResetBtn')?.addEventListener('click', reset);
    $('#ordersReturnExportBtn')?.addEventListener('click', exportCsv);
    $('#ordersReturnPrev')?.addEventListener('click', () => { if (state.page > 1) load({}, { page: state.page - 1 }); });
    $('#ordersReturnNext')?.addEventListener('click', () => { if (state.page < state.totalPages) load({}, { page: state.page + 1 }); });
    $('#ordersTabs')?.addEventListener('click', event => {
      if (event.target.closest('[data-orders-tab="returns"]') && !state.data && !state.loading) load();
    });
    window.PageSize?.mount('#ordersReturnPageSize', state.pageSize, next => {
      if (window.PageSize.isAllowed(next)) load({}, { page: 1, pageSize: next });
    });
  }
  function rerender() {
    if (state.data) window.renderErpReturnsInto({ shops: state.data.shops || [], returns: state.data.returns || [], total: state.total, totals: { fx: state.data.fx || {} } }, ORDER_RETURN_TARGET);
  }
  window.OrderReturns = { load, reset, exportCsv, query, csvCell, rerender };
  window.addEventListener('load', init, { once: true });
})();
