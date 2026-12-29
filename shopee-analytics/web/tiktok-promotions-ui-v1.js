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
    ['起止时间', 'period'], ['商品 / 规格数', 'count'],
    ['活动类型', 'activityType'], ['商品层级', 'productLevel'], ['持续时间', 'duration'],
    ['持续时间类型', 'durationType'], ['参与限制', 'participationLimit'],
    ['目标人群', 'targetUser'], ['库存模式', 'inventoryMode'], ['活动指令', 'activityCommands'],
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
    couponKeyword: '',
    discountKeyword: '',
    couponStatus: '',
    discountStatus: '',
    type: '',
    page: { coupons: 0, activities: 0 },
    size: { coupons: 20, activities: 20 },
    data: null,
    shops: [],
    detailCache: new Map(),
    detailLoading: new Set(),
    detailError: new Map(),
    detailQueued: new Set(),
    autoDetailBlocked: false,
    freshDetails: false,
    modalKind: '',
    modalKey: '',
  };

  // 商品折扣当前页的活动明细自动补全队列：列表接口不含商品/SKU，进页面即按并发 3 自动拉官方详情。
  const DETAIL_CONCURRENCY = 3;
  // 与 Shopee 折扣活动一致：每个活动主表最多铺 20 条规格，其余进弹窗看全部。
  // 每个活动主表最多预览 20 个商品（一个商品 ID 一行）；
  // 单个商品一行内最多堆叠 10 条规格，其余规格用「查看全部（另 N 条）」在弹窗中看全。
  const DISCOUNT_PREVIEW_ITEMS = 20;
  const PRODUCT_SKU_LINES = 10;
  const detailQueue = [];
  let detailActive = 0;
  let pumpingDetails = false;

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
    return `<span class="apps-app" title="${esc(name)} #${esc(shopId || '—')}"><span class="tk-shop-name">${esc(name)}</span><small>#${esc(shopId || '—')}</small></span>`;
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
  function priceValue(price) {
    if (!price || typeof price !== 'object') return null;
    const amount = price.amount ?? price.value;
    if (amount === undefined || amount === null || amount === '') return null;
    const n = Number(amount);
    if (!Number.isFinite(n)) return null;
    return { amount: n, currency: price.currency || '' };
  }
  function priceLabel(price) {
    return price ? `${num(price.amount)}${price.currency ? ' ' + price.currency : ''}` : '';
  }
  // 详情缓存结构：{ data: 官方 Get Activity 响应, catalog: Product API 补全（商品名/SKU/规格/原价/库存） }
  function detailEntry(activity) {
    const entry = state.detailCache.get(rowKey('activities', activity));
    if (!entry) return null;
    return entry.data ? entry : { data: entry, catalog: null };
  }
  function productSkuRows(activity) {
    const entry = detailEntry(activity);
    const detail = entry && entry.data;
    const catalog = entry && entry.catalog && entry.catalog.products ? entry.catalog.products : {};
    const products = detail && Array.isArray(detail.products) ? detail.products : [];
    const out = [];
    for (const p of products) {
      const productId = String(p.id || p.product_id || '');
      const cat = catalog[productId] || {};
      const catSkus = cat.skus || {};
      const skus = Array.isArray(p.skus) && p.skus.length ? p.skus : [null];
      for (const s of skus) {
        const skuId = s ? String(s.id || s.sku_id || '') : '';
        const cs = skuId ? (catSkus[skuId] || {}) : {};
        const promo = priceValue((s && s.activity_price) || p.activity_price);
        // 规格级优先取 SKU 价；商品级（无 SKU 行）退回目录里该商品的价格。
        const original = priceValue(cs.price || (skuId ? null
          : (cat.price !== undefined && cat.price !== null && cat.price !== '' && cat.currency
            ? { amount: cat.price, currency: cat.currency } : null)));
        const rawDiscount = s && s.discount !== undefined && s.discount !== null && s.discount !== ''
          ? s.discount
          : (p.discount !== undefined && p.discount !== null && p.discount !== '' ? p.discount : '');
        let discountText = '';
        const pct = Number(rawDiscount);
        if (rawDiscount !== '' && Number.isFinite(pct)) {
          discountText = `-${num(pct)}%`;
        } else if (original && promo && original.currency === promo.currency
          && original.amount > 0 && promo.amount > 0 && original.amount > promo.amount) {
          const off = Math.round((1 - promo.amount / original.amount) * 100);
          if (off > 0) discountText = `-${num(off)}%`;
        }
        const limitRaw = (s && s.quantity_limit) ?? p.quantity_limit;
        const perUserRaw = (s && s.quantity_per_user) ?? p.quantity_per_user;
        let regularStock = '';
        if (cs.stock !== undefined && cs.stock !== null) regularStock = num(cs.stock);
        else if (!skuId && cat.stock !== undefined && cat.stock !== null) regularStock = num(cat.stock);
        out.push({
          productId: productId || '—',
          productName: cat.title || '',
          skuId: skuId || '—',
          skuName: cs.spec || '',
          skuCode: cs.sellerSku || '',
          originalPrice: priceLabel(original),
          promoPrice: promo ? priceLabel(promo) : '—',
          discountText,
          promoStock: formatLimit(limitRaw),
          regularStock,
          limit: formatLimit(perUserRaw),
        });
      }
    }
    return out;
  }
  function splitDateTime(text) {
    const raw = String(text || '').trim();
    if (!raw || raw === '-') return ['', ''];
    const parts = raw.split(/\s+/);
    return [parts[0] || '', parts.slice(1).join(' ') || ''];
  }
  function activityStatusCell(row) {
    const [label, hint] = String(row.statusLabel || STATUS_TEXT[row.status] || '—').split(' · ');
    return `<span class="erp-cell-stack">${statusPill(row.status, label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span>`;
  }
  function activityPeriodCell(row) {
    const [beginDate, beginTime] = splitDateTime(row.beginTime);
    const [endDate, endTime] = splitDateTime(row.endTime);
    if (!beginDate && !endDate) return '<span class="erp-dash">—</span>';
    const clock = (beginTime || endTime) ? `${beginTime || '—'} ~ ${endTime || '—'}` : '';
    // 日期分两行（开始 ~ / 结束），时间一行小字：列宽压到 ~110px 也不会截断结束日期。
    return `<span class="erp-cell-stack erp-period" title="${esc(`${dash(row.beginTime)} ~ ${dash(row.endTime)}`)}">`
      + `<span>${esc(beginDate || '—')} ~</span><span>${esc(endDate || '—')}</span>`
      + (clock ? `<small>${esc(clock)}</small>` : '') + '</span>';
  }
  function activityHeadCells(row) {
    const summaryText = effectiveDiscountSummary(row);
    const summary = summaryText && !isPlaceholderSummary(summaryText)
      ? `<small class="erp-discount-summary">${esc(summaryText)}</small>` : '';
    const metaParts = [row.activityTypeLabel, row.productLevelLabel].filter(v => v && v !== '-');
    const meta = metaParts.length ? `<small class="erp-activity-kind">${esc(metaParts.join(' · '))}</small>` : '';
    return [
      countryHtml(row.shopId),
      shopCell(row.shopId),
      `<span class="erp-cell-stack"><strong>${esc(row.title || `活动 #${row.id}`)}</strong><small class="erp-voucher-code">#${esc(row.id)}</small>${meta}${summary}</span>`,
      activityStatusCell(row),
      activityPeriodCell(row),
    ];
  }
  // 活动层明细字段（列表接口可给的 + Get Activity 详情才有的），在平铺表里各自占一列。
  function activityDetailCells(row, detail) {
    const values = [
      row.activityTypeLabel,
      row.productLevelLabel,
      row.durationText,
      preferValue(row.durationTypeLabel, detailDurationTypeLabel(detail)),
      preferValue(row.participationLimit, detailParticipationText(detail)),
      preferValue(row.targetUserLabel, detailTargetUserLabel(detail)),
      preferValue(row.inventoryModeLabel, detailInventoryModeLabel(detail)),
      row.activityCommands,
    ];
    return values.map(v => {
      const text = prettyValue(v);
      return text
        ? `<td class="tk-act-cell" title="${esc(text)}">${esc(text)}</td>`
        : '<td class="tk-act-cell"><span class="erp-dash">—</span></td>';
    });
  }
  function countCell(row, items, showAllButton) {
    const key = rowKey('activities', row);
    const loading = state.detailLoading.has(key);
    const error = state.detailError.get(key);
    if (loading) return '<span class="erp-count-loading">加载明细…</span>';
    if (error) return `<span class="erp-count-error" title="${esc(error)}">明细加载失败</span>`;
    if (!state.detailCache.has(key)) {
      return state.autoDetailBlocked
        ? '<span class="apps-note-detail">需超级管理员权限</span>'
        : '<span class="apps-note-detail">待加载</span>';
    }
    if (!items.length) return '<span class="apps-note-detail">0 个商品 / 0 个规格</span>';
    const groups = groupItemsByProduct(items);
    const products = groups.length;
    const hidden = Math.max(0, groups.length - DISCOUNT_PREVIEW_ITEMS);
    const btn = showAllButton
      ? (hidden > 0
        ? `<button type="button" class="erp-expand-btn" data-promo-all="${esc(key)}">查看全部（另 ${num(hidden)} 条）</button>`
        : `<button type="button" class="erp-expand-link" data-promo-all="${esc(key)}">完整详情</button>`)
      : '';
    return `<span class="erp-count-stack"><span class="erp-count-text">${num(products)} 个商品 / ${num(items.length)} 个规格</span>${btn}</span>`;
  }
  // 同一商品的规格归到一组：主表一个商品 ID 一行，组内规格按行堆叠对齐。
  function groupItemsByProduct(items) {
    const groups = [];
    const index = new Map();
    for (const sku of items) {
      const id = sku.productId || '—';
      let group = index.get(id);
      if (!group) {
        group = { productId: id, productName: '', skus: [] };
        index.set(id, group);
        groups.push(group);
      }
      if (!group.productName && sku.productName) group.productName = sku.productName;
      group.skus.push(sku);
    }
    return groups;
  }
  // 商品 ID 一行内的规格明细：每条规格在 规格 ID / 规格名称 / SKU / 原价 / 促销价 / 折扣 / 库存 / 限购
  // 各占一行（固定 16px 行高），跨列自然对齐；商品 ID 与商品名称只出现一次。
  function productCells(group, activityKey) {
    const shown = group.skus.slice(0, PRODUCT_SKU_LINES);
    const more = group.skus.length - shown.length;
    const line = (value, cls, title) => (value
      ? `<span class="tk-sku-line${cls ? ` ${cls}` : ''}"${title ? ` title="${esc(title)}"` : ''}>${esc(value)}</span>`
      : `<span class="tk-sku-line${cls ? ` ${cls}` : ''}"><span class="erp-dash">—</span></span>`);
    const column = (cls, render) => `<td class="tk-sku-col${cls ? ` ${cls}` : ''}"><span class="tk-sku-lines">${shown.map(render).join('')}`
      + (cls.includes('tk-sku-id') && more > 0
        ? `<button type="button" class="erp-expand-link tk-more-link" data-promo-all="${esc(activityKey)}">查看全部（另 ${num(more)} 条）</button>`
        : '')
      + '</span></td>';
    const hasStock = sku => sku.regularStock !== '' && sku.regularStock !== undefined;
    return [
      `<td class="tk-mono tk-prod-cell"><span class="tk-prod-id" title="${esc(group.productId)}">${esc(group.productId)}</span></td>`,
      `<td class="tk-prod-name"><span class="erp-cell-stack"><span class="tk-prod-title" title="${esc(group.productName)}">`
        + (group.productName ? esc(group.productName) : '<span class="erp-dash">—</span>')
        + `</span>${group.skus.length > 1 ? `<small class="tk-prod-skus">${num(group.skus.length)} 个规格</small>` : ''}</span></td>`,
      column('tk-mono tk-sku-id', sku => line(sku.skuId, 'tk-line-mono', sku.skuId)),
      column('', sku => line(sku.skuName, '', sku.skuName)),
      column('tk-mono', sku => line(sku.skuCode, 'tk-line-mono', sku.skuCode)),
      column('num', sku => line(sku.originalPrice, 'tk-line-num')),
      column('num', sku => line(sku.promoPrice, 'tk-line-num tk-line-promo')),
      column('num', sku => line(sku.discountText, 'tk-line-num tk-line-off')),
      column('num', sku => line(sku.promoStock, 'tk-line-num')),
      column('num', sku => line(hasStock(sku) ? sku.regularStock : '', 'tk-line-num')),
      column('num', sku => line(sku.limit, 'tk-line-num')),
    ];
  }
  // 活动字段（左侧 14 列）每条活动只渲染一份，用 rowspan 纵向合并到该活动的商品行上；
  // 右侧 11 列商品 / 规格 / 价格 / 库存一个商品 ID 一行，同商品多规格在行内按规格堆叠对齐。
  function discountRowsHtml(row, items, groupIndex) {
    const key = rowKey('activities', row);
    const entry = detailEntry(row);
    const detail = entry ? entry.data : null;
    const loading = state.detailLoading.has(key);
    const error = state.detailError.get(key) || '';
    const altClass = groupIndex % 2 ? ' erp-discount-group-alt' : '';
    const rowClass = `erp-discount-flat-row${altClass}`;
    const groups = groupItemsByProduct(items);
    const previewGroups = groups.slice(0, DISCOUNT_PREVIEW_ITEMS);
    const span = previewGroups.length > 1 ? previewGroups.length : 0;
    const spanAttr = span ? ` rowspan="${span}"` : '';
    const summary = effectiveDiscountSummary(row);
    const lead = [
      ['tk-freeze tk-freeze-1', countryHtml(row.shopId)],
      ['tk-freeze tk-freeze-2', shopCell(row.shopId)],
      ['tk-freeze tk-freeze-3', `<span class="erp-cell-stack"><strong title="${esc(row.title || `活动 #${row.id}`)}">${esc(row.title || `活动 #${row.id}`)}</strong><small class="erp-voucher-code">#${esc(row.id)}</small>${(
        summary && !isPlaceholderSummary(summary)
          ? `<small class="erp-discount-summary">${esc(summary)}</small>` : ''
      )}</span>`],
      ['', activityStatusCell(row)],
      ['', activityPeriodCell(row)],
    ];
    const activityCells = () => lead.map(([cls, html]) =>
      `<td${cls ? ` class="${cls}"` : ''}${spanAttr}>${html}</td>`).join('')
      + `<td class="tk-count-cell"${spanAttr}>${countCell(row, items, true)}</td>`
      + activityDetailCells(row, detail).map(td => (span ? td.replace('<td', `<td${spanAttr}`) : td)).join('');
    if (items.length) {
      return previewGroups.map((group, index) => (index === 0
        ? `<tr class="${rowClass} erp-discount-group-first">${activityCells()}${productCells(group, key).join('')}</tr>`
        : `<tr class="${rowClass} erp-discount-prod-row">${productCells(group, key).join('')}</tr>`)).join('');
    }
    let stateText;
    let action = '';
    if (loading) {
      stateText = '正在向 TikTok 官方补全商品 / 规格明细…';
    } else if (error) {
      stateText = `明细拉取失败：${error}`;
      action = ` <button type="button" class="erp-expand-link" data-promo-fetch="${esc(key)}">重试</button>`;
    } else if (state.autoDetailBlocked && !detail) {
      stateText = '当前账号不是超级管理员，无法向官方拉取商品 / 规格明细。';
    } else if (!detail) {
      stateText = '尚未加载明细';
      action = ` <button type="button" class="erp-expand-link" data-promo-fetch="${esc(key)}">立即加载</button>`;
    } else {
      stateText = '官方未返回该活动的商品明细（全店级 / 多买多优惠 / 购物赠礼类活动通常不含商品与规格）。';
    }
    const isError = Boolean(error);
    return `<tr class="${rowClass} erp-discount-group-first">${activityCells()}`
      + `<td colspan="11" class="erp-discount-row-state${isError ? ' is-error' : ''}">${esc(stateText)}${action}</td></tr>`;
  }

  function rowsOf(tab) {
    const data = state.data || {};
    return tab === 'coupons' ? (data.coupons || []) : (data.activities || []);
  }
  function filteredRows(tab = state.tab) {
    const keyword = (tab === 'coupons' ? state.couponKeyword : state.discountKeyword).trim().toLowerCase();
    return rowsOf(tab).filter(row => {
      if (tab === 'coupons') {
        if (state.couponStatus && row.status !== state.couponStatus) return false;
        if (state.type && row.displayType !== state.type) return false;
        if (keyword && ![row.title, row.promoCode, row.id, row.discountSummary]
          .filter(Boolean).join(' ').toLowerCase().includes(keyword)) return false;
      } else {
        if (state.discountStatus && row.status !== state.discountStatus) return false;
        if (keyword && ![row.title, row.id, row.activityTypeLabel, row.discountSummary, row.shopId]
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
    el.textContent = `${scope} · 最近同步 ${synced}`;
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
      : `<tr><td colspan="9" class="empty">${all.length ? '没有符合筛选条件的结果。' : '暂无优惠券数据，可点击右上角「刷新」重新读取。'}</td></tr>`;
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
    const loadedCount = pageRows.filter(row => state.detailCache.has(rowKey('activities', row))).length;
    const html = pageRows.map((row, index) => discountRowsHtml(row, productSkuRows(row), index)).join('');
    host.innerHTML = html || `<tr><td colspan="25" class="empty">${all.length ? '没有符合筛选条件的结果。' : '暂无商品折扣活动，可点击右上角「刷新」重新读取。'}</td></tr>`;
    const detailInfo = $('tiktokPromoDiscountDetailTotal');
    if (detailInfo) detailInfo.textContent = pageRows.length ? ` · 当前页明细已加载 ${num(loadedCount)} / ${num(pageRows.length)}` : '';
    host.onclick = event => {
      const closest = sel => event.target.closest && event.target.closest(sel);
      const fetchBtn = closest('[data-promo-fetch]');
      if (fetchBtn) { fetchActivityDetail(fetchBtn.dataset.promoFetch, { fresh: true }); return; }
      const refreshBtn = closest('[data-promo-refresh-row]');
      if (refreshBtn) { fetchActivityDetail(refreshBtn.dataset.promoRefreshRow, { fresh: true }); return; }
      const allBtn = closest('[data-promo-all]');
      if (allBtn) { openDetail('activities', allBtn.dataset.promoAll); return; }
    };
    mountPager('activities', list.length);
    queueAutoDetails(pageRows);
  }
  function queueAutoDetails(pageRows) {
    if (state.autoDetailBlocked) return;
    const fresh = !!state.freshDetails;
    let added = false;
    for (const row of pageRows) {
      const key = rowKey('activities', row);
      if (state.detailCache.has(key) || state.detailLoading.has(key)) continue;
      if (state.detailError.has(key) || state.detailQueued.has(key)) continue;
      state.detailQueued.add(key);
      detailQueue.push({ key, fresh });
      added = true;
    }
    if (added) pumpDetailQueue();
  }
  function pumpDetailQueue() {
    if (pumpingDetails) return;
    pumpingDetails = true;
    try {
      while (detailActive < DETAIL_CONCURRENCY && detailQueue.length) {
        const job = detailQueue.shift();
        state.detailQueued.delete(job.key);
        detailActive += 1;
        fetchActivityDetail(job.key, { fresh: job.fresh, silent: true })
          .finally(() => { detailActive -= 1; pumpDetailQueue(); });
      }
    } finally {
      pumpingDetails = false;
    }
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
  async function load({ fresh = false } = {}) {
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
      if (fresh) {
        // 手动刷新：清掉前端明细缓存，并让本轮自动补全请求带 fresh=1 绕过服务端 5 分钟缓存。
        state.detailCache.clear();
        state.detailError.clear();
        state.detailLoading.clear();
        state.detailQueued.clear();
        detailQueue.length = 0;
        state.autoDetailBlocked = false;
      }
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
      state.freshDetails = fresh;
      render();
      state.freshDetails = false;
    } catch (error) {
      notice('error', '读取店铺活动失败：' + error.message);
      state.data = EMPTY_DATA;
      render();
    }
  }
  function modalShowsActivity(cacheKey) {
    const modal = $('tiktokPromotionDetailModal');
    return !!(modal && !modal.classList.contains('hidden')
      && state.modalKind === 'activities' && state.modalKey === cacheKey);
  }
  /**
   * 拉取单个活动明细。
   * - 默认不强制 fresh：自动补全可复用服务端 5 分钟缓存，翻页 / 切 Tab 很快。
   * - fresh=true：用户点「重新拉取 / 重试」时绕过缓存。
   * - silent=true：自动补全失败只落到行内错误态，不弹全局提示；403 时停掉后续自动补全。
   */
  async function fetchActivityDetail(key, { fresh = false, silent = false } = {}) {
    const row = rowOf('activities', key);
    if (!row) return;
    const cacheKey = rowKey('activities', row);
    if (state.detailLoading.has(cacheKey)) return;
    if (!fresh && state.detailCache.has(cacheKey)) return;
    const shopId = String(row.shopId || state.shopId || '');
    state.detailLoading.add(cacheKey);
    state.detailError.delete(cacheKey);
    renderDiscounts();
    if (modalShowsActivity(cacheKey)) renderDetailBody('activities', cacheKey);
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(shopId)}/promotions/${encodeURIComponent(String(row.id))}/detail${fresh ? '?fresh=1' : ''}`);
      state.detailCache.set(cacheKey, { data: (res && res.data) || {}, catalog: (res && res.catalog) || null });
      state.detailError.delete(cacheKey);
    } catch (error) {
      const forbidden = error.status === 403;
      const message = forbidden ? '仅超级管理员可向官方补全商品 / 规格明细' : (error.message || '请求失败');
      state.detailError.set(cacheKey, message);
      if (forbidden) {
        const firstBlock = !state.autoDetailBlocked;
        state.autoDetailBlocked = true;
        detailQueue.length = 0;
        state.detailQueued.clear();
        if (!silent || firstBlock) notice('warn', '仅超级管理员可向官方补全商品 / 规格明细。');
      } else if (!silent) {
        notice('warn', '官方详情拉取失败：' + message);
      }
    } finally {
      state.detailLoading.delete(cacheKey);
      renderDiscounts();
      if (modalShowsActivity(cacheKey)) renderDetailBody('activities', cacheKey);
    }
  }
  function isPlaceholderSummary(text) {
    const value = String(text || '').trim();
    if (!value) return true;
    return value.includes('未返回') || value === '待向官方补全' || value === '官方未返回';
  }
  // 官方详情：DIRECT_DISCOUNT 给 discount（如 50 = 减 50%），FIXED_PRICE / 秒杀只给 SKU 活动价。
  function detailDiscountSummary(detail) {
    const discounts = [];
    const prices = [];
    for (const product of (detail && Array.isArray(detail.products) ? detail.products : [])) {
      const skus = Array.isArray(product.skus) && product.skus.length ? product.skus : [product];
      for (const sku of skus) {
        const raw = sku && sku.discount !== undefined && sku.discount !== null && sku.discount !== ''
          ? sku.discount
          : (sku === product && product.discount !== undefined && product.discount !== null ? product.discount : '');
        if (raw !== '' && Number.isFinite(Number(raw)) && !discounts.includes(Number(raw))) discounts.push(Number(raw));
        const text = priceText((sku && sku.activity_price) || product.activity_price);
        if (text !== '—' && !prices.includes(text)) prices.push(text);
      }
    }
    if (discounts.length === 1) return `-${num(discounts[0])}%`;
    if (discounts.length > 1) {
      const sorted = [...discounts].sort((a, b) => a - b);
      return `-${num(sorted[0])}% ~ -${num(sorted[sorted.length - 1])}%`;
    }
    if (prices.length === 1) return `活动价 ${prices[0]}`;
    if (prices.length > 1) return `活动价 ${prices[0]} ~ ${prices[prices.length - 1]}`;
    return '';
  }
  // 搜索接口不返回 discount：未补全时提示待补全，补全后改用官方明细推导，不再停留在「未返回」。
  function effectiveDiscountSummary(row) {
    const summary = String(row.discountSummary || '').trim();
    if (summary && !summary.includes('未返回')) return summary;
    const entry = detailEntry(row);
    if (!entry) return '待向官方补全';
    return detailDiscountSummary(entry.data) || '官方未返回';
  }
  const PARTICIPATION_LABELS = { BUYER_NO_LIMIT: '不限购', BUYER_LIMIT_ONLY_ONE: '每人限 1 单' };
  const DURATION_TYPE_LABELS = { NORMAL: '常规', CUSTOM: '自定义' };
  const TARGET_USER_LABELS = { ALL_USER: '全部用户', NEW_USER: '新用户', EXISTING_USER: '老用户' };
  const INVENTORY_MODE_LABELS = { NON_RESERVED: '不占用库存', RESERVED: '预留库存' };
  function prettyValue(value) {
    const text = String(value ?? '').trim();
    return text && text !== '-' && text !== '—' ? text : '';
  }
  function preferValue(first, second) {
    return prettyValue(first) || prettyValue(second);
  }
  function detailParticipationText(detail) {
    if (!detail || !Array.isArray(detail.participation_limit)) return '';
    return detail.participation_limit
      .map(item => {
        const type = item && item.type;
        return type ? (PARTICIPATION_LABELS[type] || String(type)) : '';
      })
      .filter(Boolean)
      .join('；');
  }
  function detailTargetUserLabel(detail) {
    const type = detail && detail.target_user_info && detail.target_user_info.user_type;
    if (!type) return '';
    return TARGET_USER_LABELS[type] || String(type);
  }
  function detailInventoryModeLabel(detail) {
    const mode = detail && detail.inventory_mode;
    if (!mode) return '';
    return INVENTORY_MODE_LABELS[mode] || String(mode);
  }
  function detailDurationTypeLabel(detail) {
    const type = detail && detail.duration_type;
    if (!type) return '';
    return DURATION_TYPE_LABELS[type] || String(type);
  }
  function detailFieldsHtml(row, kind, detail) {
    const fields = kind === 'coupons'
      ? [['券 ID', row.id], ['标题', row.title], ['券类型', row.displayTypeLabel], ['状态', row.statusLabel],
        ['优惠', row.discountSummary], ['门槛', row.thresholdSummary], ['适用范围', row.productScopeLabel],
        ['用量限制', row.usageSummary], ['领取时间', row.claimRange], ['兑换有效期', row.redemptionSummary],
        ['目标人群', row.targetSegmentLabel], ['促销码', row.promoCode], ['创建来源', row.creationSource],
        ['创建时间', row.createTime], ['更新时间', row.updateTime]]
      // 活动 ID、标题、状态已在弹窗标题栏，这里不再重复；空字段直接不占格子，减少留白。
      // 列表接口（search）没有的 参与限制 / 目标人群 / 库存模式 / 持续时间类型 从 Get Activity 详情补齐。
      : [['活动类型', row.activityTypeLabel], ['商品层级', row.productLevelLabel],
        ['折扣摘要', effectiveDiscountSummary(row)], ['持续时间', row.durationText],
        ['持续时间类型', preferValue(row.durationTypeLabel, detailDurationTypeLabel(detail))],
        ['开始时间', row.beginTime], ['结束时间', row.endTime],
        ['参与限制', preferValue(row.participationLimit, detailParticipationText(detail))],
        ['目标人群', preferValue(row.targetUserLabel, detailTargetUserLabel(detail))],
        ['库存模式', preferValue(row.inventoryModeLabel, detailInventoryModeLabel(detail))],
        ['活动指令', row.activityCommands],
        ['创建时间', row.createTime], ['更新时间', row.updateTime]];
    const visible = fields
      .map(([k, v]) => [k, prettyValue(v)])
      .filter(([, value]) => value);
    return '<div class="tk-promo-detail-grid">' + visible.map(([k, v]) =>
      '<div class="tk-promo-detail-item"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>'
    ).join('') + '</div>';
  }
  const SKU_DETAIL_HEADS = ['商品 ID', '商品名称', '规格 ID', '规格名称', '商品 SKU', '原价', '促销价', '折扣', '促销库存', '常规库存', '限购'];
  function skuDetailRowHtml(sku) {
    const cells = [
      ['tk-mono', esc(sku.productId), sku.productId],
      ['', esc(sku.productName || '—'), sku.productName],
      ['tk-mono', esc(sku.skuId), sku.skuId],
      ['', esc(sku.skuName || '—'), sku.skuName],
      ['tk-mono', esc(sku.skuCode || '—'), sku.skuCode],
      ['', esc(sku.originalPrice || '—'), ''],
      ['', esc(sku.promoPrice), ''],
      ['', esc(sku.discountText || '—'), ''],
      ['', esc(sku.promoStock), ''],
      ['', esc(sku.regularStock !== '' && sku.regularStock !== undefined ? sku.regularStock : '—'), ''],
      ['', esc(sku.limit), ''],
    ];
    return cells.map(([cls, html, title]) =>
      `<td${cls ? ` class="${cls}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${html}</td>`).join('');
  }
  // 弹窗里的完整明细表：与主表同口径，商品名 / 规格名 / 卖家 SKU / 原价 / 折扣 / 库存 都由 API 数据补齐。
  function detailSkusHtml(items) {
    return '<div class="apps-table-wrap"><table class="apps-table erp-detail-table">'
      + '<thead><tr>'
      + SKU_DETAIL_HEADS.map(label => `<th data-no-sort>${label}</th>`).join('')
      + '</tr></thead><tbody>'
      + items.map(sku => `<tr>${skuDetailRowHtml(sku)}</tr>`).join('')
      + '</tbody></table></div>';
  }
  function rawJsonHtml(row, detail, catalog) {
    let html = '<div class="tk-promo-raw-title">已落库字段（列表接口）</div><pre>'
      + esc(JSON.stringify(row.raw || {}, null, 2)) + '</pre>';
    if (detail) {
      html += '<div class="tk-promo-raw-title">官方详情响应（Get Activity）</div><pre>'
        + esc(JSON.stringify(detail, null, 2)) + '</pre>';
    }
    if (catalog && catalog.products && Object.keys(catalog.products).length) {
      html += '<div class="tk-promo-raw-title">商品目录补全（Product API：商品名 / 规格 / SKU / 原价 / 库存）</div><pre>'
        + esc(JSON.stringify(catalog, null, 2)) + '</pre>';
    }
    return '<details class="tk-promo-raw"><summary>查看原始 JSON</summary>' + html + '</details>';
  }
  function renderDetailBody(kind, key) {
    const body = $('tiktokPromotionDetailBody');
    if (!body) return;
    const row = rowOf(kind, key);
    if (!row) return;
    const cacheKey = rowKey(kind, row);
    const entry = kind === 'activities' ? detailEntry(row) : null;
    const detail = entry ? entry.data : null;
    let html = detailFieldsHtml(row, kind, detail);
    if (kind === 'activities') {
      const items = productSkuRows(row);
      const loading = state.detailLoading.has(cacheKey);
      const catalog = entry && entry.catalog ? entry.catalog : null;
      const coverage = catalog && catalog.stats ? catalog.stats : null;
      let hint = '';
      if (!items.length) {
        const error = state.detailError.get(cacheKey);
        hint = loading ? '正在向官方拉取商品 / 规格明细…'
          : (detail ? '官方未返回该活动的商品明细。'
            : (error ? '明细拉取失败：' + error : '列表接口不含商品与规格价格，点「向官方补全」从 TikTok 拉取。'));
      }
      const coverageText = coverage && detail
        ? ` · 商品目录 ${num(coverage.local)} 本地${coverage.live ? ` + ${num(coverage.live)} 实时` : ''}${coverage.missing ? ` · ${num(coverage.missing)} 个未匹配` : ''}`
        : '';
      html += '<section class="tk-promo-live">'
        + '<div class="tk-promo-live-head"><span>商品 / 规格明细</span>'
        + (items.length ? `<small>${num(items.length)} 条${coverageText}</small>` : '')
        + (loading
          ? '<span class="tk-promo-live-loading">拉取中…</span>'
          : `<button type="button" class="tk-promo-refetch" data-promo-fetch-detail="${esc(cacheKey)}">${detail ? '重新拉取官方详情' : '向官方补全'}</button>`)
        + '</div>'
        + (items.length ? detailSkusHtml(items) : `<div class="tk-promo-live-empty">${esc(hint)}</div>`)
        + '</section>'
        + rawJsonHtml(row, detail, catalog);
    } else {
      html += rawJsonHtml(row, null, null);
    }
    body.innerHTML = html;
    body.querySelector('[data-promo-fetch-detail]')?.addEventListener('click', () => {
      fetchLiveDetail(cacheKey);
    });
  }
  function openDetail(kind, key) {
    const modal = $('tiktokPromotionDetailModal');
    const body = $('tiktokPromotionDetailBody');
    if (!modal || !body) return;
    const row = rowOf(kind, key);
    if (!row) return;
    const title = $('tiktokPromotionDetailTitle');
    const sub = $('tiktokPromotionDetailSub');
    const shop = shopById(row.shopId);
    const shopLabel = shop ? (shop.displayName || `Shop ${row.shopId}`) : `Shop ${row.shopId || '—'}`;
    if (title) title.textContent = row.title || row.id;
    if (sub) {
      sub.textContent = (kind === 'coupons' ? '优惠券' : '商品折扣活动')
        + ' #' + row.id + ' · ' + shopLabel + ' · ' + (row.statusLabel || '');
    }
    state.modalKind = kind;
    state.modalKey = rowKey(kind, row);
    modal.classList.remove('hidden');
    renderDetailBody(kind, key);
    if (kind === 'activities') {
      const cacheKey = state.modalKey;
      if (!state.detailCache.has(cacheKey) && !state.detailLoading.has(cacheKey)
        && !state.detailError.has(cacheKey) && !state.autoDetailBlocked) {
        fetchActivityDetail(cacheKey, { silent: true });
      }
    }
  }
  // 弹窗里的「重新拉取 / 向官方补全」：强制绕过服务端缓存，表格与弹窗同步刷新。
  function fetchLiveDetail(key) {
    return fetchActivityDetail(key, { fresh: true });
  }
  function closeDetail() {
    state.modalKind = '';
    state.modalKey = '';
    $('tiktokPromotionDetailModal')?.classList.add('hidden');
  }
  function csvSkuCells(sku) {
    return [
      sku.productId, sku.productName, sku.skuId, sku.skuName, sku.skuCode,
      sku.originalPrice, sku.promoPrice, sku.discountText, sku.promoStock,
      sku.regularStock, sku.limit,
    ];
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
        const entry = detailEntry(row);
        const detail = entry ? entry.data : null;
        const shop = shopById(row.shopId);
        const head = [
          shop && (shop.countryCode || shop.region) || '',
          shop ? (shop.displayName || shop.operatorLabel || row.shopId) : row.shopId,
          row.title || '', STATUS_TEXT[row.status] || row.status || '',
          `${dash(row.beginTime)} ~ ${dash(row.endTime)}`,
          items.length ? `${new Set(items.map(x => x.productId)).size} 个商品 / ${items.length} 个规格` : '未补全',
          dash(row.activityTypeLabel), dash(row.productLevelLabel), dash(row.durationText),
          dash(preferValue(row.durationTypeLabel, detailDurationTypeLabel(detail))),
          dash(preferValue(row.participationLimit, detailParticipationText(detail))),
          dash(preferValue(row.targetUserLabel, detailTargetUserLabel(detail))),
          dash(preferValue(row.inventoryModeLabel, detailInventoryModeLabel(detail))),
          dash(row.activityCommands),
        ];
        if (!items.length) lines.push([...head, ...Array(11).fill('—')].map(cell).join(','));
        else for (const sku of items) lines.push([...head, ...csvSkuCells(sku)].map(cell).join(','));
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
        render();
      });
    });
    $('tiktokPromotionsStatus')?.addEventListener('change', e => { state.couponStatus = e.target.value; state.page.coupons = 0; renderCoupons(); });
    $('tiktokPromotionsType')?.addEventListener('change', e => { state.type = e.target.value; state.page.coupons = 0; renderCoupons(); });
    $('tiktokPromoDiscountStatus')?.addEventListener('change', e => { state.discountStatus = e.target.value; state.page.activities = 0; renderDiscounts(); });
    $('tiktokPromotionsSearch')?.addEventListener('input', e => {
      state.couponKeyword = e.target.value;
      state.page.coupons = 0;
      renderCoupons();
    });
    $('tiktokPromoDiscountSearch')?.addEventListener('input', e => {
      state.discountKeyword = e.target.value;
      state.page.activities = 0;
      renderDiscounts();
    });
    $('tiktokPromoCouponPrev')?.addEventListener('click', () => { state.page.coupons = Math.max(0, state.page.coupons - 1); renderCoupons(); });
    $('tiktokPromoCouponNext')?.addEventListener('click', () => { state.page.coupons += 1; renderCoupons(); });
    $('tiktokPromoDiscountPrev')?.addEventListener('click', () => { state.page.activities = Math.max(0, state.page.activities - 1); renderDiscounts(); });
    $('tiktokPromoDiscountNext')?.addEventListener('click', () => { state.page.activities += 1; renderDiscounts(); });
    $('tiktokPromotionsRefreshBtn')?.addEventListener('click', () => load({ fresh: true }));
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
    // 店铺范围由顶部全局「店铺」框统一控制，本页不再放重复下拉。
    if (shopId !== undefined) state.shopId = shopId === null ? '' : String(shopId);
    if (!state.shops.length) await loadShops();
    await load();
  }
  bindEvents();
  window.TikTokPromotionsUI = { render: renderView, load, exportCsv, openDetail, closeDetail, state };
})();
