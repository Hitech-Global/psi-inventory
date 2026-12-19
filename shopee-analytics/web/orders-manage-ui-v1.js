'use strict';

/**
 * 订单管理 —— 订单页的第三个页签：卡片式订单列表。
 *
 * ★ 数据来自 /orders/cards（只读已同步的 shopee_orders）：
 *   · 卡片：状态、订单号、店铺、下单时间、商品图 + 名称 + 规格 + SKU + 数量 + 单价、
 *     订单金额、退货 / 取消数量、出货时限、买家留言；
 *   · 平台这份订单存档里**没有**退款金额、运费、支付方式、物流单号 ——
 *     卡片不编这些字段，页头写明；
 *   · 本系统只读：不提供改单 / 发货按钮，「查看详情」打开已有的订单明细弹窗。
 * ★ 不用在模块顶层裸读别的脚本的全局 —— 全局探测测试要求延迟到调用时再取
 *   （window.currentFilters、window.ShopeeOrders 都在函数里读）。
 */

(function () {
  const DEFAULT_PAGE_SIZE = 20;

  const STATUS_TEXT = {
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    SHIPPED: '已发货',
    TO_CONFIRM_RECEIVE: '待确认收货',
    PROCESSED: '待发货',
    READY_TO_SHIP: '待出货',
    UNPAID: '待付款',
    TO_RETURN: '待退货',
    IN_RETURN: '退货中',
    REFUNDED: '已退款',
    IN_CANCEL: '取消中',
    PENDING: '待处理',
  };

  /** 状态筛选条 —— 只列 Shopee 订单实际会出现的状态。 */
  const STATUS_FILTERS = [
    { key: '', label: '全部' },
    { key: 'UNPAID', label: '待付款' },
    { key: 'READY_TO_SHIP', label: '待出货' },
    { key: 'PROCESSED', label: '待发货' },
    { key: 'SHIPPED', label: '已发货' },
    { key: 'TO_CONFIRM_RECEIVE', label: '待确认收货' },
    { key: 'COMPLETED', label: '已完成' },
    { key: 'TO_RETURN', label: '待退货' },
    { key: 'CANCELLED', label: '已取消' },
  ];

  const RETURN_FILTERS = [
    { key: 'all', label: '全部订单' },
    { key: 'with_returns', label: '有退货退款' },
    { key: 'without_returns', label: '无退货退款' },
  ];
  const RETURN_STATUS_TEXT = {
    ACCEPTED: '已接受', CANCELLED: '已取消', PROCESSING: '处理中',
    CLOSED: '已关闭', JUDGING: '判定中', REQUESTED: '已申请',
    RETURN_SHIPPING: '退货寄送中', DISPUTE: '争议中', COMPLETED: '已完成',
  };

  const state = {
    status: '', q: '', returnFilter: 'all', page: 1, pageSize: DEFAULT_PAGE_SIZE,
    total: 0, loaded: false, loading: false, seq: 0, current: null,
  };

  function $(selector) { return document.querySelector(selector); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isMissing(value) { return value === null || value === undefined || value === ''; }

  function fmtNumber(value) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN') : '—';
  }

  function fmtAmount(value) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }

  /** 金额：后端给好换算值，本模块只按 FxUi 的口径显示。 */
  function moneyHtml(amount, currency, cnyAmount, digits = 0) {
    const fx = window.FxUi;
    if (!fx) return `${esc(fmtAmount(amount))} <small>${esc(currency)}</small>`;
    return fx.money(amount, currency, cnyAmount, { digits });
  }

  function statusText(status) {
    if (!status) return '—';
    return STATUS_TEXT[status] || status;
  }

  function statusTone(status) {
    if (status === 'CANCELLED' || status === 'TO_RETURN' || status === 'IN_RETURN'
      || status === 'REFUNDED' || status === 'IN_CANCEL') return 'bad';
    if (status === 'COMPLETED' || status === 'SHIPPED' || status === 'TO_CONFIRM_RECEIVE') return 'good';
    if (status === 'UNPAID' || status === 'PENDING' || status === 'PROCESSED' || status === 'READY_TO_SHIP') return 'warn';
    return '';
  }

  function returnStatusText(status) {
    if (!status) return '状态未知';
    return RETURN_STATUS_TEXT[status] || status;
  }

  function returnSummaryHtml(summary, orderSn) {
    if (!summary || !Number(summary.count)) return '';
    const statuses = (summary.statuses || []).map(returnStatusText);
    const statusLine = statuses.length ? `最近状态：${esc(statuses.join(' / '))}` : '最近状态未知';
    const refunds = (summary.refunds || []).filter(item => item.hasAmount).map(item =>
      `<span>${moneyHtml(item.amount, item.currency, item.amountCny, 2)}</span>`).join('');
    return `<div class="order-card-return-summary">
      <div class="order-card-return-title"><span class="pill bad">退货退款 ${esc(fmtNumber(summary.count))} 笔</span><small>${statusLine}</small></div>
      ${refunds ? `<div class="order-card-return-money">${refunds}</div>` : '<div class="order-card-return-money">退款金额未提供</div>'}
      <button type="button" class="ghost order-card-returns" data-return-order-sn="${esc(orderSn || '')}">查看退货明细</button>
    </div>`;
  }

  // ── 退货明细弹窗 ────────────────────────────────────────
  // 点卡片上的「查看退货明细」直接弹窗展示该订单的逐笔退货退款记录，
  // 不再切换到「退货退款」页签。数据来自 /order-returns?search=<订单号>。
  const RETURNS_SEQ = { value: 0 };

  function returnsDate(seconds) {
    if (isMissing(seconds)) return '—';
    const n = Number(seconds);
    if (!Number.isFinite(n)) return '—';
    const d = new Date(n * 1000);
    return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(0, 10);
  }

  function returnsMoney(item, digits = 2) {
    if (!item || item.refundAmount === null || item.refundAmount === undefined) return '—';
    return moneyHtml(item.refundAmount, item.currency, item.refundCny, digits);
  }

  function renderReturnsModal(data, orderSn) {
    const title = $('#orderReturnsTitle');
    const source = $('#orderReturnsSource');
    const body = $('#orderReturnsBody');
    if (!body) return;
    const rows = (data && data.rows) || [];
    const total = rows.length;
    if (title) title.textContent = `退货明细 · ${orderSn}`;
    if (source) {
      source.textContent = rows.length
        ? `该订单共关联 ${fmtNumber(total)} 笔退货退款，逐笔明细如下。金额按原币展示并附人民币折算。`
        : '该订单暂无退货退款记录。';
    }
    if (!rows.length) {
      body.innerHTML = '<div class="order-detail-empty">没有查到该订单的退货退款记录。</div>';
      return;
    }
    body.innerHTML = rows.map((row, idx) => {
      const items = Array.isArray(row.items) ? row.items : [];
      const itemHtml = items.length ? items.map(item => (
        `<div class="order-return-item">`
        + `<span class="order-return-item-name">${esc(item.name || item.itemSku || item.variationSku || '（商品未命名）')}</span>`
        + `<span class="order-item-meta">SKU ${esc(item.variationSku || item.itemSku || '—')} · 数量 ${esc(fmtNumber(item.quantity))}`
        + (item.refundAmount !== null && item.refundAmount !== undefined
          ? ` · 退款 ${returnsMoney({ ...item, currency: row.currency })}` : '')
        + '</span></div>'
      )).join('') : '<div class="order-item-empty">无退货商品明细</div>';
      const reason = row.textReason || row.reason || '—';
      const solution = (row.returnSolution !== null && row.returnSolution !== undefined && row.returnSolution !== '')
        ? ` · 方案 ${esc(String(row.returnSolution))}` : '';
      return `<article class="order-return-entry">
        <header class="order-return-entry-head">
          <span class="pill bad">${esc(returnStatusText(row.status))}</span>
          <span class="mono">退货单 ${esc(row.returnSn || '—')}</span>
          <span>申请 ${esc(returnsDate(row.createTime))} · 更新 ${esc(returnsDate(row.updateTime))}</span>
        </header>
        <div class="order-return-entry-meta">
          <span>退款金额：<b>${returnsMoney(row)}</b></span>
          <span>原因：${esc(reason)}</span>
          ${row.trackingNumber ? `<span>退货物流：${esc(row.trackingNumber)}</span>` : ''}
          ${solution}
        </div>
        <div class="order-return-items">${itemHtml}</div>
      </article>`;
    }).join('');
  }

  async function openReturnsModal(orderSn) {
    const modal = $('#orderReturnsModal');
    const body = $('#orderReturnsBody');
    const source = $('#orderReturnsSource');
    if (!modal || !body) return;
    modal.classList.remove('hidden');
    if (typeof modal.removeAttribute === 'function') modal.removeAttribute('hidden');
    body.innerHTML = '<div class="order-detail-empty">正在读取退货明细…</div>';
    if (source) source.textContent = `订单 ${orderSn} · 正在读取退货明细…`;
    const seq = ++RETURNS_SEQ.value;
    try {
      // 只按订单号过滤，不限定日期，确保拿到该订单的全部退货记录。
      const params = new URLSearchParams({ search: String(orderSn || ''), page: '1', page_size: '100' });
      const response = await fetch(`/api/shopee-analytics/order-returns?${params}`, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        body.innerHTML = `<div class="order-detail-notice warn"><strong>退货明细未取到</strong><p>接口返回 HTTP ${response.status}，未展示任何数据。</p></div>`;
        return;
      }
      const data = await response.json();
      if (seq !== RETURNS_SEQ.value) return; // 期间又点了别的订单，丢弃过期响应
      // 接口返回体是 { returns, pagination, ... }（不是 rows）；兼容两种字段名。
      // 接口按关键词模糊匹配，可能混入订单号相似的其它单；精确过滤到本订单。
      const allRows = (data && (data.returns || data.rows)) || [];
      const exact = Object.assign({}, data, {
        rows: allRows.filter(row => String((row && row.orderSn) || '') === String(orderSn)),
      });
      renderReturnsModal(exact, orderSn);
    } catch (error) {
      body.innerHTML = `<div class="order-detail-notice warn"><strong>退货明细未取到</strong><p>${esc(String((error && error.message) || error))}</p></div>`;
    }
  }

  function closeReturnsModal() {
    ++RETURNS_SEQ.value;
    const modal = $('#orderReturnsModal');
    if (!modal) return;
    modal.classList.add('hidden');
    if (typeof modal.setAttribute === 'function') modal.setAttribute('hidden', '');
  }

  /** 店铺时区的 'YYYY-MM-DDTHH:MM' → 'YYYY-MM-DD HH:MM'，不经过浏览器时区换算。 */
  function fmtLocal(value) {
    if (isMissing(value)) return '—';
    return String(value).replace('T', ' ');
  }

  /** 与订单统计页同一套筛选：国家 / 品牌 / 店铺 / 日期。 */
  function params() {
    const filters = window.currentFilters ? window.currentFilters() : {
      country: $('#countryFilter')?.value || '',
      brand: $('#brandFilter')?.value || '',
      shopId: $('#shopSelect')?.value ? Number($('#shopSelect').value) : null,
      startDate: $('#startDate')?.value || '',
      endDate: $('#endDate')?.value || '',
    };
    const out = new URLSearchParams({
      start_date: filters.startDate,
      end_date: filters.endDate,
      page: String(state.page),
      page_size: String(state.pageSize),
    });
    if (filters.shopId) out.set('shop_id', String(filters.shopId));
    else {
      if (filters.country) out.set('country', filters.country);
      if (filters.brand) out.set('brand', filters.brand);
    }
    if (state.status) out.set('status', state.status);
    if (state.q) out.set('q', state.q);
    if (state.returnFilter && state.returnFilter !== 'all') out.set('return_filter', state.returnFilter);
    return out;
  }

  // ── 退货退款筛选条 ──────────────────────────────────────
  function renderReturnTabs(data) {
    const host = $('#ordersManageReturnTabs');
    if (!host) return;
    const counts = (data && data.returnCounts) || {};
    host.innerHTML = RETURN_FILTERS.map(item => {
      const count = item.key === 'with_returns' ? counts.withReturns
        : item.key === 'without_returns' ? counts.withoutReturns : counts.all;
      const active = item.key === state.returnFilter;
      return `<button type="button" class="orders-status-tab${active ? ' active' : ''}" `
        + `data-manage-return="${esc(item.key)}" aria-pressed="${active ? 'true' : 'false'}">`
        + `${esc(item.label)}<span class="orders-status-tab-count">${esc(fmtNumber(count || 0))}</span></button>`;
    }).join('');
  }

  // ── 状态筛选条 ──────────────────────────────────────────
  function renderStatusTabs(data) {
    const host = $('#ordersManageStatusTabs');
    if (!host) return;
    const counts = new Map(((data && data.statusCounts) || []).map(row => [row.status, Number(row.count) || 0]));
    const all = [...counts.values()].reduce((sum, n) => sum + n, 0);
    const known = new Set(STATUS_FILTERS.map(item => item.key));
    const tabs = STATUS_FILTERS.map(item => ({
      key: item.key,
      label: item.label,
      count: item.key ? (counts.get(item.key) || 0) : all,
    }));
    // 计数里出现了筛选条没列的状态（比如将来新增的状态）也补一个，避免总数对不上。
    for (const [key, count] of counts) {
      if (!known.has(key)) tabs.push({ key, label: statusText(key), count });
    }
    host.innerHTML = tabs.map(tab => (
      `<button type="button" class="orders-status-tab${tab.key === state.status ? ' active' : ''}" `
      + `data-manage-status="${esc(tab.key)}" aria-pressed="${tab.key === state.status ? 'true' : 'false'}">`
      + `${esc(tab.label)}<span class="orders-status-tab-count">${esc(fmtNumber(tab.count))}</span></button>`
    )).join('');
  }

  // ── 卡片 ────────────────────────────────────────────────
  function renderItem(item, currency) {
    // ★ 逐项区分「已退 / 退货申请 / 取消」件数 —— 以前把 returnedQty + returnRequestedQty
    //   加成一个「退货 N 件」，且商品行自己的 cancelledQty 没渲染（只显示整单取消件数）。
    const returnedQty = Number(item.returnedQty) || 0;
    const requestedQty = Number(item.returnRequestedQty) || 0;
    const itemCancelledQty = Number(item.cancelledQty) || 0;
    const meta = [];
    if (item.modelName) meta.push(`<span>规格：${esc(item.modelName)}</span>`);
    if (item.sku) meta.push(`<span class="mono">SKU：${esc(item.sku)}</span>`);
    if (Number(item.originalPrice) > Number(item.unitPrice || 0)) {
      const fx = window.FxUi;
      const origin = fx
        ? fx.money(item.originalPrice, currency, item.originalPriceCny, { digits: 2 })
        : `${esc(fmtAmount(item.originalPrice))} <small>${esc(currency)}</small>`;
      meta.push(`<span class="order-item-origin">原价 ${origin}</span>`);
    }
    const thumb = item.imageUrl
      ? `<img class="order-item-thumb" src="${esc(item.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">`
      : '<span class="order-item-thumb is-empty" aria-hidden="true"></span>';
    return (
      `<div class="order-item">
         ${thumb}
         <div class="order-item-main">
           <div class="order-item-name" title="${esc(item.name)}">${esc(item.name || '（商品名未同步）')}</div>
           <div class="order-item-meta">${meta.join('') || '<span>无规格 / SKU</span>'}</div>
         </div>
         <div class="order-item-num">
           <span class="order-item-price">${moneyHtml(item.unitPrice, currency, item.unitPriceCny, 0)}</span>
           <span class="order-item-qty">× ${esc(fmtNumber(item.quantity))}</span>
         </div>
         ${(returnedQty + requestedQty + itemCancelledQty) > 0 ? `<div class="order-item-refund">${[
           returnedQty > 0 ? `<span class="pill bad">已退 ${esc(fmtNumber(returnedQty))} 件</span>` : '',
           requestedQty > 0 ? `<span class="pill">退货申请 ${esc(fmtNumber(requestedQty))} 件</span>` : '',
           itemCancelledQty > 0 ? `<span class="pill">取消 ${esc(fmtNumber(itemCancelledQty))} 件</span>` : '',
         ].join('')}</div>` : ''}
       </div>`
    );
  }

  function renderCard(row) {
    const currency = row.currency || '';
    const items = Array.isArray(row.items) ? row.items : [];
    const itemHtml = items.length
      ? items.map(item => renderItem(item, currency)).join('')
      : '<div class="order-item-empty">这笔订单没有已同步的商品行。</div>';

    const refundQty = Number(row.refundQty) || 0;
    const cancelledQty = Number(row.cancelledQty) || 0;
    const flags = [];
    if (row.isRefundStatus) flags.push(`<span class="order-card-flag bad">退款 / 退货状态</span>`);
    if (row.returnSummary?.count) flags.push(`<span class="order-card-flag bad">关联退货 ${esc(fmtNumber(row.returnSummary.count))} 笔</span>`);
    if (refundQty > 0) flags.push(`<span class="order-card-flag">退货 / 退货申请 ${esc(fmtNumber(refundQty))} 件</span>`);
    if (cancelledQty > 0) flags.push(`<span class="order-card-flag">取消 ${esc(fmtNumber(cancelledQty))} 件</span>`);
    if (row.isCod) flags.push('<span class="order-card-flag">COD</span>');

    const foot = [];
    if (row.shipByAt) {
      foot.push(`<span>出货时限：<b>${esc(fmtLocal(row.shipByAt))}</b>`
        + (isMissing(row.daysToShip) ? '' : `（${esc(fmtNumber(row.daysToShip))} 天）`) + '</span>');
    }
    if (row.returnDueAt) foot.push(`<span>退货截止：<b>${esc(fmtLocal(row.returnDueAt))}</b></span>`);
    if (row.messageToSeller) foot.push(`<span class="order-card-msg">买家留言：${esc(row.messageToSeller)}</span>`);

    return (
      `<article class="order-card" data-order-sn="${esc(row.orderSn)}" data-status="${esc(row.orderStatus)}">
         <header class="order-card-head">
           <div class="order-card-head-main">
             <span class="pill ${esc(statusTone(row.orderStatus))}">${esc(statusText(row.orderStatus))}</span>
             <span class="order-card-sn mono" title="订单号">${esc(row.orderSn)}</span>
             <span class="order-card-shop">${esc(row.shopName || row.shopId || '')}</span>
           </div>
           <div class="order-card-head-side">
             <span class="order-card-time">下单 ${esc(fmtLocal(row.createdAt))}</span>
             ${row.updatedAt ? `<span class="order-card-time">更新 ${esc(fmtLocal(row.updatedAt))}</span>` : ''}
           </div>
         </header>
         <div class="order-card-body">
           <div class="order-card-items">${itemHtml}</div>
           <aside class="order-card-side">
             <div class="order-card-total">
               <span>订单金额</span>
               <strong>${moneyHtml(row.totalAmount, currency, row.totalAmountCny, 0)}</strong>
             </div>
             <div class="order-card-count">共 ${esc(fmtNumber(row.itemCount))} 种 · ${esc(fmtNumber(row.totalQuantity))} 件</div>
             ${flags.length ? `<div class="order-card-flags">${flags.join('')}</div>` : ''}
             ${returnSummaryHtml(row.returnSummary, row.orderSn)}
             <button type="button" class="ghost order-card-detail" data-order-sn="${esc(row.orderSn)}" data-shop-id="${esc(row.shopId)}" data-shop-name="${esc(row.shopName || '')}">查看详情</button>
           </aside>
         </div>
         ${foot.length ? `<footer class="order-card-foot">${foot.join('')}</footer>` : ''}
       </article>`
    );
  }

  function renderPager(data) {
    const total = Number((data && data.total) || 0);
    const page = Number((data && data.page) || 1);
    const pageSize = Number((data && data.pageSize) || state.pageSize);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const info = $('#ordersManageInfo');
    if (info) {
      const bits = [`共 ${fmtNumber(total)} 笔`, `第 ${page} / ${pages} 页`];
      if (state.status) bits.push(`状态：${statusText(state.status)}`);
      if (state.returnFilter !== 'all') bits.push(`售后：${RETURN_FILTERS.find(item => item.key === state.returnFilter)?.label || state.returnFilter}`);
      if (state.q) bits.push(`搜索：「${state.q}」`);
      info.textContent = bits.join(' · ');
    }
    const prev = $('#ordersManagePrev');
    const next = $('#ordersManageNext');
    if (prev) prev.disabled = page <= 1 || state.loading;
    if (next) next.disabled = page >= pages || state.loading;
  }

  function renderCards(data) {
    const host = $('#ordersManageList');
    if (!host) return;
    state.current = data;
    const rows = (data && data.rows) || [];
    if (!rows.length) {
      host.innerHTML = `<div class="orders-manage-empty">${state.q || state.status || state.returnFilter !== 'all'
        ? '当前筛选 / 搜索条件下没有订单。'
        : '这个区间没有已同步的订单。'}</div>`;
    } else {
      host.innerHTML = rows.map(renderCard).join('');
    }
    renderReturnTabs(data);
    renderStatusTabs(data);
    renderPager(data);
  }

  // ── 加载 ────────────────────────────────────────────────
  async function fetchCards() {
    const notice = $('#ordersManageNotice');
    const seq = ++state.seq;
    state.loading = true;
    try {
      const response = await fetch(`/api/shopee-analytics/orders/cards?${params()}`, {
        headers: { accept: 'application/json' },
      });
      if (seq !== state.seq) return;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (seq !== state.seq) return;
      state.total = Number(data.total) || 0;
      state.loaded = true;
      renderCards(data);
      if (notice) { notice.className = 'data-sync-notice hidden'; notice.textContent = ''; }
    } catch (error) {
      if (seq !== state.seq) return;
      if (notice) {
        notice.className = 'data-sync-notice warn';
        notice.textContent = `订单管理列表未取到：${String((error && error.message) || error)}`;
      }
      const host = $('#ordersManageList');
      if (host && !state.loaded) {
        host.innerHTML = '<div class="orders-manage-empty">订单列表未取到 —— 未展示任何估算数据。</div>';
      }
    } finally {
      if (seq === state.seq) {
        state.loading = false;
        renderPager({ total: state.total, page: state.page, pageSize: state.pageSize });
      }
    }
  }

  /** 口径切换后按缓存重绘。 */
  function refresh() {
    if (state.current) renderCards(state.current);
  }

  /** 筛选条件变化时调用：回到第 1 页重新取。 */
  function load() {
    state.page = 1;
    return fetchCards();
  }

  /** 翻页 / 点状态：保持当前页（或指定页）重新取。 */
  function reload(page) {
    if (page) state.page = Math.max(1, Number(page) || 1);
    return fetchCards();
  }

  /** 切换售后筛选：回到第 1 页重新取。 */
  function setReturnFilter(next) {
    const value = RETURN_FILTERS.some(item => item.key === next) ? next : 'all';
    if (value === state.returnFilter) return Promise.resolve();
    state.returnFilter = value;
    return load();
  }

  /** 切换每页条数：回到第 1 页重新取，避免停在新条数下不存在的页。 */
  function setPageSize(next) {
    if (!window.PageSize?.isAllowed(next)) return;
    const size = Number(next);
    if (size === state.pageSize) return;
    state.pageSize = size;
    return load();
  }

  /** 重置筛选：状态回「全部」、清空搜索框、回第 1 页重新取。 */
  function resetFilters() {
    state.status = '';
    state.q = '';
    state.returnFilter = 'all';
    const search = $('#ordersManageSearch');
    if (search) search.value = '';
    const tabs = $('#ordersManageStatusTabs');
    tabs?.querySelectorAll('[data-manage-status]').forEach(button => {
      const active = !button.dataset.manageStatus;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    $('#ordersManageReturnTabs')?.querySelectorAll('[data-manage-return]').forEach(button => {
      const active = button.dataset.manageReturn === 'all';
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return load();
  }

  function init() {
    window.PageSize?.mount('#ordersManagePageSize', state.pageSize, setPageSize);
    const returnTabs = $('#ordersManageReturnTabs');
    returnTabs?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-manage-return]') : null;
      if (!button) return;
      state.returnFilter = button.dataset.manageReturn || 'all';
      load();
    });
    const tabs = $('#ordersManageStatusTabs');
    tabs?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-manage-status]') : null;
      if (!button) return;
      state.status = button.dataset.manageStatus || '';
      load();
    });

    const search = $('#ordersManageSearch');
    const applySearch = () => {
      state.q = search ? String(search.value || '').trim().slice(0, 80) : '';
      load();
    };
    $('#ordersManageQueryBtn')?.addEventListener('click', applySearch);
    search?.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); applySearch(); }
    });
    $('#ordersManageResetBtn')?.addEventListener('click', resetFilters);

    $('#ordersManagePrev')?.addEventListener('click', () => {
      if (state.page > 1) reload(state.page - 1);
    });
    $('#ordersManageNext')?.addEventListener('click', () => reload(state.page + 1));

    // 事件委托：卡片翻页 / 重绘后按钮会重建，绑在容器上才不会被换掉。
    $('#ordersManageList')?.addEventListener('click', event => {
      const returnButton = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.order-card-returns') : null;
      if (returnButton) {
        // 直接弹窗展示该订单的退货明细，不再跳转到「退货退款」页签。
        openReturnsModal(returnButton.dataset.returnOrderSn || '');
        return;
      }
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.order-card-detail') : null;
      if (!button) return;
      window.ShopeeOrders?.openOrderDetail(button.dataset.shopId, button.dataset.orderSn, button.dataset.shopName);
    });

    // 第一次切到「订单管理」页签时如果还没取过数，补取一次。
    $('#ordersTabs')?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-orders-tab]') : null;
      if (!button || button.dataset.ordersTab !== 'manage') return;
      if (!state.loaded && !state.loading) load();
    });

    // 退货明细弹窗：关闭按钮 / 点遮罩 / Esc。
    $('#closeOrderReturnsBtn')?.addEventListener('click', closeReturnsModal);
    $('#orderReturnsModal')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeReturnsModal();
    });
    // 用可选调用：部分测试沙箱的 document 没有 addEventListener。
    document.addEventListener?.('keydown', event => {
      if (event.key === 'Escape' && $('#orderReturnsModal') && !$('#orderReturnsModal').classList.contains('hidden')) {
        closeReturnsModal();
      }
    });
  }

  window.addEventListener('load', init);
  window.OrdersManage = { load, reload, refresh, renderCards, setPageSize, setReturnFilter, resetFilters, statusText, openReturnsModal, closeReturnsModal };
})();
