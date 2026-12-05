'use strict';

/**
 * 订单。
 *
 * ★ 页面上的数字分三类，不能混：
 *   · **订单数** —— 平台给了，一直都有
 *   · **金额** —— 平台只在明确要求时才给，
 *     所以「有金额的订单」和「订单总数」是两个数，
 *     页面把它们分开报，
 *     不然读者看到「金额 0」会以为没有订单
 *   · **营业额** —— 取消掉的、还没付的、要退的都不算，
 *     那些钱还没有到手，
 *     所以金额的合计只算真的收到了钱的那些
 *
 * ★ 金额**按币种分开** ——
 *   几家店的货币不同，加在一起的那个数什么都不是。
 *
 * ★ 一个数字没有的时候显示「—」而不是 0 ——
 *   「没有报」和「是零」不是一回事。
 */

(function () {
  let current = null;
  let currentPage = 1;
  let statusFilter = '';
  let loading = false;

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  function formatNumber(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN');
  }

  function formatMoney(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  }

  function formatDay(value) {
    if (isMissing(value)) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toISOString().slice(0, 10);
  }

  function formatDateTime(value) {
    if (isMissing(value)) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** 订单状态 —— 平台给的是英文短语，页面上给中文。 */
  const STATUS_TEXT = {
    COMPLETED: '已完成',
    CANCELLED: '已取消',
    SHIPPED: '已发货',
    TO_CONFIRM_RECEIVE: '待确认收货',
    PROCESSED: '待发货',
    READY_TO_SHIP: '待出货',
    UNPAID: '待付款',
    TO_RETURN: '待退货',
    IN_CANCEL: '取消中',
    IN_RETURN: '退货中',
    PENDING: '待处理',
  };

  function statusText(status) {
    if (!status) return '—';
    return STATUS_TEXT[status] || status;
  }

  /** 状态的色调 —— 坏的消息用暖色。 */
  function statusTone(status) {
    if (status === 'CANCELLED' || status === 'TO_RETURN' || status === 'IN_CANCEL') return 'bad';
    if (status === 'COMPLETED' || status === 'SHIPPED') return 'good';
    if (status === 'UNPAID' || status === 'PENDING') return 'warn';
    return '';
  }

  function renderSummary(data) {
    const host = document.querySelector('#ordersSummary');
    if (!host) return;
    const summary = (data && data.summary) || {};
    const currencies = (data && data.byCurrency) || [];

    const cards = [
      { label: '订单总数', value: formatNumber(summary.orders) },
      { label: '已付款', value: formatNumber(summary.paidOrders) },
      { label: '已取消', value: formatNumber(summary.cancelledOrders) },
      { label: '取消率', value: isMissing(summary.cancelRate) ? '—' : `${summary.cancelRate}%` },
    ];

    let html = cards.map(card => (
      `<div class="kpi"><span class="label">${esc(card.label)}</span>`
      + `<div class="value">${esc(card.value)}</div></div>`
    )).join('');

    // ★ 金额按币种分开 —— 一家店一个货币，加起来没有意义。
    html += currencies.length
      ? currencies.map(row => (
        `<div class="kpi"><span class="label">营业额 · ${esc(row.currency)}</span>`
        + `<div class="value">${esc(formatMoney(row.amount))}</div>`
        + `<div class="kpi-sub">客单价 ${esc(formatMoney(row.averageOrderValue))} ${esc(row.currency)}</div></div>`
      )).join('')
      : '<div class="kpi"><span class="label">营业额</span>'
        + '<div class="value">—</div><div class="kpi-sub">没有拿到金额</div></div>';

    host.innerHTML = html;
    host.classList.remove('hidden');

    // ★ 有多少笔真的拿到了金额 ——
    //   没有它们的时候，「金额 0」会被读成「没有订单」。
    const notice = document.querySelector('#ordersNotice');
    if (notice) {
      const without = Number(summary.ordersWithoutAmount) || 0;
      if (without > 0) {
        notice.className = 'data-sync-notice warn';
        notice.textContent = `${without} 笔订单没有拿到金额（平台只在明确要求时才给金额）—— 下面的金额只算了有金额的那些。`;
      } else {
        notice.className = 'data-sync-notice hidden';
        notice.textContent = '';
      }
    }
  }

  function renderStatusTable(data) {
    const host = document.querySelector('#ordersStatusTable');
    if (!host) return;
    const rows = (data && data.byStatus) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="4">这个区间没有订单。</td></tr>';
      return;
    }
    // ★ 每一行带自己的币种 ——
    //   金额不能跨币种加在一起，
    //   而状态与币种的组合可能不止一种，
    //   所以同一状态会出现好几行。
    const totalOrders = rows.reduce((sum, r) => sum + (Number(r.orders) || 0), 0);
    host.innerHTML = rows.map(row => (
      `<tr>
         <td><button type="button" class="orders-status-filter" data-status="${esc(row.status)}">${esc(statusText(row.status))}</button></td>
         <td>${esc(row.currency || '')}</td>
         <td class="num">${esc(formatNumber(row.orders))}</td>
         <td class="num">${esc(formatMoney(row.amount))}</td>
         <td class="num">${esc(row.orders && totalOrders ? `${((row.orders / totalOrders) * 100).toFixed(1)}%` : '—')}</td>
       </tr>`
    )).join('');
    host.querySelectorAll('.orders-status-filter').forEach(button => {
      button.addEventListener('click', () => {
        statusFilter = statusFilter === button.dataset.status ? '' : button.dataset.status;
        currentPage = 1;
        loadList();
      });
    });
  }

  function renderDayTable(data) {
    const host = document.querySelector('#ordersDayTable');
    if (!host) return;
    const rows = (data && data.byDay) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="5">这个区间没有订单。</td></tr>';
      return;
    }
    const peak = rows.reduce((max, row) => Math.max(max, Number(row.orders) || 0), 0);
    host.innerHTML = rows.map(row => {
      const orders = Number(row.orders) || 0;
      const width = peak ? Math.round((orders / peak) * 100) : 0;
      return (
        `<tr>
           <td>${esc(row.date)}</td>
           <td>${esc(row.currency || '')}</td>
           <td class="num">${esc(formatNumber(orders))}</td>
           <td class="num">${esc(formatNumber(row.paidOrders))}</td>
           <td class="num">${esc(formatNumber(row.cancelledOrders))}</td>
           <td class="num">${esc(formatMoney(row.gmv))}</td>
           <td class="orders-day-bar"><span style="width:${width}%"></span></td>
         </tr>`
      );
    }).join('');
  }

  function renderList(data) {
    const host = document.querySelector('#ordersListTable');
    if (!host) return;
    const rows = (data && data.rows) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="7">这个区间没有订单。</td></tr>';
    } else {
      host.innerHTML = rows.map(row => (
        `<tr>
           <td class="mono">${esc(row.orderSn)}</td>
           <td>${esc(row.shopName || row.shopId)}</td>
           <td><span class="pill ${statusTone(row.orderStatus)}">${esc(statusText(row.orderStatus))}</span></td>
           <td>${esc(formatDateTime(row.createdAt))}</td>
           <td class="num">${esc(isMissing(row.totalAmount) ? '—' : `${formatMoney(row.totalAmount)} ${row.currency || ''}`)}</td>
           <td class="num">${esc(formatNumber(row.itemCount))}</td>
         </tr>`
      )).join('');
    }

    const total = (data && data.total) || 0;
    const page = (data && data.page) || 1;
    const pageSize = (data && data.pageSize) || 50;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const info = document.querySelector('#ordersListInfo');
    if (info) {
      info.textContent = `共 ${formatNumber(total)} 笔 · 第 ${page} / ${pages} 页`
        + (statusFilter ? ` · 状态：${statusText(statusFilter)}` : '');
    }
    const prev = document.querySelector('#ordersPrevPage');
    const next = document.querySelector('#ordersNextPage');
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= pages;
  }

  function render(data) {
    current = data;
    renderSummary(data);
    renderStatusTable(data);
    renderDayTable(data);
    renderList(data);
  }

  function renderListOnly(data) {
    current = { ...(current || {}), ...(data || {}) };
    renderList(data);
  }

  /** 明细那一块单独再问一次 —— 它有自己的筛选和翻页。 */
  async function loadList() {
    const host = document.querySelector('#ordersListTable');
    if (!host || !current) return;
    const params = new URLSearchParams({
      start_date: current.startDate,
      end_date: current.endDate,
      page: String(currentPage),
      page_size: '50',
    });
    const shopIds = (current.shops || []).map(row => row.shopId);
    if (shopIds.length === 1) params.set('shop_id', String(shopIds[0]));
    else if (shopIds.length) params.set('shop_ids', shopIds.join(','));
    if (statusFilter) params.set('status', statusFilter);
    const response = await fetch(`/api/shopee-analytics/orders/list?${params}`, {
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return;
    renderListOnly(await response.json());
  }

  function setPage(page) {
    currentPage = Math.max(1, Number(page) || 1);
    loadList();
  }

  window.ShopeeOrders = { render, loadList, setPage };
  window.addEventListener('load', () => {
    document.querySelector('#ordersPrevPage')?.addEventListener('click', () => setPage(currentPage - 1));
    document.querySelector('#ordersNextPage')?.addEventListener('click', () => setPage(currentPage + 1));
  });
})();
