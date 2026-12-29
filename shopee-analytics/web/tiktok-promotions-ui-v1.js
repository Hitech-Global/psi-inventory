'use strict';

/**
 * TikTok 板块「店铺活动」页 UI（对齐 Shopee 店铺活动版式）。
 * 数据源：/tiktok/shops/:shopId/promotions（落库促销 + 优惠券聚合）；
 * 商品折扣的 SKU / 活动价明细按需从 /tiktok/shops/:shopId/promotions/:activityId/detail 补全。
 */
(() => {
  const BASE = '/api/shopee-analytics';
  const COUPON_COLUMNS = [
    ['国家', 'country'], ['店铺', 'shop'], ['类型', 'type'], ['券名 / 码', 'title'],
    ['面额 / 折扣', 'discount'], ['最低消费 / 上限', 'threshold'],
    ['有效期', 'validity'], ['发放 / 已用', 'usage'], ['适用商品', 'scope'],
  ];
  const DISCOUNT_COLUMNS = [
    ['国家', 'country'], ['店铺', 'shop'], ['活动名', 'title'], ['状态', 'status'],
    ['起止时间', 'period'], ['活动商品 / 规格数', 'count'],
    ['商品 ID', 'productId'], ['商品名称', 'productName'], ['规格 ID', 'skuId'],
    ['规格名称', 'skuName'], ['商品 SKU', 'skuCode'], ['原价', 'originalPrice'],
    ['促销价', 'promoPrice'], ['折扣', 'discount'], ['促销库存', 'promoStock'],
    ['常规库存', 'regularStock'], ['限购', 'limit'],
  ];
  const COUPON_STATUS_OPTIONS = [
    ['', '全部'], ['ONGOING', '进行中'], ['ACTIVE', '生效中'], ['NOT_START', '未开始'],
    ['EXPIRED', '已结束'], ['DEACTIVATED', '已停用'],
  ];
  const DISCOUNT_STATUS_OPTIONS = [
    ['', '全部'], ['ONGOING', '进行中'], ['NOT_START', '未开始'],
    ['EXPIRED', '已结束'], ['DEACTIVATED', '已停用'],
  ];
  const COUPON_TYPE_OPTIONS = [
    ['', '全部类型'], ['REGULAR', '店铺券'], ['PROMO_CODE', '促销码'], ['LIVE', '直播券'],
    ['CHAT', '聊天券'], ['REVIEW', '评价券'], ['CREATOR_EXCLUSIVE', '达人专属券'],
  ];
  const COUPON_TYPE_LABEL = Object.fromEntries(COUPON_TYPE_OPTIONS.filter(x => x[0]));
  const STATUS_TEXT = {
    ONGOING: '进行中', ACTIVE: '生效中', NOT_START: '未开始',
    EXPIRED: '已结束', DEACTIVATED: '已停用',
  };

  const state = {
    shopId: '',
    tab: 'coupons',
    keyword: '',
    couponStatus: '',
    discountStatus: '',
    type: '',
    page: { coupons: 0, activities: 0 },
    size: { coupons: 20, activities: 20 },
    data: null,
    shops: [],
    detailCache: new Map(),
    detailLoading: new Set(),
  };

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }
  function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : '—';
  }
  function dash(value) {
    return value === undefined || value === null || value === '' ? '—' : String(value);
  }
  async function json(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      let code = '';
      try {
        const body = await res.json();
        detail = body.message || body.error || detail;
        code = body.error || '';
      } catch {}
      const error = new Error(detail);
      error.status = res.status;
      error.code = code;
      throw error;
    }
    return res.json();
  }
  function notice(kind, text) {
    const box = $('tiktokPromotionsNotice');
    if (!box) return;
    if (!text) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    const reauth = /SCOPE|TOKEN|AUTH|105005|40130|UNAUTHORIZED/i.test(String(text));
    box.innerHTML = '<div class="tiktok-notice ' + esc(kind) + '">' + esc(text)
      + (reauth ? ' <button type="button" class="ghost tk-promo-reauth" data-promo-reauth>去平台接入补授权</button>' : '')
      + '</div>';
    box.querySelector('[data-promo-reauth]')?.addEventListener('click', () => {
      const go = window.goToPlatformConnections;
      if (typeof go === 'function') go();
      else window.location.href = '/connections';
    });
  }
  function shopById(shopId) {
    return state.shops.find(s => String(s.shopId) === String(shopId)) || null;
  }
  // ★ 跨店汇总时不同店铺可能出现相同的活动 / 券 ID，缓存与弹窗一律用「店铺:ID」作键。
  function rowKey(kind, row) {
    return `${row.shopId || state.shopId || ''}:${row.id}`;
  }
  function rowOf(kind, key) {
    const text = String(key || '');
    return rowsOf(kind).find(row => rowKey(kind, row) === text)
      || rowsOf(kind).find(row => String(row.id) === text)
      || null;
  }
  function countryHtml(shopId) {
    const shop = shopById(shopId);
    const code = shop && (shop.countryCode || shop.region);
    if (!code) return '<span class="orders-country-tag is-unknown"><b>—</b></span>';
    return `<span class="orders-country-tag"><b>${esc(code)}</b> ${esc(shop.countryName || '')}</span>`;
  }
  function shopCell(shopId) {
    const shop = shopById(shopId);
    const name = shop ? (shop.displayName || shop.operatorLabel || `Shop ${shopId}`) : `Shop ${shopId || '—'}`;
    return `<span class="apps-app">${esc(name)}<small>#${esc(shopId || '—')}</small></span>`;
  }
  function statusPill(status, label) {
    const tone = (status === 'ONGOING' || status === 'ACTIVE') ? 'good'
      : (status === 'EXPIRED' || status === 'DEACTIVATED') ? 'muted' : '';
    return `<span class="erp-pill ${tone}">${esc(label || STATUS_TEXT[status] || status || '—')}</span>`;
  }
  function splitPeriod(text) {
    const raw = String(text || '').trim();
    if (!raw || raw === '-') return ['—', ''];
    const parts = raw.split(/\s*~\s*/);
    return parts.length > 1 ? [`${parts[0]} ~`, parts.slice(1).join(' ~')] : [raw, ''];
  }
  function usageLines(row) {
    const limits = row.raw && row.raw.usage_limits;
    if (!limits || typeof limits !== 'object') return ['发放 —', '已用 —'];
    const total = limits.total_claim_limit ?? limits.total_claim_count;
    const used = limits.total_redemption_limit ?? limits.redemption_limit ?? limits.total_used;
    return [
      `发放 ${total === undefined || total === null || Number(total) === -1 ? '不限' : num(total)}`,
      `已用 ${used === undefined || used === null || Number(used) === -1 ? '—' : num(used)}`,
    ];
  }
  function periodRange(row) {
    if (row.claimRange && row.claimRange !== '-') return splitPeriod(row.claimRange);
    return splitPeriod(`${dash(row.beginTime)} ~ ${dash(row.endTime)}`);
  }
  function couponTypeLines(row) {
    const main = COUPON_TYPE_LABEL[row.displayType] || row.displayTypeLabel || '店铺券';
    const sub = row.targetSegmentLabel && row.targetSegmentLabel !== '不限'
      ? row.targetSegmentLabel
      : (row.promoCode ? '促销码' : (row.creationSource || ''));
    return [main, sub];
  }
  function couponCells(row) {
    const [typeMain, typeSub] = couponTypeLines(row);
    const [start, end] = periodRange(row);
    const [issued, used] = usageLines(row);
    const threshold = row.thresholdSummary && row.thresholdSummary !== '-' ? row.thresholdSummary : '无门槛';
    const scope = row.productScopeLabel && row.productScopeLabel !== '-' ? row.productScopeLabel : '全店通用';
    const redemption = row.redemptionSummary && row.redemptionSummary !== '-' ? `兑换：${row.redemptionSummary}` : '';
    const name = row.title && row.title !== '-' ? row.title : `券 #${row.id}`;
    const code = row.promoCode || `#${row.id}`;
    return [
      countryHtml(row.shopId),
      shopCell(row.shopId),
      `<span class="erp-cell-stack"><span>${esc(typeMain)}</span>${typeSub ? `<small>${esc(typeSub)}</small>` : ''}</span>`,
      `<span class="erp-cell-stack" data-promo-coupon-id="${esc(rowKey('coupons', row))}" title="点击查看优惠券完整字段"><strong>${esc(name)}</strong><small class="erp-voucher-code">${esc(code)}</small></span>`,
      `<span class="erp-cell-stack"><strong>${esc(dash(row.discountSummary))}</strong></span>`,
      `<span class="erp-cell-stack"><span>${esc(threshold)}</span></span>`,
      `<span class="erp-cell-stack erp-period"><span>${esc(start)}</span>${end ? `<span>${esc(end)}</span>` : ''}${statusPill(row.status, row.statusLabel)}${redemption ? `<small>${esc(redemption)}</small>` : ''}</span>`,
      `<span class="erp-cell-stack"><span>${esc(issued)}</span><small>${esc(used)}</small></span>`,
      `<span class="erp-cell-stack"><span>${esc(scope)}</span></span>`,
    ];
  }
  function csvCouponCells(row) {
    const [typeMain] = couponTypeLines(row);
    const [start, end] = periodRange(row);
    const [issued, used] = usageLines(row);
    const shop = shopById(row.shopId);
    return [
      shop && (shop.countryCode || shop.region) || '',
      shop ? (shop.displayName || shop.operatorLabel || row.shopId) : row.shopId,
      typeMain,
      `${row.title || ''} / ${row.promoCode || row.id}`,
      dash(row.discountSummary),
      dash(row.thresholdSummary),
      `${start} ${end} ${STATUS_TEXT[row.status] || row.status || ''}`,
      `${issued} / ${used}`,
      dash(row.productScopeLabel),
    ];
  }

  function formatLimit(value) {
    if (value === undefined || value === null || value === '' || Number(value) === -1) return '不限';
    return num(value);
  }
  function priceText(price) {
    if (!price || typeof price !== 'object') return '—';
    const amount = price.amount ?? price.value;
    if (amount === undefined || amount === null || amount === '') return '—';
    return `${num(amount)}${price.currency ? ' ' + price.currency : ''}`;
  }
  function productSkuRows(activity) {
    const detail = state.detailCache.get(rowKey('activities', activity));
    const products = detail && Array.isArray(detail.products) ? detail.products : [];
    const out = [];
    for (const p of products) {
      const skus = Array.isArray(p.skus) && p.skus.length ? p.skus : [null];
      for (const s of skus) {
        out.push({
          productId: String(p.id || p.product_id || '—'),
          skuId: s ? String(s.id || s.sku_id || '—') : '—',
          promoPrice: priceText((s && s.activity_price) || p.activity_price),
          promoStock: formatLimit((s && s.quantity_limit) ?? p.quantity_limit),
          limit: formatLimit((s && s.quantity_per_user) ?? p.quantity_per_user),
        });
      }
    }
    return out;
  }
  function activityHeadCells(row) {
    const [start, end] = splitPeriod(`${dash(row.beginTime)} ~ ${dash(row.endTime)}`);
    return [
      countryHtml(row.shopId),
      shopCell(row.shopId),
      `<span class="erp-cell-stack"><strong>${esc(row.title || `活动 #${row.id}`)}</strong><small class="erp-voucher-code">#${esc(row.id)}</small>${row.discountSummary && !row.discountSummary.includes('未返回') ? `<small>${esc(row.discountSummary)}</small>` : ''}</span>`,
      statusPill(row.status, row.statusLabel),
      `<span class="erp-cell-stack erp-period"><span>${esc(start)}</span>${end ? `<span>${esc(end)}</span>` : ''}</span>`,
    ];
  }
  function emptySkuCells() {
    return ['—', '—', '—', '—', '—', '—', '—', '—', '—', '—', '—'];
  }
  function skuCells(sku, discountText) {
    return [
      esc(sku.productId), '—', esc(sku.skuId), '—', '—', '—',
      esc(sku.promoPrice), esc(discountText || '—'), esc(sku.promoStock), '—', esc(sku.limit),
    ];
  }
  function countCell(row, items) {
    const key = rowKey('activities', row);
    if (state.detailLoading.has(key)) return '<span class="apps-note-detail">补全详情中…</span>';
    if (state.detailCache.has(key)) {
      return `<span class="erp-cell-stack"><span>${num(new Set(items.map(x => x.productId)).size)} 个商品 / ${num(items.length)} 个规格</span>`
        + `<button type="button" class="erp-expand-btn" data-promo-all="${esc(key)}">查看全部明细</button></span>`;
    }
    return `<button type="button" class="erp-expand-btn" data-promo-fetch="${esc(key)}">补全详情</button>`;
  }
  function discountRowHtml(row, items, extraCount) {
    const key = rowKey('activities', row);
    const loaded = state.detailCache.has(key);
    const skuTail = loaded && items.length ? skuCells(items[0], row.discountSummary) : emptySkuCells();
    const first = `<tr>${activityHeadCells(row).join('')}<td>${countCell(row, items)}</td>`
      + skuTail.map(x => `<td>${x}</td>`).join('') + '</tr>';
    if (!loaded || items.length < 2) return first;
    const preview = items.slice(1, 3).map(sku =>
      `<tr><td colspan="6"></td>${skuCells(sku, '').map(x => `<td>${x}</td>`).join('')}</tr>`).join('');
    const extra = extraCount > 0
      ? `<tr><td colspan="6"></td><td colspan="11"><button type="button" class="erp-expand-btn" data-promo-all="${esc(key)}">查看全部（另 ${num(extraCount)} 条规格）</button></td></tr>`
      : '';
    return first + preview + extra;
  }

  function rowsOf(tab) {
    const data = state.data || {};
    return tab === 'coupons' ? (data.coupons || []) : (data.activities || []);
  }
  function filteredRows(tab = state.tab) {
    const keyword = state.keyword.trim().toLowerCase();
    return rowsOf(tab).filter(row => {
      if (tab === 'coupons') {
        if (state.couponStatus && row.status !== state.couponStatus) return false;
        if (state.type && row.displayType !== state.type) return false;
        if (keyword && ![row.title, row.promoCode, row.id, row.discountSummary]
          .filter(Boolean).join(' ').toLowerCase().includes(keyword)) return false;
      } else {
        if (state.discountStatus && row.status !== state.discountStatus) return false;
        if (keyword && ![row.title, row.id, row.activityTypeLabel, row.discountSummary]
          .filter(Boolean).join(' ').toLowerCase().includes(keyword)) return false;
      }
      return true;
    });
  }
  function syncFilterOptions() {
    const statusSelect = $('tiktokPromotionsStatus');
    if (statusSelect) {
      statusSelect.innerHTML = COUPON_STATUS_OPTIONS
        .map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
      statusSelect.value = COUPON_STATUS_OPTIONS.some(([v]) => v === state.couponStatus) ? state.couponStatus : '';
      state.couponStatus = statusSelect.value;
    }
    const typeSelect = $('tiktokPromotionsType');
    if (typeSelect) {
      typeSelect.innerHTML = COUPON_TYPE_OPTIONS
        .map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
      typeSelect.value = COUPON_TYPE_OPTIONS.some(([v]) => v === state.type) ? state.type : '';
      state.type = typeSelect.value;
    }
    const discountSelect = $('tiktokPromoDiscountStatus');
    if (discountSelect) {
      discountSelect.innerHTML = DISCOUNT_STATUS_OPTIONS
        .map(([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`).join('');
      discountSelect.value = DISCOUNT_STATUS_OPTIONS.some(([v]) => v === state.discountStatus) ? state.discountStatus : '';
      state.discountStatus = discountSelect.value;
    }
  }
  function renderRangeNote() {
    const el = $('tiktokPromotionsRangeNote');
    if (!el) return;
    const s = (state.data && state.data.summary) || {};
    const synced = s.syncedAt ? String(s.syncedAt).replace('T', ' ').slice(0, 16) : '未同步';
    const shop = state.shopId ? shopById(state.shopId) : null;
    const scope = state.shopId
      ? (shop ? (shop.displayName || `Shop ${state.shopId}`) : `Shop ${state.shopId}`)
      : `全部店铺汇总（${state.shops.length} 家）`;
    el.textContent = `${scope} · 最近同步 ${synced}（合计与明细按筛选；能力覆盖为累计）`;
  }
  function mountPager(tab, total) {
    const size = Number(state.size[tab]) || 20;
    const maxPage = Math.max(0, Math.ceil(total / size) - 1);
    state.page[tab] = Math.min(Math.max(0, state.page[tab]), maxPage);
    const start = total ? Math.min(state.page[tab] * size + 1, total) : 0;
    const end = Math.min(total, (state.page[tab] + 1) * size);
    const prefix = tab === 'coupons' ? 'tiktokPromoCoupon' : 'tiktokPromoDiscount';
    const info = $(`${prefix}PagerInfo`);
    if (info) info.textContent = total
      ? `第 ${num(start)}–${num(end)} 条 · 共 ${num(total)} 条` : '共 0 条';
    const prev = $(`${prefix}Prev`);
    const next = $(`${prefix}Next`);
    if (prev) prev.disabled = state.page[tab] <= 0;
    if (next) next.disabled = (state.page[tab] + 1) * size >= total;
    const host = $(`${prefix}PageSize`);
    if (host) {
      host.innerHTML = '<label class="page-size-label">每页条数 '
        + '<select class="page-size-select" aria-label="每页条数">'
        + [10, 20, 50].map(n => `<option value="${n}"${n === size ? ' selected' : ''}>${n} 条/页</option>`).join('')
        + '</select></label>';
      host.querySelector('select')?.addEventListener('change', e => {
        state.size[tab] = Number(e.target.value) || 20;
        state.page[tab] = 0;
        render();
      });
    }
  }
  function renderCoupons() {
    const host = $('tiktokPromoCouponRows');
    if (!host) return;
    const list = filteredRows('coupons');
    const all = rowsOf('coupons');
    const s = (state.data && state.data.summary) || {};
    const count = $('tiktokPromoCouponCount');
    if (count) {
      const ongoing = list.filter(x => x.status === 'ONGOING' || x.status === 'ACTIVE').length;
      const upcoming = list.filter(x => x.status === 'NOT_START').length;
      const ended = list.filter(x => x.status === 'EXPIRED' || x.status === 'DEACTIVATED').length;
      count.textContent = `· 当前筛选 ${num(list.length)} 张（共 ${num(all.length)} 张 · 进行中 ${num(ongoing)} · 未开始 ${num(upcoming)} · 已结束 ${num(ended)}${s.ongoingCoupons ? ` · 整体进行中 ${num(s.ongoingCoupons)}` : ''}）`;
    }
    const size = Number(state.size.coupons) || 20;
    const pageRows = list.slice(state.page.coupons * size, (state.page.coupons + 1) * size);
    host.innerHTML = pageRows.length
      ? pageRows.map(row => `<tr>${couponCells(row).map(x => `<td>${x}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="9" class="empty">${all.length ? '没有符合筛选条件的结果。' : '暂无已同步的优惠券，点击「同步活动与优惠券」从 TikTok 拉取。'}</td></tr>`;
    host.onclick = event => {
      const btn = event.target.closest && event.target.closest('[data-promo-coupon-id]');
      if (btn) openDetail('coupons', btn.dataset.promoCouponId);
    };
    mountPager('coupons', list.length);
  }
  function renderDiscounts() {
    const host = $('tiktokPromoDiscountRows');
    if (!host) return;
    const list = filteredRows('activities');
    const all = rowsOf('activities');
    const count = $('tiktokPromoDiscountCount');
    if (count) {
      const ongoing = list.filter(x => x.status === 'ONGOING').length;
      const ended = list.filter(x => x.status === 'EXPIRED' || x.status === 'DEACTIVATED').length;
      count.textContent = `· 当前筛选 ${num(list.length)} 个（共 ${num(all.length)} 个 · 进行中 ${num(ongoing)} · 已结束 ${num(ended)}）`;
    }
    const size = Number(state.size.activities) || 20;
    const pageRows = list.slice(state.page.activities * size, (state.page.activities + 1) * size);
    let detailCount = 0;
    const html = pageRows.map(row => {
      const items = productSkuRows(row);
      if (state.detailCache.has(rowKey('activities', row))) detailCount += items.length;
      return discountRowHtml(row, items, Math.max(0, items.length - 3));
    }).join('');
    host.innerHTML = html || `<tr><td colspan="17" class="empty">${all.length ? '没有符合筛选条件的结果。' : '暂无已同步的促销活动，点击「同步活动与优惠券」从 TikTok 拉取。'}</td></tr>`;
    const detailInfo = $('tiktokPromoDiscountDetailTotal');
    if (detailInfo) detailInfo.textContent = ` · 当前页 ${num(detailCount)} 条规格明细`;
    host.onclick = event => {
      const fetchBtn = event.target.closest && event.target.closest('[data-promo-fetch]');
      if (fetchBtn) { fetchActivityDetail(fetchBtn.dataset.promoFetch); return; }
      const allBtn = event.target.closest && event.target.closest('[data-promo-all]');
      if (allBtn) openDetail('activities', allBtn.dataset.promoAll);
    };
    mountPager('activities', list.length);
  }
  function renderTabs() {
    document.querySelectorAll('[data-promo-tab]').forEach(btn => {
      const active = btn.dataset.promoTab === state.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $('tiktokPromoPaneCoupons')?.classList.toggle('hidden', state.tab !== 'coupons');
    $('tiktokPromoPaneDiscounts')?.classList.toggle('hidden', state.tab !== 'activities');
  }
  function render() {
    renderTabs();
    syncFilterOptions();
    renderRangeNote();
    renderCoupons();
    renderDiscounts();
  }
  async function loadShops() {
    try {
      const res = await json(`${BASE}/tiktok/shops`);
      state.shops = res.shops || [];
    } catch {
      state.shops = [];
    }
  }
  const EMPTY_DATA = { activities: [], coupons: [], summary: {}, meta: [] };
  const ACTIVITY_RANK = { ONGOING: 0, NOT_START: 1, EXPIRED: 2, DEACTIVATED: 3 };
  const COUPON_RANK = { ONGOING: 0, ACTIVE: 0, NOT_START: 1, EXPIRED: 2, DEACTIVATED: 3 };
  async function fetchShopPromotions(shopId) {
    const id = String(shopId);
    const data = await json(`${BASE}/tiktok/shops/${encodeURIComponent(id)}/promotions`);
    for (const row of [...(data.activities || []), ...(data.coupons || [])]) row.shopId = id;
    return data;
  }
  function mergeShopData(pairs) {
    const activities = [];
    const coupons = [];
    const meta = [];
    let syncedAt = '';
    for (const [shopId, data] of pairs) {
      const id = String(shopId);
      for (const row of (data.activities || [])) { row.shopId = id; activities.push(row); }
      for (const row of (data.coupons || [])) { row.shopId = id; coupons.push(row); }
      for (const item of (data.meta || [])) meta.push({ ...item, shopId: id });
      const s = String((data.summary && data.summary.syncedAt) || '');
      if (s > syncedAt) syncedAt = s;
    }
    activities.sort((a, b) => (ACTIVITY_RANK[a.status] ?? 4) - (ACTIVITY_RANK[b.status] ?? 4)
      || String(b.beginTime).localeCompare(String(a.beginTime)));
    coupons.sort((a, b) => (COUPON_RANK[a.status] ?? 4) - (COUPON_RANK[b.status] ?? 4)
      || String(b.createTime).localeCompare(String(a.createTime)));
    return {
      shopId: '',
      activities,
      coupons,
      meta,
      summary: {
        activityCount: activities.length,
        couponCount: coupons.length,
        ongoingActivities: activities.filter(x => x.status === 'ONGOING').length,
        upcomingActivities: activities.filter(x => x.status === 'NOT_START').length,
        ongoingCoupons: coupons.filter(x => x.status === 'ONGOING' || x.status === 'ACTIVE').length,
        syncedAt: syncedAt || null,
      },
    };
  }
  async function load() {
    render();
    if (!state.shops.length) await loadShops();
    const shops = state.shops;
    const known = new Set(shops.map(s => String(s.shopId)));
    if (state.shopId && !known.has(String(state.shopId))) {
      notice('warn', '选中的 TikTok 店铺不在已接入列表，请重新选择店铺。');
      state.data = EMPTY_DATA;
      render();
      return;
    }
    // ★ 空 shopId = 全部店铺：并发汇总所有已接入店铺的活动与优惠券。
    const targets = state.shopId ? [String(state.shopId)] : shops.map(s => String(s.shopId));
    if (!targets.length) {
      notice('warn', '还没有接入的 TikTok 店铺，请先完成平台接入。');
      state.data = EMPTY_DATA;
      render();
      return;
    }
    notice('info', targets.length > 1 ? `正在汇总 ${num(targets.length)} 家 TikTok 店铺的活动与优惠券…` : '');
    try {
      const settled = await Promise.allSettled(targets.map(fetchShopPromotions));
      const pairs = [];
      const failures = [];
      settled.forEach((item, idx) => {
        if (item.status === 'fulfilled') pairs.push([targets[idx], item.value]);
        else failures.push({
          shopId: targets[idx],
          message: (item.reason && item.reason.message) || String(item.reason),
        });
      });
      if (!pairs.length) throw new Error(failures[0] ? failures[0].message : '读取店铺活动失败');
      state.data = state.shopId ? pairs[0][1] : mergeShopData(pairs);
      const errored = (state.data.meta || []).filter(m => m.lastCode);
      const messages = [];
      if (failures.length) {
        messages.push(`${num(failures.length)} 家店铺读取失败（首个：Shop ${failures[0].shopId} ${failures[0].message}）`);
      }
      if (errored.length) {
        messages.push('部分数据同步受限：' + errored.map(m =>
          `${m.shopId ? 'Shop ' + m.shopId + ' ' : ''}${m.dataset}（${m.lastCode}）`).join('、')
          + '。请确认已授权 Promotion Information 权限。');
      }
      notice(messages.length ? 'warn' : '', messages.join('；'));
      render();
    } catch (error) {
      notice('error', '读取店铺活动失败：' + error.message);
      state.data = EMPTY_DATA;
      render();
    }
  }
  async function sync() {
    if (!state.shops.length) await loadShops();
    const targets = state.shopId ? [String(state.shopId)] : state.shops.map(s => String(s.shopId));
    if (!targets.length) { notice('error', '请先接入 TikTok 店铺再同步'); return; }
    const btn = $('tiktokPromotionsSyncBtn');
    if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
    notice('info', targets.length > 1
      ? `正在从 TikTok 逐店同步 ${num(targets.length)} 家店铺的促销活动与优惠券…`
      : '正在从 TikTok 同步促销活动与优惠券…');
    try {
      let syncedCount = 0;
      const failed = [];
      // ★ 全部店铺模式逐店串行同步，避免并发触发平台限流；单店失败不中断其余店铺。
      for (const shopId of targets) {
        try {
          const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(shopId)}/openapi/sync`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ datasets: ['promotionActivities', 'promotionCoupons'], limit: 100 }),
          });
          syncedCount += Number(res.syncedCount) || 0;
          for (const step of (res.steps || [])) if (!step.ok) failed.push({ shopId, ...step });
        } catch (error) {
          failed.push({ shopId, dataset: '', code: error.code || '', message: error.message });
        }
      }
      notice(failed.length ? 'warn' : 'info',
        `同步完成：成功 ${num(syncedCount)} 项${targets.length > 1 ? `（${num(targets.length)} 家店铺）` : ''}`
        + (failed.length
          ? `，失败 ${num(failed.length)} 项（首个：${failed[0].shopId ? 'Shop ' + failed[0].shopId + ' ' : ''}${failed[0].dataset} ${failed[0].code || ''} ${failed[0].message || ''}）`
          : ''));
      await load();
    } catch (error) {
      notice('error', '同步失败：' + error.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '同步活动与优惠券'; }
    }
  }
  async function fetchActivityDetail(key) {
    const row = rowOf('activities', key);
    if (!row) return;
    const cacheKey = rowKey('activities', row);
    if (state.detailLoading.has(cacheKey) || state.detailCache.has(cacheKey)) return;
    const shopId = String(row.shopId || state.shopId || '');
    state.detailLoading.add(cacheKey);
    renderDiscounts();
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(shopId)}/promotions/${encodeURIComponent(String(row.id))}/detail`);
      state.detailCache.set(cacheKey, (res && res.data) || {});
    } catch (error) {
      notice('warn', error.status === 403
        ? '仅超级管理员可向官方补全商品 / SKU 明细。'
        : '官方详情拉取失败：' + error.message);
    } finally {
      state.detailLoading.delete(cacheKey);
      renderDiscounts();
    }
  }
  function detailFieldsHtml(row, kind) {
    const fields = kind === 'coupons'
      ? [['券 ID', row.id], ['标题', row.title], ['券类型', row.displayTypeLabel], ['状态', row.statusLabel],
        ['优惠', row.discountSummary], ['门槛', row.thresholdSummary], ['适用范围', row.productScopeLabel],
        ['用量限制', row.usageSummary], ['领取时间', row.claimRange], ['兑换有效期', row.redemptionSummary],
        ['目标人群', row.targetSegmentLabel], ['促销码', row.promoCode], ['创建来源', row.creationSource],
        ['创建时间', row.createTime], ['更新时间', row.updateTime]]
      : [['活动 ID', row.id], ['标题', row.title], ['活动类型', row.activityTypeLabel], ['状态', row.statusLabel],
        ['折扣摘要', row.discountSummary], ['商品层级', row.productLevelLabel], ['开始时间', row.beginTime],
        ['结束时间', row.endTime], ['持续时间', row.durationText], ['参与限制', row.participationLimit],
        ['活动指令', row.activityCommands], ['创建时间', row.createTime], ['更新时间', row.updateTime]];
    return '<div class="tk-promo-detail-grid">' + fields.map(([k, v]) =>
      '<div class="tk-promo-detail-item"><span>' + esc(k) + '</span><strong>' + esc(dash(v)) + '</strong></div>'
    ).join('') + '</div>';
  }
  function openDetail(kind, key) {
    const modal = $('tiktokPromotionDetailModal');
    const title = $('tiktokPromotionDetailTitle');
    const sub = $('tiktokPromotionDetailSub');
    const body = $('tiktokPromotionDetailBody');
    if (!modal || !body) return;
    const row = rowOf(kind, key);
    if (!row) return;
    const cacheKey = rowKey(kind, row);
    const shop = shopById(row.shopId);
    const shopLabel = shop ? (shop.displayName || `Shop ${row.shopId}`) : `Shop ${row.shopId || '—'}`;
    if (title) title.textContent = row.title || row.id;
    if (sub) sub.textContent = (kind === 'coupons' ? '优惠券' : '商品折扣活动') + ' · #' + row.id
      + ' · ' + shopLabel + ' · ' + (row.statusLabel || '');
    const items = kind === 'activities' ? productSkuRows(row) : [];
    let html = detailFieldsHtml(row, kind);
    if (kind === 'activities') {
      html += '<div class="tk-promo-detail-actions"><button type="button" class="primary" data-promo-fetch-detail="'
        + esc(cacheKey) + '">向官方补全商品 / 折扣明细</button></div><div id="tiktokPromotionLiveDetail"></div>';
      if (items.length) {
        html += '<div class="tk-promo-live-head">官方活动详情（Get Activity）商品 / 规格明细 · 共 '
          + num(items.length) + ' 条</div><div class="apps-table-wrap"><table class="apps-table erp-detail-table">'
          + '<thead><tr><th>商品 ID</th><th>规格 ID</th><th>促销价</th><th>促销库存</th><th>限购</th></tr></thead><tbody>'
          + items.map(sku => '<tr><td>' + esc(sku.productId) + '</td><td>' + esc(sku.skuId)
            + '</td><td>' + esc(sku.promoPrice) + '</td><td>' + esc(sku.promoStock)
            + '</td><td>' + esc(sku.limit) + '</td></tr>').join('')
          + '</tbody></table></div>';
      }
    }
    html += '<details class="tk-promo-raw"><summary>查看已落库原始字段</summary><pre>'
      + esc(JSON.stringify(row.raw || {}, null, 2)) + '</pre></details>';
    body.innerHTML = html;
    modal.classList.remove('hidden');
    body.querySelector('[data-promo-fetch-detail]')?.addEventListener('click', event => {
      event.currentTarget.disabled = true;
      event.currentTarget.textContent = '拉取中…';
      fetchLiveDetail(cacheKey, event.currentTarget);
    });
  }
  async function fetchLiveDetail(key, btn) {
    const host = $('tiktokPromotionLiveDetail');
    if (!host) return;
    const row = rowOf('activities', key);
    if (!row) return;
    const shopId = String(row.shopId || state.shopId || '');
    const cacheKey = rowKey('activities', row);
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(shopId)}/promotions/${encodeURIComponent(String(row.id))}/detail`);
      const data = (res && res.data) || {};
      state.detailCache.set(cacheKey, data);
      let html = '<div class="tk-promo-live-head">官方活动详情（Get Activity）已补全</div>';
      const products = Array.isArray(data.products) ? data.products : [];
      if (products.length) {
        const skuCount = products.reduce((n, p) => n + (Array.isArray(p.skus) ? p.skus.length : 1), 0);
        html += `<div class="tk-promo-live-sub">${num(products.length)} 个商品 / ${num(skuCount)} 个规格（已同步到表格）</div>`;
      } else {
        html += '<div class="tk-promo-live-sub">该活动官方未返回商品明细</div>';
      }
      if (data.discount) {
        html += '<div class="tk-promo-live-sub">折扣明细</div><pre>'
          + esc(JSON.stringify(data.discount, null, 2)) + '</pre>';
      }
      html += '<details class="tk-promo-raw"><summary>官方完整响应</summary><pre>'
        + esc(JSON.stringify(data, null, 2)) + '</pre></details>';
      host.innerHTML = html;
      renderDiscounts();
      if (btn) { btn.disabled = false; btn.textContent = '重新拉取官方详情'; }
    } catch (error) {
      const msg = error.status === 403
        ? '仅超级管理员可触发官方实时详情拉取。'
        : '官方详情拉取失败：' + error.message;
      host.innerHTML = '<div class="tiktok-notice warn">' + esc(msg) + '</div>';
      if (btn) { btn.disabled = false; btn.textContent = '重试补全详情'; }
    }
  }
  function closeDetail() {
    $('tiktokPromotionDetailModal')?.classList.add('hidden');
  }
  function exportCsv() {
    const tab = state.tab;
    const list = filteredRows(tab);
    if (!list.length) { notice('warn', '当前没有可导出的数据'); return; }
    const cols = tab === 'coupons' ? COUPON_COLUMNS : DISCOUNT_COLUMNS;
    const cell = v => '"' + String(v ?? '').replaceAll('"', '""') + '"';
    const lines = [cols.map(c => cell(c[0])).join(',')];
    if (tab === 'coupons') {
      for (const row of list) lines.push(csvCouponCells(row).map(cell).join(','));
    } else {
      for (const row of list) {
        const items = productSkuRows(row);
        const shop = shopById(row.shopId);
        const head = [
          shop && (shop.countryCode || shop.region) || '',
          shop ? (shop.displayName || shop.operatorLabel || row.shopId) : row.shopId,
          row.title || '', STATUS_TEXT[row.status] || row.status || '',
          `${dash(row.beginTime)} ~ ${dash(row.endTime)}`,
          items.length ? `${new Set(items.map(x => x.productId)).size} 个商品 / ${items.length} 个规格` : '未补全',
        ];
        if (!items.length) lines.push([...head, ...emptySkuCells()].map(cell).join(','));
        else for (const sku of items) lines.push([...head, sku.productId, '', sku.skuId, '', '', '', sku.promoPrice, '', sku.promoStock, '', sku.limit].map(cell).join(','));
      }
    }
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tiktok-promotions-${tab}-${state.shopId || 'all'}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function bindEvents() {
    document.querySelectorAll('[data-promo-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.promoTab;
        state.keyword = '';
        const search = $('tiktokPromotionsSearch');
        if (search) search.value = '';
        render();
      });
    });
    $('tiktokPromotionsStatus')?.addEventListener('change', e => { state.couponStatus = e.target.value; state.page.coupons = 0; renderCoupons(); });
    $('tiktokPromotionsType')?.addEventListener('change', e => { state.type = e.target.value; state.page.coupons = 0; renderCoupons(); });
    $('tiktokPromoDiscountStatus')?.addEventListener('change', e => { state.discountStatus = e.target.value; state.page.activities = 0; renderDiscounts(); });
    $('tiktokPromotionsSearch')?.addEventListener('input', e => {
      state.keyword = e.target.value;
      state.page.coupons = 0;
      state.page.activities = 0;
      renderCoupons();
      renderDiscounts();
    });
    $('tiktokPromoCouponPrev')?.addEventListener('click', () => { state.page.coupons = Math.max(0, state.page.coupons - 1); renderCoupons(); });
    $('tiktokPromoCouponNext')?.addEventListener('click', () => { state.page.coupons += 1; renderCoupons(); });
    $('tiktokPromoDiscountPrev')?.addEventListener('click', () => { state.page.activities = Math.max(0, state.page.activities - 1); renderDiscounts(); });
    $('tiktokPromoDiscountNext')?.addEventListener('click', () => { state.page.activities += 1; renderDiscounts(); });
    $('tiktokPromotionsSyncBtn')?.addEventListener('click', sync);
    $('tiktokPromotionsRefreshBtn')?.addEventListener('click', load);
    $('tiktokPromotionsExportBtn')?.addEventListener('click', exportCsv);
    $('tiktokPromoDiscountExportBtn')?.addEventListener('click', exportCsv);
    $('closeTiktokPromotionDetailBtn')?.addEventListener('click', closeDetail);
    $('tiktokPromotionDetailModal')?.addEventListener('click', e => {
      if (e.target.id === 'tiktokPromotionDetailModal') closeDetail();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !$('tiktokPromotionDetailModal')?.classList.contains('hidden')) closeDetail();
    });
  }
  async function renderView({ shopId } = {}) {
    if (shopId !== undefined) state.shopId = shopId === null ? '' : String(shopId);
    const select = $('tiktokPromotionsSelect');
    if (select) select.value = state.shopId || '';
    if (!state.shops.length) await loadShops();
    await load();
  }
  bindEvents();
  window.TikTokPromotionsUI = { render: renderView, load, sync, exportCsv, openDetail, closeDetail, state };
})();
