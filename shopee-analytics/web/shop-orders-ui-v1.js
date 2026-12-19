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
  let currentDetail = null;
  let currentDetailShopName = '';
  let currentPage = 1;
  let pageSize = 50;
  let statusFilter = '';
  // 只看有退货退款记录的订单（订单明细表头的「只看退货退款」开关）。
  let returnsOnly = false;
  let loading = false;
  // 订单明细弹窗当前页签（弹窗内不同信息板块分页签展示，避免一屏铺太长、表格互相挤压）。
  let activeDetailTab = 'overview';
  const DETAIL_TABS = [
    { key: 'overview', label: '概览' },
    { key: 'goods', label: '商品明细' },
    { key: 'fees', label: '费用与付款' },
    { key: 'raw', label: '原始数据' },
  ];
  // ★ 「费用与付款」页签的字段归属：每个平台原始 key 只在一个板块出现。
  //   以前费用拆分 / 买家付款明细 互相重叠 7 个 key，订单调整的 3 个 key 又出现在
  //   其余平台费用字段里 —— 同一笔金额读者要读两遍。这里划成互斥集合：
  //   · 费用拆分：卖家结算 / 平台佣金 / 税费等（买家侧金额不放这里）
  //   · 买家付款明细：商品折后价、运费、券、折扣、支付优惠、买家手续费
  //   · 订单调整：调整总额、卖家退款、可调整退款
  //   · 其余平台费用字段：以上都不属于的剩余平台字段
  const SELLER_FEE_KEYS = Object.freeze([
    'order_original_price', 'order_selling_price', 'shopee_discount',
    'estimated_shipping_fee', 'actual_shipping_fee',
    'commission_fee', 'service_fee', 'seller_transaction_fee',
    'seller_order_processing_fee', 'order_ams_commission_fee',
    'final_product_protection', 'escrow_tax', 'cross_border_tax',
  ]);
  const BUYER_PAYMENT_KEYS = Object.freeze([
    'order_discounted_price', 'buyer_paid_shipping_fee',
    'voucher_from_shopee', 'voucher_from_seller', 'voucher_from_external_party',
    'seller_discount', 'order_seller_discount',
    'payment_promotion', 'credit_card_promotion', 'pix_discount', 'coins',
    'buyer_service_fee', 'buyer_transaction_fee', 'credit_card_transaction_fee',
  ]);
  const ADJUSTMENT_FEE_KEYS = Object.freeze([
    'total_adjustment_amount', 'seller_return_refund', 'drc_adjustable_refund',
  ]);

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

  /** 人民币合计：后端按当前汇率把各币种折算后相加（summary.gmvCny / aovCny）。 */
  function formatCny(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return `¥${number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
  }

  /** 金额显示：换算值由后端随接口返回，这里只按用户选的口径呈现。 */
  function moneyHtml(amount, currency, cnyAmount, digits = 0) {
    const fx = window.FxUi;
    if (!fx) return `${esc(formatMoney(amount))} <small>${esc(currency || '')}</small>`;
    return fx.money(amount, currency, cnyAmount, { digits });
  }

  /**
   * 币种 → 国家。
   * ★ Shopee 东南亚站点币种与国家严格一一对应（IDR=ID, MYR=MY, THB=TH, SGD=SG, PHP=PH, VND=VN）。
   *   优先用后端 data.shops 里各店铺 countryCode 反推：若当前筛选只剩某国，映射更贴合实际。
   *   映射不到时回落到内置表 —— 不编造：认不出就返回空，页面显示「—」。
   */
  const CURRENCY_COUNTRY = Object.freeze({
    IDR: 'ID', MYR: 'MY', THB: 'TH', SGD: 'SG', PHP: 'PH', VND: 'VN',
    CNY: 'CN', BRL: 'BR', MXN: 'MX', RUB: 'RU', TWD: 'TW',
  });
  const COUNTRY_LABEL = Object.freeze({
    ID: '印度尼西亚', MY: '马来西亚', TH: '泰国', SG: '新加坡', PH: '菲律宾',
    VN: '越南', CN: '中国', BR: '巴西', MX: '墨西哥', RU: '俄罗斯', TW: '中国台湾',
  });

  function countryOfCurrency(currency, data) {
    const code = String(currency || '').trim().toUpperCase();
    if (!code) return null;
    // 优先：从当前返回数据里的店铺国家收敛出该币种对应的国家（多店同币种取第一个）。
    const shops = (data && data.shops) || [];
    for (const shop of shops) {
      const shopCurrency = (shop && (shop.currency || shop.currencyCode)) || '';
      if (String(shopCurrency).toUpperCase() === code && shop.countryCode) {
        return { code: shop.countryCode, name: COUNTRY_LABEL[shop.countryCode] || shop.countryName || shop.countryCode };
      }
    }
    // 回落：内置币种→国家表。
    const fallback = CURRENCY_COUNTRY[code];
    if (!fallback) return null;
    return { code: fallback, name: COUNTRY_LABEL[fallback] || fallback };
  }

  /** 国家标签 HTML：代码徽标 + 中文名；认不出显示「—」。 */
  function countryHtml(currency, data) {
    const c = countryOfCurrency(currency, data);
    if (!c) return '—';
    return `<span class="orders-country-tag" title="${esc(c.name)}"><b>${esc(c.code)}</b> ${esc(c.name)}</span>`;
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
    // 有退货退款记录的订单在按状态统计里单独归为这一个状态。
    RETURN_REFUND: '退货退款',
  };

  function statusText(status) {
    if (!status) return '—';
    return STATUS_TEXT[status] || status;
  }

  /** 状态的色调 —— 坏的消息用暖色。 */
  function statusTone(status) {
    if (status === 'CANCELLED' || status === 'TO_RETURN' || status === 'IN_CANCEL' || status === 'RETURN_REFUND') return 'bad';
    if (status === 'COMPLETED' || status === 'SHIPPED') return 'good';
    if (status === 'UNPAID' || status === 'PENDING') return 'warn';
    return '';
  }

  function renderSummary(data) {
    const host = document.querySelector('#ordersSummary');
    if (!host) return;
    const summary = (data && data.summary) || {};
    const currencies = (data && data.byCurrency) || [];

    // ★ 有金额 / 无金额订单数（ordersWithAmount / ordersWithoutAmount）——
    //   以前只在无金额 > 0 时用后者写提示，前者一直没摆出来；这里挂在「订单总数」卡副行。
    const amountSub = isMissing(summary.ordersWithAmount) ? ''
      : `有金额 ${formatNumber(summary.ordersWithAmount)} 单`
        + (Number(summary.ordersWithoutAmount) > 0 ? ` · 无金额 ${formatNumber(summary.ordersWithoutAmount)} 单` : '');
    // ★ 每张卡都带一行副说明（占订单比 / 分母），四张卡结构与高度对齐，
    //   不再出现「有金额…」一张卡有副行、其余三张空着的情况。
    const totalOrders = Number(summary.orders) || 0;
    const share = count => (totalOrders > 0 ? `${(((Number(count) || 0) / totalOrders) * 100).toFixed(1)}%` : '—');
    const cards = [
      { label: '订单总数', value: formatNumber(summary.orders), sub: amountSub },
      { label: '已付款', value: formatNumber(summary.paidOrders), sub: `占订单 ${share(summary.paidOrders)}` },
      { label: '已取消', value: formatNumber(summary.cancelledOrders), sub: `占订单 ${share(summary.cancelledOrders)}` },
      { label: '取消率', value: isMissing(summary.cancelRate) ? '—' : `${summary.cancelRate}%`, sub: '已取消 ÷ 订单总数' },
    ];

    // ★ 两组渲染：订单量指标一行、营业额指标一行，各自铺满容器。
    //   原容器误用了 health-summary（店铺健康页的纵向 flex 规则），
    //   卡片因此竖排成窄条、右侧大片留白 —— 这里改为分组网格。
    const countsHtml = cards.map(card => (
      `<div class="kpi"><span class="label">${esc(card.label)}</span>`
      + `<div class="value">${esc(card.value)}</div>`
      + (card.sub ? `<div class="kpi-sub">${esc(card.sub)}</div>` : '')
      + '</div>'
    )).join('');

    // ★ 金额按币种分开 —— 一家店一个货币，加起来没有意义。
    // ★ 跨币种合计也要有：后端按当前汇率把每个币种折成人民币后相加
    //   （summary.gmvCny / aovCny）；缺汇率时是 null → 显示「—」，不用 0 顶替。
    const cnyTotalCard = currencies.length
      ? `<div class="kpi"><span class="label">营业额合计（折人民币）</span>`
        + `<div class="value">${esc(formatCny(summary.gmvCny))}</div>`
        + `<div class="kpi-sub">客单价 ${esc(formatCny(summary.aovCny))}</div>`
        + `<div class="kpi-sub">各币种按当前汇率折算后相加</div></div>`
      : '';
    const revenueHtml = currencies.length
      ? currencies.map(row => (
        `<div class="kpi"><span class="label">营业额 · ${esc(row.currency)}</span>`
        + `<div class="value">${moneyHtml(row.amount, row.currency, row.amountCny)}</div>`
        + `<div class="kpi-sub">订单 ${esc(formatNumber(row.orders))} · 已付款 ${esc(formatNumber(row.paidOrders))}</div>`
        + `<div class="kpi-sub">客单价 ${moneyHtml(row.averageOrderValue, row.currency, row.averageOrderValueCny)}</div></div>`
      )).join('') + cnyTotalCard
      : '<div class="kpi"><span class="label">营业额</span>'
        + '<div class="value">—</div><div class="kpi-sub">没有拿到金额</div></div>';

    host.innerHTML = `<div class="kpi-count-row">${countsHtml}</div>`
      + `<div class="kpi-revenue-row">${revenueHtml}</div>`;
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
      host.innerHTML = '<tr><td class="empty" colspan="6">这个区间没有订单。</td></tr>';
      return;
    }
    // ★ 每一行带自己的币种 ——
    //   金额不能跨币种加在一起，
    //   而状态与币种的组合可能不止一种，
    //   所以同一状态会出现好几行。
    const totalOrders = rows.reduce((sum, r) => sum + (Number(r.orders) || 0), 0);
    // ★ 按国家分组：同一国家的状态行排在一起，组头写国家 + 该组合计；
    //   组按订单数降序。此前各国状态按订单数混排（ID/MY/TH 交错），
    //   看不出某个国家内部各状态各占多少。
    const groups = new Map();
    rows.forEach(row => {
      const country = countryOfCurrency(row.currency, data);
      const key = country ? country.code : '__unknown__';
      if (!groups.has(key)) {
        groups.set(key, { key, currency: row.currency || '', rows: [], orders: 0, amountCny: 0, hasCny: false });
      }
      const group = groups.get(key);
      group.rows.push(row);
      group.orders += Number(row.orders) || 0;
      if (row.amountCny !== null && row.amountCny !== undefined && Number.isFinite(Number(row.amountCny))) {
        group.amountCny += Number(row.amountCny);
        group.hasCny = true;
      }
    });
    const ordered = [...groups.values()].sort((a, b) => b.orders - a.orders);
    host.innerHTML = ordered.map(group => {
      const head = `<tr class="orders-status-group-row">
         <td colspan="6"><div class="orders-status-group">
           ${group.key === '__unknown__' ? '—' : countryHtml(group.currency, data)}
           <span class="orders-status-group-meta">${esc(group.currency || '未识别币种')} · 合计 ${esc(formatNumber(group.orders))} 单 · 折人民币 ${group.hasCny ? '¥' + esc(formatMoney(group.amountCny)) : '—'}</span>
         </div></td>
       </tr>`;
      const body = group.rows.map(row => (
        `<tr>
         <td>${countryHtml(row.currency, data)}</td>
         <td><button type="button" class="orders-status-filter" data-status="${esc(row.status)}">${esc(statusText(row.status))}</button></td>
         <td>${esc(row.currency || '')}</td>
         <td class="num">${esc(formatNumber(row.orders))}</td>
         <td class="num">${moneyHtml(row.amount, row.currency, row.amountCny)}</td>
         <td class="num">${esc(row.orders && totalOrders ? `${((row.orders / totalOrders) * 100).toFixed(1)}%` : '—')}</td>
       </tr>`
      )).join('');
      return head + body;
    }).join('');
    host.querySelectorAll('.orders-status-filter').forEach(button => {
      button.addEventListener('click', () => {
        const status = button.dataset.status;
        // 「退货退款」是合成状态：筛选走退货订单过滤（returns=only），
        // 不把它当 shopee_orders.order_status 去查（库里没有这个状态码）。
        if (status === 'RETURN_REFUND') {
          returnsOnly = !returnsOnly;
          statusFilter = '';
        } else {
          returnsOnly = false;
          statusFilter = statusFilter === status ? '' : status;
        }
        currentPage = 1;
        markStatusFilter();
        markReturnsOnly();
        loadList();
      });
    });
    markStatusFilter();
    markReturnsOnly();
  }

  /**
   * 让「按状态」这一列看出当前筛的是哪个状态。
   * ★ 状态表只在数据回来时重画；点状态只重取订单明细 ——
   *   所以选中态要单独标，重置后也要能看见它回到未选。
   */
  function markStatusFilter() {
    document.querySelectorAll('#ordersStatusTable .orders-status-filter').forEach(button => {
      const isReturnRow = button.dataset.status === 'RETURN_REFUND';
      const active = isReturnRow
        ? returnsOnly
        : Boolean(statusFilter) && button.dataset.status === statusFilter;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  /** 「只看退货退款」开关的选中态，逻辑和状态筛选保持一致。 */
  function markReturnsOnly() {
    const button = document.querySelector('#ordersReturnsOnlyBtn');
    if (button) {
      button.classList.toggle('active', returnsOnly);
      button.setAttribute('aria-pressed', returnsOnly ? 'true' : 'false');
    }
    // 按状态表里的「退货退款」行与明细表头开关联动，选中态保持一致。
    markStatusFilter();
  }

  function toggleReturnsOnly() {
    returnsOnly = !returnsOnly;
    if (returnsOnly) statusFilter = '';
    currentPage = 1;
    markReturnsOnly();
    loadList();
  }

  /** 重置订单明细的状态 / 退货退款筛选：清掉选中状态并回到第 1 页。 */
  function resetStatusFilter() {
    statusFilter = '';
    returnsOnly = false;
    currentPage = 1;
    markStatusFilter();
    markReturnsOnly();
    loadList();
  }

  function renderDayTable(data) {
    const host = document.querySelector('#ordersDayTable');
    if (!host) return;
    const rows = (data && data.byDay) || [];
    if (!rows.length) {
      host.innerHTML = '<tr><td class="empty" colspan="9">这个区间没有订单。</td></tr>';
      return;
    }
    const peak = rows.reduce((max, row) => Math.max(max, Number(row.orders) || 0), 0);
    host.innerHTML = rows.map(row => {
      const orders = Number(row.orders) || 0;
      const width = peak ? Math.round((orders / peak) * 100) : 0;
      return (
        `<tr>
           <td>${esc(row.date)}</td>
           <td>${countryHtml(row.currency, data)}</td>
           <td>${esc(row.currency || '')}</td>
           <td class="num">${esc(formatNumber(orders))}</td>
           <td class="num">${esc(formatNumber(row.paidOrders))}</td>
           <td class="num">${esc(formatNumber(row.cancelledOrders))}</td>
           <td class="num">${esc(formatNumber(row.returnOrders))}</td>
           <td class="num">${moneyHtml(row.gmv, row.currency, row.gmvCny)}</td>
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
      host.innerHTML = returnsOnly
        ? '<tr><td class="empty" colspan="9">这个区间没有退货退款订单。</td></tr>'
        : '<tr><td class="empty" colspan="9">这个区间没有订单。</td></tr>';
    } else {
      host.innerHTML = rows.map(row => {
        // ★ 退货不再单占一列：有退货的订单在「状态」列多挂一个退货状态标签，
        //   和订单状态并排显示；点它仍直接弹该订单的退货明细。
        const returnCount = Number(row.returnCount) || 0;
        const returnPill = returnCount > 0
          ? `<button type="button" class="pill bad orders-return-pill" data-return-order-sn="${esc(row.orderSn)}" title="该订单有 ${esc(formatNumber(returnCount))} 笔退货退款，点击查看明细">退货退款 ${esc(formatNumber(returnCount))} 笔</button>`
          : '';
        return `<tr>
           <td>${countryHtml(row.currency, data)}</td>
           <td class="mono"><button type="button" class="orders-detail-link" data-order-sn="${esc(row.orderSn)}" data-shop-id="${esc(row.shopId)}" data-shop-name="${esc(row.shopName || '')}" title="查看订单明细与费用拆分">${esc(row.orderSn)}</button></td>
           <td>${esc(row.shopName || row.shopId)}</td>
           <td class="orders-status-cell"><span class="pill ${statusTone(row.orderStatus)}">${esc(statusText(row.orderStatus))}</span>${returnPill}</td>
           <td>${esc(formatDateTime(row.createdAt))}</td>
           <td>${esc(formatDateTime(row.updatedAt))}</td>
           <td class="num">${moneyHtml(row.totalAmount, row.currency, row.totalAmountCny)}</td>
           <td class="num">${esc(formatNumber(row.itemCount))}</td>
           <td class="num">${esc(formatNumber(row.skuCount))}</td>
         </tr>`;
      }).join('');
    }

    const total = (data && data.total) || 0;
    const page = (data && data.page) || 1;
    const pageSize = (data && data.pageSize) || 50;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const info = document.querySelector('#ordersListInfo');
    if (info) {
      info.textContent = `共 ${formatNumber(total)} 笔 · 第 ${page} / ${pages} 页`
        + (statusFilter ? ` · 状态：${statusText(statusFilter)}` : '')
        + (returnsOnly ? ' · 仅看退货退款' : '');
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
  // 注：renderDayTable/renderList 已能收到 data（含 shops），国家列据此反推真实国家。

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

  /** 平台原值可能是布尔 / 字符串 / 对象 —— 一律只读展示，不丢字段。 */
  function boolText(value) {
    if (value === null || value === undefined || value === '') return '';
    return value === true || value === 'true' || value === 1 || value === '1' ? '是' : '否';
  }

  function flagOn(value) {
    return value === true || value === 'true' || value === 1 || value === '1';
  }

  function renderAnyValue(value) {
    if (isMissing(value)) return '—';
    if (typeof value === 'boolean') return value ? '是' : '否';
    if (typeof value === 'string' || typeof value === 'number') return esc(String(value));
    if (Array.isArray(value)) {
      const text = value.map(entry => (entry && typeof entry === 'object' ? JSON.stringify(entry) : String(entry))).join('、');
      return text ? esc(text) : '—';
    }
    return `<pre class="order-detail-json">${esc(JSON.stringify(value, null, 2))}</pre>`;
  }

  function promotionText(list) {
    if (!Array.isArray(list) || !list.length) return '';
    return list.map(entry => {
      if (entry && typeof entry === 'object') {
        const type = entry.promotion_type ?? entry.promotionType ?? entry.activity_type ?? '';
        const id = entry.promotion_id ?? entry.promotionId ?? entry.activity_id ?? '';
        return [type, id ? `#${id}` : ''].filter(Boolean).join(' ');
      }
      return String(entry || '');
    }).filter(Boolean).join('、');
  }

  function extraFieldValue(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) {
      if (value.every(entry => entry === null || typeof entry !== 'object')) return value.join('、');
      return JSON.stringify(value);
    }
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function extraFieldsText(list) {
    if (!Array.isArray(list) || !list.length) return '—';
    return list.map(entry => {
      if (!entry || !entry.key) return '';
      const name = entry.label && entry.label !== entry.key ? `${entry.label}(${entry.key})` : entry.key;
      const value = extraFieldValue(entry.value);
      return `${name}=${value}`;
    }).filter(Boolean).join('；') || '—';
  }

  function itemMetaHtml(item) {
    const tags = [];
    if (Number(item.returnedQty) > 0) tags.push(`已退 ${esc(formatNumber(item.returnedQty))}`);
    if (Number(item.returnRequestedQty) > 0) tags.push(`退货申请 ${esc(formatNumber(item.returnRequestedQty))}`);
    if (Number(item.cancelledQty) > 0) tags.push(`取消 ${esc(formatNumber(item.cancelledQty))}`);
    if (!isMissing(item.weight) && Number(item.weight) > 0) tags.push(`重量 ${esc(formatFeeMoney(item.weight))}`);
    if (!tags.length) return '';
    return `<span class="order-detail-item-meta">${tags.map(tag => `<span class="order-detail-meta-tag">${tag}</span>`).join('')}</span>`;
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

  function moneyCell(value, currency, cnyAmount) {
    if (isMissing(value)) return '—';
    const fx = window.FxUi;
    if (fx && fx.mode() !== 'original' && currency && currency !== 'CNY') {
      return fx.money(value, currency, cnyAmount, { digits: 4 });
    }
    const suffix = currency ? ` ${esc(currency)}` : '';
    return `${esc(formatFeeMoney(value))}${suffix}`;
  }

  function plainCell(value) {
    if (isMissing(value)) return '—';
    return esc(formatFeeMoney(value));
  }

  function feeValueCell(row, currency) {
    if (row.kind === 'money') return moneyCell(row.value, currency, row.valueCny);
    if (row.kind === 'missing') return '—';
    return esc(row.value);
  }


  function renderItems(items, currency) {
    if (!items.length) {
      return '<div class="order-detail-empty">这笔订单没有已同步的商品行。</div>';
    }
    const head = ['商品', 'SKU / 规格', '数量', '原价', '售价', '折后价',
      '卖家折扣', '平台折扣', '卖家券', '平台券', 'AMS 佣金', '活动'];
    const body = items.map(item => (
      `<tr>
         <td><div class="order-detail-item">${item.imageUrl ? `<img class="order-detail-item-thumb" src="${esc(item.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div class="order-detail-item-text"><strong title="${esc(item.name)}">${esc(item.name)}</strong>${item.modelName ? `<small>${esc(item.modelName)}</small>` : ''}</div></div></td>
         <td class="mono">${esc(item.modelSku || item.itemSku || '—')}</td>
         <td class="num">${esc(plainCell(item.quantity))}</td>
         <td class="num">${moneyCell(item.originalPrice, currency, item.originalPriceCny)}</td>
         <td class="num">${moneyCell(item.sellingPrice, currency, item.sellingPriceCny)}</td>
         <td class="num">${moneyCell(item.discountedPrice, currency, item.discountedPriceCny)}</td>
         <td class="num">${moneyCell(item.sellerDiscount, currency, item.sellerDiscountCny)}</td>
         <td class="num">${moneyCell(item.shopeeDiscount, currency, item.shopeeDiscountCny)}</td>
         <td class="num">${moneyCell(item.voucherSeller, currency, item.voucherSellerCny)}</td>
         <td class="num">${moneyCell(item.voucherShopee, currency, item.voucherShopeeCny)}</td>
         <td class="num">${moneyCell(item.amsCommission, currency, item.amsCommissionCny)}</td>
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


  // ── 订单详情：按 Shopee 后台订单详情页的排法 ──────────────────
  //
  // ★ 后台那一页是「一块一块往下读」的：状态 → 订单信息 → 买家 → 留言
  //   → 付款信息（含商品与费用明细）→ 订单调整 → 最终金额 → 买家付款。
  //   以前这里是「一张字段表 + 两张宽表」，信息全，但不像在读一份订单。
  // ★ 拿不到的一律写「未同步」并说明原因 —— 不留空，也不编。

  /** 把分组费用摊平成一行行，顺序按平台给的分组顺序。 */
  function flattenFeeRows(groups) {
    const rows = [];
    for (const group of groups || []) {
      for (const row of (group && group.rows) || []) {
        // ★ 必须透传后端 attachDetailCny 算好的 valueCny ——
        //   否则费用行显示时 feeValueCell 拿不到换算值，
        //   明明汇率已配好，整列却误报「未配置汇率」。
        rows.push({ key: row.key, label: row.label, value: row.value, valueCny: row.valueCny, kind: row.kind, group: group.label });
      }
    }
    return rows;
  }

  /** 按 key 取出若干行；平台没给的就不出现。 */
  function pickFeeRows(rows, keys) {
    const index = new Map(rows.map(row => [row.key, row]));
    const picked = [];
    for (const key of keys) {
      const row = index.get(key);
      if (row) picked.push(row);
    }
    return picked;
  }

  /**
   * 「标签 …… 金额」那种一行一个的清单 —— 后台右侧那一列就是这个排法。
   * ★ 金额用 formatFeeMoney（最多 4 位小数），不用订单列表那个
   *   formatMoney —— 后者会把 32.15 抹成 32。
   * ★ 每一行后面带一个灰字是**平台原始字段名** ——
   *   后台那一页不显示它，但我们要能核对：这个数到底是平台哪个字段。
   */
  function renderFeeLineList(rows, currency, { highlight = null, highlightLabel = '', title = '' } = {}) {
    if (!rows.length) return '<p class="order-detail-line-empty">平台没有返回这一项。</p>';
    const lines = rows.map(row => (
      `<div class="order-detail-line${row.kind === 'missing' ? ' is-missing' : ''}">
         <span class="order-detail-line-label">${esc(row.label)}<span class="order-fee-key">${esc(row.key)}</span></span>
         <span class="order-detail-line-value">${feeValueCell(row, currency)}</span>
       </div>`
    ));
    if (highlight) {
      lines.push(`<div class="order-detail-line is-strong">
         <span class="order-detail-line-label">${esc(highlightLabel)}</span>
         <span class="order-detail-line-value">${esc(highlight)}</span>
       </div>`);
    }
    const head = title ? `<h4 class="order-detail-section-title">${esc(title)}</h4>` : '';
    return `${head}<div class="order-detail-lines">${lines.join('')}</div>`;
  }

  /** 状态区：待发货 / 已发货 …… 以及平台给的取件时间。 */
  function renderOrderStatusPanel(data) {
    const status = data.orderStatus || '';
    const label = statusText(status);
    const pickup = data.pickupDoneTime || '';
    const shipOut = (data.logistics && data.logistics.packages || [])
      .map(pkg => pkg.shipOutDate).find(Boolean) || '';
    const pickupText = pickup
      ? `包裹已于 ${esc(formatDay(pickup))} 完成取件`
      : (shipOut ? `预计发货 ${esc(formatDay(shipOut))}` : '');
    return `<section class="order-detail-card order-detail-status">
        <div class="order-detail-status-main">
          <span class="order-detail-state ${esc(statusTone(status))}">${esc(label)}</span>
          ${pickupText ? `<span class="order-detail-status-note">${pickupText}</span>` : ''}
        </div>
      </section>`;
  }

  /** 订单号 / 收货地址 / 物流信息 —— 后台第二块。 */
  function renderOrderInfoCard(data, shopName) {
    const logistics = data.logistics || { carrier: '', packages: [] };
    const facts = [];
    const rows = [];
    const fact = (label, valueHtml) => {
      facts.push(`<div class="order-detail-fact">
          <span class="order-detail-fact-label">${esc(label)}</span>
          <span class="order-detail-fact-value">${valueHtml}</span>
        </div>`);
    };
    // ★ 弹窗太长：首屏只留最常看的字段（两行网格），其余订单字段与物流轨迹默认折叠。
    fact('订单号', `<span class="mono">${esc(data.orderSn || '—')}</span>`);
    fact('店铺', esc(shopName || data.shopId || '—'));
    // ★ 平台给的订单创建 / 更新时间（unix 秒）—— 后端早已返回 createTime / updateTime，
    //   按平台原值转 UTC 显示，没给就写「—」。
    fact('下单时间', esc(formatUnixDateTime(data.createTime)));
    fact('更新时间', esc(formatUnixDateTime(data.updateTime)));
    // ★ 收货地址：平台接口有这个字段，但**我们故意不取**（个人资料）。
    //   写清楚是「未采集」，而不是「平台没返回」—— 两者不是一回事。
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">收货地址</span>
        <span class="order-detail-row-value is-muted">未采集 —— 系统不采集买家个人地址</span>
      </div>`);
    // ★ 订单列表存档里已有、以前弹窗没摆出来的字段 —— 有值就照实显示。
    if (!isMissing(data.bookingSn)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">预约单号</span>
          <span class="order-detail-row-value">${esc(data.bookingSn)}</span>
        </div>`);
    }
    const shipBits = [];
    if (!isMissing(data.shipByDate)) shipBits.push(formatUnixDateTime(data.shipByDate));
    if (!isMissing(data.daysToShip)) shipBits.push(`备货 ${esc(plainCell(data.daysToShip))} 天`);
    if (shipBits.length) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">出货时限</span>
          <span class="order-detail-row-value">${esc(shipBits.join(' · '))}</span>
        </div>`);
    }
    if (!isMissing(data.returnRequestDueDate)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">退货申请截止</span>
          <span class="order-detail-row-value">${esc(formatUnixDateTime(data.returnRequestDueDate))}</span>
        </div>`);
    }
    if (!isMissing(data.orderChargeableWeightGram)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">计费重量</span>
          <span class="order-detail-row-value">${esc(plainCell(data.orderChargeableWeightGram))} g</span>
        </div>`);
    }
    const edtBits = [];
    if (Number(data.edtFrom) > 0) edtBits.push(formatUnixDateTime(data.edtFrom));
    if (Number(data.edtTo) > 0) edtBits.push(formatUnixDateTime(data.edtTo));
    if (edtBits.length) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">预计送达</span>
          <span class="order-detail-row-value">${esc(edtBits.join(' ~ '))}</span>
        </div>`);
    }
    if (!isMissing(data.actualShippingFeeConfirmed)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">实际运费确认</span>
          <span class="order-detail-row-value">${esc(boolText(data.actualShippingFeeConfirmed))}</span>
        </div>`);
    }
    if (!isMissing(data.goodsToDeclare)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">申报商品信息</span>
          <span class="order-detail-row-value">${renderAnyValue(data.goodsToDeclare)}</span>
        </div>`);
    }
    if (!isMissing(data.splitUp)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">拆单信息</span>
          <span class="order-detail-row-value">${renderAnyValue(data.splitUp)}</span>
        </div>`);
    }
    if (!isMissing(data.dropshipper)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">代发货信息</span>
          <span class="order-detail-row-value">${renderAnyValue(data.dropshipper)}</span>
        </div>`);
    }
    if (!isMissing(data.buyerUserId)) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">买家用户 ID</span>
          <span class="order-detail-row-value">${esc(String(data.buyerUserId))}</span>
        </div>`);
    }
    if (Array.isArray(data.returnOrderSnList) && data.returnOrderSnList.length) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">关联退货单</span>
          <span class="order-detail-row-value">${esc(data.returnOrderSnList.join('、'))}</span>
        </div>`);
    }
    const flagBits = [];
    if (flagOn(data.isModifying)) flagBits.push('修改中');
    if (flagOn(data.canFullCancelOrder)) flagBits.push('可整单取消');
    if (flagOn(data.canPartialCancelOrder)) flagBits.push('可部分取消');
    if (flagOn(data.itemReplacementEnabled)) flagBits.push('支持换货');
    if (flagOn(data.isBuyerShopCollection)) flagBits.push('买家收藏店铺单');
    if (flagOn(data.hotListingOrder)) flagBits.push('Hot Listing');
    if (flagOn(data.advancePackage)) flagBits.push('预包装');
    if (flagOn(data.buyerPreferenceForPartialCancellation)) flagBits.push('买家偏好部分取消');
    if (Number(data.affiliateSampleType) === 1) flagBits.push('联盟可退样订单');
    if (flagBits.length) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">平台标记</span>
          <span class="order-detail-row-value">${esc(flagBits.join(' · '))}</span>
        </div>`);
    }

    // ★ 下面这些字段后端早就返回了，但弹窗一直没渲染 ——
    //   它们都在订单详情接口里，这里按平台原值摆出来；平台没给就写「—」，不猜。
    const currency = data.currency || '';
    const regionCode = data.region ? String(data.region).trim().toUpperCase() : '';
    const regionText = regionCode
      ? `${COUNTRY_LABEL[regionCode] || regionCode}${COUNTRY_LABEL[regionCode] ? ` (${regionCode})` : ''}`
      : '';
    const payTimeText = data.payTime ? formatUnixDateTime(data.payTime) : '';
    const fulfillmentFlag = data.fulfillmentFlag ? String(data.fulfillmentFlag) : '';
    const codText = data.cod === null || data.cod === undefined || data.cod === ''
      ? '' : (data.cod === true || String(data.cod) === 'true' ? '是（货到付款）' : '否');
    fact('地区', esc(regionText || '—'));
    fact('付款时间', esc(payTimeText || '—'));
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">履约方式</span>
        <span class="order-detail-row-value">${esc(fulfillmentFlag || '—')}</span>
      </div>`);
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">货到付款</span>
        <span class="order-detail-row-value">${esc(codText || '—')}</span>
      </div>`);
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">预估运费</span>
        <span class="order-detail-row-value">${moneyCell(data.estimatedShippingFee, currency, data.estimatedShippingFeeCny)}</span>
      </div>`);
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">实际运费</span>
        <span class="order-detail-row-value">${moneyCell(data.actualShippingFee, currency, data.actualShippingFeeCny)}</span>
      </div>`);
    rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">逆向运费</span>
        <span class="order-detail-row-value">${moneyCell(data.reverseShippingFee, currency, data.reverseShippingFeeCny)}</span>
      </div>`);
    const cancelBits = [
      data.cancelReason ? `取消原因 ${esc(String(data.cancelReason))}` : '',
      data.cancelBy ? `取消方 ${esc(String(data.cancelBy))}` : '',
      data.buyerCancelReason ? `买家取消原因 ${esc(String(data.buyerCancelReason))}` : '',
    ].filter(Boolean);
    if (cancelBits.length) {
      rows.push(`<div class="order-detail-row">
        <span class="order-detail-row-label">取消信息</span>
        <span class="order-detail-row-value">${cancelBits.join(' · ')}</span>
      </div>`);
    }

    const carrier = logistics.carrier || '';
    const packages = logistics.packages || [];
    const hasLogistics = Boolean(carrier || packages.length);
    let logisticsHtml = '';
    if (!hasLogistics) {
      rows.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">物流信息</span>
          <span class="order-detail-row-value is-muted">未同步 —— 平台这次没有返回物流信息</span>
        </div>`);
    } else {
      const packageLines = packages.map(pkg => {
        const parts = [
          pkg.packageNumber ? `包裹号 ${pkg.packageNumber}` : '',
          pkg.shippingCarrier || pkg.serviceCode,
          pkg.trackingNumber ? `运单号 ${pkg.trackingNumber}` : '',
        ].filter(Boolean);
        const codeBits = [
          pkg.pickupCode ? `取件码 ${pkg.pickupCode}` : '',
          pkg.firstMileTrackingNumber ? `首程 ${pkg.firstMileTrackingNumber}` : '',
          pkg.lastMileTrackingNumber ? `尾程 ${pkg.lastMileTrackingNumber}` : '',
        ].filter(Boolean);
        const dates = [
          pkg.shipOutDate ? `发货 ${pkg.shipOutDate}` : '',
          pkg.arriveByDate ? `预计送达 ${pkg.arriveByDate}` : '',
          !isMissing(pkg.chargeableWeightGram) ? `计费重量 ${plainCell(pkg.chargeableWeightGram)} g` : '',
        ].filter(Boolean).join(' · ');
        const packageItems = (pkg.items || []).map(entry => {
          const bits = [
            entry.itemId !== null && entry.itemId !== undefined ? `商品 ${entry.itemId}` : '',
            entry.modelId !== null && entry.modelId !== undefined ? `规格 ${entry.modelId}` : '',
            !isMissing(entry.quantity) ? `×${plainCell(entry.quantity)}` : '',
          ].filter(Boolean);
          return bits.join(' ');
        }).filter(Boolean);
        const trackItems = (pkg.tracks || []).map(track => (
          `<li class="order-detail-track">
             <strong>${esc(track.status || '轨迹更新')}</strong>
             ${track.description ? `<span>${esc(track.description)}</span>` : ''}
             ${track.updateTime ? `<small>${esc(formatUnixDateTime(track.updateTime))}</small>` : ''}
             ${track.returnCode ? `<small>退货码 ${esc(String(track.returnCode))}</small>` : ''}
             ${Array.isArray(track.extras) && track.extras.length ? `<small>${esc(extraFieldsText(track.extras))}</small>` : ''}
           </li>`
        )).join('');
        const details = [
          codeBits.length ? `<div class="order-detail-package-dates">${esc(codeBits.join(' · '))}</div>` : '',
          dates ? `<div class="order-detail-package-dates">${esc(dates)}</div>` : '',
          packageItems.length ? `<div class="order-detail-package-dates">包裹商品：${esc(packageItems.join('；'))}</div>` : '',
          Array.isArray(pkg.extras) && pkg.extras.length ? `<div class="order-detail-package-dates">其他：${esc(extraFieldsText(pkg.extras))}</div>` : '',
        ].filter(Boolean).join('');
        return `<li class="order-detail-package">
            <div class="order-detail-package-head">
              <strong>包裹 ${esc(pkg.packageStatus || '')}</strong>
              ${parts.length ? `<span>${esc(parts.join(' · '))}</span>` : ''}
            </div>
            ${details}
            ${trackItems ? `<ul class="order-detail-tracks">${trackItems}</ul>` : ''}
          </li>`;
      }).join('');
      logisticsHtml = `<div class="order-detail-logistics">
          ${carrier ? `<div class="order-detail-row"><span class="order-detail-row-label">物流服务</span><span class="order-detail-row-value">${esc(carrier)}</span></div>` : ''}
          ${packageLines ? `<ul class="order-detail-packages">${packageLines}</ul>` : ''}
        </div>`;
    }

    const extraFold = rows.length
      ? `<details class="order-detail-more order-detail-info-more">
          <summary>更多订单字段<span class="order-detail-more-meta">${rows.length} 项 · 收货地址、时效、运费、平台标记等</span></summary>
          <div class="order-detail-more-body">${rows.join('')}</div>
        </details>`
      : '';
    const logisticsBits = [];
    if (carrier) logisticsBits.push(carrier);
    if (packages.length) logisticsBits.push(`${packages.length} 个包裹`);
    const packageStatus = packages.map(pkg => pkg.packageStatus).find(Boolean);
    if (packageStatus) logisticsBits.push(packageStatus);
    const logisticsFold = hasLogistics
      ? `<details class="order-detail-more order-detail-logistics-fold">
          <summary>物流信息<span class="order-detail-more-meta">${esc(logisticsBits.join(' · '))}</span></summary>
          <div class="order-detail-more-body">${logisticsHtml}</div>
        </details>`
      : '';
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">订单信息</div>
        <div class="order-detail-facts-grid">${facts.join('')}</div>
        ${extraFold}
        ${logisticsFold}
      </section>`;
  }

  /** 买家那一块。 */
  function renderBuyerCard(data) {
    const name = data.buyerUserName || '';
    return `<section class="order-detail-card order-detail-buyer">
        <span class="order-detail-avatar" aria-hidden="true">${esc((name || '?').slice(0, 1).toUpperCase())}</span>
        <span class="order-detail-buyer-name">${esc(name || '买家（平台未返回用户名）')}</span>
      </section>`;
  }

  /** 买家留言：订单详情 note 为空时用订单列表存档 message_to_seller 兜底。 */
  function renderBuyerNote(data) {
    const note = String(data.buyerNote || '').trim();
    const fromList = String(data.messageToSeller || '').trim();
    // ★ 没留言时不再占一张大卡片，压成一行 —— 弹窗少一块空白。
    if (!note && !fromList) {
      return `<section class="order-detail-card order-detail-inline-card">
          <span class="order-detail-inline-label">买家留言</span>
          <span class="order-detail-inline-value is-muted">买家没有留言，或平台未同步。</span>
        </section>`;
    }
    const body = esc(note || fromList);
    const extra = note && fromList && note !== fromList
      ? `<p class="order-detail-note-extra">订单列表留言（message_to_seller）：${esc(fromList)}</p>`
      : '';
    const updated = data.buyerNoteUpdatedAt
      ? `<small class="order-detail-note-time">${esc(formatUnixDateTime(data.buyerNoteUpdatedAt))}</small>`
      : '';
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">买家留言</div>
        <p class="order-detail-note-body">${body}</p>
        ${extra}
        ${updated}
      </section>`;
  }

  /**
   * 商品的**窄表** —— 后台那一块是「商品 / 单价 / 数量 / 小计」四列，
   * 不是我们原来那张十二列的宽表（那是给核对用的，不是给人读的）。
   *
   * ★ 小计**不自己乘** —— 平台给的是逐项单价，乘出来的是我们自己的算法。
   *   汇总那一行「商品原价合计 / 折后价合计」是平台给的，直接用它。
   */
  function renderItemsCompact(items, currency) {
    if (!items.length) {
      return '<div class="order-detail-empty">这笔订单没有已同步的商品行。</div>';
    }
    // ★ 商品图 —— 按 Shopee 订单后台那一块的排法：左边一张缩略图，
    //   右边是商品名与规格（规格是灰色小字）。
    //   图取的是平台给的 image_info.image_url（订单明细 get_order_detail 的原样存档），
    //   不是我们自己拼的。加载不出来就把 <img> 移除 —— 留一个碎图标比没有更难看。
    const thumb = item => (item.imageUrl
      ? `<img class="order-detail-item-thumb" src="${esc(item.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
      : '');
    const rows = items.map(item => (
      `<tr>
         <td><div class="order-detail-item">${thumb(item)}<div class="order-detail-item-text"><strong title="${esc(item.name)}">${esc(item.name)}</strong>${item.modelName ? `<small>${esc(item.modelName)}</small>` : ''}${itemMetaHtml(item)}</div></div></td>
         <td class="num">${moneyCell(item.discountedPrice, currency, item.discountedPriceCny)}</td>
         <td class="num">${esc(plainCell(item.quantity))}</td>
       </tr>`
    )).join('');
    return `<div class="order-detail-table-wrap order-detail-compact-wrap">
        <table class="order-detail-compact-table">
          <thead><tr>
            <th scope="col">商品</th>
            <th scope="col" class="num">单价</th>
            <th scope="col" class="num">数量</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  /**
   * 商品级附加字段：售后/取消件数、重量、逐项附加费用、促销活动。
   *
   * ★ 以前是一张 **15 列宽表** —— 列被压到 60~90px 宽，
   *   表头「金币抵扣 / BCRS 押金 / 促销活动 / 行项目 ID」被挤成竖排，
   *   金额和促销文本互相重叠（用户截图）。现在改成「每个商品一张卡片 +
   *   字段网格」：一屏只读一个商品时不用横向滚动，字段名和值各占一行，不再叠字。
   *   原字段名与值全部保留（含「其他平台字段」的 key=value 原文）。
   */
  function renderItemExtras(items, currency) {
    if (!items.length) return '';
    const cards = items.map(item => {
      const thumb = item.imageUrl
        ? `<img class="order-detail-item-thumb" src="${esc(item.imageUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
        : '';
      const sku = item.modelSku || item.itemSku || '';
      const facts = [
        ['已退', plainCell(item.returnedQty)],
        ['退货申请', plainCell(item.returnRequestedQty)],
        ['取消', plainCell(item.cancelledQty)],
        ['重量', plainCell(item.weight)],
        ['订单处理费', moneyCell(item.sellerOrderProcessingFee, currency, item.sellerOrderProcessingFeeCny)],
        ['金币抵扣', moneyCell(item.discountFromCoin, currency, item.discountFromCoinCny)],
        ['BCRS 押金', moneyCell(item.bcrsDeposit, currency, item.bcrsDepositCny)],
        ['延保费用', moneyCell(item.buyerPaidExtendedWarranty, currency, item.buyerPaidExtendedWarrantyCny)],
        ['安装费', moneyCell(item.installationFeePaidByBuyer, currency, item.installationFeePaidByBuyerCny)],
        ['促销活动', esc(promotionText(item.promotionList) || '—')],
        ['行项目 ID', `<span class="mono">${esc(isMissing(item.lineItemId) ? '—' : String(item.lineItemId))}</span>`],
        ['订单行 ID', `<span class="mono">${esc(isMissing(item.orderItemId) ? '—' : String(item.orderItemId))}</span>`],
        ['主商品', esc(isMissing(item.isMainItem) ? '—' : (flagOn(item.isMainItem) ? '是' : '否'))],
      ].map(([label, value]) => `<div class="order-detail-extra-fact"><span class="order-detail-extra-label">${esc(label)}</span><span class="order-detail-extra-value">${value}</span></div>`).join('');
      const other = esc(extraFieldsText(item.otherFields));
      return `<div class="order-detail-extra-card">
          <div class="order-detail-extra-head">
            ${thumb}
            <div class="order-detail-item-text"><strong title="${esc(item.name)}">${esc(item.name)}</strong>${sku ? `<small>${esc(sku)}</small>` : ''}</div>
          </div>
          <div class="order-detail-extra-grid">${facts}</div>
          <div class="order-detail-extra-other"><span class="order-detail-extra-label">其他平台字段</span><span class="order-detail-extra-value mono">${other}</span></div>
        </div>`;
    }).join('');
    return `<div class="order-detail-section-title">商品级售后与附加费用（平台原始字段）</div>
      <div class="order-detail-extra-list">${cards}</div>`;
  }

  /** 订单调整明细（escrow 的 order_adjustment 数组）。 */
  function renderAdjustmentEntries(entries) {
    const list = Array.isArray(entries) ? entries : (entries && typeof entries === 'object' ? [entries] : []);
    if (!list.length) return '';
    const known = new Set(['date', 'amount', 'currency', 'adjustment_reason']);
    const lines = list.map(entry => {
      if (!entry || typeof entry !== 'object') return '';
      const bits = [];
      if (!isMissing(entry.date)) bits.push(formatUnixDateTime(entry.date));
      if (!isMissing(entry.amount)) bits.push(`${formatFeeMoney(entry.amount)}${entry.currency ? ` ${entry.currency}` : ''}`);
      for (const [key, value] of Object.entries(entry)) {
        if (known.has(key) || isMissing(value)) continue;
        bits.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
      }
      if (entry.adjustment_reason) bits.push(String(entry.adjustment_reason));
      if (!bits.length) return '';
      return `<div class="order-detail-line">
          <span class="order-detail-line-label">调整记录<span class="order-fee-key">order_adjustment</span></span>
          <span class="order-detail-line-value">${esc(bits.join(' · '))}</span>
        </div>`;
    }).filter(Boolean);
    return lines.length ? `<h4 class="order-detail-section-title">调整记录明细</h4><div class="order-detail-lines">${lines.join('')}</div>` : '';
  }

  /** 付款信息：商品表 + 费用明细（后台那一大块）。 */
  function renderPaymentInfo(data, currency) {
    const rows = flattenFeeRows(data.feeGroups || []);
    const goodsKeys = SELLER_FEE_KEYS;
    const income = pickFeeRows(rows, ['escrow_amount', 'escrow_amount_after_adjustment']);
    const incomeRow = income[0] || null;
    const incomeValue = incomeRow && incomeRow.kind !== 'missing' ? incomeRow.value : null;

    // ★ 费用字段不止上面精选的这些 —— 平台 order_income 还会返回商品成本、
    //   平台运费补贴、各类券、逆向运费税、保障费、分期方案等；
    //   buildFeeGroups 已把未登记字段放进「其他平台字段」分组，
    //   以前弹窗只渲染 goodsKeys，其余分组（含「其他平台字段」）整块没显示。
    //   这里把不在精选清单、也不在「买家付款」清单里的字段全部列出来，
    //   按平台分组折叠展示，金额行同样带 valueCny（双口径折人民币）。
    const shownKeys = new Set(goodsKeys.concat(['escrow_amount', 'escrow_amount_after_adjustment']));
    // 买家付款 / 订单调整已单独成块的字段不再进「其余平台费用字段」；
    // buyer_payment_method 由下方「买家付款」的支付方式展示（值不同时也只在那一块列出）。
    const reservedKeys = new Set(BUYER_PAYMENT_KEYS.concat(ADJUSTMENT_FEE_KEYS, ['buyer_payment_method', 'buyer_total_amount']));
    const extraFeeGroups = [];
    for (const group of data.feeGroups || []) {
      const rest = (group.rows || []).filter(row => !shownKeys.has(row.key) && !reservedKeys.has(row.key));
      if (rest.length) extraFeeGroups.push({ label: group.label, rows: rest });
    }
    const extraFeeCount = extraFeeGroups.reduce((sum, group) => sum + group.rows.length, 0);
    const extraFeeBlock = extraFeeCount
      ? `<details class="order-detail-more order-detail-fee-extra">
          <summary>其余平台费用字段（${esc(String(extraFeeCount))} 项：商品成本、运费补贴、各类券、税费、保障、分期等）</summary>
          <div class="order-detail-more-body">${extraFeeGroups.map(group => renderFeeLineList(group.rows, currency, { title: group.label })).join('')}</div>
        </details>`
      : '';

    const feeRows = pickFeeRows(rows, goodsKeys);
    const incomeText = incomeValue === null ? '' : `${formatFeeMoney(incomeValue)}${currency ? ` ${esc(currency)}` : ''}`;
    const feeBlock = data.feeStatus && data.feeStatus.ok
      ? `<details class="order-detail-more order-detail-fee-fold">
          <summary>费用拆分（平台原始字段）<span class="order-detail-more-meta">${feeRows.length} 项${incomeText ? ` · 预计订单收入 ${esc(incomeText)}` : ''}</span></summary>
          <div class="order-detail-more-body">${renderFeeLineList(feeRows, currency, {
            highlight: incomeValue === null ? null : formatFeeMoney(incomeValue, currency),
            highlightLabel: '预计订单收入',
          })}</div>
        </details>`
      : `<div class="order-detail-notice warn">
           <strong>费用明细未同步</strong>
           <p>${esc((data.feeStatus && data.feeStatus.reason) || '平台未返回费用数据')}</p>
           <p>按数据真实性要求，这里不显示任何估算、费率反推或其它订单的数据。</p>
         </div>`;

    return `<section class="order-detail-card">
        <div class="order-detail-card-title">费用明细</div>
        ${feeBlock}
        ${extraFeeBlock}
      </section>`;
  }

  /**
   * 商品明细板块：窄表（商品 / 单价 / 数量）+ 默认收起的完整逐项宽表与售后附加费用卡片。
   * ★ 商品窄表与费用拆分分属两个页签 —— 以前都塞在「付款信息」一张卡里，
   *   点开就是商品 + 费用 + 宽表 + 附加字段四段叠着，弹窗越拉越长。
   */
  function renderGoodsPanel(data, currency) {
    const items = data.items || [];
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">商品明细</div>
        ${renderItemsCompact(items, currency)}
        <details class="order-detail-more order-detail-items-fold">
          <summary>完整商品明细（逐项价格、折扣、佣金、售后与附加费用）<span class="order-detail-more-meta">${items.length} 件商品</span></summary>
          <div class="order-detail-more-body">
            ${renderItems(items, currency)}
            ${renderItemExtras(items, currency)}
          </div>
        </details>
      </section>`;
  }

  /** 订单调整：平台给了调整金额或调整明细才显示。 */
  function renderOrderAdjustment(data, currency) {
    const rows = flattenFeeRows(data.feeGroups || []);
    const picked = pickFeeRows(rows, ADJUSTMENT_FEE_KEYS);
    let body = picked.length ? renderFeeLineList(picked, currency) : '';
    body += renderAdjustmentEntries(data.orderAdjustment);
    if (!body) {
      return `<section class="order-detail-card order-detail-empty-card">
          <div class="order-detail-card-title">订单调整</div>
          <p class="order-detail-line-empty">平台没有返回调整记录。</p>
        </section>`;
    }
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">订单调整</div>
        ${body}
      </section>`;
  }

  /** 最终金额 —— 用平台给的订单总额，不自己加总。 */
  function renderFinalAmount(data, currency) {
    const value = data.totalAmount;
    const shown = moneyHtml(value, currency, data.totalAmountCny, 4);
    return `<section class="order-detail-card order-detail-final">
        <div class="order-detail-card-title">最终金额</div>
        <div class="order-detail-final-amount">${shown}</div>
      </section>`;
  }

  /** 买家付款明细 —— 买家侧的那些数。 */
  function renderBuyerPayment(data, currency) {
    const rows = flattenFeeRows(data.feeGroups || []);
    // ★ 买家付款这一块只列**买家侧**的数：商品小计、运费、券、支付优惠、买家服务费。
    //   这些 key 不再出现在上方「费用拆分」里（见 SELLER_FEE_KEYS / BUYER_PAYMENT_KEYS）。
    const buyerKeys = BUYER_PAYMENT_KEYS;
    const total = pickFeeRows(rows, ['buyer_total_amount'])[0] || null;
    const totalValue = total && total.kind !== 'missing' ? total.value : null;
    // 支付方式：订单详情的 payment_method 优先；结算里的 buyer_payment_method
    // 值相同就只显示一次，值不同时补一行保留平台原始字段（不丢也不重复）。
    const feeMethod = pickFeeRows(rows, ['buyer_payment_method'])[0] || null;
    const feeMethodText = feeMethod && feeMethod.kind !== 'missing' ? String(feeMethod.value) : '';
    const shownMethod = data.paymentMethod ? String(data.paymentMethod) : '';
    const primaryMethod = shownMethod || feeMethodText;
    const methodKeyTag = feeMethodText && feeMethodText === primaryMethod
      ? '<span class="order-fee-key">buyer_payment_method</span>' : '';
    const method = primaryMethod
      ? `<div class="order-detail-line"><span class="order-detail-line-label">支付方式${methodKeyTag}</span><span class="order-detail-line-value">${esc(primaryMethod)}</span></div>`
      : '';
    const extraMethod = shownMethod && feeMethodText && feeMethodText !== shownMethod
      ? `<div class="order-detail-line"><span class="order-detail-line-label">结算支付方式<span class="order-fee-key">buyer_payment_method</span></span><span class="order-detail-line-value">${esc(feeMethodText)}</span></div>`
      : '';
    const methods = Array.isArray(data.buyerPaymentMethods) && data.buyerPaymentMethods.length
      ? `<div class="order-detail-line"><span class="order-detail-line-label">支付方式列表<span class="order-fee-key">buyer_payment_methods_list</span></span><span class="order-detail-line-value">${esc(data.buyerPaymentMethods.join('、'))}</span></div>`
      : '';
    const buyerRows = pickFeeRows(rows, buyerKeys);
    const totalText = totalValue === null ? '' : `${formatFeeMoney(totalValue)}${currency ? ` ${esc(currency)}` : ''}`;
    const block = data.feeStatus && data.feeStatus.ok
      ? `<details class="order-detail-more order-detail-buyer-fold">
          <summary>买家付款明细<span class="order-detail-more-meta">${buyerRows.length} 项${totalText ? ` · 买家付款合计 ${esc(totalText)}` : ''}</span></summary>
          <div class="order-detail-more-body">${renderFeeLineList(buyerRows, currency, {
            highlight: totalValue === null ? null : formatFeeMoney(totalValue, currency),
            highlightLabel: '买家付款合计',
          })}</div>
        </details>`
      : '<p class="order-detail-line-empty">费用明细未同步，暂不能列出买家付款明细。</p>';
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">买家付款</div>
        ${method}
        ${extraMethod}
        ${methods}
        ${block}
      </section>`;
  }

  /** 平台返回但没被专门区块接住的结构化字段（对象 / 数组）——原样展示。 */
  function renderStructuredExtras(data) {
    const blocks = [];
    if (Array.isArray(data.sellerVoucherCodes) && data.sellerVoucherCodes.length) {
      blocks.push(`<div class="order-detail-row">
          <span class="order-detail-row-label">卖家券码</span>
          <span class="order-detail-row-value">${esc(data.sellerVoucherCodes.join('、'))}</span>
        </div>`);
    }
    const tenure = data.tenureInfoList;
    if (Array.isArray(tenure) && tenure.length) {
      // 租期 / 分期信息：N/A 和 1x（不分期）是无业务含义的占位值，不展示；
      // 真分期按可读文本列出，不再渲染成整块 JSON 大框。
      const meaningfulRows = tenure.filter(row => row && typeof row === 'object' && Object.entries(row).some(([key, value]) => {
        if (isMissing(value)) return false;
        const text = String(value).trim().toUpperCase();
        if (text === 'N/A') return false;
        if (key === 'instalment_plan' && /^1\s*X$/.test(text)) return false;
        return true;
      }));
      meaningfulRows.forEach((row, index) => {
        const text = Object.entries(row)
          .filter(([, value]) => !isMissing(value))
          .map(([key, value]) => {
            const raw = String(value).trim();
            if (key === 'instalment_plan') {
              const match = /^(\d+)\s*X$/i.exec(raw);
              return `分期方案：${match ? `${match[1]} 期` : raw}`;
            }
            return `${key}：${raw}`;
          })
          .join(' · ');
        const keyTag = index === 0 ? '<span class="order-fee-key">tenure_info_list</span>' : '';
        blocks.push(`<div class="order-detail-row">
            <span class="order-detail-row-label">租期 / 分期信息${keyTag}</span>
            <span class="order-detail-row-value">${esc(text)}</span>
          </div>`);
      });
    }
    const pushJsonBlock = (title, value) => {
      blocks.push(`<details class="order-detail-more order-detail-json-fold">
          <summary>${esc(title)}</summary>
          <div class="order-detail-more-body"><pre class="order-detail-json">${esc(JSON.stringify(value, null, 2))}</pre></div>
        </details>`);
    };
    if (data.invoiceData !== null && data.invoiceData !== undefined) {
      pushJsonBlock('发票信息（invoice_data）', data.invoiceData);
    }
    if (data.paymentInfo !== null && data.paymentInfo !== undefined) {
      pushJsonBlock('支付信息（payment_info）', data.paymentInfo);
    }
    for (const extra of data.structuredExtras || []) {
      if (!extra || !extra.key) continue;
      const title = extra.label && extra.label !== extra.key ? `${extra.label}（${extra.key}）` : extra.key;
      const scope = extra.scope ? ` · ${extra.scope}` : '';
      pushJsonBlock(title + scope, extra.value);
    }
    for (const extra of data.detailExtras || []) {
      if (!extra || !extra.key) continue;
      const title = extra.label && extra.label !== extra.key ? `${extra.label}（${extra.key}）` : extra.key;
      pushJsonBlock(title, extra.value);
    }
    if (!blocks.length) return '';
    return `<section class="order-detail-card">
        <div class="order-detail-card-title">平台其他结构化字段</div>
        ${blocks.join('')}
      </section>`;
  }

  /** 切换订单明细弹窗页签：只切显示，不重新取数（所有板块内容已渲染在 DOM 里）。 */
  function setDetailTab(key) {
    if (!DETAIL_TABS.some(tab => tab.key === key)) return;
    activeDetailTab = key;
    const body = document.querySelector('#orderDetailBody');
    if (!body || typeof body.querySelectorAll !== 'function') return;
    const tabs = body.querySelectorAll('[data-od-tab]');
    const panes = body.querySelectorAll('[data-od-pane]');
    for (const tab of tabs) {
      const on = tab && tab.dataset && tab.dataset.odTab === key;
      if (tab && tab.classList && typeof tab.classList.toggle === 'function') tab.classList.toggle('is-active', on);
      if (tab && typeof tab.setAttribute === 'function') {
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.setAttribute('tabindex', on ? '0' : '-1');
      }
    }
    for (const pane of panes) {
      const on = pane && pane.dataset && pane.dataset.odPane === key;
      if (pane && pane.classList && typeof pane.classList.toggle === 'function') pane.classList.toggle('is-active', on);
      if (pane) pane.hidden = !on;
    }
  }

  function renderOrderDetail(data, shopName) {
    const body = document.querySelector('#orderDetailBody');
    const title = document.querySelector('#orderDetailTitle');
    const source = document.querySelector('#orderDetailSource');
    if (!body) return;
    currentDetail = data;
    currentDetailShopName = shopName || '';
    const currency = data.currency || '';
    const fee = data.feeStatus || {};
    const items = data.items || [];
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

    // ★ 各板块调用顺序保持 Shopee 后台那一套：
    //   状态 → 订单信息 → 买家 → 买家留言 → 付款信息（费用）→ 订单调整
    //   → 最终金额 → 买家付款；只是按页签分组展示，不再一屏从上铺到下。
    //   ★ 拿不到的一律写「未同步」并说明原因 —— 不留空，也不编。
    const statusHtml = renderOrderStatusPanel(data);
    const infoHtml = renderOrderInfoCard(data, shopName);
    const buyerHtml = renderBuyerCard(data);
    const noteHtml = renderBuyerNote(data);
    const goodsHtml = renderGoodsPanel(data, currency);
    const paymentHtml = renderPaymentInfo(data, currency);
    const adjustmentHtml = renderOrderAdjustment(data, currency);
    const finalHtml = renderFinalAmount(data, currency);
    const buyerPaymentHtml = renderBuyerPayment(data, currency);
    const rawHtml = renderStructuredExtras(data);

    // ★ 后台那一页上有「取消订单」「写备注」「订单历史」这类东西 ——
    //   本系统是只读的，不提供改单的操作，也没有订单历史的存档，
    //   所以这里说清楚「为什么没有」，而不是让读者以为漏了。
    const readonlyNote = `<p class="order-detail-readonly-note">本系统只读：这里只呈现平台返回的数据，
      不提供取消订单、写备注这类改单操作，也没有订单历史存档。</p>`;
    const footnote = `<div class="order-detail-footnote">以上数字均为 Shopee 接口本次实时返回的原始字段值：系统未做估算、未用费率反推、未用其它日期或其它订单的数据填充。平台未提供的字段显示为「—」，值为 0 是平台给的真值。金额单位：${esc(currency || '平台未给出币种')}。</div>`;

    const tabKey = DETAIL_TABS.some(tab => tab.key === activeDetailTab) ? activeDetailTab : 'overview';
    const panes = [
      { key: 'overview', html: statusHtml + infoHtml + buyerHtml + noteHtml + finalHtml },
      { key: 'goods', html: goodsHtml },
      { key: 'fees', html: paymentHtml + adjustmentHtml + buyerPaymentHtml },
      { key: 'raw', html: rawHtml + readonlyNote + footnote },
    ];
    const badgeFor = key => (key === 'goods' && items.length
      ? `<span class="order-detail-tab-badge">${esc(String(items.length))}</span>` : '');
    const tabBar = `<div class="order-detail-tabs" role="tablist" aria-label="订单明细板块">${DETAIL_TABS.map(tab => {
      const on = tab.key === tabKey;
      return `<button type="button" class="order-detail-tab${on ? ' is-active' : ''}" role="tab" id="odTab-${tab.key}" aria-controls="odPane-${tab.key}" aria-selected="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" data-od-tab="${tab.key}">${esc(tab.label)}${badgeFor(tab.key)}</button>`;
    }).join('')}</div>`;
    const panesHtml = panes.map(pane => `<div class="order-detail-pane" role="tabpanel" id="odPane-${pane.key}" aria-labelledby="odTab-${pane.key}" data-od-pane="${pane.key}"${pane.key === tabKey ? '' : ' hidden'}>${pane.html}</div>`).join('');
    body.innerHTML = tabBar + panesHtml;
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
      page_size: String(pageSize),
    });
    const shopIds = (current.shops || []).map(row => row.shopId);
    if (shopIds.length === 1) params.set('shop_id', String(shopIds[0]));
    else if (shopIds.length) params.set('shop_ids', shopIds.join(','));
    if (statusFilter) params.set('status', statusFilter);
    if (returnsOnly) params.set('returns', 'only');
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

  /** 切换每页条数：必须回到第 1 页，否则会停在新口径下不存在的高页号。 */
  function setPageSize(next) {
    if (!window.PageSize?.isAllowed(next)) return;
    const size = Number(next);
    if (size === pageSize) return;
    pageSize = size;
    currentPage = 1;
    loadList();
  }

  /** 金额口径切换后按缓存重绘，不重新问平台。 */
  function rerender() {
    if (current) render(current);
    loadList();
    if (currentDetail) renderOrderDetail(currentDetail, currentDetailShopName);
  }

  window.ShopeeOrders = {
    render, rerender, loadList, setPage, setPageSize, resetStatusFilter,
    openOrderDetail, closeOrderDetail, renderOrderDetail, setDetailTab,
    toggleReturnsOnly, markReturnsOnly,
  };
  window.addEventListener('load', () => {
    window.PageSize?.mount('#ordersPageSize', pageSize, setPageSize);
    document.querySelector('#ordersStatsResetBtn')?.addEventListener('click', resetStatusFilter);
    document.querySelector('#ordersReturnsOnlyBtn')?.addEventListener('click', toggleReturnsOnly);
    document.querySelector('#ordersPrevPage')?.addEventListener('click', () => setPage(currentPage - 1));
    document.querySelector('#ordersNextPage')?.addEventListener('click', () => setPage(currentPage + 1));
    // 事件委托：列表翻页后按钮会重建，绑在 tbody 上才不会被换掉。
    document.querySelector('#ordersListTable')?.addEventListener('click', event => {
      // 状态列里的退货标签：直接弹窗看该订单的退货明细（与订单管理卡片同一个弹窗）。
      const returnLink = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.orders-return-pill')
        : null;
      if (returnLink) {
        const sn = returnLink.dataset.returnOrderSn || '';
        if (window.OrdersManage && typeof window.OrdersManage.openReturnsModal === 'function') {
          window.OrdersManage.openReturnsModal(sn);
        }
        return;
      }
      const button = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('.orders-detail-link')
        : null;
      if (!button) return;
      openOrderDetail(button.dataset.shopId, button.dataset.orderSn, button.dataset.shopName);
    });
    document.querySelector('#closeOrderDetailBtn')?.addEventListener('click', closeOrderDetail);
    // ★ 页签切换走事件委托：弹窗 body 每次渲染都会重写 innerHTML，绑在容器上才不会被冲掉。
    document.querySelector('#orderDetailBody')?.addEventListener('click', event => {
      const tab = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-od-tab]')
        : null;
      if (tab && tab.dataset) setDetailTab(tab.dataset.odTab);
    });
    document.querySelector('#orderDetailBody')?.addEventListener('keydown', event => {
      const tab = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-od-tab]')
        : null;
      if (!tab || !tab.dataset) return;
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const keys = DETAIL_TABS.map(item => item.key);
      const at = keys.indexOf(tab.dataset.odTab);
      if (at < 0) return;
      event.preventDefault();
      const nextKey = keys[(at + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length];
      setDetailTab(nextKey);
      const nextTab = document.querySelector(`#orderDetailBody [data-od-tab="${nextKey}"]`);
      if (nextTab && typeof nextTab.focus === 'function') nextTab.focus();
    });
    document.querySelector('#orderDetailModal')?.addEventListener('click', event => {
      if (event.target === event.currentTarget) closeOrderDetail();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeOrderDetail();
    });
  });
})();
