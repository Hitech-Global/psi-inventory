'use strict';

(function () {
  const STORAGE_KEY = 'shopeeProductWorkspace:v1';
  const COLUMN_SCHEMA_VERSION = 3;
  const DEFAULT_COLUMNS = ['image', 'country', 'shop', 'product', 'sku', 'category', 'price', 'promotionPrice', 'discountPeriod', 'stock', 'sales', 'ads', 'rating', 'updated', 'actions'];
  const COLUMN_LABELS = {
    image: '图片', country: '国家', shop: '店铺', product: '商品', sku: 'SKU / 规格', category: '类目', price: '原价',
    promotionPrice: '促销价', discountPeriod: '活动起止时间',
    stock: '库存', sales: '经营指标', ads: '广告指标', rating: '评价', updated: '更新时间', actions: '操作',
  };
  const state = {
    tab: 'items', page: 1, pageSize: 20, total: 0, data: null,
    quick: '', sortBy: '', sortDir: '', selected: new Set(), selectedRows: new Map(), followed: new Set(), expandedItems: new Set(),
    columns: [...DEFAULT_COLUMNS], views: {}, viewName: '',
    thresholds: { staleDays: 7, stagnantDays: 14, priceRatio: 5, lowRating: 4.2, lowRoas: 1.2, noAdsDays: 7 },
    discounts: null, discountPage: 1, discountTotal: 0, discountState: 'ongoing', discountHistories: new Map(), discountPageSize: 20,
    costTargets: [], bound: false, requestSeq: 0, riskPage: 1, riskPageSize: 50, riskTypeFilter: '',
    risksLoaded: false, riskRequest: null,
    shopDetailRows: [], shopDetailPage: 1, shopDetailPageSize: 20,
  };

  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const esc = value => String(value == null ? '' : value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  const num = value => value === null || value === undefined || value === '' ? '—' : Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  const plainNum = value => value === null || value === undefined ? null : Number(value);
  const money = (value, currency) => value === null || value === undefined || value === '' ? '—' : `${currency || ''} ${Number(value).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
  const pct = value => value === null || value === undefined || value === '' ? '—' : `${(Number(value) * 100).toFixed(1)}%`;
  const fixed = (value, digits = 2) => value === null || value === undefined || value === '' ? '—' : Number(value).toFixed(digits);
  const dateTime = value => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { hour12: false }) : '—';
  };
  const day = value => value ? String(value).slice(0, 10) : '—';
  const campaignDateFormatters = new Map();
  const campaignStatus = { ongoing: '进行中', upcoming: '未开始', expired: '已结束' };
  function campaignDateTime(value, timezone) {
    if (value === null || value === undefined || value === '') return '—';
    const date = new Date(Number(value) * 1000);
    if (!Number.isFinite(date.getTime())) return '—';
    const zone = timezone || 'UTC';
    if (!campaignDateFormatters.has(zone)) {
      try {
        campaignDateFormatters.set(zone, new Intl.DateTimeFormat('en-CA', {
          timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }));
      } catch (_) { campaignDateFormatters.set(zone, null); }
    }
    const formatter = campaignDateFormatters.get(zone);
    if (!formatter) return date.toISOString().slice(0, 16).replace('T', ' ');
    const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
  }
  const itemKey = row => `${row.shopId}:${row.itemId}`;
  const skuKey = row => `${row.shopId}:${row.itemId}:${Number(row.modelId || 0)}`;
  const riskKey = row => `${row.code}:${skuKey(row)}`;
  const delta = (current, previous) => {
    const a = Number(current || 0); const b = Number(previous || 0);
    if (!b) return a ? { text: '新增', tone: 'bad' } : { text: '持平', tone: 'muted' };
    const change = (a - b) / b;
    return { text: `${change > 0 ? '+' : ''}${(change * 100).toFixed(1)}%`, tone: change > 0 ? 'bad' : 'good' };
  };

  async function api(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    if (!response.ok) throw new Error((data && (data.message || data.error)) || `HTTP ${response.status}`);
    return data;
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        columns: state.columns, views: state.views, viewName: state.viewName, columnSchemaVersion: COLUMN_SCHEMA_VERSION,
        thresholds: state.thresholds, pageSize: state.pageSize,
        followed: Array.from(state.followed),
      }));
    } catch (_) {}
  }

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (Array.isArray(saved.columns) && saved.columns.length) {
        state.columns = saved.columns.filter(key => DEFAULT_COLUMNS.includes(key));
        if (Number(saved.columnSchemaVersion || 1) < COLUMN_SCHEMA_VERSION) {
          const migrated = state.columns.filter(key => key !== 'promotionPrice' && key !== 'discountPeriod');
          const priceIndex = migrated.indexOf('price');
          migrated.splice(priceIndex + 1, 0, 'promotionPrice', 'discountPeriod');
          // v3：国家/店铺/商品 拆分 —— 旧 product 列替换为 country, shop, product 三列
          const productIndex = migrated.indexOf('product');
          if (productIndex >= 0) migrated.splice(productIndex, 1, 'country', 'shop', 'product');
          state.columns = migrated;
        }
      }
      if (saved.views && typeof saved.views === 'object') state.views = saved.views;
      if (saved.viewName) state.viewName = saved.viewName;
      if (saved.thresholds) state.thresholds = { ...state.thresholds, ...saved.thresholds };
      if ([20, 50, 100].includes(Number(saved.pageSize))) state.pageSize = Number(saved.pageSize);
      if (Array.isArray(saved.followed)) state.followed = new Set(saved.followed);
    } catch (_) {}
  }

  function toast(message, kind = '') {
    const host = $('#productsToast');
    if (!host) return;
    host.textContent = message;
    host.classList.toggle('products-toast--error', kind === 'error');
    host.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => host.classList.add('hidden'), 3200);
  }

  function globalFilters() {
    const params = new URLSearchParams();
    const mapping = { '#countryFilter': 'country', '#brandFilter': 'brand', '#shopSelect': 'shop_id', '#startDate': 'start_date', '#endDate': 'end_date' };
    for (const [selector, key] of Object.entries(mapping)) {
      const node = $(selector);
      if (node && node.value) params.set(key, node.value);
    }
    return params;
  }

  function filters(includeRisks = false) {
    const params = globalFilters();
    const status = $('#productsStatusFilter');
    const category = $('#productsCategoryFilter');
    const search = $('#productsSearch');
    if (status && status.value) params.set('status', status.value);
    if (category && category.value) params.set('category_id', category.value);
    if (search && search.value.trim()) params.set('q', search.value.trim());
    if (state.quick) params.set('quick', state.quick);
    if (state.sortBy) { params.set('sort_by', state.sortBy); params.set('sort_dir', state.sortDir); }
    params.set('page', String(state.page));
    params.set('page_size', String(state.pageSize));
    params.set('stale_days', String(state.thresholds.staleDays));
    params.set('stagnant_days', String(state.thresholds.stagnantDays));
    params.set('price_ratio', String(state.thresholds.priceRatio));
    params.set('low_rating', String(state.thresholds.lowRating));
    params.set('low_roas', String(state.thresholds.lowRoas));
    params.set('no_ads_days', String(state.thresholds.noAdsDays));
    if (includeRisks) params.set('include_risks', '1');
    return params;
  }

  function ensureTooltip() {
    if ($('#pmTooltip')) return;
    const tip = document.createElement('div');
    tip.id = 'pmTooltip'; tip.className = 'pm-tooltip hidden'; tip.setAttribute('role', 'tooltip');
    const preview = document.createElement('div');
    preview.id = 'pmImagePreview'; preview.className = 'pm-image-preview hidden';
    document.body.append(tip, preview);
    document.addEventListener('pointerover', event => {
      const target = event.target.closest('[data-tip]');
      if (!target) return;
      tip.textContent = target.dataset.tip;
      tip.classList.remove('hidden');
      const rect = target.getBoundingClientRect();
      tip.style.left = `${Math.min(window.innerWidth - 300, Math.max(8, rect.left))}px`;
      tip.style.top = `${Math.min(window.innerHeight - 110, rect.bottom + 8)}px`;
    });
    document.addEventListener('pointerout', event => {
      if (event.target.closest('[data-tip]')) tip.classList.add('hidden');
    });
    document.addEventListener('scroll', () => tip.classList.add('hidden'), true);
    document.addEventListener('pointerover', event => {
      const image = event.target.closest('[data-preview]');
      if (!image) return;
      const host = $('#pmImagePreview');
      host.innerHTML = `<img src="${esc(image.dataset.preview)}" alt="商品图片预览">`;
      host.classList.remove('hidden');
      const rect = image.getBoundingClientRect();
      host.style.left = `${Math.min(window.innerWidth - 230, rect.right + 10)}px`;
      host.style.top = `${Math.max(8, rect.top - 20)}px`;
    });
    document.addEventListener('pointerout', event => {
      if (event.target.closest('[data-preview]')) $('#pmImagePreview')?.classList.add('hidden');
    });
  }

  function metric(label, value, tip, tone = '') {
    return `<span class="pm-metric${tone ? ` pm-tone-${tone}` : ''}"${tip ? ` data-tip="${esc(tip)}"` : ''}><span>${esc(label)}</span><b>${esc(value)}</b></span>`;
  }

  function badge(text, tone = 'neutral') {
    return `<span class="pm-badge pm-badge--${tone}">${esc(text)}</span>`;
  }

  function severityBadge(severity) {
    return badge(severity, severity === 'P0' ? 'danger' : severity === 'P1' ? 'warning' : 'notice');
  }

  function renderSummary(data) {
    const summary = data.summary || {};
    const previous = data.previousRiskSummary || {};
    $('#productsSummary').classList.remove('hidden');
    $('#productsRiskSummary').classList.remove('hidden');
    const cards = [
      { key: '', label: '缺货率', value: pct(summary.skuCount ? summary.outOfStockSkuCount / summary.skuCount : 0), note: `${num(summary.outOfStockSkuCount)} 缺货 SKU / ${num(summary.skuCount)} SKU`, tip: '缺货 SKU 占全部 SKU 比例；点击卡片清除快捷筛选', tone: summary.outOfStockSkuCount > 0 ? 'danger' : '', filter: 'all' },
      { key: 'normal', label: '在售商品', value: num(summary.normalItemCount), note: '状态为在售的商品', tip: '商品状态为在售；点击卡片筛选在售商品', tone: '', filter: 'normal' },
      { key: 'sku', label: 'SKU 数', value: num(summary.skuCount), note: '规格展开后的 SKU 总数', tip: '按规格展开后的 SKU 总数；点击卡片清除快捷筛选', tone: '', filter: 'all' },
      { key: 'stock', label: '库存合计', value: num(summary.stockTotal), note: '所有 SKU 库存相加', tip: '所有 SKU 库存相加；未上报时不补 0', tone: '', filter: '' },
      { key: 'oos', label: '缺货 SKU', value: num(summary.outOfStockSkuCount), note: '库存 = 0 的 SKU', tip: '库存 = 0 的 SKU；点击卡片筛选缺货 SKU', tone: 'danger', filter: 'out_of_stock' },
      { key: 'apps', label: '已接应用', value: `${num(summary.authorizedShopCount)} / ${num(summary.shopCount)}`, note: '已授权店铺 / 全部店铺', tip: '已连接 Product Management 的店铺数 / 全部店铺数', tone: '', filter: '' },
    ];
    $('#productsSummary').innerHTML = cards.map(card => `<button type="button" class="pm-kpi${card.tone ? ` pm-kpi--${card.tone}` : ''}${card.filter ? '' : ' pm-kpi--static'}"${card.filter ? ` data-card-filter="${card.filter}"` : ''} data-tip="${esc(card.tip)}"><span>${esc(card.label)}</span><strong>${esc(card.value)}</strong><small>${esc(card.note)}</small></button>`).join('');
    const counts = {
      out_of_stock: summary.outOfStockSkuCount || 0,
      stagnant: data.riskSummary?.stagnant || 0,
      advertised: summary.advertisedSkuCount || 0,
      low_rating: summary.lowRatingSkuCount || 0,
      negative_margin: data.riskSummary?.margin || 0,
    };
    $$('[data-count]').forEach(node => { node.textContent = num(counts[node.dataset.count] || 0); });
    const risk = data.riskSummary || {};
    const riskCards = [
      { label: '异常商品总数', value: risk.total || 0, prev: previous.total || 0, tone: 'danger', filter: '', tip: '当前筛选下至少命中一条风险规则的商品数（去重）' },
      { label: '库存断货', value: risk.outOfStock || 0, prev: previous.outOfStock || 0, tone: 'danger', filter: 'OUT_OF_STOCK', tip: 'SKU 库存 = 0' },
      { label: '滞销', value: risk.stagnant || 0, prev: previous.stagnant || 0, tone: 'warning', filter: 'STAGNANT', tip: `库存 > 0 且近 ${state.thresholds.stagnantDays} 天销量 = 0` },
      { label: '价差异常', value: risk.priceOutlier || 0, prev: previous.priceOutlier || 0, tone: 'danger', filter: 'PRICE_OUTLIER', tip: `同商品规格最高价 / 最低价 ≥ ${state.thresholds.priceRatio} 倍` },
      { label: '毛利异常', value: risk.margin || 0, prev: previous.margin || 0, tone: 'danger', filter: 'NEGATIVE_MARGIN', tip: '已配置成本的 SKU 售价低于成本' },
    ];
    $('#productsRiskSummary').innerHTML = riskCards.map(card => {
      const change = delta(card.value, card.prev);
      return `<button type="button" class="pm-kpi pm-kpi--${card.tone}" data-risk-filter="${card.filter}" data-tip="${esc(card.tip)}"><span>${esc(card.label)}</span><strong>${esc(num(card.value))}</strong><small class="pm-delta--${change.tone}">环比 ${esc(change.text)}</small></button>`;
    }).join('');
  }

  function riskMap() {
    const map = new Map();
    for (const risk of (state.data?.risks || [])) {
      const key = skuKey(risk);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(risk);
    }
    return map;
  }

  function rowClass(row, risks) {
    if (!risks || !risks.length) return '';
    if (risks.some(risk => risk.severity === 'P0')) return 'pm-row-danger';
    if (risks.some(risk => risk.severity === 'P1')) return 'pm-row-warning';
    return 'pm-row-notice';
  }

  function discountCell(row, shop, kind) {
    const discounts = Array.isArray(row.discounts) ? row.discounts : [];
    const currency = row.currency || shop.currency || '';
    const ongoing = discounts.filter(discount => discount.status === 'ongoing');
    const history = discounts.filter(discount => discount.status !== 'ongoing');
    const entries = ongoing.map(discount => {
      const name = discount.discountName || `#${discount.discountId || '—'}`;
      const start = campaignDateTime(discount.startTime, shop.timezone);
      const end = campaignDateTime(discount.endTime, shop.timezone);
      const compactStart = start.slice(5); // 省略年份 → MM-DD HH:mm
      const compactEnd = end.slice(5);
      const tip = `${name} · #${discount.discountId || '—'} · 进行中 · ${start} ~ ${end}`;
      if (kind === 'price') {
        return `<div class="pm-discount-entry" data-tip="${esc(tip)}"><b>${esc(money(discount.promotionPrice, currency))}</b><small>${esc(name)}</small></div>`;
      }
      return `<div class="pm-discount-entry pm-discount-entry--period" data-tip="${esc(tip)}"><span>${esc(compactStart)}</span><span class="pm-period-end">~ ${esc(compactEnd)}</span>${badge('进行中', 'success')}</div>`;
    }).join('');
    const expiredCount = history.filter(discount => discount.status === 'expired').length;
    const upcomingCount = history.length - expiredCount;
    const counts = [upcomingCount ? `${upcomingCount} 个未开始` : '', expiredCount ? `${expiredCount} 个已结束` : ''].filter(Boolean).join(' · ');
    const scope = discounts[0]?._discountScope || '';
    const historyButton = history.length ? `<button type="button" class="pm-discount-history" data-discount-history="${esc(scope)}" data-tip="查看历史活动">${history.length} 个历史${counts ? `<i>${esc(counts)}</i>` : ''}</button>` : '';
    // 「N 个历史」胶囊只挂在活动起止时间列（促销价后一列），促销价列只保留价格主内容，行高更稳定
    const list = `<div class="pm-discount-list">${entries || '<span class="pm-muted">—</span>'}</div>`;
    // 时间列：时间在左、历史胶囊在右横向并排，压缩行高
    return kind === 'period' ? `<div class="pm-discount-row">${list}${historyButton}</div>` : list;
  }

  async function openShopDetail(shopId, type) {
    try { await ensureAllRisks(); }
    catch (error) { toast(`风险明细加载失败：${error.message}`, 'error'); return; }
    const shop = (state.data?.shops || []).find(s => Number(s.shopId) === Number(shopId));
    const shopLabel = shop ? (shop.displayName || shopId) : shopId;
    const typeLabel = type === 'out_of_stock' ? '缺货' : type === 'stagnant' ? '滞销' : type === 'high' ? 'P0 风险' : '明细';
    const allRisks = state.data?.risks || [];
    state.shopDetailRows = allRisks.filter(risk => Number(risk.shopId) === Number(shopId) && (
      type === 'out_of_stock' ? risk.code === 'OUT_OF_STOCK'
      : type === 'stagnant' ? risk.code === 'STAGNANT'
      : type === 'high' ? risk.severity === 'P0'
      : true
    ));
    state.shopDetailPage = 1;
    $('#productsShopDetailTitle').textContent = `${shopLabel} · ${typeLabel}`;
    renderShopDetail();
    $('#productsShopDetailModal').classList.remove('hidden');
  }

  function renderShopDetail() {
    const rows = state.shopDetailRows || [];
    const pages = Math.max(1, Math.ceil(rows.length / state.shopDetailPageSize));
    state.shopDetailPage = Math.min(state.shopDetailPage, pages);
    const start = (state.shopDetailPage - 1) * state.shopDetailPageSize;
    const pageRows = rows.slice(start, start + state.shopDetailPageSize);
    $('#productsShopDetailSub').textContent = `共 ${rows.length} 条明细；点击商品名可打开商品详情。`;
    $('#productsShopDetailBody').innerHTML = pageRows.map(risk => {
      const sku = risk.modelSku || risk.modelId || '默认';
      const img = Array.isArray(risk.imageUrls) && risk.imageUrls[0] ? risk.imageUrls[0] : '';
      const thumb = img
        ? `<span class="pm-image-cell"><img src="${esc(img)}" alt="" loading="lazy"></span>`
        : '<span class="pm-image-cell"><span class="pm-image-empty">无图</span></span>';
      return `<tr><td>${severityBadge(risk.severity)}</td><td class="pm-product-cell"><span class="pm-product-line">${thumb}<span class="pm-product-cell-text"><button type="button" class="pm-product-link" data-product-detail="${risk.shopId}:${risk.itemId}">${esc(risk.itemName || risk.itemId)}</button><small>SKU ${esc(sku)}</small></span></span></td><td><b>${esc(risk.riskLabel)}</b><small>${esc(risk.code)}</small></td><td>${esc(risk.fact || '—')}</td><td class="pm-muted">${esc(risk.action || '—')}</td></tr>`;
    }).join('') || '<tr><td class="empty" colspan="5">该分类下暂无明细。</td></tr>';
    $('#productsShopDetailPageInfo').textContent = rows.length ? `第 ${state.shopDetailPage} / ${pages} 页 · 共 ${num(rows.length)} 条` : '—';
    $('#productsShopDetailPrev').disabled = state.shopDetailPage <= 1;
    $('#productsShopDetailNext').disabled = state.shopDetailPage >= pages;
  }

  function openDiscountHistory(scope) {
    const history = state.discountHistories.get(scope);
    if (!history) return;
    $('#productsDiscountHistoryTitle').textContent = `全部活动 · ${history.label}`;
    $('#productsDiscountHistorySub').textContent = `共 ${history.rows.length} 条活动记录；列表默认仅展示进行中活动，其余活动在此查看。`;
    $('#productsDiscountHistoryBody').innerHTML = history.rows.map(discount => {
      const status = campaignStatus[discount.status] || discount.status || '—';
      const tone = discount.status === 'ongoing' ? 'success' : discount.status === 'expired' ? 'neutral' : 'warning';
      return `<tr><td><b>${esc(discount.discountName || `#${discount.discountId || '—'}`)}</b><small>#${esc(discount.discountId || '—')}</small></td><td>${badge(status, tone)}</td><td class="pm-num">${esc(money(discount.promotionPrice, history.currency))}</td><td>${esc(campaignDateTime(discount.startTime, history.timezone))} ~ ${esc(campaignDateTime(discount.endTime, history.timezone))}</td><td>${esc(discount.skuLabel || '全部规格')}</td></tr>`;
    }).join('');
    $('#productsDiscountHistoryModal').classList.remove('hidden');
  }

  function groupItemRows(rows) {
    const groups = new Map();
    for (const row of rows || []) {
      const key = itemKey(row);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return Array.from(groups.entries()).map(([key, rows]) => ({ key, rows }));
  }

  function itemDiscounts(rows) {
    const seen = new Set();
    return rows.flatMap(row => Array.isArray(row.discounts) ? row.discounts : []).filter(discount => {
      const key = [discount.discountId, discount.promotionPrice, discount.startTime, discount.endTime, discount.status].join(':');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function originalPrice(row) {
    return row.originalPrice ?? row.currentPrice;
  }

  function priceRange(rows, currency) {
    const prices = rows.map(originalPrice).filter(value => value !== null && value !== undefined && value !== '');
    if (!prices.length) return '—';
    const min = Math.min(...prices.map(Number));
    const max = Math.max(...prices.map(Number));
    return min === max ? money(min, currency) : `${money(min, currency)} ~ ${money(max, currency)}`;
  }

  function stockSummary(rows) {
    if (rows.some(row => row.stock === null || row.stock === undefined)) return { total: null, outOfStock: rows.filter(row => row.stock === 0).length };
    return { total: rows.reduce((sum, row) => sum + Number(row.stock || 0), 0), outOfStock: rows.filter(row => row.stock === 0).length };
  }

  function syncGroupCheckbox(key) {
    const rows = (state.data?.rows || []).filter(row => itemKey(row) === key);
    const input = document.querySelector(`[data-select-item="${CSS.escape(key)}"]`);
    if (!input || !rows.length) return;
    const selected = rows.filter(row => state.selected.has(skuKey(row))).length;
    input.checked = selected === rows.length;
    input.indeterminate = selected > 0 && selected < rows.length;
  }

  // 为动态列补充稳定 class，供粘性列与统一行高样式使用；保留单元格已有 class。
  function renderColumnCells(cells, cols) {
    return cols.map(column => String(cells[column] || '<td></td>').replace(
      /^<td(?: class="([^"]*)")?/,
      (_match, className = '') => `<td class="pm-col-${column}${className ? ` ${className}` : ''}"`,
    )).join('');
  }

  function renderGroupedItems(data) {
    const head = $('#productsHead');
    const body = $('#productsBody');
    const cols = state.columns;
    const labels = { image: '', country: '国家', shop: '店铺', product: '商品', sku: 'SKU / 规格', category: '类目', price: '原价', promotionPrice: '促销价', discountPeriod: '活动起止时间', stock: '库存', sales: '经营指标', ads: '广告指标', rating: '评价', updated: '更新时间', actions: '' };
    const sortable = { price: 'price', stock: 'stock', sales: 'sales', rating: 'rating', updated: 'synced' };
    head.innerHTML = `<tr><th class="pm-check-cell"><input type="checkbox" id="productsHeadCheck" aria-label="选择本页全部 SKU" /></th>${cols.map(key => {
      const sort = sortable[key];
      const active = state.sortBy === sort;
      return `<th class="pm-col-${key}${sort ? ' pm-sortable' : ''}"${sort ? ` data-sort="${sort}" tabindex="0"` : ''}>${esc(labels[key] || COLUMN_LABELS[key] || key)}${sort ? `<span class="pm-sort${active ? ' is-active' : ''}">${active ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕'}</span>` : ''}</th>`;
    }).join('')}</tr>`;
    const risksBySku = riskMap();
    const shopMap = new Map((data.shops || []).map(shop => [Number(shop.shopId), shop]));
    state.discountHistories.clear();
    const groups = groupItemRows(data.rows);
    body.innerHTML = groups.map(({ key, rows }) => {
      const first = rows[0];
      const shop = shopMap.get(Number(first.shopId)) || {};
      const currency = first.currency || shop.currency || '';
      const image = Array.isArray(first.imageUrls) && first.imageUrls[0] ? first.imageUrls[0] : '';
      const rating = first.ratings || {};
      const ads = first.ads || {};
      const perf = first.performance || {};
      const risks = rows.flatMap(row => risksBySku.get(skuKey(row)) || []);
      const discounts = itemDiscounts(rows).map(discount => ({ ...discount, _discountScope: `item:${key}`, _discountLabel: first.itemName || key }));
      state.discountHistories.set(`item:${key}`, { label: `${first.itemName || key} · 商品链接`, rows: discounts, currency, timezone: shop.timezone });
      const stock = stockSummary(rows);
      const expanded = state.expandedItems.has(key);
      const selectedCount = rows.filter(row => state.selected.has(skuKey(row))).length;
      const lowRoas = Number(ads.expense) > 0 && Number(ads.roas) > 0 && Number(ads.roas) < state.thresholds.lowRoas;
      const lowRating = Number(rating.ratingStar) > 0 && Number(rating.ratingStar) < state.thresholds.lowRating;
      const variantNames = rows.map(row => row.modelName || row.modelSku).filter(Boolean).slice(0, 2).join(' / ');
      const parentCells = {
        image: `<td class="pm-image-cell">${image ? `<img src="${esc(image)}" alt="" data-preview="${esc(image)}">` : '<span class="pm-image-empty">无图</span>'}</td>`,
        country: `<td class="pm-col-country">${esc(shop.countryName || shop.countryCode || '—')}</td>`,
        shop: `<td class="pm-col-shop"><b>${esc(shop.displayName || first.shopId)}</b></td>`,
        product: `<td class="pm-product-cell"><button type="button" class="pm-product-link" data-product-detail="${first.shopId}:${first.itemId}">${esc(first.itemName || `商品 ${first.itemId}`)}</button></td>`,
        sku: `<td><div class="pm-sku-cell"><div class="pm-sku-info"><span class="pm-sku-code">${rows.length} 个规格</span><small>${esc(variantNames || '默认规格')}${rows.length > 2 ? ' …' : ''}</small></div><button type="button" class="pm-item-toggle" data-product-detail="${first.shopId}:${first.itemId}" data-tip="点击弹窗查看该商品 SKU 明细"><span>展开</span><b>${rows.length} 个 SKU</b></button></div></td>`,
        category: `<td><span>${esc(first.categoryName || '—')}</span><small>${badge(first.itemStatus === 'NORMAL' ? '在售' : (first.itemStatus || '未知'), first.itemStatus === 'NORMAL' ? 'success' : 'neutral')}</small></td>`,
        price: `<td class="pm-num"><b>${esc(priceRange(rows, currency))}</b><small class="pm-muted">${rows.length} 个规格原价</small></td>`,
        promotionPrice: `<td class="pm-num pm-promotion-price">${discountCell({ ...first, discounts }, shop, 'price')}</td>`,
        discountPeriod: `<td class="pm-discount-period">${discountCell({ ...first, discounts }, shop, 'period')}</td>`,
        stock: `<td class="pm-num">${metric('库存合计', num(stock.total), '同一商品链接下全部 SKU 的库存合计', stock.outOfStock ? 'danger' : '')}${stock.outOfStock ? `<small class="pm-text-danger">${stock.outOfStock} 个缺货 SKU</small>` : ''}</td>`,
        sales: `<td>${metric('销量', num(perf.orderUnits), `所选周期 ${day(perf.orderWindowStart)} ~ ${day(perf.orderWindowEnd)}，官方订单全渠道口径，不含取消/未付款`)}${metric('销售额', money(perf.orderSales, currency), '所选周期官方订单明细销售额')}${metric('浏览', num(perf.officialViews ?? perf.pageViews), '优先官方累计浏览量；卖家中心导入数据为周期口径')}</td>`,
        ads: `<td>${metric('花费', money(ads.expense, currency), '所选周期商品级广告花费')}${metric('GMV', money(ads.broadGmv, currency), '广告宽口径 GMV（直接 + 间接）')}${metric('ROAS', fixed(ads.roas), `ROAS = 广告 GMV / 花费；P1 阈值 < ${state.thresholds.lowRoas}`, lowRoas ? 'danger' : '')}</td>`,
        rating: `<td>${metric('评分', rating.ratingStar ? fixed(rating.ratingStar) : '—', `官方商品评分；P1 阈值 < ${state.thresholds.lowRating}`, lowRating ? 'warning' : '')}${metric('评价', num(rating.ratingCount), '官方评价总数')}</td>`,
        updated: `<td class="pm-updated">${esc(day(first.syncedAt))}${risks.some(risk => risk.code === 'STALE') ? `<small class="pm-text-warning" data-tip="P2：同步时间早于 ${state.thresholds.staleDays} 天">同步陈旧</small>` : ''}</td>`,
        actions: `<td class="pm-actions"><button type="button" class="pm-link" data-product-detail="${first.shopId}:${first.itemId}">详情</button><button type="button" class="pm-link" data-cost-item="${first.shopId}:${first.itemId}" data-tip="维护该商品链接下全部 SKU 的成本">成本</button></td>`,
      };
      const parent = `<tr class="pm-item-row ${rowClass(first, risks)}" data-item-row="${esc(key)}"><td class="pm-check-cell"><input type="checkbox" data-select-item="${esc(key)}" aria-label="选择该商品全部 SKU" ${selectedCount === rows.length ? 'checked' : ''}></td>${renderColumnCells(parentCells, cols)}</tr>`;
      const children = expanded ? rows.map(row => {
        const rowRisks = risksBySku.get(skuKey(row)) || [];
        const scope = `sku:${skuKey(row)}`;
        const skuDiscounts = (Array.isArray(row.discounts) ? row.discounts : []).map(discount => ({ ...discount, _discountScope: scope, _discountLabel: row.modelName || row.modelSku || skuKey(row) }));
        state.discountHistories.set(scope, { label: `${first.itemName || key} · ${row.modelName || row.modelSku || skuKey(row)}`, rows: skuDiscounts, currency, timezone: shop.timezone });
        const cells = {
          image: '<td class="pm-image-cell"></td>',
          country: '<td class="pm-col-country"></td>',
          shop: '<td class="pm-col-shop"></td>',
          product: '<td class="pm-product-cell"><span class="pm-muted">规格明细</span></td>',
          sku: `<td><span class="pm-sku-code">${esc(row.modelSku || row.itemSku || '—')}</span><small>${esc(row.modelName || '默认规格')}</small></td>`,
          category: '<td></td>',
          price: `<td class="pm-num"><b>${esc(money(originalPrice(row), currency))}</b>${row.costPrice !== null && row.costPrice !== undefined ? `<small data-tip="SKU 成本，更新于 ${esc(dateTime(row.costUpdatedAt))}">成本 ${esc(money(row.costPrice, currency))}</small>` : '<small class="pm-muted">成本未配置</small>'}</td>`,
          promotionPrice: `<td class="pm-num pm-promotion-price">${discountCell({ ...row, discounts: skuDiscounts }, shop, 'price')}</td>`,
          discountPeriod: `<td class="pm-discount-period">${discountCell({ ...row, discounts: skuDiscounts }, shop, 'period')}</td>`,
          stock: `<td class="pm-num">${metric('库存', num(row.stock), row.stock === 0 ? 'P0：库存 = 0，需补货或下架' : '平台上报的 SKU 库存', row.stock === 0 ? 'danger' : '')}${row.grossMargin !== null ? `<small class="${row.grossMargin < 0 ? 'pm-text-danger' : 'pm-muted'}" data-tip="毛利率 =（售价 - 成本）/ 售价">毛利 ${esc(pct(row.grossMargin))}</small>` : ''}</td>`,
          sales: '<td></td>', ads: '<td></td>', rating: '<td></td>', updated: '<td></td>',
          actions: `<td class="pm-actions"><button type="button" class="pm-link" data-cost-key="${esc(skuKey(row))}">成本</button></td>`,
        };
        return `<tr class="pm-sku-child ${rowClass(row, rowRisks)}" data-sku-row="${esc(skuKey(row))}"><td class="pm-check-cell"><input type="checkbox" data-select-sku="${esc(skuKey(row))}" ${state.selected.has(skuKey(row)) ? 'checked' : ''}></td>${renderColumnCells(cells, cols)}</tr>`;
      }).join('') : '';
      return parent + children;
    }).join('') || '<tr><td class="empty" colspan="99">当前筛选下没有商品。</td></tr>';
    $('#productsMeta').textContent = `${num(data.total)} 个商品 · 本页 ${num(data.pageSkuCount ?? (data.rows || []).length)} 个 SKU · 第 ${data.page} / ${Math.max(1, Math.ceil(data.total / data.pageSize))} 页`;
    $('#productsPageInfo').textContent = `第 ${data.page} / ${Math.max(1, Math.ceil(data.total / data.pageSize))} 页 · 共 ${num(data.total)} 个商品`;
    $('#productsPrevBtn').disabled = state.page <= 1;
    $('#productsNextBtn').disabled = state.page >= Math.ceil(data.total / state.pageSize);
    $('#productsPageSize').value = String(state.pageSize);
    $('#productsCheckAll').checked = (data.rows || []).length > 0 && (data.rows || []).every(row => state.selected.has(skuKey(row)));
    groups.forEach(group => syncGroupCheckbox(group.key));
    updateSelectedCount();
  }

  function renderShops(data) {
    const rows = data.shops || [];
    $('#productsShopMeta').textContent = `${rows.length} 家店铺`;
    $('#productsShopHead').innerHTML = '<tr><th>国家</th><th>店铺</th><th class="pm-num">商品</th><th class="pm-num">在售</th><th class="pm-num">SKU</th><th class="pm-num">库存</th><th class="pm-num">缺货</th><th>广告汇总（所选周期）</th><th>风险摘要</th><th>同步状态</th></tr>';
    $('#productsShopBody').innerHTML = rows.map(shop => {
      const summary = shop.summary || {};
      const ads = summary.ads || {};
      const sync = shop.syncStatus === 'auth_invalid' ? badge('授权失效', 'danger') : shop.syncStatus === 'delayed' ? badge('同步延迟', 'warning') : badge('正常', 'success');
      const oosCount = Number(summary.outOfStockSkuCount) || 0;
      const oosCell = oosCount > 0
        ? `<button type="button" class="pm-shop-oos pm-text-danger" data-shop-detail="${shop.shopId}:out_of_stock" data-tip="点击弹窗查看该店铺缺货 SKU 明细">${num(oosCount)}</button>`
        : `<span class="pm-muted">0</span>`;
      const riskCell = `<div class="pm-tag-group">${Number(shop.risks.outOfStock) ? `<button type="button" class="pm-badge pm-badge--danger pm-badge--link" data-shop-detail="${shop.shopId}:out_of_stock" data-tip="点击弹窗查看缺货 SKU">缺货 ${shop.risks.outOfStock}</button>` : ''}${Number(shop.risks.stagnant) ? `<button type="button" class="pm-badge pm-badge--warning pm-badge--link" data-shop-detail="${shop.shopId}:stagnant" data-tip="点击弹窗查看滞销商品">滞销 ${shop.risks.stagnant}</button>` : ''}${Number(shop.risks.high) ? `<button type="button" class="pm-badge pm-badge--danger pm-badge--link" data-shop-detail="${shop.shopId}:high" data-tip="点击弹窗查看 P0 风险">P0 ${shop.risks.high}</button>` : ''}${!Number(shop.risks.total) ? badge('无明显风险', 'success') : ''}</div>`;
      const syncCell = `<span class="pm-sync">${sync}<i>${esc(day(summary.lastSyncedAt))}</i></span>`;
      return `<tr class="pm-shop-row" data-shop-drill="${shop.shopId}" tabindex="0"><td>${esc(shop.countryName || shop.countryCode || '—')}</td><td><b>${esc(shop.displayName || shop.shopId)}</b></td><td class="pm-num">${num(summary.itemCount)}</td><td class="pm-num">${num(summary.normalItemCount)}</td><td class="pm-num">${num(summary.skuCount)}</td><td class="pm-num">${num(summary.stockTotal)}</td><td class="pm-num">${oosCell}</td><td>${metric('花费', money(ads.expense, shop.currency), '所选周期店铺商品广告汇总')}${metric('GMV', money(ads.broadGmv, shop.currency), '广告宽口径 GMV')}${metric('ROAS', fixed(ads.broadRoas), '广告 GMV / 花费')}</td><td>${riskCell}</td><td>${syncCell}</td></tr>`;
    }).join('') || '<tr><td class="empty" colspan="10">当前筛选下没有店铺。</td></tr>';
  }

  function renderRisks(data) {
    const allRows = (data.risks || []).filter(row => !state.riskTypeFilter || row.code === state.riskTypeFilter || (state.riskTypeFilter === 'NEGATIVE_MARGIN' && row.code === 'DISCOUNT_NEGATIVE_MARGIN'));
    const pages = Math.max(1, Math.ceil(allRows.length / state.riskPageSize));
    state.riskPage = Math.min(state.riskPage, pages);
    const rows = allRows.slice((state.riskPage - 1) * state.riskPageSize, state.riskPage * state.riskPageSize);
    $('#productsRiskHead').innerHTML = '<tr><th>等级</th><th>商品</th><th>风险类型</th><th>事实</th><th>建议动作</th><th>操作</th></tr>';
    $('#productsRiskBody').innerHTML = rows.map(row => {
      const followed = state.followed.has(riskKey(row));
      return `<tr class="pm-risk-row pm-risk-row--${row.severity.toLowerCase()}"><td>${severityBadge(row.severity)}</td><td><button type="button" class="pm-product-link" data-product-detail="${row.shopId}:${row.itemId}">${esc(row.itemName || row.itemId)}</button><small>SKU ${esc(row.modelSku || row.modelId || '默认')} · 店铺 ${row.shopId}</small></td><td><b>${esc(row.riskLabel)}</b><small>${esc(row.code)}</small></td><td data-tip="${esc(row.fact)}">${esc(row.fact)}</td><td class="pm-muted">${esc(row.action)}</td><td class="pm-actions"><button type="button" class="pm-link" data-follow-risk="${esc(riskKey(row))}">${followed ? '已标记' : '标记跟进'}</button><button type="button" class="pm-link" data-jump-product="${row.shopId}:${row.itemId}">跳转商品</button><button type="button" class="pm-link" data-export-risk="${esc(riskKey(row))}">导出台账</button></td></tr>`;
    }).join('') || '<tr><td class="empty" colspan="6">当前筛选下没有命中风险规则。</td></tr>';
    $('#productsRiskPageInfo').textContent = `第 ${state.riskPage} / ${pages} 页 · 共 ${num(allRows.length)} 条风险`;
    $('#productsRiskPrev').disabled = state.riskPage <= 1;
    $('#productsRiskNext').disabled = state.riskPage >= pages;
  }

  function renderDiscounts(data) {
    const rows = data.rows || [];
    const shopMap = new Map((data.shops || []).map(shop => [Number(shop.shopId), shop]));
    $('#productsDiscountHead').innerHTML = '<tr><th>图片</th><th>国家 / 店铺</th><th>商品 / 活动</th><th>类型</th><th>折扣</th><th>活动毛利</th><th>折扣期销量</th><th>ROAS</th><th>操作</th></tr>';
    $('#productsDiscountBody').innerHTML = rows.map(row => {
      const shop = shopMap.get(Number(row.shopId)) || {};
      const currency = shop.currency || '';
      const discounts = Array.isArray(row.discounts) ? row.discounts : [];
      const first = discounts[0] || {};
      const negative = discounts.some(item => item.negativeMargin);
      const image = Array.isArray(row.imageUrls) && row.imageUrls[0] ? row.imageUrls[0] : '';
      const domain = ({ ID: 'co.id', MY: 'com.my', SG: 'sg', TH: 'co.th', VN: 'vn', PH: 'ph' })[shop.countryCode] || 'com';
      const sourceType = String(first.sourceType || 'ERP').toUpperCase();
      const sourceLabel = sourceType === 'ERP' ? 'ERP 折扣' : sourceType === 'SHOPEE' || sourceType === 'SHOPEE_API' ? '平台原生折扣' : `${sourceType} 折扣`;
      return `<tr class="${negative ? 'pm-row-danger' : ''}"><td class="pm-image-cell">${image ? `<img src="${esc(image)}" alt="" loading="lazy" data-preview="${esc(image)}">` : '<span class="pm-image-empty">无图</span>'}</td><td><b>${esc(shop.displayName || row.shopId)}</b><small>${esc(shop.countryName || shop.countryCode || '—')}</small></td><td><button type="button" class="pm-product-link" data-product-detail="${row.shopId}:${row.itemId}">${esc(row.itemName || row.itemId)}</button><small>${esc(first.discountName || '折扣活动')}${discounts.length > 1 ? ` · 另 ${discounts.length - 1} 条` : ''}</small></td><td>${badge(sourceLabel, sourceType === 'ERP' ? 'info' : 'neutral')}<small>${esc(day(first.startTime ? new Date(Number(first.startTime) * 1000).toISOString() : ''))} ~ ${esc(day(first.endTime ? new Date(Number(first.endTime) * 1000).toISOString() : ''))}</small></td><td class="pm-num pm-discount-rate"><b>${esc(pct(first.discountRate))}</b><small><s>${esc(money(first.originalPrice, currency))}</s> → ${esc(money(first.promotionPrice, currency))}</small></td><td class="pm-num pm-discount-margin">${first.grossMargin === null || first.grossMargin === undefined ? '<span class="pm-muted pm-no-cost">—</span><small class="pm-muted">未配置成本</small>' : `<b class="${first.grossMargin < 0 ? 'pm-text-danger' : ''}">${esc(pct(first.grossMargin))}</b>`}${first.grossMargin !== null && first.grossMargin !== undefined && first.costPrice !== null && first.costPrice !== undefined ? `<small>成本 ${esc(money(first.costPrice, currency))}</small>` : ''}</td><td class="pm-num">${metric('件数', num(first.periodUnits), '活动期与全局日期求交后的订单件数')}${metric('销售额', money(first.periodSales, currency), '活动期订单销售额')}</td><td class="pm-num">${metric('ROAS', first.roas === null || first.roas === undefined || Number(first.roas) === 0 ? '—' : fixed(first.roas), '活动期广告 GMV / 花费', Number(first.roas) < state.thresholds.lowRoas && Number(first.roas) > 0 ? 'danger' : '')}${metric('花费', first.adExpense === null || first.adExpense === undefined || Number(first.adExpense) === 0 ? '—' : money(first.adExpense, currency), '活动期广告花费')}</td><td class="pm-actions"><button type="button" class="pm-link" data-cost-item="${row.shopId}:${row.itemId}">维护成本</button><a class="pm-link" href="https://seller.shopee.${domain}/portal/promotion/list" target="_blank" rel="noopener">平台后台</a></td></tr>`;
    }).join('') || '<tr><td class="empty" colspan="9">当前筛选下没有折扣活动。</td></tr>';
    $('#productsDiscountPageInfo').textContent = `第 ${data.page || state.discountPage} / ${Math.max(1, Math.ceil((data.total || 0) / (data.limit || state.discountPageSize)))} 页 · 共 ${num(data.total || 0)} 条`;
  }

  function render(data) {
    state.data = data;
    state.risksLoaded = data.riskScope === 'all';
    state.total = Number(data.total || 0);
    renderSummary(data);
    renderGroupedItems(data);
    renderShops(data);
    renderRisks(data);
    const notice = $('#productsNotice');
    const missing = Number(data.summary?.shopCount || 0) - Number(data.summary?.authorizedShopCount || 0);
    if (missing > 0) {
      notice.textContent = `${missing} 家店铺尚未连接 Product Management 应用；已有商品仍展示，但完整性与同步状态以平台授权为准。`;
      notice.classList.remove('hidden');
    } else notice.classList.add('hidden');
    const latest = (data.shops || []).map(shop => shop.summary?.lastSyncedAt).filter(Boolean).sort().at(-1);
    $('#productsSyncNote').textContent = latest ? `最近同步 ${dateTime(latest)}` : '';
    renderColumnMenu();
    renderViewOptions();
  }

  async function load() {
    state.riskPage = 1;
    state.riskTypeFilter = '';
    state.risksLoaded = false;
    const seq = ++state.requestSeq;
    $('#productsBody').setAttribute('aria-busy', 'true');
    try {
      const data = await api(`/api/shopee-analytics/product-management/workspace?${filters(state.tab === 'risks').toString()}`);
      if (seq !== state.requestSeq) return;
      render(data);
      if (state.tab === 'discounts' && state.discounts) loadDiscounts().catch(() => {});
    } catch (error) {
      if (seq === state.requestSeq) toast(`商品加载失败：${error.message}`, 'error');
      throw error;
    } finally {
      if (seq === state.requestSeq) $('#productsBody').removeAttribute('aria-busy');
    }
  }

  async function ensureAllRisks() {
    if (state.risksLoaded) return;
    if (state.riskRequest) return state.riskRequest;
    state.riskRequest = (async () => {
      const data = await api(`/api/shopee-analytics/product-management/workspace?${filters(true).toString()}`);
      if (!state.data) return;
      state.data = {
        ...state.data,
        risks: data.risks || [],
        riskScope: data.riskScope,
        riskSummary: data.riskSummary || state.data.riskSummary,
        previousRiskSummary: data.previousRiskSummary || state.data.previousRiskSummary,
      };
      state.risksLoaded = data.riskScope === 'all';
    })();
    try { await state.riskRequest; }
    finally { state.riskRequest = null; }
  }

  async function loadDiscounts() {
    const params = globalFilters();
    const status = $('#productsStatusFilter');
    const category = $('#productsCategoryFilter');
    const search = $('#productsSearch');
    if (status && status.value) params.set('status', status.value);
    if (category && category.value) params.set('category_id', category.value);
    if (search && search.value.trim()) params.set('q', search.value.trim());
    const negative = state.discountState === 'negative_margin';
    const expiring = state.discountState === 'expiring';
    params.set('discount_state', negative || expiring ? 'all' : state.discountState);
    params.set('limit', negative || expiring ? '5000' : String(state.discountPageSize));
    params.set('offset', negative || expiring ? '0' : String((state.discountPage - 1) * state.discountPageSize));
    const data = await api(`/api/shopee-analytics/product-management/discounts?${params.toString()}`);
    if (negative || expiring) {
      const now = Date.now();
      const horizon = now + 7 * 86400000;
      const filtered = (data.rows || []).map(row => ({
        ...row,
        discounts: (row.discounts || []).filter(item => negative
          ? item.negativeMargin
          : Number(item.endTime) * 1000 >= now && Number(item.endTime) * 1000 <= horizon && item.status !== 'expired'),
      })).filter(row => row.discounts.length);
      const start = (state.discountPage - 1) * state.discountPageSize;
      state.discounts = { ...data, rows: filtered.slice(start, start + state.discountPageSize), total: filtered.length, page: state.discountPage, limit: state.discountPageSize };
    } else state.discounts = data;
    state.discountTotal = Number(state.discounts.total || 0);
    renderDiscounts(state.discounts);
    const totalPages = Math.max(1, Math.ceil(state.discountTotal / state.discountPageSize));
    $('#productsDiscountPrev').disabled = state.discountPage <= 1;
    $('#productsDiscountNext').disabled = state.discountPage >= totalPages;
    $('#productsDiscountJump').max = totalPages;
    const jump = $('#productsDiscountJump'); if (jump) jump.placeholder = `1–${totalPages} 页`;
  }

  function renderColumnMenu() {
    const host = $('#productsColumnMenu');
    if (!host) return;
    host.innerHTML = DEFAULT_COLUMNS.map(key => `<label class="pm-check"><input type="checkbox" data-column="${key}" ${state.columns.includes(key) ? 'checked' : ''}> ${esc(COLUMN_LABELS[key])}</label>`).join('');
  }

  function renderViewOptions() {
    const select = $('#productsViewSelect');
    if (!select) return;
    select.innerHTML = '<option value="">个人视图</option>' + Object.keys(state.views).map(name => `<option value="${esc(name)}" ${state.viewName === name ? 'selected' : ''}>${esc(name)}</option>`).join('');
  }

  function applyView(name) {
    const view = state.views[name];
    if (!view) return;
    state.viewName = name;
    state.columns = Array.isArray(view.columns) ? view.columns.filter(key => DEFAULT_COLUMNS.includes(key)) : [...DEFAULT_COLUMNS];
    state.sortBy = view.sortBy || ''; state.sortDir = view.sortDir || '';
    state.quick = view.quick || '';
    syncQuickButtons();
    if (state.data) renderGroupedItems(state.data);
    renderColumnMenu(); renderViewOptions(); persist();
  }

  function syncQuickButtons() {
    $$('[data-products-quick]').forEach(button => button.classList.toggle('active', button.dataset.productsQuick === state.quick));
  }

  function updateSelectedCount() {
    $('#productsSelectedCount').textContent = `已选 ${state.selected.size} 项`;
  }

  function csvCell(value) {
    const text = String(value == null ? '' : value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  function downloadCsv(filename, header, rows) {
    const blob = new Blob(['\ufeff' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function exportSelected() {
    const rows = Array.from(state.selectedRows.values());
    if (!rows.length) return toast('请先选择至少一个 SKU', 'error');
    downloadCsv(`商品SKU-${new Date().toISOString().slice(0, 10)}.csv`, ['国家', '店铺', '商品', 'SKU', '规格', '原价', '促销价', '活动起止时间', '币种', '库存', '成本', '销量', '广告花费', 'ROAS', '评分'], rows.map(row => {
      const discounts = Array.isArray(row.discounts) ? row.discounts : [];
      const timezone = (state.data?.shops || []).find(shop => Number(shop.shopId) === Number(row.shopId))?.timezone;
      return [row.shopId, row.shopId, row.itemName, row.modelSku || row.itemSku, row.modelName, originalPrice(row),
        discounts.map(item => money(item.promotionPrice, row.currency)).join('；'),
        discounts.map(item => `${campaignDateTime(item.startTime, timezone)} ~ ${campaignDateTime(item.endTime, timezone)}`).join('；'),
        row.currency, row.stock, row.costPrice, row.performance?.orderUnits, row.ads?.expense, row.ads?.roas, row.ratings?.ratingStar];
    }));
    toast(`已导出 ${rows.length} 个 SKU`);
  }

  function exportRisk(key) {
    const row = (state.data?.risks || []).find(risk => riskKey(risk) === key);
    if (!row) return;
    downloadCsv(`风险台账-${row.code}-${new Date().toISOString().slice(0, 10)}.csv`, ['等级', '店铺', '商品', 'SKU', '风险类型', '事实', '建议动作'], [[row.severity, row.shopId, row.itemName, row.modelSku || row.modelId, row.riskLabel, row.fact, row.action]]);
  }

  function openCostTargets(targets) {
    state.costTargets = targets;
    $('#productsCostBody').innerHTML = targets.map((row, index) => `<label>SKU 成本 ${esc(row.modelSku || row.modelId || index + 1)}<input type="number" min="0" step="0.01" data-cost-input="${esc(skuKey(row))}" value="${row.costPrice ?? ''}" placeholder="未配置"><small>${esc(row.itemName || '')} · ${esc(row.currency || '')}</small></label>`).join('');
    $('#productsCostModal').classList.remove('hidden');
  }

  function costTargetsForItem(shopId, itemId) {
    const rows = (state.data?.rows || []).filter(item => Number(item.shopId) === Number(shopId) && Number(item.itemId) === Number(itemId));
    if (rows.length) return rows;
    const discount = (state.discounts?.rows || []).find(item => Number(item.shopId) === Number(shopId) && Number(item.itemId) === Number(itemId));
    return discount ? (discount.discounts || []).map(item => ({ ...discount, ...item, modelId: item.modelId || 0, modelSku: item.modelName || item.modelId, costPrice: item.costPrice, currency: (state.data?.shops || []).find(shop => Number(shop.shopId) === Number(shopId))?.currency })) : [];
  }

  async function saveCosts() {
    const rows = $$('[data-cost-input]').map(input => {
      const [shopId, itemId, modelId] = input.dataset.costInput.split(':');
      return { shopId: Number(shopId), itemId: Number(itemId), modelId: Number(modelId), costPrice: input.value === '' ? null : Number(input.value) };
    });
    try {
      await api('/api/shopee-analytics/product-management/costs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows }) });
      $('#productsCostModal').classList.add('hidden');
      toast('成本已保存');
      await Promise.all([load(), state.discounts ? loadDiscounts() : Promise.resolve()]);
    } catch (error) { toast(`保存失败：${error.message}`, 'error'); }
  }

  function openThresholds() {
    $('#pmThresholdStaleDays').value = state.thresholds.staleDays;
    $('#pmThresholdStagnantDays').value = state.thresholds.stagnantDays;
    $('#pmThresholdPriceRatio').value = state.thresholds.priceRatio;
    $('#pmThresholdLowRating').value = state.thresholds.lowRating;
    $('#pmThresholdLowRoas').value = state.thresholds.lowRoas;
    $('#pmThresholdNoAdsDays').value = state.thresholds.noAdsDays;
    $('#productsThresholdModal').classList.remove('hidden');
  }

  function openDetail(shopId, itemId, initialTab) {
    if (!window.ShopeeProductDetail?.open) {
      toast('商品详情组件未加载，请刷新页面重试', 'error');
      return;
    }
    return window.ShopeeProductDetail.open(shopId, itemId, initialTab);
  }

  function switchTab(tab) {
    state.tab = tab;
    $$('[data-products-tab]').forEach(button => {
      const active = button.dataset.productsTab === tab;
      button.classList.toggle('active', active); button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $$('[data-products-panel]').forEach(panel => panel.classList.toggle('hidden', panel.dataset.productsPanel !== tab));
    if (tab === 'discounts' && !state.discounts) loadDiscounts().catch(error => toast(error.message, 'error'));
    if (tab === 'risks') ensureAllRisks()
      .then(() => { if (state.data) renderRisks(state.data); })
      .catch(error => toast(`风险明细加载失败：${error.message}`, 'error'));
  }

  function drillDown(shopId) {
    const select = $('#shopSelect');
    if (select) select.value = String(shopId);
    state.quick = ''; state.page = 1; syncQuickButtons(); switchTab('items');
    load().catch(() => {});
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    ensureTooltip();
    $('#productsPageSize').value = String(state.pageSize);
    let searchTimer = 0;
    $('#productsSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.page = 1; load().catch(() => {}); }, 260); });
    $('#productsStatusFilter').addEventListener('change', () => { state.page = 1; load().catch(() => {}); });
    $('#productsCategoryFilter').addEventListener('change', () => { state.page = 1; load().catch(() => {}); });
    $('#productsRefreshBtn').addEventListener('click', () => load().catch(() => {}));
    $('#productsPrevBtn').addEventListener('click', () => { if (state.page > 1) { state.page -= 1; load().catch(() => {}); } });
    $('#productsNextBtn').addEventListener('click', () => { if (state.page < Math.ceil(state.total / state.pageSize)) { state.page += 1; load().catch(() => {}); } });
    $('#productsPageSize').addEventListener('change', event => { state.pageSize = Number(event.target.value); state.page = 1; persist(); load().catch(() => {}); });
    $('#productsDiscountStateFilter').addEventListener('change', event => { state.discountState = event.target.value; state.discountPage = 1; loadDiscounts().catch(error => toast(error.message, 'error')); });
    $('#productsDiscountRefreshBtn').addEventListener('click', () => loadDiscounts().catch(error => toast(error.message, 'error')));
    $('#productsDiscountPrev').addEventListener('click', () => { if (state.discountPage > 1) { state.discountPage -= 1; loadDiscounts().catch(() => {}); } });
    $('#productsDiscountNext').addEventListener('click', () => { if (state.discountPage < Math.ceil(state.discountTotal / state.discountPageSize)) { state.discountPage += 1; loadDiscounts().catch(() => {}); } });
    const discountPageSize = $('#productsDiscountPageSize');
    if (discountPageSize) { discountPageSize.value = String(state.discountPageSize); discountPageSize.addEventListener('change', event => { state.discountPageSize = Number(event.target.value) || 20; state.discountPage = 1; loadDiscounts().catch(() => {}); }); }
    const discountJump = $('#productsDiscountJump');
    const discountGo = $('#productsDiscountGo');
    const doDiscountJump = () => { if (!discountJump) return; const target = Number(discountJump.value); const totalPages = Math.max(1, Math.ceil(state.discountTotal / state.discountPageSize)); if (Number.isInteger(target) && target >= 1 && target <= totalPages) { state.discountPage = target; loadDiscounts().catch(() => {}); } };
    if (discountGo) discountGo.addEventListener('click', doDiscountJump);
    if (discountJump) discountJump.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); doDiscountJump(); } });
    $('#productsThresholdBtn').addEventListener('click', openThresholds);
    $('#productsRiskRefreshBtn').addEventListener('click', () => load().catch(() => {}));
    $('#productsRiskPrev').addEventListener('click', () => { if (state.riskPage > 1) { state.riskPage -= 1; if (state.data) renderRisks(state.data); } });
    $('#productsRiskNext').addEventListener('click', () => {
      const total = (state.data?.risks || []).filter(row => !state.riskTypeFilter || row.code === state.riskTypeFilter || (state.riskTypeFilter === 'NEGATIVE_MARGIN' && row.code === 'DISCOUNT_NEGATIVE_MARGIN')).length;
      if (state.riskPage < Math.ceil(total / state.riskPageSize)) { state.riskPage += 1; if (state.data) renderRisks(state.data); }
    });
    $('#productsShopDetailPrev').addEventListener('click', () => { if (state.shopDetailPage > 1) { state.shopDetailPage -= 1; renderShopDetail(); } });
    $('#productsShopDetailNext').addEventListener('click', () => { if (state.shopDetailPage < Math.ceil((state.shopDetailRows || []).length / state.shopDetailPageSize)) { state.shopDetailPage += 1; renderShopDetail(); } });
    $('#productsShopDetailModal').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.classList.add('hidden'); });
    $('#pmThresholdSave').addEventListener('click', () => {
      state.thresholds = {
        staleDays: Math.max(1, Number($('#pmThresholdStaleDays').value) || 7),
        stagnantDays: Math.max(1, Math.min(90, Number($('#pmThresholdStagnantDays').value) || 14)),
        priceRatio: Math.max(1, Number($('#pmThresholdPriceRatio').value) || 5),
        lowRating: Math.max(1, Math.min(5, Number($('#pmThresholdLowRating').value) || 4.2)),
        lowRoas: Math.max(0.1, Number($('#pmThresholdLowRoas').value) || 1.2),
        noAdsDays: Math.max(1, Number($('#pmThresholdNoAdsDays').value) || 7),
      };
      persist(); $('#productsThresholdModal').classList.add('hidden'); load().catch(() => {});
    });
    $('#pmCostSave').addEventListener('click', saveCosts);
    $('#productsSaveViewBtn').addEventListener('click', () => {
      const name = prompt('个人视图名称', state.viewName || '我的视图');
      if (!name) return;
      state.views[name] = { columns: [...state.columns], sortBy: state.sortBy, sortDir: state.sortDir, quick: state.quick };
      state.viewName = name; persist(); renderViewOptions(); toast('个人视图已保存');
    });
    $('#productsViewSelect').addEventListener('change', event => applyView(event.target.value));
    $('#productsBulkRun').addEventListener('click', () => {
      const action = $('#productsBulkAction').value;
      if (action === 'export') exportSelected();
      else if (action === 'follow') {
        Array.from(state.selectedRows.values()).forEach(row => state.followed.add(`${row.shopId}:${row.itemId}:${row.modelId || 0}`));
        persist(); toast('已标记跟进');
      } else if (action === 'copy') {
        const values = Array.from(state.selectedRows.values()).map(row => row.modelSku || row.itemSku).filter(Boolean);
        if (values.length) navigator.clipboard?.writeText(values.join('\n')).then(() => toast('SKU 已复制')).catch(() => toast('复制失败', 'error'));
      } else if (action === 'open') {
        const row = Array.from(state.selectedRows.values())[0];
        if (row) openDetail(row.shopId, row.itemId); else toast('请先选择商品', 'error');
      }
    });
    $('#productsExportBtn').addEventListener('click', () => {
      const params = globalFilters();
      const status = $('#productsStatusFilter'); const category = $('#productsCategoryFilter'); const search = $('#productsSearch');
      if (status.value) params.set('status', status.value); if (category.value) params.set('category_id', category.value); if (search.value.trim()) params.set('q', search.value.trim());
      api(`/api/shopee-analytics/product-management/export?${params.toString()}`).then(data => {
        const rows = data.rows || [];
        downloadCsv(`商品清单-${new Date().toISOString().slice(0, 10)}.csv`, ['店铺', '商品', 'SKU', '状态', '类目', '价格', '库存', '销量', '评分'], rows.map(row => [row.shopId, row.itemName, row.itemSku, row.itemStatus, row.categoryName, row.priceMin, row.stockTotal, row.performance?.orderUnits, row.ratings?.ratingStar]));
        toast(`已导出 ${rows.length} 条商品${data.truncated ? '（已截断）' : ''}`);
      }).catch(error => toast(error.message, 'error'));
    });

    document.addEventListener('click', event => {
      const tab = event.target.closest('[data-products-tab]'); if (tab) return switchTab(tab.dataset.productsTab);
      const quick = event.target.closest('[data-products-quick]'); if (quick) { state.quick = state.quick === quick.dataset.productsQuick ? '' : quick.dataset.productsQuick; state.page = 1; syncQuickButtons(); load().catch(() => {}); return; }
      const card = event.target.closest('[data-card-filter]'); if (card) {
        const filter = card.dataset.cardFilter;
        if (filter === 'normal') { const status = $('#productsStatusFilter'); if (status) status.value = 'NORMAL'; state.quick = ''; }
        else state.quick = filter === 'all' ? '' : filter;
        state.page = 1; syncQuickButtons(); load().catch(() => {}); return;
      }
      const riskCard = event.target.closest('[data-risk-filter]'); if (riskCard) { state.riskTypeFilter = state.riskTypeFilter === riskCard.dataset.riskFilter ? '' : riskCard.dataset.riskFilter; state.riskPage = 1; switchTab('risks'); return; }
      const sort = event.target.closest('[data-sort]'); if (sort) { const key = sort.dataset.sort; state.sortDir = state.sortBy === key && state.sortDir === 'desc' ? 'asc' : 'desc'; state.sortBy = key; state.page = 1; load().catch(() => {}); return; }
      const toggle = event.target.closest('[data-toggle-item]'); if (toggle) { const key = toggle.dataset.toggleItem; state.expandedItems.has(key) ? state.expandedItems.delete(key) : state.expandedItems.add(key); if (state.data) renderGroupedItems(state.data); return; }
      const detail = event.target.closest('[data-product-detail]'); if (detail) { const [shopId, itemId] = detail.dataset.productDetail.split(':'); const initialTab = detail.classList.contains('pm-item-toggle') ? 'specs' : undefined; return openDetail(shopId, itemId, initialTab); }
      const discountHistory = event.target.closest('[data-discount-history]'); if (discountHistory) return openDiscountHistory(discountHistory.dataset.discountHistory);
      const shopDetail = event.target.closest('[data-shop-detail]'); if (shopDetail) { const [sid, rtype] = shopDetail.dataset.shopDetail.split(':'); return openShopDetail(sid, rtype); }
      const maxDialog = event.target.closest('[data-max-dialog]'); if (maxDialog) { const dialog = document.getElementById(maxDialog.dataset.maxDialog); if (dialog) dialog.classList.toggle('pm-dialog-maximized'); return; }
      const shop = event.target.closest('[data-shop-drill]'); if (shop) return drillDown(shop.dataset.shopDrill);
      const follow = event.target.closest('[data-follow-risk]'); if (follow) { const key = follow.dataset.followRisk; state.followed.has(key) ? state.followed.delete(key) : state.followed.add(key); persist(); if (state.data) renderRisks(state.data); return; }
      const jump = event.target.closest('[data-jump-product]'); if (jump) { const [shopId, itemId] = jump.dataset.jumpProduct.split(':'); const select = $('#shopSelect'); if (select) select.value = shopId; state.page = 1; switchTab('items'); load().then(() => openDetail(shopId, itemId)).catch(() => {}); return; }
      const exportRiskBtn = event.target.closest('[data-export-risk]'); if (exportRiskBtn) return exportRisk(exportRiskBtn.dataset.exportRisk);
      const costItem = event.target.closest('[data-cost-item]'); if (costItem) { const [shopId, itemId] = costItem.dataset.costItem.split(':'); return openCostTargets(costTargetsForItem(shopId, itemId)); }
      const costKey = event.target.closest('[data-cost-key]'); if (costKey) { const row = (state.data?.rows || []).find(item => skuKey(item) === costKey.dataset.costKey); if (row) return openCostTargets([row]); }
      const close = event.target.closest('[data-pm-close]'); if (close) { document.getElementById(close.dataset.pmClose)?.classList.add('hidden'); return; }
      if (event.target.id === 'productDetailCloseBtn' || event.target.id === 'productDetailModal') $('#productDetailModal').classList.add('hidden');
    });
    document.addEventListener('change', event => {
      const column = event.target.closest('[data-column]');
      if (column) { state.columns = column.checked ? [...new Set([...state.columns, column.dataset.column])] : state.columns.filter(key => key !== column.dataset.column); persist(); if (state.data) renderGroupedItems(state.data); }
      const selectedItem = event.target.closest('[data-select-item]');
      if (selectedItem) {
        const groupKey = selectedItem.dataset.selectItem;
        (state.data?.rows || []).filter(row => `${row.shopId}:${row.itemId}` === groupKey).forEach(row => {
          const key = skuKey(row);
          if (selectedItem.checked) { state.selected.add(key); state.selectedRows.set(key, row); }
          else { state.selected.delete(key); state.selectedRows.delete(key); }
        });
        if (state.data) renderGroupedItems(state.data);
        return;
      }
      const selected = event.target.closest('[data-select-sku]');
      if (selected) {
        const key = selected.dataset.selectSku;
        const row = (state.data?.rows || []).find(item => skuKey(item) === key);
        if (selected.checked) { state.selected.add(key); if (row) state.selectedRows.set(key, row); }
        else { state.selected.delete(key); state.selectedRows.delete(key); }
        if (row) syncGroupCheckbox(itemKey(row));
        updateSelectedCount();
      }
      if (event.target.id === 'productsCheckAll' || event.target.id === 'productsHeadCheck') {
        const checked = event.target.checked;
        (state.data?.rows || []).forEach(row => {
          const key = skuKey(row);
          if (checked) { state.selected.add(key); state.selectedRows.set(key, row); }
          else { state.selected.delete(key); state.selectedRows.delete(key); }
        });
        if (state.data) renderGroupedItems(state.data);
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') { $$('.modal-backdrop').forEach(modal => modal.classList.add('hidden')); }
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-sort]')) { event.preventDefault(); event.target.click(); }
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-shop-drill]')) { event.preventDefault(); drillDown(event.target.dataset.shopDrill); }
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-toggle-item]')) { event.preventDefault(); event.target.click(); }
    });
    syncQuickButtons();
  }

  window.ShopeeProductManagement = { bind, load, switchTab };
})();
