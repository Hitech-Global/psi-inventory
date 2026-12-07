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
           <td class="mono"><button type="button" class="orders-detail-link" data-order-sn="${esc(row.orderSn)}" data-shop-id="${esc(row.shopId)}" data-shop-name="${esc(row.shopName || '')}" title="查看订单明细与费用拆分">${esc(row.orderSn)}</button></td>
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

  /* ------------------------------------------------------------------ *
   * 订单号弹窗
   *
   * ★ 费用拆分是点开的这一刻由后端实时向 Shopee ERP 结算接口取的，
   *   页面只负责把平台给回来的原始字段摆出来。
   *   ★ 抓不到就写「未同步」+ 原因，绝不拿订单总额或费率去凑一个数。
   * ------------------------------------------------------------------ */

  function formatUnixDateTime(value) {
    if (isMissing(value)) return '—';
    const date = new Date(Number(value) * 1000);
    if (Number.isNaN(date.getTime())) return '—';
    return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }

  /**
   * 费用明细专用格式化。
   * ★ 订单列表的 formatMoney 会四舍五入到整数（IDR 大额没问题），
   *   但佣金 / 手续费常有 32.15、7.08 这种小数 ——
   *   抹掉小数就不是平台返回的那个数了。
   *   这里最多保留 4 位小数，只做千分位分组，不改数值。
   */
  function formatFeeMoney(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
  }

  function moneyCell(value, currency) {
    if (isMissing(value)) return '—';
    const suffix = currency ? ` ${esc(currency)}` : '';
    return `${esc(formatFeeMoney(value))}${suffix}`;
  }

  function plainCell(value) {
    if (isMissing(value)) return '—';
    return esc(formatFeeMoney(value));
  }

  function feeValueCell(row, currency) {
    if (row.kind === 'money') return moneyCell(row.value, currency);
    if (row.kind === 'missing') return '—';
    return esc(row.value);
  }

  function renderFacts(data, shopName, currency) {
    const facts = [
      ['订单号', esc(data.orderSn || '—')],
      ['店铺', esc(shopName || data.shopId || '—')],
      ['状态', esc(statusText(data.orderStatus))],
      ['下单时间', esc(formatUnixDateTime(data.createTime))],
      ['订单总额', moneyCell(data.totalAmount, currency)],
      ['支付方式', data.paymentMethod ? esc(data.paymentMethod) : '—'],
      ['买家', data.buyerUserName ? esc(data.buyerUserName) : '—'],
      ['地区', data.region ? esc(data.region) : '—'],
      ['预估运费', moneyCell(data.estimatedShippingFee, currency)],
      ['实际运费', moneyCell(data.actualShippingFee, currency)],
    ];
    return `<div class="order-detail-facts">${facts.map(([label, value]) => (
      `<div><span>${label}</span><b>${value}</b></div>`
    )).join('')}</div>`;
  }

  function renderItems(items, currency) {
    if (!items.length) {
      return '<div class="order-detail-empty">这笔订单没有已同步的商品行。</div>';
    }
    const head = ['商品', 'SKU / 规格', '数量', '原价', '售价', '折后价',
      '卖家折扣', '平台折扣', '卖家券', '平台券', 'AMS 佣金', '活动'];
    const body = items.map(item => (
      `<tr>
         <td><div class="order-detail-item"><strong title="${esc(item.name)}">${esc(item.name)}</strong>${item.modelName ? `<small>${esc(item.modelName)}</small>` : ''}</div></td>
         <td class="mono">${esc(item.modelSku || item.itemSku || '—')}</td>
         <td class="num">${esc(plainCell(item.quantity))}</td>
         <td class="num">${moneyCell(item.originalPrice, currency)}</td>
         <td class="num">${moneyCell(item.sellingPrice, currency)}</td>
         <td class="num">${moneyCell(item.discountedPrice, currency)}</td>
         <td class="num">${moneyCell(item.sellerDiscount, currency)}</td>
         <td class="num">${moneyCell(item.shopeeDiscount, currency)}</td>
         <td class="num">${moneyCell(item.voucherSeller, currency)}</td>
         <td class="num">${moneyCell(item.voucherShopee, currency)}</td>
         <td class="num">${moneyCell(item.amsCommission, currency)}</td>
         <td>${item.activityType ? esc(item.activityType) : '—'}</td>
       </tr>`
    )).join('');
    // ★ data-no-sort ——
    //   全局排序脚本会给**每一张**表的表头塞 ▲/▼ 两个小按钮：
    //   商品明细只有一两行，排序没有意义，
    //   而按钮把表头行撑高、按钮本身又挤在列标题旁边，看着像叠字。
    //   费用表没有 thead，本来就不受影响。
    return `<div class="order-detail-table-wrap"><table class="apps-table order-detail-items-table"><thead><tr>${head
      .map(label => `<th scope="col" data-no-sort>${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function renderFeeGroups(groups, currency) {
    if (!groups.length) return '';
    return groups.map(group => (
      `<section class="order-detail-group">
         <h4>${esc(group.label)}</h4>
         <table class="apps-table order-detail-fee-table"><tbody>${group.rows.map(row => (
           `<tr><td>${esc(row.label)}<span class="order-fee-key">${esc(row.key)}</span></td>
                <td class="num">${feeValueCell(row, currency)}</td></tr>`
         )).join('')}</tbody></table>
       </section>`
    )).join('');
  }

  function renderOrderDetail(data, shopName) {
    const body = document.querySelector('#orderDetailBody');
    const title = document.querySelector('#orderDetailTitle');
    const source = document.querySelector('#orderDetailSource');
    if (!body) return;
    const currency = data.currency || '';
    const fee = data.feeStatus || {};
    if (title) title.textContent = `订单明细 · ${data.orderSn || ''}`;
    if (source) {
      // ★ 这份费用是**每日抓取存下来的**，还是此刻现抓的 ——
      //   两者都是平台真值，但新鲜度不同，读者该知道是哪一份。
      const how = fee.fromCache
        ? `每日抓取存库于 ${formatDateTime(fee.fetchedAt)} UTC`
        : `本次实时抓取于 ${formatDateTime(fee.fetchedAt)} UTC`;
      source.textContent = fee.ok
        ? `费用来源：Shopee ERP ${fee.source} · ${how}；商品明细来自 ${fee.orderDetailSource || '订单详情接口'}`
        : `费用来源：Shopee ERP ${fee.source || ''} · 本次未取到数据`;
    }

    let html = renderFacts(data, shopName, currency);
    html += '<h4 class="order-detail-section-title">商品明细<span class="order-detail-hint">表格较宽，可左右滚动查看全部列</span></h4>';
    html += renderItems(data.items || [], currency);

    if (!fee.ok) {
      html += `<div class="order-detail-notice warn">
        <strong>费用明细未同步</strong>
        <p>${esc(fee.reason || '平台未返回费用数据')}</p>
        <p>按数据真实性要求，这里不显示任何估算、费率反推或其它订单的数据。上面的商品明细仍是已同步的 API 真值。</p>
      </div>`;
    } else {
      html += '<h4 class="order-detail-section-title">费用拆分（平台原始字段）</h4>';
      html += renderFeeGroups(data.feeGroups || [], currency);
    }

    html += `<div class="order-detail-footnote">以上数字均为 Shopee 接口本次实时返回的原始字段值：系统未做估算、未用费率反推、未用其它日期或其它订单的数据填充。平台未提供的字段显示为「—」，值为 0 是平台给的真值。金额单位：${esc(currency || '平台未给出币种')}。</div>`;
    body.innerHTML = html;
  }

  function closeOrderDetail() {
    const modal = document.querySelector('#orderDetailModal');
    if (!modal) return;
    modal.classList.add('hidden');
    if (typeof modal.removeAttribute === 'function') modal.removeAttribute('aria-busy');
  }

  async function openOrderDetail(shopId, orderSn, shopName) {
    const modal = document.querySelector('#orderDetailModal');
    const body = document.querySelector('#orderDetailBody');
    if (!modal || !body) return;
    modal.classList.remove('hidden');
    if (typeof modal.removeAttribute === 'function') modal.removeAttribute('hidden');
    body.innerHTML = '<div class="order-detail-empty">正在向 Shopee 实时取数…</div>';
    try {
      const params = new URLSearchParams({ shop_id: String(shopId), order_sn: String(orderSn) });
      const response = await fetch(`/api/shopee-analytics/orders/detail?${params}`, {
        headers: { accept: 'application/json' },
      });
      if (!response.ok) {
        body.innerHTML = `<div class="order-detail-notice warn"><strong>订单明细未取到</strong><p>接口返回 HTTP ${response.status}，未展示任何数据。</p></div>`;
        return;
      }
      renderOrderDetail(await response.json(), shopName);
    } catch (error) {
      body.innerHTML = `<div class="order-detail-notice warn"><strong>订单明细未取到</strong><p>${esc(String((error && error.message) || error))}</p><p>未展示任何估算数据。</p></div>`;
    }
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

  window.ShopeeOrders = { render, loadList, setPage, openOrderDetail, closeOrderDetail };
  window.addEventListener('load', () => {
    document.querySelector('#ordersPrevPage')?.addEventListener('click', () => setPage(currentPage - 1));
    document.querySelector('#ordersNextPage')?.addEventListener('click', () => setPage(currentPage + 1));
    // 事件委托：列表翻页后按钮会重建，绑在 tbody 上才不会被换掉。
    document.querySelector('#ordersListTable')?.addEventListener('click', event => {
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.orders-detail-link')
        : null;
      if (!button) return;
      openOrderDetail(button.dataset.shopId, button.dataset.orderSn, button.dataset.shopName);
    });
    document.querySelector('#closeOrderDetailBtn')?.addEventListener('click', closeOrderDetail);
    document.querySelector('#orderDetailModal')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeOrderDetail();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeOrderDetail();
    });
  });
})();
