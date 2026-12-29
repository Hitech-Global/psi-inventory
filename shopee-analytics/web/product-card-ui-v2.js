'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const sl = key => window.ShopeeMetricLabels?.label(key) || key;
  const esc = value => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

  const present = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
  const int = value => present(value)
    ? new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(value))
    : '—';
  const fixed2 = value => present(value)
    ? new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))
    : '—';
  const pct2 = value => present(value) ? `${(Number(value) * 100).toFixed(2)}%` : '—';
  const money2 = value => present(value)
    ? (window.ShopeeCurrency?.format(value, selectedContext().shop || { currency: lastOverviewPayload?.displayCurrency }) || fixed2(value))
    : '—';
  const addIsoDays = (value, days) => {
    const d = new Date(`${value}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const sourceDateToIso = value => {
    const text = String(value || '').trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    const dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2,'0')}-${String(dmy[1]).padStart(2,'0')}`;
    return '';
  };
  const rangeDays = (start, end) => Math.round((new Date(`${end}T00:00:00Z`) - new Date(`${start}T00:00:00Z`)) / 86400000) + 1;
  const comparisonRange = (start, end) => {
    const days = rangeDays(start, end);
    return { startDate: addIsoDays(start, -days), endDate: addIsoDays(start, -1), days };
  };

  // ★ 广告诊断页商品缩略图与商品页链接。
  //   图片来自 shopee_products.image_urls（接口已给 imageUrl）；
  //   链接优先用接口按店铺站点拼好的 productUrl，缺失时用顶部所选店铺国家兜底。
  const SHOPEE_PRODUCT_DOMAINS = {
    ID: 'shopee.co.id', MY: 'shopee.com.my', TH: 'shopee.co.th', SG: 'shopee.sg',
    PH: 'shopee.ph', VN: 'shopee.vn', TW: 'shopee.tw', BR: 'shopee.com.br',
    MX: 'shopee.com.mx', CO: 'shopee.com.co', CL: 'shopee.cl', PL: 'shopee.pl',
  };
  const safeExternalUrl = value => {
    const text = String(value ?? '').trim();
    return /^https?:\/\//i.test(text) ? text : '';
  };
  function productUrlOf(item = {}) {
    const provided = safeExternalUrl(item.productUrl || item.itemUrl || item.product_url);
    if (provided) return provided;
    const ctx = selectedContext();
    const shopId = Number(ctx.shopId);
    const itemId = Number(item.itemId ?? item.item_id);
    if (!Number.isSafeInteger(shopId) || shopId <= 0 || !Number.isSafeInteger(itemId) || itemId <= 0) return '';
    const region = String(ctx.shop?.countryCode || ctx.shop?.region || 'ID').trim().toUpperCase();
    const domain = SHOPEE_PRODUCT_DOMAINS[region] || SHOPEE_PRODUCT_DOMAINS.ID;
    return `https://${domain}/product/${shopId}/${itemId}`;
  }
  function productImageOf(item = {}) {
    const fromList = Array.isArray(item.imageUrls)
      ? item.imageUrls.map(safeExternalUrl).find(Boolean)
      : '';
    return safeExternalUrl(item.imageUrl || item.image_url || fromList || '');
  }
  function productThumbHtml(item = {}) {
    const image = productImageOf(item);
    const url = productUrlOf(item);
    const name = item.itemName || item.productName || ('#' + (item.itemId ?? ''));
    if (!image) return '<span class="ad-product-thumb ad-product-thumb-empty" aria-hidden="true"></span>';
    const img = `<img class="ad-product-thumb" src="${esc(image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.classList.add('ad-product-thumb-empty');this.removeAttribute('src')">`;
    if (!url) return img;
    return `<a class="ad-product-thumb-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="在 Shopee 查看商品：${esc(name)}" aria-label="在 Shopee 查看商品：${esc(name)}">${img}</a>`;
  }
  function productNameHtml(item = {}, fallback = '—') {
    const name = item.itemName || item.productName || fallback;
    const url = productUrlOf(item);
    if (!url || name === '—') return esc(name);
    return `<a class="ad-product-name-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="在 Shopee 查看商品">${esc(name)}</a>`;
  }
  function adRowThumbs(items, limit = 3) {
    const withImage = (Array.isArray(items) ? items : []).filter(item => item && productImageOf(item));
    if (!withImage.length) return '';
    const shown = withImage.slice(0, limit).map(item => productThumbHtml(item)).join('');
    const rest = withImage.length > limit
      ? `<span class="ad-row-thumb-more" title="另有 ${withImage.length - limit} 个带图商品">+${withImage.length - limit}</span>`
      : '';
    return `<div class="ad-row-thumbs" aria-label="关联商品缩略图">${shown}${rest}</div>`;
  }
  const delta = (current, previous) => {
    if (!present(current) || !present(previous)) return null;
    const c = Number(current), p = Number(previous);
    if (p === 0) return c === 0 ? 0 : null;
    return (c - p) / Math.abs(p);
  };
  function changeHtml(current, previous) {
    const d = delta(current, previous);
    if (d === null) return '<small class="metric-change neutral">—</small>';
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'neutral';
    const sign = d > 0 ? '+' : '';
    return `<small class="metric-change ${cls}">${sign}${(d * 100).toFixed(1)}%</small>`;
  }
  function metricTd(current, formatter, previous) {
    const sort = present(current) ? Number(current) : '';
    return `<td data-sort-value="${sort}"><div class="metric-cell"><span>${formatter(current)}</span>${changeHtml(current, previous)}</div></td>`;
  }

  const SUMMARY_PRIMARY_METRICS = [
    ['summaryExpense','expense',money2,money2,'relative','neutral'],
    ['impressions','impressions',int,int,'relative','higher'],
    ['clicks','clicks',int,int,'relative','higher'],
    ['summaryOrders','broadOrders',int,int,'relative','higher'],
    ['summaryUnits','broadUnits',int,int,'relative','higher'],
    ['summarySales','broadGmv',money2,money2,'relative','higher'],
  ];
  const SUMMARY_EFFICIENCY_METRICS = [
    ['summaryCtr','ctr',pct2,null,'pp','higher'],
    ['summaryAddToCart','addToCart',int,null,'relative','higher'],
    ['summaryCvr','broadCvr',pct2,null,'pp','higher'],
    ['summaryRoas','broadRoas',fixed2,null,'absolute','higher'],
    ['summaryAdSpendRate','broadAcos',pct2,null,'pp','lower'],
    ['summaryAov','aov',money2,null,'relative','higher'],
  ];
  const SUMMARY_DIRECT_METRICS = [
    ['summaryDirectOrders','directOrders',int,int,'relative','higher'],
    ['summaryDirectUnits','directUnits',int,int,'relative','higher'],
    ['summaryDirectGmv','directGmv',money2,money2,'relative','higher'],
    ['summaryDirectRoas','directRoas',fixed2,null,'absolute','higher'],
    ['summaryDirectCvr','directCvr',pct2,null,'pp','higher'],
    ['summaryDirectAcos','directAcos',pct2,null,'pp','lower'],
  ];
  const SUMMARY_EXTRA_METRICS = [
    ['summaryCpc','cpc',money2,null,'relative','lower'],
    ['summaryCostPerConversion','costPerConversion',money2,null,'relative','lower'],
    ['summaryCostPerDirectConversion','costPerDirectConversion',money2,null,'relative','lower'],
    ['summaryVoucherAmount','voucherAmount',money2,null,'relative','higher'],
    ['summaryVoucheredSales','voucheredSales',money2,null,'relative','higher'],
  ];

  function summaryModel(raw = {}) {
    const orders = present(raw.broadOrders) ? Number(raw.broadOrders) : null;
    const sales = present(raw.broadGmv) ? Number(raw.broadGmv) : null;
    return { ...raw, aov: orders && sales !== null ? sales / orders : null };
  }

  function summaryChangeHtml(current, previous, mode = 'relative', preference = 'higher') {
    if (!present(current) || !present(previous)) return '<small class="summary-change neutral">—</small>';
    const c = Number(current), p = Number(previous), diff = c - p;
    if (diff === 0) {
      const zero = mode === 'pp' ? '0.00pp' : mode === 'absolute' ? '0.00' : '0.0%';
      return `<small class="summary-change neutral">— ${zero}</small>`;
    }
    let value;
    if (mode === 'pp') value = `${Math.abs(diff * 100).toFixed(2)}pp`;
    else if (mode === 'absolute') value = Math.abs(diff).toFixed(2);
    else {
      if (p === 0) return '<small class="summary-change neutral">—</small>';
      value = `${Math.abs(diff / Math.abs(p) * 100).toFixed(1)}%`;
    }
    const arrow = diff > 0 ? '↑' : '↓';
    let cls = 'neutral';
    if (preference === 'higher') cls = diff > 0 ? 'up' : 'down';
    else if (preference === 'lower') cls = diff < 0 ? 'up' : 'down';
    return `<small class="summary-change ${cls}">${arrow} ${value}</small>`;
  }

  function summaryCardHtml(config, current, previous, days, data) {
    const [labelKey, key, formatter, averageFormatter, changeMode, preference] = config;
    const value = current[key];
    const previousValue = previous[key];
    const average = averageFormatter
      ? `${sl('dailyAverage')} ${present(value) && days > 0 ? averageFormatter(Number(value) / days) : '—'}`
      : '';
    let change = summaryChangeHtml(value, previousValue, changeMode, preference);
    if (SUPPLEMENTAL_OVERVIEW_KEYS.has(key) && !present(value)) {
      change = `<small class="summary-change neutral">${esc(supplementalStatus(data, key))}</small>`;
    }
    return `<div class="kpi product-card-summary-kpi">
      <div class="label">${esc(sl(labelKey))}</div>
      <div class="value metric-exact">${esc(formatter(value))}</div>
      ${average ? `<div class="product-card-daily-average">${esc(average)}</div>` : ''}
      <div class="product-card-summary-delta">${change}</div>
    </div>`;
  }

  const OVERVIEW_METRICS = [
    ['impressions','impressions',int],['clicks','clicks',int],['ctr','ctr',pct2],['conversions','broadOrders',int],
    ['itemsSold','broadUnits',int],['directConversions','directOrders',int],['directItemsSold','directUnits',int],
    ['gmv','broadGmv',money2],['directGmv','directGmv',money2],['expense','expense',money2],['cpc','cpc',money2],
    ['roas','broadRoas',fixed2],['directRoas','directRoas',fixed2],['acos','broadAcos',pct2],['directAcos','directAcos',pct2],
    ['costPerConversion','costPerConversion',money2],['costPerDirectConversion','costPerDirectConversion',money2],
    ['voucherAmount','voucherAmount',money2],['voucheredSales','voucheredSales',money2],['addToCart','addToCart',int],['addToCartRate','addToCartRate',pct2],
  ];
  const OVERVIEW_COLS = OVERVIEW_METRICS.length + 1;
  const HOURLY_OVERVIEW_METRICS = [
    ['impressions','impressions',int],['clicks','clicks',int],['ctr','ctr',pct2],
    ['conversions','broadOrders',int],['directConversions','directOrders',int],
    ['itemsSold','broadUnits',int],['directItemsSold','directUnits',int],
    ['conversionRate','broadCvr',pct2],['directConversionRate','directCvr',pct2],
    ['gmv','broadGmv',money2],['directGmv','directGmv',money2],['expense','expense',money2],
    ['cpc','cpc',money2],['costPerConversion','costPerConversion',money2],['costPerDirectConversion','costPerDirectConversion',money2],
    ['roas','broadRoas',fixed2],['directRoas','directRoas',fixed2],['acos','broadAcos',pct2],['directAcos','directAcos',pct2],
  ];
  const SUPPLEMENTAL_OVERVIEW_KEYS = new Set(['voucherAmount','voucheredSales','addToCart','addToCartRate']);
  function supplementalStatus(data, key) {
    const info = data?.supplementalCoverage?.[key];
    if (!info) return '等待 Seller Centre 总览数据';
    if (info.complete) return info.exactRange ? 'Seller Centre evidence' : 'Seller Centre 每日 evidence 完整';
    if (info.availableDays) return `Seller Centre 覆盖 ${info.availableDays}/${info.expectedDays} 天`;
    return '等待 Seller Centre 总览数据';
  }

  let shopDirectory = [];
  let lastOverviewPayload = null;
  let lastGroupRows = [];
  let lastGroupPreviousRows = [];
  let detailModalLastFocus = null;
  let bodyOverflowBeforeDetailModal = '';
  let refreshSeq = 0;
  const LIST_CONFIG = {
    manual: { panel: '#adsManualPanel', body: '#manualAdRows', count: '#manualAdCount' },
    auto: { panel: '#adsAutoPanel', body: '#autoAdRows', count: '#autoAdCount' },
    groups: { panel: '#adsGroupImportPanel', body: '#adGroupRows', count: '#adGroupCount' },
  };
  const listPageState = {
    manual: { page: 1, size: 20 },
    auto: { page: 1, size: 20 },
    groups: { page: 1, size: 20 },
  };

  async function api(url) {
    const response = await fetch(url, { headers: { accept: 'application/json' } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  async function postApi(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  function selectedContext() {
    const shopId = Number($('#shopSelect')?.value || 0);
    const country = $('#countryFilter')?.value || '';
    const brand = $('#brandFilter')?.value || '';
    const shopIds = shopId
      ? [shopId]
      : shopDirectory
        .filter(row => row.active !== false && (!country || row.countryCode === country) && (!brand || row.brandCode === brand))
        .map(row => Number(row.shopId))
        .filter(Number.isSafeInteger);
    return {
      shopId,
      shopIds,
      startDate: $('#startDate')?.value || '',
      endDate: $('#endDate')?.value || '',
      shop: shopDirectory.find(row => Number(row.shopId) === shopId) || null,
    };
  }

  function activeType() {
    return $('.ads-type-tab.active')?.dataset.adsType || 'manual';
  }

  const AD_STATUS_VALUES = new Set(['all', 'ongoing', 'paused', 'ended', 'deleted']);
  function normalizeAdStatus(value) {
    const status = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (['ongoing', 'active', 'running', 'live', 'enabled', 'in_progress', '正在进行', '进行中'].includes(status)) return 'ongoing';
    if (['paused', 'pause', 'suspended', '暂停', '暂停中', '已暂停'].includes(status)) return 'paused';
    if (['ended', 'end', 'closed', 'completed', 'complete', 'finished', 'expired', '结束', '已结束'].includes(status)) return 'ended';
    if (['deleted', 'delete', 'removed', 'remove', '删除', '已删除'].includes(status)) return 'deleted';
    return status || 'unknown';
  }
  function currentAdStatusFilter() {
    const host = $('#adStatusFilter');
    const value = host?.dataset.adStatusValue || host?.querySelector('.ad-status-option.active')?.dataset.adStatus || 'all';
    return AD_STATUS_VALUES.has(value) ? value : 'all';
  }

  function adSearchCopy() {
    const locale = window.ShopeeMetricLabels?.localeFromDocument?.() || 'zh';
    if (locale === 'pt') return { placeholder:'Pesquisar palavra-chave do link / Item ID / SKU', ariaLabel:'Pesquisar anúncios por link do produto', clearLabel:'Limpar pesquisa' };
    if (locale === 'es') return { placeholder:'Buscar palabra clave del enlace / Item ID / SKU', ariaLabel:'Buscar anuncios por enlace del producto', clearLabel:'Limpiar búsqueda' };
    if (locale === 'en') return { placeholder:'Search link keyword / Item ID / SKU', ariaLabel:'Search ads by product link', clearLabel:'Clear search' };
    if (locale === 'ja') return { placeholder:'リンクのキーワード / Item ID / SKU を検索', ariaLabel:'商品リンクで広告を検索', clearLabel:'検索をクリア' };
    return { placeholder:'搜索链接关键词 / Item ID / SKU', ariaLabel:'搜索广告商品链接', clearLabel:'清空搜索' };
  }

  function normalizeAdSearchText(value) {
    return String(value ?? '').normalize('NFKC').toLowerCase();
  }

  function currentAdSearchQuery() {
    return normalizeAdSearchText($('#adLinkSearchInput')?.value || '').trim();
  }

  function matchesAdSearch(text, query = currentAdSearchQuery()) {
    if (!query) return true;
    const haystack = normalizeAdSearchText(text);
    return query.split(/\s+/).filter(Boolean).every(token => haystack.includes(token));
  }

  function shopDisplayName(shopId) {
    const id = Number(shopId);
    const shop = shopDirectory.find(row => Number(row.shopId) === id);
    return shop?.displayName || shop?.operatorLabel || shop?.importSourceShopName || `#${id}`;
  }

  function shopCell(row = {}) {
    const id = Number(row.shopId ?? row.shop_id ?? 0);
    const shop = shopDirectory.find(item => Number(item.shopId) === id);
    return `<td data-sort-value="${id}"><div class="campaign-name"><strong>${esc(shopDisplayName(id))}</strong><small>#${esc(id)}${shop?.countryCode ? ` · ${esc(shop.countryCode)}` : ''}</small></div></td>`;
  }

  function productAdSearchText(row = {}) {
    const items = Array.isArray(row.searchItems) ? row.searchItems : [];
    return [
      row.shopId, shopDisplayName(row.shopId), row.campaignId, row.adName, row.campaignPlacement, row.biddingMethod,
      ...items.flatMap(item => [item?.itemId, item?.itemName, item?.itemSku, item?.productUrl]),
    ].filter(value => value !== null && value !== undefined && value !== '').join(' ');
  }

  function groupAdSearchText(row = {}) {
    const items = Array.isArray(row.items) ? row.items : [];
    return [
      row.shop_id, shopDisplayName(row.shop_id), row.campaign_name, row.promotion_key, row.promotionKey, row.source_ad_type, row.biddingMethod,
      ...items.flatMap(item => [item?.itemId, item?.item_id, item?.productName, item?.itemName, item?.itemSku, item?.productUrl]),
    ].filter(value => value !== null && value !== undefined && value !== '').join(' ');
  }

  function setPanelVisibility(type) {
    const panels = {
      manual: {
        title: '单品广告 Campaign',
        description: '按花费与转化排序 · 点击 Campaign 查看设置、商品和每日表现',
      },
      groups: {
        title: '广告组明细',
        description: 'Seller Centre 报表 · 点击广告组查看商品与操作记录',
      },
      auto: {
        title: '全店推 Campaign',
        description: '自动选品 · 点击 Campaign 查看选品范围与商品级贡献',
      },
    };
    $('#adsGmsPanel')?.classList.remove('hidden');
    $('#adsGmvMaxPanel')?.classList.add('hidden');
    $('#adsManualPanel')?.classList.toggle('hidden', type !== 'manual');
    $('#adsAutoPanel')?.classList.toggle('hidden', type !== 'auto');
    $('#adsGroupImportPanel')?.classList.toggle('hidden', type !== 'groups');
    $('#adStatusFilter')?.classList.toggle('hidden', type === 'auto');
    const meta = panels[type];
    const panel = type === 'manual' ? $('#adsManualPanel') : type === 'auto' ? $('#adsAutoPanel') : $('#adsGroupImportPanel');
    const title = panel?.querySelector('.panel-head h2');
    const description = panel?.querySelector('.panel-head p');
    if (meta && title) title.textContent = meta.title;
    if (meta && description) description.textContent = meta.description;
  }

  function injectStyles() {
    if ($('#productCardUiV2Styles')) return;
    const style = document.createElement('style');
    style.id = 'productCardUiV2Styles';
    style.textContent = `
      .product-card-parent{display:none!important}
      .product-card-parent h2{margin:1px 0 2px;font-size:16px}.product-card-parent p{margin:0;color:#6e6e73;font-size:11px}.product-card-parent .section-label{margin:0 0 2px;font-size:9px}
      .product-card-context{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
      .product-card-legacy-hidden{display:none!important}
      .product-card-overview{display:grid;gap:10px}.product-card-overview .kpi-grid{margin-bottom:0}
      .product-card-summary .kpi-grid{grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin:0}
      .product-card-summary-divider{height:1px;background:#e9e9ec;margin:16px 0}
      .product-card-summary-kpi{min-width:0;display:flex;flex-direction:column;padding:9px 11px}
      .product-card-summary-kpi .value{white-space:nowrap;font-size:22px;margin-top:3px}
      .product-card-daily-average{margin-top:2px;color:#6e6e73;font-size:11px;font-weight:550;font-variant-numeric:tabular-nums}
      .product-card-summary-delta{min-height:12px;margin-top:4px}
      .summary-change{font-size:10px;line-height:1.15;font-weight:650}.summary-change.up{color:#2db55d}.summary-change.down{color:#ff4d36}.summary-change.neutral{color:#a1a1a6}
      .product-card-daily-panel{background:#fff;border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;box-shadow:none,.035)}
      .product-card-daily-panel .panel-head{border-bottom:1px solid #ececef}
      .metric-exact{font-variant-numeric:tabular-nums}
      .metric-cell{display:flex;flex-direction:column;gap:3px;align-items:flex-start;min-height:36px}.metric-cell>span{font-variant-numeric:tabular-nums}.metric-change{font-size:10px;line-height:1.15;font-weight:650}.metric-change.up{color:#2db55d}.metric-change.down{color:#ff4d36}.metric-change.neutral{color:#a1a1a6}
      #manualAdDetail{display:none!important}
      #manualAdRows tr[data-product-card-campaign],#adGroupRows tr[data-ad-group-index]{cursor:pointer}
      #manualAdRows tr[data-product-card-campaign]:hover,#adGroupRows tr[data-ad-group-index]:hover{background:#f8fbff}
      #adGroupRows tr.selected{background:#eef6ff}
      .product-card-detail-modal-backdrop{position:fixed;inset:0;z-index:1500;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(15,15,18,.34);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
      .product-card-detail-modal-backdrop.hidden{display:none!important}
      .product-card-detail-modal{width:min(820px,calc(100vw - 48px));max-height:min(78vh,760px);display:flex;flex-direction:column;overflow:hidden;background:rgba(255,255,255,.98);border:1px solid rgba(255,255,255,.9);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.14),0 2px 8px rgba(0,0,0,.06)}
      .product-card-detail-modal[data-detail-variant="group"]{width:min(980px,calc(100vw - 48px))}
      .product-card-detail-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;padding:16px 18px 14px;border-bottom:1px solid #ececef;flex:0 0 auto}
      .product-card-detail-modal-head h2{margin:2px 0 4px;font-size:18px}.product-card-detail-modal-head p{margin:0;color:#6e6e73;font-size:11px;line-height:1.5}
      .product-card-detail-modal-close{width:32px;height:32px;display:grid;place-items:center;flex:0 0 auto;border:0;border-radius:50%;background:#f2f2f4;color:#1d1d1f;font-size:20px;line-height:1;cursor:pointer}
      .product-card-detail-modal-close:hover{background:#e7e7ea}
      .product-card-detail-modal-body{min-height:0;overflow:auto;padding:16px 18px 18px;overscroll-behavior:contain}
      .product-card-detail-modal-body .product-ad-detail-head{margin-top:0}
      .product-card-detail-modal-body .ad-group-modal-content .table-wrap{max-height:56vh;overflow:auto;border:1px solid #ececef;border-radius:12px}
      .ad-group-item-name{display:flex;flex-direction:column;gap:2px;min-width:190px;text-align:left}.ad-group-item-name strong{font-size:12px}.ad-group-item-name small{font-size:10px;color:#86868b;white-space:normal}
      .product-card-source{font-size:10px;color:#86868b}.ads-type-tabs{margin-bottom:10px}
      .product-ad-detail-section{margin-top:18px}
      .product-ad-detail-section .panel-head{padding:0 0 8px;border-bottom:1px solid #ececef;margin-bottom:10px}
      .product-ad-detail-section .panel-head h4{margin:0;font-size:13px}
      .product-ad-detail-section .panel-head p{margin:2px 0 0;font-size:10px;color:#86868b}
      .product-ad-detail-section .table-wrap{max-height:320px;overflow:auto;border:1px solid #ececef;border-radius:10px}
      .product-ad-settings-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px 16px}
      .product-ad-setting{font-size:11px;color:#6e6e73}
      .product-ad-setting strong{display:block;color:#1d1d1f;font-size:12px;font-weight:600;margin-top:2px;word-break:break-word}
      .ad-json-details{margin-top:6px;font-size:10px;color:#6e6e73}.ad-json-details summary{cursor:pointer;white-space:nowrap}.ad-json-details pre{max-height:280px;max-width:720px;overflow:auto;margin:6px 0 0;padding:9px;border-radius:8px;background:#f5f5f7;color:#3a3a3c;font-size:10px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
      .product-ad-detail-modal-body .product-ad-detail-section .table-wrap{max-height:320px}
      .ad-group-detail-meta{display:flex;flex-wrap:wrap;gap:6px 14px;margin:0 0 10px;font-size:11px;color:#6e6e73}
      .ad-group-detail-meta strong{color:#1d1d1f}
      .product-card-detail-modal-body .product-ad-detail-section .panel-head{display:flex;justify-content:space-between;align-items:flex-end;gap:10px}
      .panel-head-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .ad-export-btn{font-size:11px;padding:4px 10px;line-height:1.4}
      .ad-list-pager{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 16px;border-bottom:1px solid #ececef;font-size:11px;color:#6e6e73}
      .ad-list-pager-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .ad-list-pager-actions button{padding:4px 10px;font-size:11px;line-height:1.4}
      .ad-list-pager-actions button:disabled{opacity:.45;cursor:not-allowed}
      .ad-list-pager-size{display:inline-flex;align-items:center;gap:4px}
      .ad-list-pager-size select{padding:3px 6px;border:1px solid #d2d2d7;border-radius:6px;background:#fff;font-size:11px;color:#1d1d1f}
      .ad-page-hidden{display:none!important}
      .ad-thumb-cell{width:46px;padding-right:6px}
      .ad-product-thumb{display:block;width:34px;height:34px;border-radius:7px;object-fit:cover;background:#f2f2f4;border:1px solid #ececef}
      .ad-product-thumb-empty{display:inline-block;background:#f2f2f4;border:1px solid #ececef}
      .ad-product-thumb-link{display:inline-block;line-height:0;border-radius:7px;flex:0 0 auto}
      .ad-product-thumb-link:hover .ad-product-thumb{border-color:#175cd3;box-shadow:0 0 0 2px rgba(23,92,211,.14)}
      .ad-product-name-link{color:#175cd3;text-decoration:none;word-break:break-word}
      .ad-product-name-link:hover{text-decoration:underline}
      .ad-row-thumbs{display:flex;align-items:center;gap:4px;margin-top:5px}
      .ad-row-thumbs .ad-product-thumb{width:26px;height:26px;border-radius:5px}
      .ad-row-thumb-more{font-size:10px;color:#86868b;line-height:26px}
      .ad-diag-pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px;line-height:18px;font-weight:600;white-space:nowrap}
      .ad-diag-pill.good{background:#e7f6ec;color:#166534}.ad-diag-pill.warn{background:#fff7e6;color:#b45309}.ad-diag-pill.danger{background:#fdecea;color:#b42318}.ad-diag-pill.neutral{background:#f2f2f4;color:#6e6e73}
      .product-card-chart-host{padding:14px 16px 4px}
      .product-card-chart-host:empty{display:none}
      .product-card-chart{width:100%;overflow:hidden}
      .product-card-chart svg{display:block;width:100%;height:auto}
      .product-card-chart-legend{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin:0 0 6px;font-size:11px;color:#6e6e73}
      .product-card-chart-legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:-1px}
      .product-card-chart-note{font-size:11px;color:#6e6e73;margin-top:2px}
      .hourly-peak-row td{background:#fffdf5!important;font-weight:600}
      .hourly-peak-badge{display:inline-block;margin-left:4px;padding:0 5px;border-radius:999px;background:#fff1d6;color:#b45309;font-size:9px;line-height:15px;font-weight:700}
      .attribution-bar{display:flex;width:100%;height:10px;border-radius:999px;overflow:hidden;background:#f2f2f4;margin:6px 0 8px}
      .attr-seg{display:block;height:100%}
      .attr-seg.product,.attr-dot.product{background:#3478f6}.attr-seg.gms,.attr-dot.gms{background:#8b5cf6}.attr-seg.unattr,.attr-dot.unattr{background:#c7c7cc}
      .attribution-legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:11px;color:#3a3a3c}
      .attr-legend-item{display:inline-flex;align-items:center;gap:4px}
      .attr-legend-item strong{color:#1d1d1f;font-variant-numeric:tabular-nums}
      .attr-legend-item small{color:#86868b}
      .attr-dot{display:inline-block;width:8px;height:8px;border-radius:50%}
      .attribution-notes{margin-top:6px;display:grid;gap:3px;font-size:11px;line-height:1.55;color:#6e6e73}
      .attribution-meta{margin-top:6px;font-size:10px;color:#86868b}
      .product-ads-table-wrap table th:first-child,.product-ads-table-wrap table td:first-child,
      .product-card-overview .table-wrap table th:first-child,.product-card-overview .table-wrap table td:first-child,
      .product-ad-detail-section .table-wrap table th:first-child,.product-ad-detail-section .table-wrap table td:first-child{
        position:sticky;left:0;z-index:2;background:#fff;box-shadow:1px 0 0 #ececef;
      }
      .product-ads-table-wrap table thead th:first-child,.product-card-overview .table-wrap table thead th:first-child,
      .product-ad-detail-section .table-wrap table thead th:first-child{z-index:3;background:#fafafa}
      @media(max-width:800px){.product-card-parent{align-items:flex-start;flex-direction:column}.product-card-summary .kpi-grid{grid-template-columns:repeat(auto-fit,minmax(160px,1fr))}.product-card-detail-modal-backdrop{padding:12px}.product-card-detail-modal,.product-card-detail-modal[data-detail-variant="group"]{width:100%;max-height:86vh;border-radius:16px}.product-card-detail-modal-body{padding:14px}}
    `;
    document.head.appendChild(style);
  }

  function ensureDetailModal() {
    let backdrop = $('#productCardDetailModal');
    if (backdrop) return backdrop;
    backdrop = document.createElement('div');
    backdrop.id = 'productCardDetailModal';
    backdrop.className = 'product-card-detail-modal-backdrop hidden';
    backdrop.innerHTML = `
      <section class="product-card-detail-modal" role="dialog" aria-modal="true" aria-labelledby="productCardDetailModalTitle">
        <div class="product-card-detail-modal-head">
          <div>
            <div class="section-label">DETAIL</div>
            <h2 id="productCardDetailModalTitle">广告明细</h2>
            <p id="productCardDetailModalSubtitle"></p>
          </div>
          <button id="productCardDetailModalClose" class="product-card-detail-modal-close" type="button" aria-label="关闭明细">×</button>
        </div>
        <div id="productCardDetailModalBody" class="product-card-detail-modal-body"></div>
      </section>`;
    document.body.appendChild(backdrop);
    $('#productCardDetailModalClose')?.addEventListener('click', closeDetailModal);
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) closeDetailModal();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !backdrop.classList.contains('hidden')) closeDetailModal();
    });
    return backdrop;
  }

  function openDetailModal({ title, subtitle = '', html = '', variant = 'manual', opener = null }) {
    const backdrop = ensureDetailModal();
    const dialog = backdrop.querySelector('.product-card-detail-modal');
    const titleEl = $('#productCardDetailModalTitle');
    const subtitleEl = $('#productCardDetailModalSubtitle');
    const body = $('#productCardDetailModalBody');
    if (!dialog || !titleEl || !subtitleEl || !body) return;

    if (backdrop.classList.contains('hidden')) {
      detailModalLastFocus = opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      bodyOverflowBeforeDetailModal = document.body.style.overflow;
    }
    titleEl.textContent = title;
    subtitleEl.textContent = subtitle;
    body.innerHTML = html;
    dialog.dataset.detailVariant = variant;
    backdrop.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => $('#productCardDetailModalClose')?.focus());
  }

  function updateDetailModalBody(html) {
    const body = $('#productCardDetailModalBody');
    if (body) body.innerHTML = html;
  }

  function closeDetailModal() {
    const backdrop = $('#productCardDetailModal');
    if (!backdrop || backdrop.classList.contains('hidden')) return;
    backdrop.classList.add('hidden');
    document.body.style.overflow = bodyOverflowBeforeDetailModal;
    $$('#adGroupRows tr[data-ad-group-index]').forEach(el => el.classList.remove('selected'));
    if (detailModalLastFocus?.isConnected) detailModalLastFocus.focus();
    detailModalLastFocus = null;
  }

  function buildHierarchy() {
    const tabs = $('.ads-type-tabs');
    if (!tabs) return;
    tabs.classList.add('ads-diagnosis-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Product Card 广告类型');
    const labels = { manual: '单品广告', groups: '广告组', auto: '全店推' };
    $$('.ads-type-tab[data-ads-type]').forEach(button => {
      if (!button.querySelector('.ads-tab-label') && labels[button.dataset.adsType]) button.textContent = labels[button.dataset.adsType];
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', button.classList.contains('active') ? 'true' : 'false');
      button.tabIndex = button.classList.contains('active') ? 0 : -1;
    });

    const adsToolbar = tabs.closest('.ads-filter-toolbar');
    if (adsToolbar && !$('#adLinkSearch')) {
      const copy = adSearchCopy();
      const search = document.createElement('label');
      search.id = 'adLinkSearch';
      search.className = 'ad-link-search';
      search.setAttribute('aria-label', copy.ariaLabel);
      search.innerHTML = `<span class="ad-link-search-icon" aria-hidden="true">&#128269;</span>
        <input id="adLinkSearchInput" type="search" autocomplete="off" spellcheck="false" placeholder="${esc(copy.placeholder)}">
        <button id="adLinkSearchClear" class="ad-link-search-clear hidden" type="button" aria-label="${esc(copy.clearLabel)}">&times;</button>`;
      adsToolbar.insertBefore(search, $('#adStatusFilter') || null);
    }

    if (!$('#productCardParent')) {
      const parent = document.createElement('div');
      parent.id = 'productCardParent';
      parent.className = 'product-card-parent';
      parent.innerHTML = `
        <div>
          <div class="section-label">PRODUCT CARD</div>
          <h2>Product Card</h2>
          <p>商品广告总览与下钻</p>
        </div>
        <div class="product-card-context">
          <span id="productCardContextV2" class="pill neutral">总览</span>
          <span id="productCardSourceV2" class="pill good">SHOPEE API</span>
        </div>`;
      const toolbar = tabs.closest('.ads-filter-toolbar');
      const anchor = toolbar || tabs;
      anchor.parentNode.insertBefore(parent, anchor);
    }

    const gmsPanel = $('#adsGmsPanel');
    if (gmsPanel && !$('#productCardOverviewV2')) {
      const overview = document.createElement('div');
      overview.id = 'productCardOverviewV2';
      overview.className = 'product-card-overview';
      overview.innerHTML = `
        <section id="productCardSummaryV2" class="product-card-summary"></section>
        <div id="productCardEvidenceV2" class="product-card-source"></div>
        <section class="product-card-daily-panel">
          <div class="panel-head">
            <div><h2>每日明细</h2><p>店铺级 Product Ads 汇总 · 环比上一日</p></div>
            <div class="panel-head-actions">
              <button type="button" class="ghost ad-export-btn" data-export-csv="overview-daily">导出 CSV</button>
              <span id="productCardCoverageV2" class="pill neutral">等待数据</span>
            </div>
          </div>
          <div id="productCardDailyChartV2" class="product-card-chart-host"></div>
          <div class="table-wrap"><table>
            <thead><tr><th>日期</th>${OVERVIEW_METRICS.map(([labelKey]) => `<th>${esc(sl(labelKey))}</th>`).join('')}</tr></thead>
            <tbody id="productCardDailyRowsV2"><tr><td colspan="${OVERVIEW_COLS}" class="empty">选择店铺后读取 Product Card 总览。</td></tr></tbody>
          </table></div>
        </section>
        <section class="product-card-daily-panel">
          <div class="panel-head">
            <div><h2>分时表现</h2><p>按小时汇总 · 店铺内单品广告 · 所选周期</p></div>
            <div class="panel-head-actions">
              <button type="button" class="ghost ad-export-btn" data-export-csv="overview-hourly">导出 CSV</button>
              <span id="productCardHourlyCoverageV2" class="pill neutral">等待数据</span>
            </div>
          </div>
          <div id="productCardHourlyChartV2" class="product-card-chart-host"></div>
          <div class="table-wrap"><table>
            <thead><tr><th>${esc(sl('hour'))}</th>${HOURLY_OVERVIEW_METRICS.map(([labelKey]) => `<th>${esc(sl(labelKey))}</th>`).join('')}</tr></thead>
            <tbody id="productCardHourlyRowsV2"><tr><td colspan="${HOURLY_OVERVIEW_METRICS.length + 1}" class="empty">选择店铺后读取分时表现。</td></tr></tbody>
          </table></div>
        </section>`;
      gmsPanel.insertBefore(overview, gmsPanel.firstChild);
    }

    configureAdMetricTables();

  }

  const metricCol = key => ({ key });
  const textCol = label => ({ label });
  const MANUAL_COLUMNS = [textCol('店铺'),metricCol('adInfo'),metricCol('dailyBudget'),metricCol('targetRoas'),metricCol('diagnosis'),
    metricCol('expense'),metricCol('cpc'),metricCol('gmv'),metricCol('roas'),metricCol('impressions'),metricCol('clicks'),metricCol('ctr'),
    metricCol('addToCart'),metricCol('addToCartRate'),metricCol('conversions'),metricCol('conversionRate'),metricCol('itemsSold'),
    metricCol('costPerConversion'),metricCol('acos'),metricCol('directConversions'),metricCol('directConversionRate'),metricCol('directItemsSold'),
    metricCol('directGmv'),metricCol('directRoas'),metricCol('costPerDirectConversion'),metricCol('directAcos'),
    metricCol('voucherAmount'),metricCol('voucheredSales')];
  const GMS_COLUMNS = [textCol('店铺'),metricCol('campaignApi'),metricCol('impressions'),metricCol('clicks'),metricCol('ctr'),
    metricCol('conversions'),metricCol('directConversions'),metricCol('conversionRate'),metricCol('directConversionRate'),
    metricCol('costPerConversion'),metricCol('costPerDirectConversion'),metricCol('itemsSold'),metricCol('directItemsSold'),
    metricCol('gmv'),metricCol('directGmv'),metricCol('expense'),metricCol('cpc'),metricCol('roas'),metricCol('directRoas'),metricCol('acos'),metricCol('directAcos'),
    metricCol('voucherAmount'),metricCol('voucheredSales')];
  const GROUP_COLUMNS = [textCol('店铺'),metricCol('adInfo'),metricCol('dailyBudget'),metricCol('targetRoas'),metricCol('diagnosis'),
    metricCol('expense'),metricCol('cpc'),metricCol('gmv'),metricCol('roas'),metricCol('impressions'),metricCol('clicks'),metricCol('ctr'),
    metricCol('addToCart'),metricCol('addToCartRate'),metricCol('conversions'),metricCol('conversionRate'),metricCol('itemsSold'),
    metricCol('costPerConversion'),metricCol('acos'),metricCol('directConversions'),metricCol('directConversionRate'),metricCol('directItemsSold'),
    metricCol('directGmv'),metricCol('directRoas'),metricCol('costPerDirectConversion'),metricCol('directAcos'),
    metricCol('voucherAmount'),metricCol('voucheredSales'),metricCol('dataQuality')];

  function headerHtml(columns) {
    return columns.map(column => column.key
      ? `<th data-shopee-metric="${column.key}">${esc(sl(column.key))}</th>`
      : `<th>${esc(sl(column.label))}</th>`).join('');
  }

  function configureAdMetricTables() {
    const manualHead = $('#adsManualPanel thead tr');
    const autoHead = $('#adsAutoPanel thead tr');
    const groupHead = $('#adsGroupImportPanel thead tr');
    if (manualHead) manualHead.innerHTML = headerHtml(MANUAL_COLUMNS);
    if (autoHead) autoHead.innerHTML = headerHtml(GMS_COLUMNS);
    if (groupHead) groupHead.innerHTML = headerHtml(GROUP_COLUMNS);
    window.ShopeeMetricLabels?.apply?.();
  }

  function kpi(label, value, sub = '') {
    return `<div class="kpi"><div class="label">${esc(label)}</div><div class="value metric-exact">${esc(value)}</div>${sub ? `<div class="kpi-sub">${esc(sub)}</div>` : ''}</div>`;
  }

  function reportList(items, mapper) {
    const rows = (items || []).slice(0, 6).map(mapper).filter(Boolean);
    return rows.length ? `<ul>${rows.map(row => `<li>${esc(row)}</li>`).join('')}</ul>` : '<span class="muted">—</span>';
  }

  const SKILL_REPORT_LANGUAGE_KEY = 'shopeeSkillReportLanguage';
  const skillDelay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function skillUiLanguage() {
    // 报告生成只支持中文/英文两种语言：非中文界面统一走英文报告。
    return window.ShopeeMetricLabels?.localeFromDocument?.() === 'zh' ? 'zh-CN' : 'en-US';
  }

  function skillCopy(language) {
    const zh = language === 'zh-CN';
    return zh ? {
      facts:'关键证据', inferences:'核心结论', hypotheses:'风险与待验证项', nextValidation:'下一步动作', limitations:'数据限制',
      skuStructure:'SKU 结构', actionGate:'动作判断', evidence:'关键证据', conclusion:'核心结论', risk:'风险与待验证项', noConclusion:'当前证据不足以形成进一步结论。', noSku:'当前没有可用的 SKU 层诊断。',
      generating:'正在生成分析报告', chooseTitle:'选择报告语言', chooseHint:'本次报告将按你选择的语言生成。',
      cancel:'取消', chinese:'中文', english:'English', failed:'生成分析失败', complete:'报告生成完成',
      stages:{ QUEUED:'排队中', PREPARING:'准备分析', LOADING_DATA:'读取数据', PACKAGE_READY:'整理分析数据', MODEL_REQUEST:'提交 Skill', MODEL_GENERATING:'千问正在生成报告', MODEL_RESPONSE:'已收到模型结果', MODEL_VALIDATED:'结构化结果已解析', VALIDATING_REPORT:'校验报告', SAVING_REPORT:'保存报告', COMPLETED:'完成' },
    } : {
      facts:'Key evidence', inferences:'Core conclusion', hypotheses:'Risks & validation', nextValidation:'Next actions', limitations:'Data limitations',
      skuStructure:'SKU structure', actionGate:'Action gate', evidence:'Key evidence', conclusion:'Core conclusion', risk:'Risks & validation', noConclusion:'There is not enough evidence for a stronger conclusion yet.', noSku:'No SKU-level assessment is available.',
      generating:'Generating analysis report', chooseTitle:'Choose report language', chooseHint:'This report will be generated in the language you select.',
      cancel:'Cancel', chinese:'中文', english:'English', failed:'Analysis generation failed', complete:'Report completed',
      stages:{ QUEUED:'Queued', PREPARING:'Preparing analysis', LOADING_DATA:'Loading data', PACKAGE_READY:'Preparing analysis package', MODEL_REQUEST:'Submitting Skill', MODEL_GENERATING:'Qwen is generating the report', MODEL_RESPONSE:'Model response received', MODEL_VALIDATED:'Structured output parsed', VALIDATING_REPORT:'Validating report', SAVING_REPORT:'Saving report', COMPLETED:'Completed' },
    };
  }

  function stageDisplay(stage, language) {
    const zh = language === 'zh-CN';
    if (!zh) return stage || '—';
    return ({ LEARNING:'学习期', CONVERGING:'收敛期', STABLE:'稳定期', UNSTABLE:'不稳定期' })[stage] || stage || '—';
  }

  function chooseSkillReportLanguage() {
    const uiLanguage = skillUiLanguage();
    const copy = skillCopy(uiLanguage);
    const saved = localStorage.getItem(SKILL_REPORT_LANGUAGE_KEY) || uiLanguage;
    return new Promise(resolve => {
      const root = document.createElement('div');
      root.className = 'admin-modal-backdrop skill-language-backdrop';
      root.innerHTML = `<div class="admin-modal skill-language-modal" role="dialog" aria-modal="true">
        <div class="admin-modal-head"><div><h2>${esc(copy.chooseTitle)}</h2><p>${esc(copy.chooseHint)}</p></div><button class="admin-close" type="button" data-skill-lang-cancel>×</button></div>
        <div class="skill-language-options">
          <button type="button" class="skill-language-option ${saved === 'zh-CN' ? 'selected' : ''}" data-skill-lang="zh-CN"><strong>中文</strong><span>简体中文报告</span></button>
          <button type="button" class="skill-language-option ${saved === 'en-US' ? 'selected' : ''}" data-skill-lang="en-US"><strong>English</strong><span>English report</span></button>
        </div>
        <div class="admin-modal-actions"><button type="button" class="ghost" data-skill-lang-cancel>${esc(copy.cancel)}</button></div>
      </div>`;
      const finish = language => {
        root.remove();
        if (language) localStorage.setItem(SKILL_REPORT_LANGUAGE_KEY, language);
        resolve(language || null);
      };
      root.querySelectorAll('[data-skill-lang]').forEach(button => button.addEventListener('click', () => finish(button.dataset.skillLang)));
      root.querySelectorAll('[data-skill-lang-cancel]').forEach(button => button.addEventListener('click', () => finish(null)));
      root.addEventListener('click', event => { if (event.target === root) finish(null); });
      document.body.appendChild(root);
    });
  }

  function humanizeSkillError(error) {
    const message = String(error?.message || error || 'Unknown error');
    if (/provider is not configured|SHOPEE_SKILL_OPENAI_API_KEY is required|SHOPEE_SKILL_QWEN_API_KEY is required/i.test(message)) {
      return 'Skill 运行环境尚未配置，请检查模型 Provider/API Key。';
    }
    if (/Arrearage|account is not in good standing|overdue payment|overdue-payment/i.test(message)) {
      return '阿里云百炼账号当前被标记为欠费/账户状态异常。即使模型免费额度仍有剩余，API 也会被拒绝；请先恢复账号正常计费状态，再重新生成。';
    }
    if (/timeout|timed out/i.test(message)) return 'Skill 分析请求超时，请稍后重新生成。';
    if (/network error/i.test(message)) return '连接阿里云百炼接口失败，请检查网络/DNS/TLS；如果百炼账号存在欠费或账户状态异常，也可能导致调用失败。';
    if (/SKILL_JOB_NOT_FOUND/i.test(message)) return '分析任务已失效，请重新点击生成分析。';
    return message;
  }

  function skillRoleDisplay(role, language) {
    const zh = language === 'zh-CN';
    const labels = zh ? {
      TRAFFIC_CANDIDATE:'流量候选', CONVERSION_ANCHOR:'转化锚点', HIGH_VALUE_CANDIDATE:'高价值候选',
      STABLE_CORE:'稳定核心', WEAK_EXPLORER:'弱探索', REJECT_CANDIDATE:'淘汰候选',
    } : {
      TRAFFIC_CANDIDATE:'Traffic candidate', CONVERSION_ANCHOR:'Conversion anchor', HIGH_VALUE_CANDIDATE:'High-value candidate',
      STABLE_CORE:'Stable core', WEAK_EXPLORER:'Weak explorer', REJECT_CANDIDATE:'Reject candidate',
    };
    return labels[role] || role || '—';
  }

  function skillItemName(host, itemId) {
    const target = String(itemId ?? '').trim();
    if (!target) return '';
    const scopes = [host?.closest('.ad-group-modal-content'), $('#autoAdItems')].filter(Boolean);
    for (const scope of scopes) {
      for (const row of Array.from(scope.querySelectorAll('tbody tr'))) {
        const cells = row.querySelectorAll('td');
        if (cells.length < 3 || String(cells[2].textContent || '').trim() !== target) continue;
        return String(cells[1].querySelector('strong')?.textContent || cells[1].textContent || '').trim();
      }
    }
    return '';
  }

  function skillOperationHistoryLinked(meta) {
    const status = String(meta?.context?.dataQuality?.operationHistoryLink || '').trim().toUpperCase();
    return Boolean(status) && !['NOT_FOUND','NO_START_DATE','UNAVAILABLE','AMBIGUOUS'].includes(status);
  }

  function skillReportStageDisplay(report, meta, language) {
    const zh = language === 'zh-CN';
    const maturity = meta?.context?.maturity || {};
    const observed = Number(maturity.observedCalendarDays ?? maturity.observedDays7d);
    const minDays = Number(maturity.minimumObservationDays || 7);
    const orders = Number(maturity.directOrdersSinceEpoch ?? maturity.directOrders7d);
    const orderRef = Number(maturity.weeklyOrderReference || 25);
    const mature = maturity.sampleMature === true ||
      (Number.isFinite(observed) && observed >= minDays && Number.isFinite(orders) && orders >= orderRef);
    if (['CONVERGING','STABLE'].includes(String(report?.stage || '')) && mature && !skillOperationHistoryLinked(meta)) {
      return zh ? '样本成熟 · 稳定性待确认' : 'Mature sample · Stability pending';
    }
    return stageDisplay(report?.stage, language);
  }

  function skillOperationalConclusion(report, meta, host, language) {
    const zh = language === 'zh-CN';
    const context = meta?.context || {};
    const maturity = context.maturity || {};
    const itemWindow = context.itemCurrentWindow || {};
    const campaignMetrics = context.campaignMetrics || {};
    const current7d = campaignMetrics.current7d || {};
    const economics = campaignMetrics.economics || {};
    const items = Array.isArray(itemWindow.items) ? itemWindow.items : [];
    if (!items.length && !Object.keys(campaignMetrics).length) return '';

    const observed = Number(maturity.observedCalendarDays ?? maturity.observedDays7d);
    const minDays = Number(maturity.minimumObservationDays || 7);
    const orders = Number(maturity.directOrdersSinceEpoch ?? maturity.directOrders7d);
    const orderRef = Number(maturity.weeklyOrderReference || 25);
    const mature = maturity.sampleMature === true ||
      (Number.isFinite(observed) && observed >= minDays && Number.isFinite(orders) && orders >= orderRef);
    const operationLinked = skillOperationHistoryLinked(meta);

    const parts = [];
    if (report?.stage === 'LEARNING') {
      parts.push(zh
        ? `当前仍处学习期（${int(observed)}/${int(minDays)} 天，${int(orders)}/${int(orderRef)} 直接订单）。`
        : `The campaign is still in Learning (${int(observed)}/${int(minDays)} days, ${int(orders)}/${int(orderRef)} Direct Orders).`);
    } else if (mature && !operationLinked) {
      parts.push(zh
        ? '当前样本量已成熟，但操作记录尚未关联，无法确认观察窗口内没有结构性调整，因此稳定性待确认。'
        : 'The sample is mature, but operation history is not linked, so structural changes inside the window cannot be ruled out and stability remains unconfirmed.');
    } else {
      parts.push(zh
        ? `当前处于${stageDisplay(report?.stage, language)}。`
        : `The campaign is currently ${stageDisplay(report?.stage, language)}.`);
    }

    const broadRoas = Number(current7d.broadRoas);
    const requiredBroadRoas = Number(economics.requiredBroadRoasForSpendLimit);
    const spendLimit = Number(economics.adSpendRatioLimit);
    if (Number.isFinite(broadRoas) && Number.isFinite(requiredBroadRoas) && Number.isFinite(spendLimit)) {
      const meets = broadRoas >= requiredBroadRoas;
      // 标签口径遵循 web/shopee-metric-labels.js：广告组总额口径用「广告组 ROAS / Ad Group ROAS」，
      // 与表头的「ROAS（广告组总额）」一致，并与「Direct ROAS」明确区分；
      // 不再使用已被 test/shopee-metric-labels.test.cjs 契约废止的旧前缀式标签。
      parts.push(zh
        ? `广告组 ROAS ${broadRoas.toFixed(2)}${meets ? '满足' : '未满足'}广告花费占比上限 ${(spendLimit * 100).toFixed(1).replace(/\.0$/, '')}% 对应的最低 ROAS ${requiredBroadRoas.toFixed(2)} 经营约束。`
        : `Ad Group ROAS ${broadRoas.toFixed(2)} ${meets ? 'meets' : 'does not meet'} the minimum ROAS ${requiredBroadRoas.toFixed(2)} implied by the ${(spendLimit * 100).toFixed(1).replace(/\.0$/, '')}% ad-spend-ratio limit.`);
    }

    const core = items
      .filter(item => Number(item?.directOrders || 0) > 0)
      .sort((a, b) => Number(b?.directOrders || 0) - Number(a?.directOrders || 0))[0];
    if (core) {
      const itemId = String(core.itemId ?? '');
      const name = skillItemName(host, itemId) || `#${itemId}`;
      const assessment = (Array.isArray(report?.skuAssessments) ? report.skuAssessments : [])
        .find(row => String(row?.itemId ?? '') === itemId);
      const stage = assessment?.trafficStage || '';
      const spendShare = Number(core?.shares?.spendShare);
      const orderShare = Number(core?.shares?.directOrderShare);
      parts.push(zh
        ? `${name} 是当前${stage ? ` ${stage} ` : ' '}核心转化 SKU（${int(core.directOrders)} 个直接订单${Number.isFinite(spendShare) ? `，花费份额 ${(spendShare * 100).toFixed(1)}%` : ''}${Number.isFinite(orderShare) ? `，直接订单份额 ${(orderShare * 100).toFixed(1)}%` : ''}）。`
        : `${name} is the current ${stage ? `${stage} ` : ''}conversion core with ${int(core.directOrders)} Direct Orders${Number.isFinite(spendShare) ? `, ${(spendShare * 100).toFixed(1)}% Spend Share` : ''}${Number.isFinite(orderShare) ? `, and ${(orderShare * 100).toFixed(1)}% Direct Order Share` : ''}.`);
    }

    const zeroOrderSpendItems = items
      .filter(item => Number(item?.directOrders || 0) === 0 && Number(item?.expense || 0) > 0)
      .sort((a, b) => Number(b?.shares?.spendShare || 0) - Number(a?.shares?.spendShare || 0));
    const zeroOrderSpendShare = zeroOrderSpendItems.reduce((sum, item) => sum + Number(item?.shares?.spendShare || 0), 0);
    if (zeroOrderSpendItems.length && zeroOrderSpendShare > 0) {
      const largest = zeroOrderSpendItems[0];
      const largestId = String(largest.itemId ?? '');
      const largestName = skillItemName(host, largestId) || `#${largestId}`;
      const largestShare = Number(largest?.shares?.spendShare || 0);
      parts.push(zh
        ? `当前无直接订单 SKU 合计占 ${(zeroOrderSpendShare * 100).toFixed(1)}% 花费，其中 ${largestName} 占 ${(largestShare * 100).toFixed(1)}%，是当前最主要的无转化消耗点。`
        : `SKUs with zero Direct Orders consume ${(zeroOrderSpendShare * 100).toFixed(1)}% of spend in total; ${largestName} is the largest zero-conversion spend point at ${(largestShare * 100).toFixed(1)}%.`);
    }

    const gate = Array.isArray(report?.actionGates) ? report.actionGates[0] : null;
    if (!operationLinked && mature) {
      parts.push(zh ? '在操作记录补齐前，暂不确认稳定期，也暂不做结构性调整。' : 'Until operation history is linked, do not confirm STABLE or make a structural change.');
    } else if (gate?.reason) {
      parts.push(String(gate.reason));
    }
    return parts.join('');
  }

  function skillReportContextHtml(report, meta, language) {
    const zh = language === 'zh-CN';
    const period = meta?.period || report?.period || {};
    const context = meta?.context || {};
    const maturity = context.maturity || {};
    const timeContext = context.timeContext || {};
    const quality = context.dataQuality || {};
    const endDate = String(period.endDate || period.end_date || '').slice(0, 10);
    const startDate = String(period.startDate || period.start_date || '').slice(0, 10);
    const epoch = timeContext.learningEpoch || {};
    const epochStart = epoch.available === true ? String(epoch.startDate || '').slice(0, 10) : '';
    const latest7Start = endDate ? addIsoDays(endDate, -6) : '';
    const judgmentStart = epochStart && latest7Start && epochStart > latest7Start ? epochStart : latest7Start;
    const observed = Number(maturity.observedCalendarDays ?? maturity.observedDays7d);
    const minDays = Number(maturity.minimumObservationDays || 7);
    const orders = Number(maturity.directOrdersSinceEpoch ?? maturity.directOrders7d);
    const orderRef = Number(maturity.weeklyOrderReference || 25);
    const operationRows = Number(quality.operationHistoryRows || 0);
    const operationLinked = skillOperationHistoryLinked(meta);
    const chips = [];
    if (startDate && endDate) chips.push(`${zh ? '报告周期' : 'Report period'} ${esc(startDate)}–${esc(endDate)}`);
    if (judgmentStart && endDate) chips.push(`${zh ? '当前判断窗口' : 'Current decision window'} ${esc(judgmentStart)}–${esc(endDate)}`);
    if (Number.isFinite(observed) && Number.isFinite(orders)) chips.push(`${zh ? '成熟度' : 'Maturity'} ${int(observed)}/${int(minDays)} ${zh ? '天' : 'days'} · ${int(orders)}/${int(orderRef)} ${zh ? '直接订单' : 'Direct Orders'}`);
    chips.push(operationLinked
      ? `${zh ? '操作记录' : 'Operations'} ${operationRows} ${zh ? '条' : ''}`
      : (zh ? '操作记录未关联' : 'Operation history not linked'));
    return chips.length ? `<div class="skill-report-context">${chips.map((item, index) => `<span class="${!operationLinked && index === chips.length - 1 ? 'warn' : ''}">${item}</span>`).join('')}</div>` : '';
  }

  function skillReportHtml(report, language = 'zh-CN', host = null, meta = null) {
    const copy = skillCopy(language);
    const zh = language === 'zh-CN';
    if (!report) return `<div class="empty-inline">${zh ? 'Skill 没有返回报告。' : 'Skill returned no report.'}</div>`;
    const contextHtml = skillReportContextHtml(report, meta, language);

    const facts = Array.isArray(report.facts) ? report.facts : [];
    const inferences = Array.isArray(report.inferences) ? report.inferences : [];
    const hypotheses = Array.isArray(report.hypotheses) ? report.hypotheses : [];
    const skuAssessments = Array.isArray(report.skuAssessments) ? report.skuAssessments : [];
    const actionGates = Array.isArray(report.actionGates) ? report.actionGates : [];
    const nextValidation = Array.isArray(report.nextValidation) ? report.nextValidation : [];
    const limitations = Array.isArray(report.limitations) ? report.limitations : [];

    const primaryInference = inferences.find(item => !/maturity|成熟度|学习周期/i.test(String(item?.statement || ''))) || inferences[0];
    const operationalConclusion = skillOperationalConclusion(report, meta, host, language);
    const conclusion = operationalConclusion || primaryInference?.statement || actionGates[0]?.reason || facts[0]?.statement || copy.noConclusion;
    const supportingInferences = operationalConclusion ? [] : inferences.filter(item => item !== primaryInference).slice(0, 3);
    const evidenceHtml = facts.length
      ? `<div class="skill-evidence-list">${facts.slice(0, 6).map((item, index) => `<div class="skill-evidence-item"><span>${index + 1}</span><p>${esc(item?.statement || '')}</p></div>`).join('')}</div>`
      : `<div class="skill-empty-note">${esc(copy.noConclusion)}</div>`;

    const skuHtml = skuAssessments.length
      ? `<div class="skill-sku-grid">${skuAssessments.slice(0, 8).map(item => {
          const itemId = String(item?.itemId ?? '');
          const name = skillItemName(host, itemId);
          const summary = item?.signal?.summary || item?.confidence?.summary || item?.scaleStability?.summary || '';
          return `<div class="skill-sku-card">
            <div class="skill-sku-card-head"><div><strong>${esc(name || ('#' + itemId))}</strong><small>${name ? esc(itemId) : ''}</small></div><span class="skill-traffic-stage stage-${esc(String(item?.trafficStage || '').toLowerCase())}">${esc(item?.trafficStage || '—')}</span></div>
            <div class="skill-sku-role">${esc(skillRoleDisplay(item?.candidateRole, language))}</div>
            ${summary ? `<p>${esc(summary)}</p>` : ''}
          </div>`;
        }).join('')}</div>`
      : `<div class="skill-empty-note">${esc(copy.noSku)}</div>`;

    const riskHtml = hypotheses.length
      ? `<div class="skill-risk-list">${hypotheses.slice(0, 5).map(item => `<div class="skill-risk-item"><strong>${esc(item?.statement || '')}</strong><p><span>${zh ? '验证' : 'Validate'}</span>${esc(item?.validation || '')}</p></div>`).join('')}</div>`
      : `<div class="skill-empty-note">${esc(zh ? '当前没有需要单独验证的高优先级假设。' : 'No high-priority hypothesis requires separate validation right now.')}</div>`;

    const gateHtml = actionGates.length
      ? `<div class="skill-action-gates">${actionGates.slice(0, 4).map(gate => {
          const label = gate?.allowed ? (zh ? '当前建议' : 'Current recommendation') : (zh ? '暂不调整' : 'Hold');
          return `<div class="skill-action-gate ${gate?.allowed ? 'allowed' : 'blocked'}"><span>${label}</span><p>${esc(gate?.reason || gate?.code || '')}</p></div>`;
        }).join('')}</div>`
      : '';

    const nextHtml = nextValidation.length
      ? `<ol class="skill-next-list">${nextValidation.slice(0, 6).map(item => `<li>${esc(item)}</li>`).join('')}</ol>`
      : `<div class="skill-empty-note">${esc(zh ? '当前没有额外验证动作。' : 'No additional validation action is required.')}</div>`;

    const limitationHtml = limitations.length
      ? `<details class="skill-limitations"><summary>${esc(copy.limitations)} · ${limitations.length}</summary><ul>${limitations.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>`
      : '';

    return `<section class="skill-report-card">
      <div class="skill-report-head"><div><span class="skill-report-kicker">${zh ? 'AI 运营诊断' : 'AI OPERATIONS DIAGNOSIS'}</span><strong>Shopee GMV Max Skill</strong></div><span class="skill-report-stage">${esc(skillReportStageDisplay(report, meta, language))}</span></div>
      ${contextHtml}
      <div class="skill-report-hero"><span>${esc(copy.conclusion)}</span><p>${esc(conclusion)}</p>${supportingInferences.length ? `<ul class="skill-conclusion-support">${supportingInferences.map(item => `<li>${esc(item?.statement || '')}</li>`).join('')}</ul>` : ''}</div>
      <div class="skill-report-section"><div class="skill-report-section-head"><strong>${esc(copy.evidence)}</strong><span>${facts.length}</span></div>${evidenceHtml}</div>
      <div class="skill-report-section"><div class="skill-report-section-head"><strong>${esc(copy.skuStructure)}</strong><span>${skuAssessments.length}</span></div>${skuHtml}</div>
      <div class="skill-report-section"><div class="skill-report-section-head"><strong>${esc(copy.risk)}</strong><span>${hypotheses.length}</span></div>${riskHtml}</div>
      <div class="skill-report-section skill-report-actions"><div class="skill-report-section-head"><strong>${esc(copy.nextValidation)}</strong><span>${actionGates.length + nextValidation.length}</span></div>${gateHtml}${nextHtml}</div>
      ${limitationHtml}
    </section>`;
  }

  function skillProgressHtml(job, language, displayProgress = null) {
    const copy = skillCopy(language);
    const progress = Math.max(0, Math.min(100, Number(displayProgress ?? job?.progress ?? 0)));
    const stageText = copy.stages[job?.stage] || job?.message || copy.generating;
    return `<div class="skill-progress-card">
      <div class="skill-progress-head"><strong>${esc(copy.generating)}</strong><span>${Math.round(progress)}%</span></div>
      <div class="skill-progress-track"><span style="width:${progress}%"></span></div>
      <div class="skill-progress-stage">${esc(stageText)}</div>
    </div>`;
  }

  async function pollSkillJob({ jobId, shopId, host, language }) {
    let displayProgress = 3;
    while (true) {
      const payload = await api(`/api/shopee-analytics/skill-jobs/${encodeURIComponent(jobId)}?shop_id=${shopId}`);
      const job = payload.job || {};
      const backendProgress = Number(job.progress || 0);
      if (job.stage === 'MODEL_GENERATING') displayProgress = Math.min(79, Math.max(displayProgress + 1, backendProgress));
      else displayProgress = Math.max(displayProgress, backendProgress);
      host.innerHTML = skillProgressHtml(job, language, displayProgress);
      if (job.status === 'SUCCEEDED') return job.result;
      if (job.status === 'FAILED') throw new Error(job.errorMessage || 'Skill job failed');
      await skillDelay(750);
    }
  }

  async function startSkillJob({ url, body, host, button, shopId, language }) {
    button.disabled = true;
    button.textContent = language === 'zh-CN' ? '生成中…' : 'Generating…';
    host.innerHTML = skillProgressHtml({ progress:3, stage:'QUEUED' }, language, 3);
    try {
      const created = await postApi(url, { ...body, language });
      const jobId = created.job?.id;
      if (!jobId) throw new Error('Skill job id is missing');
      const result = await pollSkillJob({ jobId, shopId, host, language });
      host.innerHTML = skillReportHtml(result?.report, language, host);
      return result;
    } catch (error) {
      const copy = skillCopy(language);
      host.innerHTML = `<div class="empty-inline">${esc(copy.failed)}：${esc(humanizeSkillError(error))}</div>`;
      return null;
    } finally {
      button.disabled = false;
      button.textContent = skillUiLanguage() === 'en-US' ? 'Generate analysis' : '生成分析';
    }
  }

  async function runSkillAnalysisV2(button) {
    const ctx = selectedContext();
    const campaignId = Number(button?.dataset?.generateSkillAnalysis || 0);
    const host = button?.closest('.product-ad-detail')?.querySelector('.skill-report-host') || button?.parentElement?.nextElementSibling;
    if (!ctx.shopId || !campaignId || !ctx.startDate || !ctx.endDate || !host) return;
    const language = await chooseSkillReportLanguage();
    if (!language) return;
    await startSkillJob({
      url: `/api/shopee-analytics/skill-jobs/campaigns/${campaignId}?shop_id=${ctx.shopId}`,
      body:{ start_date:ctx.startDate, end_date:ctx.endDate, reason:'MANUAL_UI' },
      host, button, shopId:ctx.shopId, language,
    });
  }

  async function loadLatestAdGroupSkillReport({ promotionKey, host, quiet = false }) {
    const ctx = selectedContext();
    if (!ctx.shopId || !promotionKey || !host) return null;
    if (!quiet && !host.innerHTML.trim()) host.innerHTML = '<div class="skill-report-loading">正在读取最近一次分析报告…</div>';
    try {
      const payload = await api(`/api/shopee-analytics/ad-groups/skill-report?${new URLSearchParams({
        shop_id:String(ctx.shopId), promotion_key:promotionKey,
        start_date:ctx.startDate, end_date:ctx.endDate,
      })}`);
      host.innerHTML = skillReportHtml(payload.report, skillUiLanguage(), host, payload);
      return payload;
    } catch (error) {
      if (/SKILL_REPORT_NOT_FOUND/.test(String(error?.message || error))) {
        if (!quiet) host.innerHTML = '';
        return null;
      }
      if (!quiet) host.innerHTML = `<div class="empty-inline">读取最近分析报告失败：${esc(error?.message || error)}</div>`;
      return null;
    }
  }

  async function runAdGroupSkillAnalysisV2(button) {
    const ctx = selectedContext();
    const encodedKey = String(button?.dataset?.generateAdGroupSkill || '');
    const promotionKey = encodedKey ? decodeURIComponent(encodedKey) : '';
    const host = button?.closest('.ad-group-modal-content')?.querySelector('.skill-report-host');
    if (!ctx.shopId || !promotionKey || !ctx.startDate || !ctx.endDate || !host) return;
    const language = await chooseSkillReportLanguage();
    if (!language) return;
    const result = await startSkillJob({
      url: `/api/shopee-analytics/skill-jobs/ad-groups?shop_id=${ctx.shopId}`,
      body:{ promotion_key:promotionKey, start_date:ctx.startDate, end_date:ctx.endDate, reason:'MANUAL_AD_GROUP_UI' },
      host, button, shopId:ctx.shopId, language,
    });
    if (result) await loadLatestAdGroupSkillReport({ promotionKey, host, quiet:true });
  }

  function operationTypeDisplay(type, language = skillUiLanguage()) {
    const zh = language === 'zh-CN';
    const labels = zh ? {
      CAMPAIGN_SETTING_CHANGE:'广告设置变更', CAMPAIGN_CREATED:'创建广告',
      BUDGET_CHANGE:'调整预算', TARGET_ROAS_CHANGE:'调整 Target ROAS',
      STATUS_CHANGE:'状态变更', ITEM_ADDED:'新增商品', ITEM_REMOVED:'移除商品',
      RAPID_BOOST_CHANGE:'快速起量变更',
    } : {
      CAMPAIGN_SETTING_CHANGE:'Campaign setting change', CAMPAIGN_CREATED:'Campaign created',
      BUDGET_CHANGE:'Budget change', TARGET_ROAS_CHANGE:'Target ROAS change',
      STATUS_CHANGE:'Status change', ITEM_ADDED:'Item added', ITEM_REMOVED:'Item removed',
      RAPID_BOOST_CHANGE:'Rapid Boost change',
    };
    return labels[type] || type || (zh ? '操作' : 'Operation');
  }

  function operationValue(key, value) {
    if (value === null || value === undefined || value === '') return '—';
    if (/budget/i.test(key) && present(value)) return money2(value);
    if (/roas/i.test(key) && present(value)) return fixed2(value);
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  function operationDetails(row, language = skillUiLanguage()) {
    const zh = language === 'zh-CN';
    const before = row?.before && typeof row.before === 'object' ? row.before : {};
    const after = row?.after && typeof row.after === 'object' ? row.after : {};
    const labels = zh ? {
      campaignBudget:'日预算', dailyBudget:'日预算', budget:'预算', targetRoas:'Target ROAS',
      biddingMethod:'出价方式', status:'状态', rapidBoost:'快速起量', itemCount:'商品数',
    } : {
      campaignBudget:'Daily budget', dailyBudget:'Daily budget', budget:'Budget', targetRoas:'Target ROAS',
      biddingMethod:'Bidding method', status:'Status', rapidBoost:'Rapid Boost', itemCount:'Items',
    };
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const changed = keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
    const parts = changed.slice(0, 6).map(key =>
      `${labels[key] || key}: ${operationValue(key, before[key])} → ${operationValue(key, after[key])}`);
    if (parts.length) return parts.join(' · ');
    return String(row?.reason || row?.eventTypeRaw || row?.operationType || '—');
  }

  async function openAdGroupOperationHistory(button) {
    const ctx = selectedContext();
    const groupStartDate = String(button?.dataset?.groupStartDate || '');
    const itemCount = Number(button?.dataset?.itemCount || 0);
    if (!ctx.shopId || !ctx.endDate || !groupStartDate) return;

    const root = document.createElement('div');
    root.className = 'admin-modal-backdrop operation-history-backdrop';
    root.innerHTML = `<section class="admin-modal operation-history-modal" role="dialog" aria-modal="true">
      <div class="admin-modal-head">
        <div><h2>操作记录</h2><p>用于解释分析窗口、学习周期和广告组结构变化。</p></div>
        <button class="admin-close" type="button" data-operation-close>×</button>
      </div>
      <div class="operation-history-filters">
        <span>日期</span>
        <button type="button" class="operation-range active" data-operation-range="period">当前分析周期</button>
        <button type="button" class="operation-range" data-operation-range="7">最近7天</button>
        <button type="button" class="operation-range" data-operation-range="30">最近30天</button>
      </div>
      <div class="operation-history-status"></div>
      <div class="operation-history-body"><div class="skill-report-loading">正在读取操作记录…</div></div>
    </section>`;
    document.body.appendChild(root);

    const close = () => root.remove();
    root.querySelector('[data-operation-close]')?.addEventListener('click', close);
    root.addEventListener('click', event => { if (event.target === root) close(); });

    const load = async mode => {
      const startDate = mode === '7' ? addIsoDays(ctx.endDate, -6)
        : mode === '30' ? addIsoDays(ctx.endDate, -29)
        : ctx.startDate;
      const body = root.querySelector('.operation-history-body');
      const status = root.querySelector('.operation-history-status');
      if (body) body.innerHTML = '<div class="skill-report-loading">正在读取操作记录…</div>';
      try {
        const params = new URLSearchParams({
          shop_id:String(ctx.shopId), group_start_date:groupStartDate,
          item_count:String(itemCount), start_date:startDate, end_date:ctx.endDate,
        });
        const payload = await api(`/api/shopee-analytics/ad-groups/operations?${params}`);
        const linked = Boolean(payload.operationCampaignId);
        if (status) {
          status.innerHTML = linked
            ? `<span class="operation-link-status linked">已关联 Campaign #${esc(payload.operationCampaignId)}</span><span>${esc(startDate)} → ${esc(ctx.endDate)}</span>`
            : `<span class="operation-link-status warn">尚未关联 Shopee Operation History</span><span>匹配状态：${esc(payload.match || 'NOT_FOUND')}</span>`;
        }
        const rows = Array.isArray(payload.operations) ? payload.operations : [];
        if (!body) return;
        if (!linked) {
          body.innerHTML = `<div class="operation-history-empty"><strong>这个广告组目前没有可靠的操作记录关联。</strong><p>系统不会把其他 Campaign 的操作硬套进来。请导入这个广告组对应的 Shopee Operation History 报表后再分析 Epoch / 操作前后表现。</p></div>`;
          return;
        }
        if (!rows.length) {
          body.innerHTML = '<div class="operation-history-empty"><strong>该时间范围没有操作记录。</strong><p>可以切换到最近30天查看更早的记录。</p></div>';
          return;
        }
        body.innerHTML = `<div class="operation-history-table-wrap"><table class="operation-history-table">
          <thead><tr><th>更新时间</th><th>操作人</th><th>事件类型</th><th>详情</th></tr></thead>
          <tbody>${[...rows].reverse().map(row => `<tr>
            <td><strong>${esc(row.effectiveDate || '')}</strong><small>${esc(row.effectiveTime || '')}</small></td>
            <td>${esc(row.operatorRaw || row.actorType || row.platformRaw || 'System')}</td>
            <td><span class="operation-event-pill">${esc(operationTypeDisplay(row.operationType))}</span></td>
            <td>${esc(operationDetails(row))}</td>
          </tr>`).join('')}</tbody></table></div>`;
      } catch (error) {
        if (body) body.innerHTML = `<div class="operation-history-empty"><strong>操作记录读取失败</strong><p>${esc(error?.message || error)}</p></div>`;
      }
    };

    root.querySelectorAll('[data-operation-range]').forEach(rangeButton => rangeButton.addEventListener('click', () => {
      root.querySelectorAll('[data-operation-range]').forEach(node => node.classList.toggle('active', node === rangeButton));
      load(rangeButton.dataset.operationRange || 'period');
    }));
    await load('period');
  }

  async function loadShopDirectoryV2() {
    try {
      const payload = await api('/api/shopee-analytics/shops');
      shopDirectory = payload.shops || [];
    } catch {
      shopDirectory = [];
    }
  }

  async function loadProductCardOverviewV2() {
    const ctx = selectedContext();
    const summary = $('#productCardSummaryV2');
    const rowsEl = $('#productCardDailyRowsV2');
    const coverage = $('#productCardCoverageV2');
    const evidenceEl = $('#productCardEvidenceV2');
    const hourlyRowsEl = $('#productCardHourlyRowsV2');
    const hourlyCoverage = $('#productCardHourlyCoverageV2');
    if (!summary || !rowsEl || !coverage) return;
    if (!ctx.shopIds.length || !ctx.startDate || !ctx.endDate) {
      lastOverviewPayload = null;
      summary.innerHTML = '';
      if (evidenceEl) evidenceEl.textContent = '';
      const dailyChartEl = $('#productCardDailyChartV2');
      const hourlyChartEl = $('#productCardHourlyChartV2');
      if (dailyChartEl) dailyChartEl.innerHTML = '';
      if (hourlyChartEl) hourlyChartEl.innerHTML = '';
      rowsEl.innerHTML = `<tr><td colspan="${OVERVIEW_COLS}" class="empty">请选择店铺与日期范围。</td></tr>`;
      if (hourlyRowsEl) hourlyRowsEl.innerHTML = `<tr><td colspan="${HOURLY_OVERVIEW_METRICS.length + 1}" class="empty">请选择店铺与日期范围。</td></tr>`;
      if (hourlyCoverage) hourlyCoverage.textContent = '等待店铺';
      coverage.textContent = '等待店铺';
      return;
    }
    const previousRange = comparisonRange(ctx.startDate, ctx.endDate);
    const makeParams = (startDate, endDate, includeStatus = true) => {
      const params = new URLSearchParams({
        ...(ctx.shopId ? { shop_id: String(ctx.shopId) } : { shop_ids: ctx.shopIds.join(',') }),
        start_date: startDate,
        end_date: endDate,
      });
      if (!includeStatus) params.set('include_status', '0');
      return params;
    };
    const [data, previousData] = await Promise.all([
      api(`/api/shopee-analytics/product-ads/overview?${makeParams(ctx.startDate, ctx.endDate)}`),
      api(`/api/shopee-analytics/product-ads/overview?${makeParams(previousRange.startDate, previousRange.endDate, false)}`),
    ]);
    lastOverviewPayload = data;
    const contextEl = $('#productCardContextV2');
    if (contextEl) contextEl.textContent = ctx.shopId ? (ctx.shop?.displayName || `店铺 #${ctx.shopId}`) : `全部 ${ctx.shopIds.length} 店汇总`;
    const current = summaryModel(data.summary || {});
    const previous = summaryModel(previousData.summary || {});
    const daily = data.daily || [];
    const priorDaily = previousData.daily || [];
    const days = rangeDays(ctx.startDate, ctx.endDate);
    coverage.textContent = data.dataAvailable ? `${int(daily.length)} 天` : '暂无API汇总';
    coverage.className = `pill ${data.dataAvailable ? 'good' : 'warn'}`;
    const primaryCards = SUMMARY_PRIMARY_METRICS
      .map(config => summaryCardHtml(config, current, previous, days, data))
      .join('');
    const efficiencyCards = SUMMARY_EFFICIENCY_METRICS
      .map(config => summaryCardHtml(config, current, previous, days, data))
      .join('');
    const directCards = SUMMARY_DIRECT_METRICS
      .map(config => summaryCardHtml(config, current, previous, days, data))
      .join('');
    const extraCards = SUMMARY_EXTRA_METRICS
      .map(config => summaryCardHtml(config, current, previous, days, data))
      .join('');
    summary.innerHTML = `
      <div class="kpi-grid product-card-primary-metrics">${primaryCards}</div>
      <div class="product-card-summary-divider" aria-hidden="true"></div>
      <div class="kpi-grid product-card-efficiency-metrics">${efficiencyCards}</div>
      <div class="product-card-summary-divider" aria-hidden="true"></div>
      <div class="kpi-grid product-card-efficiency-metrics">${directCards}${extraCards}</div>`;
    if (evidenceEl) {
      const scopeNote = data.scope === 'ALL_SELECTED_SHOPS'
        ? `<div class="product-card-source">全部 ${int(data.shopCount)} 店 · 金额按系统汇率折算为人民币（CNY）后汇总${data.shopCoverage?.shopsWithoutData?.length ? ` · ${int(data.shopCoverage.shopsWithoutData.length)} 店当前周期无数据` : ''}</div>`
        : '';
      evidenceEl.innerHTML = scopeNote + renderAttributionEvidence(data);
    }
    const dailyChartEl = $('#productCardDailyChartV2');
    if (dailyChartEl) dailyChartEl.innerHTML = data.dataAvailable ? dailyTrendChart(daily) : '';
    const hourly = data.hourly || [];
    const hourlyChartEl = $('#productCardHourlyChartV2');
    if (hourlyChartEl) hourlyChartEl.innerHTML = hourly.length ? hourlyExpenseChart(hourly) : '';
    if (hourlyCoverage) {
      hourlyCoverage.textContent = hourly.length ? `${hourly.length} 个时段` : '暂无分时数据';
      hourlyCoverage.className = `pill ${hourly.length ? 'good' : 'warn'}`;
    }
    if (hourlyRowsEl) {
      const peakHour = peakHourOf(hourly);
      hourlyRowsEl.innerHTML = hourly.length
        ? hourly.map(row => `<tr${Number(row.hour) === peakHour ? ' class="hourly-peak-row"' : ''}><td>${String(row.hour).padStart(2, '0')}:00${Number(row.hour) === peakHour ? '<span class="hourly-peak-badge">峰值</span>' : ''}</td>${HOURLY_OVERVIEW_METRICS.map(([, key, formatter]) => metricTd(row[key], formatter)).join('')}</tr>`).join('')
        : `<tr><td colspan="${HOURLY_OVERVIEW_METRICS.length + 1}" class="empty">当前周期暂无小时级广告表现（同步任务运行后展示）。</td></tr>`;
    }
    if (!data.dataAvailable) {
      rowsEl.innerHTML = `<tr><td colspan="${OVERVIEW_COLS}" class="empty">当前周期暂无 Product Card ${ctx.shopId ? '店铺级' : '全部店铺'}汇总。</td></tr>`;
      return;
    }
    const dayMap = new Map([...priorDaily, ...daily].map(row => [row.eventDate, row]));
    rowsEl.innerHTML = daily.map(row => {
      const previousDay = dayMap.get(addIsoDays(row.eventDate, -1)) || {};
      return `<tr><td>${esc(row.eventDate)}</td>${OVERVIEW_METRICS.map(([, key, formatter]) => metricTd(row[key], formatter, previousDay[key])).join('')}</tr>`;
    }).join('');
  }

  function updatePagerUi(type, total, page, totalPages) {
    const info = document.querySelector(`[data-ad-page-info="${type}"]`);
    if (info) info.textContent = total ? `第 ${page} / ${totalPages} 页 · 共 ${int(total)} 条` : '共 0 条';
    const prev = document.querySelector(`[data-ad-page="prev"][data-ad-page-type="${type}"]`);
    const next = document.querySelector(`[data-ad-page="next"][data-ad-page-type="${type}"]`);
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= totalPages;
  }

  function ensureListPagers() {
    Object.entries(LIST_CONFIG).forEach(([type, cfg]) => {
      const panel = $(cfg.panel);
      if (!panel || panel.querySelector(`[data-ad-pager="${type}"]`)) return;
      if (type === 'groups' && !$('#adGroupCount')) {
        const head = panel.querySelector('.panel-head');
        const badge = document.createElement('span');
        badge.id = 'adGroupCount';
        badge.className = 'pill';
        badge.textContent = '0';
        const importBtn = $('#openAdGroupImportBtn');
        if (importBtn) head?.insertBefore(badge, importBtn); else head?.appendChild(badge);
      }
      const pager = document.createElement('div');
      pager.className = 'ad-list-pager';
      pager.dataset.adPager = type;
      pager.innerHTML = `<span class="ad-list-pager-info" data-ad-page-info="${type}">—</span>
        <div class="ad-list-pager-actions">
          <button type="button" class="ghost" data-ad-page="prev" data-ad-page-type="${type}">上一页</button>
          <button type="button" class="ghost" data-ad-page="next" data-ad-page-type="${type}">下一页</button>
          <label class="ad-list-pager-size">每页 <select data-ad-page-size="${type}">
            <option value="20">20</option><option value="50">50</option><option value="100">100</option><option value="0">全部</option>
          </select></label>
          <button type="button" class="ghost ad-export-btn" data-export-csv="${type}">导出 CSV</button>
        </div>`;
      const head = panel.querySelector('.panel-head');
      if (head) head.insertAdjacentElement('afterend', pager); else panel.insertBefore(pager, panel.firstChild);
      const select = pager.querySelector('[data-ad-page-size]');
      if (select) select.value = String(listPageState[type].size);
    });
  }

  function adDiagnosisCell({ expense, orders, roas, targetRoas }) {
    const spend = Number(expense) || 0;
    const orderCount = Number(orders) || 0;
    const roasValue = present(roas) ? Number(roas) : null;
    const target = present(targetRoas) && Number(targetRoas) > 0 ? Number(targetRoas) : null;
    if (spend <= 0 && orderCount === 0) return { sort: 4, html: '<span class="ad-diag-pill neutral" title="所选周期没有花费与订单">无消耗</span>' };
    if (spend > 0 && orderCount === 0) return { sort: 0, html: `<span class="ad-diag-pill danger" title="花费 ${money2(spend)}、0 订单：建议检查或暂停">有花费无订单</span>` };
    if (target !== null && roasValue !== null && roasValue < target) return { sort: 1, html: `<span class="ad-diag-pill warn" title="ROAS ${fixed2(roasValue)} 低于 Target ${fixed2(target)}">低于 Target</span>` };
    if (target !== null && roasValue !== null) return { sort: 2, html: `<span class="ad-diag-pill good" title="ROAS ${fixed2(roasValue)} ≥ Target ${fixed2(target)}">达标</span>` };
    return { sort: 3, html: `<span class="ad-diag-pill good" title="有 ${int(orderCount)} 个订单">有转化</span>` };
  }

  function compactMoney(value) {
    const n = Number(value) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
    return n.toFixed(0);
  }

  function dailyTrendChart(rows) {
    // 总览日表是平铺字段；单品详情的 daily 是 { eventDate, performance }，这里统一口径。
    const list = (rows || []).map(row => {
      if (!row) return null;
      const p = row.performance || row;
      return {
        eventDate: row.eventDate || row.event_date,
        expense: p.expense,
        broadGmv: p.broadGmv,
        broadRoas: p.broadRoas,
      };
    }).filter(row => row && row.eventDate);
    if (!list.length) return '';
    const data = list.slice(-30);
    const width = 680, height = 180, padL = 48, padR = 12, padT = 14, padB = 24;
    const pw = width - padL - padR, ph = height - padT - padB;
    const maxMoney = Math.max(1, ...data.map(r => Math.max(Number(r.expense) || 0, Number(r.broadGmv) || 0)));
    const maxRoas = Math.max(1, ...data.map(r => Number(r.broadRoas) || 0));
    const step = pw / data.length;
    const barW = Math.max(2, Math.min(8, step * 0.32));
    const yMoney = value => padT + ph - (Math.max(0, Number(value) || 0) / maxMoney) * ph;
    const yRoas = value => padT + ph - (Math.max(0, Number(value) || 0) / maxRoas) * ph;
    const grid = [0, 0.5, 1].map(ratio => {
      const y = padT + ph - ratio * ph;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#ececef" stroke-width="1"/>`
        + `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#86868b">${esc(compactMoney(maxMoney * ratio))}</text>`;
    }).join('');
    const bars = data.map((row, index) => {
      const x = padL + index * step;
      const expense = Number(row.expense) || 0;
      const gmv = Number(row.broadGmv) || 0;
      const title = `${row.eventDate} 花费 ${money2(expense)} · 销售额 ${money2(gmv)} · ROAS ${fixed2(row.broadRoas)}`;
      return `<g><title>${esc(title)}</title>`
        + `<rect x="${(x + step / 2 - barW - 0.5).toFixed(1)}" y="${yMoney(expense).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, padT + ph - yMoney(expense)).toFixed(1)}" rx="1.5" fill="#f59e0b"/>`
        + `<rect x="${(x + step / 2 + 0.5).toFixed(1)}" y="${yMoney(gmv).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, padT + ph - yMoney(gmv)).toFixed(1)}" rx="1.5" fill="#3478f6"/></g>`;
    }).join('');
    const roasPoints = data.map((row, index) => `${(padL + index * step + step / 2).toFixed(1)},${yRoas(row.broadRoas).toFixed(1)}`).join(' ');
    const roasLine = data.length > 1 ? `<polyline fill="none" stroke="#10b981" stroke-width="1.8" points="${roasPoints}"/>` : '';
    const dots = data.map((row, index) => `<circle cx="${(padL + index * step + step / 2).toFixed(1)}" cy="${yRoas(row.broadRoas).toFixed(1)}" r="2.2" fill="#10b981"/>`).join('');
    const labelIdx = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
    const xLabels = labelIdx.map(index => `<text x="${(padL + index * step + step / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="9" fill="#86868b">${esc(String(data[index].eventDate).slice(5))}</text>`).join('');
    return `<div class="product-card-chart">
      <div class="product-card-chart-legend">
        <span><i style="background:#f59e0b"></i>${esc(sl('expense'))}</span>
        <span><i style="background:#3478f6"></i>${esc(sl('gmv'))}</span>
        <span><i style="background:#10b981;border-radius:50%"></i>${esc(sl('roas'))}</span>
        <span class="product-card-chart-note">ROAS 峰值 ${fixed2(maxRoas)}</span>
      </div>
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="每日花费、销售额与 ROAS 趋势">
        ${grid}${bars}${roasLine}${dots}${xLabels}
        <line x1="${padL}" y1="${padT + ph}" x2="${width - padR}" y2="${padT + ph}" stroke="#d2d2d7" stroke-width="1"/>
      </svg>
    </div>`;
  }

  function aggregateHourlyRows(rows) {
    const map = new Map();
    (rows || []).forEach(row => {
      const hour = Number(row.hour);
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) return;
      const cur = map.get(hour) || { hour, impressions: 0, clicks: 0, expense: 0, broadOrders: 0, broadGmv: 0, directOrders: 0, directGmv: 0 };
      ['impressions', 'clicks', 'expense', 'broadOrders', 'broadGmv', 'directOrders', 'directGmv']
        .forEach(key => { cur[key] += Number(row[key]) || 0; });
      map.set(hour, cur);
    });
    return [...map.values()].sort((a, b) => a.hour - b.hour);
  }

  function peakHourOf(rows) {
    const agg = aggregateHourlyRows(rows);
    if (!agg.length) return null;
    const byExpense = agg.reduce((best, row) => (row.expense > best.expense ? row : best), agg[0]);
    if (byExpense.expense > 0) return byExpense.hour;
    const byClicks = agg.reduce((best, row) => (row.clicks > best.clicks ? row : best), agg[0]);
    return byClicks.clicks > 0 ? byClicks.hour : null;
  }

  function hourlyExpenseChart(rows) {
    const agg = aggregateHourlyRows(rows);
    if (!agg.length) return '';
    const width = 680, height = 156, padL = 42, padR = 12, padT = 12, padB = 22;
    const pw = width - padL - padR, ph = height - padT - padB;
    const byHour = new Map(agg.map(row => [row.hour, row]));
    const useClicks = agg.every(row => row.expense === 0);
    const maxBar = useClicks
      ? Math.max(1, ...agg.map(row => row.clicks))
      : Math.max(1, ...agg.map(row => row.expense));
    const peak = peakHourOf(agg);
    const step = pw / 24;
    const barW = Math.max(4, step * 0.62);
    const grid = [0, 0.5, 1].map(ratio => {
      const y = padT + ph - ratio * ph;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}" stroke="#ececef" stroke-width="1"/>`
        + `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#86868b">${esc(compactMoney(maxBar * ratio))}</text>`;
    }).join('');
    const bars = Array.from({ length: 24 }, (_, hour) => {
      const row = byHour.get(hour) || { expense: 0, clicks: 0, broadOrders: 0, impressions: 0, broadGmv: 0 };
      const value = useClicks ? row.clicks : row.expense;
      const barHeight = maxBar > 0 ? (value / maxBar) * ph : 0;
      const x = padL + hour * step + (step - barW) / 2;
      const y = padT + ph - barHeight;
      const fill = hour === peak ? '#f97316' : '#93c5fd';
      const title = `${String(hour).padStart(2, '0')}:00 · 花费 ${money2(row.expense)} · 订单 ${int(row.broadOrders)} · 点击 ${int(row.clicks)} · 销售额 ${money2(row.broadGmv)}`;
      return `<g><title>${esc(title)}</title><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, barHeight).toFixed(1)}" rx="2" fill="${fill}"/></g>`;
    }).join('');
    const xLabels = [0, 3, 6, 9, 12, 15, 18, 21].map(hour =>
      `<text x="${(padL + hour * step + step / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="9" fill="#86868b">${String(hour).padStart(2, '0')}</text>`).join('');
    const peakRow = peak != null ? byHour.get(peak) : null;
    return `<div class="product-card-chart">
      <div class="product-card-chart-legend">
        <span><i style="background:#93c5fd"></i>${useClicks ? esc(sl('clicks')) : esc(sl('expense'))}（按小时）</span>
        ${peakRow ? `<span class="product-card-chart-note">峰值 ${String(peak).padStart(2, '0')}:00 · 花费 ${money2(peakRow.expense)} · 订单 ${int(peakRow.broadOrders)}</span>` : ''}
      </div>
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="24 小时广告表现分布">
        ${grid}${bars}
        <line x1="${padL}" y1="${padT + ph}" x2="${width - padR}" y2="${padT + ph}" stroke="#d2d2d7" stroke-width="1"/>
        ${xLabels}
      </svg>
    </div>`;
  }

  function csvCell(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  function exportTableCsv(table, filename) {
    if (!table) return;
    const headCells = Array.from(table.querySelectorAll('thead tr th')).map(th => String(th.textContent || '').trim());
    const lines = [headCells.map(csvCell).join(',')];
    Array.from(table.querySelectorAll('tbody tr')).forEach(tr => {
      if (tr.classList.contains('ad-status-filter-hidden') || tr.classList.contains('ad-page-hidden') || tr.classList.contains('hidden')) return;
      if (tr.querySelector('td.empty')) return;
      const cells = Array.from(tr.children).map(td => {
        if (td.dataset.exportValue !== undefined) return String(td.dataset.exportValue);
        const metric = td.querySelector('.metric-cell > span');
        return String(metric ? metric.textContent : td.textContent).replace(/\s+/g, ' ').trim();
      });
      if (cells.length) lines.push(cells.map(csvCell).join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportCsvFor(key, button) {
    const ctx = selectedContext();
    const tableMap = {
      'overview-daily': '#productCardDailyRowsV2',
      'overview-hourly': '#productCardHourlyRowsV2',
      manual: '#manualAdRows',
      auto: '#autoAdRows',
      groups: '#adGroupRows',
    };
    const baseNames = {
      'overview-daily': 'product-card-daily',
      'overview-hourly': 'product-card-hourly',
      manual: 'manual-product-ads',
      auto: 'gms-ads',
      groups: 'ad-groups',
    };
    let table = null;
    let base = baseNames[key] || 'export';
    if (tableMap[key]) {
      table = document.querySelector(tableMap[key])?.closest('table') || null;
    } else if (key === 'section') {
      table = button?.closest('.product-ad-detail-section, .product-card-daily-panel')?.querySelector('table') || null;
      base = 'ad-detail';
    }
    if (!table) return;
    exportTableCsv(table, `${base}-${ctx.startDate || 'all'}_${ctx.endDate || 'all'}.csv`);
  }

  function renderAttributionEvidence(data) {
    const attr = data.attribution || {};
    const items = [
      { key: 'productAds', cls: 'product', label: '商品广告', expense: Number(attr.productAds?.expense || 0) },
      { key: 'gms', cls: 'gms', label: '全店推 GMS', expense: Number(attr.gms?.expense || 0) },
      { key: 'unattributed', cls: 'unattr', label: '未归因', expense: Number(attr.unattributed?.expense || 0) },
    ];
    const total = items.reduce((sum, item) => sum + item.expense, 0);
    const share = value => (total > 0 ? (value / total) * 100 : 0);
    const bar = total > 0
      ? `<div class="attribution-bar" role="img" aria-label="店铺总花费归因占比">${items.filter(item => item.expense > 0).map(item =>
          `<span class="attr-seg ${item.cls}" style="width:${share(item.expense).toFixed(2)}%" title="${esc(item.label)} ${esc(money2(item.expense))} (${share(item.expense).toFixed(1)}%)"></span>`).join('')}</div>`
      : '';
    const legend = `<div class="attribution-legend">${items.map(item =>
      `<span class="attr-legend-item"><i class="attr-dot ${item.cls}"></i>${esc(item.label)} <strong>${money2(item.expense)}</strong>${total > 0 ? `<small>${share(item.expense).toFixed(1)}%</small>` : ''}</span>`).join('')}</div>`;
    const unattributed = items[2];
    const unattrShare = share(unattributed.expense);
    const notes = [];
    if (unattributed.expense > 0) {
      const impressions = Number(attr.unattributed?.impressions || 0);
      notes.push(`未归因花费 <strong>${esc(money2(unattributed.expense))}</strong>${total > 0 ? `（占店铺总花费 ${unattrShare.toFixed(1)}%）` : ''}：平台店铺总账包含店铺广告 / 直播广告 / 品牌广告等，但不提供格式维度，无法归到具体活动${impressions > 0 ? `；未归因曝光 ${int(impressions)}` : ''}。`);
    }
    if (unattributed.expense > 0 && unattrShare > 30) {
      notes.push('未归因占比超过 30%，店铺总览与活动级花费差距较大；核对时以活动明细为准，并留意未走本页接口的广告类型。');
    }
    const meta = [`数据口径：${data.sourceEndpoint || data.source || '—'}`];
    if (data.coverage) meta.push(`覆盖 ${int(data.coverage.availableDays)}/${int(data.coverage.expectedDays)} 天`);
    const latestSnapshot = data.dataStatus?.latestSnapshot;
    if (latestSnapshot) {
      meta.push(`最近同步 ${String(latestSnapshot.syncedAt || '').slice(0, 19).replace('T', ' ')}`);
      if (latestSnapshot.requestId) meta.push(`request_id ${latestSnapshot.requestId}`);
      if (latestSnapshot.warning) meta.push(`warning ${latestSnapshot.warning}`);
    }
    const ev = data.exactEvidence;
    if (ev) meta.push(`补充证据：${ev.sourceFormat || '—'}${ev.sourceRef ? `（${ev.sourceRef}）` : ''}`);
    return `${bar}${legend}${notes.length ? `<div class="attribution-notes">${notes.map(note => `<div>${note}</div>`).join('')}</div>` : ''}<div class="attribution-meta">${esc(meta.join(' · '))}</div>`;
  }

  function unavailable(source = '当前 Shopee API 未返回该字段') {
    return `<span title="${esc(source)}">—</span>`;
  }

  function applyAdListFilters(type = activeType()) {
    const body = type === 'manual' ? $('#manualAdRows') : type === 'groups' ? $('#adGroupRows') : $('#autoAdRows');
    if (!body) return;
    body.querySelector('tr[data-ad-filter-empty]')?.remove();
    body.querySelector('tr[data-ad-status-empty]')?.remove();
    const statusFilter = currentAdStatusFilter();
    const searchQuery = currentAdSearchQuery();
    const rows = type === 'groups'
      ? Array.from(body.querySelectorAll('tr[data-ad-group-index]'))
      : Array.from(body.querySelectorAll(`tr[data-product-card-campaign][data-product-card-type="${type}"]`));
    let visible = 0;
    rows.forEach(row => {
      const statusMatches = type === 'auto' || statusFilter === 'all' || row.dataset.adStatus === statusFilter;
      const searchMatches = matchesAdSearch(row.__adSearchText || row.textContent || '', searchQuery);
      const matches = statusMatches && searchMatches;
      row.classList.toggle('ad-status-filter-hidden', !matches);
      if (matches) visible += 1;
    });
    // 分页：只显示当前页，过滤后的总条数仍显示在计数与分页条上。
    const pageState = listPageState[type] || listPageState.manual;
    const matched = rows.filter(row => !row.classList.contains('ad-status-filter-hidden'));
    const pageSize = pageState.size > 0 ? pageState.size : Math.max(1, matched.length);
    const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
    pageState.page = Math.min(Math.max(1, pageState.page), totalPages);
    matched.forEach((row, index) => {
      const onPage = Math.floor(index / pageSize) + 1 === pageState.page;
      row.classList.toggle('ad-page-hidden', !onPage);
    });
    updatePagerUi(type, matched.length, pageState.page, totalPages);
    if (type === 'manual' && $('#manualAdCount')) $('#manualAdCount').textContent = `${int(visible)} 个`;
    if (type === 'auto' && $('#autoAdCount')) $('#autoAdCount').textContent = `${int(visible)} 个`;
    if (type === 'groups' && $('#adGroupCount')) $('#adGroupCount').textContent = `${int(visible)} 个`;
    const clearButton = $('#adLinkSearchClear');
    if (clearButton) clearButton.classList.toggle('hidden', !searchQuery);
    if (rows.length && visible === 0) {
      const colspan = type === 'manual' ? MANUAL_COLUMNS.length : type === 'groups' ? GROUP_COLUMNS.length : GMS_COLUMNS.length;
      const label = type === 'manual' ? '单品广告' : type === 'groups' ? '广告组' : '全店推';
      const rawQuery = String($('#adLinkSearchInput')?.value || '').trim();
      const message = searchQuery
        ? `没有找到匹配“${esc(rawQuery)}”的${label}。`
        : `当前状态筛选没有${label}。`;
      body.insertAdjacentHTML('beforeend', `<tr data-ad-filter-empty><td colspan="${colspan}" class="empty">${message}</td></tr>`);
    }
  }

  function applyAdStatusFilter(type = activeType()) {
    applyAdListFilters(type);
  }

  function productAdRowsHtml(rows, type, previousMap = new Map()) {
    return rows.map(row => {
      const p = row.performance || {};
      const previous = previousMap.get(`${row.shopId}:${row.campaignId}`);
      const q = previous?.performance || {};
      if (type === 'manual') {
        const diag = adDiagnosisCell({ expense: p.expense, orders: p.broadOrders, roas: p.broadRoas, targetRoas: row.targetRoas });
        return `<tr data-product-card-campaign="${row.campaignId}" data-shop-id="${row.shopId}" data-product-card-type="manual" data-ad-status="${normalizeAdStatus(row.status)}">
        ${shopCell(row)}<td><div class="campaign-name"><strong>${esc(row.adName || ('#' + row.campaignId))}</strong><small>#${row.campaignId} · ${esc(row.campaignPlacement || '—')} · ${esc(row.biddingMethod || '—')}</small><small><span class="pill neutral">${esc(row.status || '—')}</span></small></div>${adRowThumbs(row.searchItems)}</td>
        <td data-sort-value="${present(row.campaignBudget) ? Number(row.campaignBudget) : ''}">${money2(row.campaignBudget)}</td><td>${fixed2(row.targetRoas)}</td>
        <td data-sort-value="${diag.sort}">${diag.html}</td>
        ${metricTd(p.expense, money2, q.expense)}${metricTd(p.cpc, money2, q.cpc)}${metricTd(p.broadGmv, money2, q.broadGmv)}${metricTd(p.broadRoas, fixed2, q.broadRoas)}
        ${metricTd(p.impressions, int, q.impressions)}${metricTd(p.clicks, int, q.clicks)}${metricTd(p.ctr, pct2, q.ctr)}
        ${metricTd(p.addToCart, int, q.addToCart)}${metricTd(p.addToCartRate, pct2, q.addToCartRate)}
        ${metricTd(p.broadOrders, int, q.broadOrders)}${metricTd(p.broadCvr, pct2, q.broadCvr)}${metricTd(p.broadUnits, int, q.broadUnits)}
        ${metricTd(p.costPerConversion, money2, q.costPerConversion)}${metricTd(p.broadAcos, pct2, q.broadAcos)}
        ${metricTd(p.directOrders, int, q.directOrders)}${metricTd(p.directCvr, pct2, q.directCvr)}${metricTd(p.directUnits, int, q.directUnits)}
        ${metricTd(p.directGmv, money2, q.directGmv)}${metricTd(p.directRoas, fixed2, q.directRoas)}${metricTd(p.costPerDirectConversion, money2, q.costPerDirectConversion)}${metricTd(p.directAcos, pct2, q.directAcos)}
        ${metricTd(p.voucherAmount, money2, q.voucherAmount)}${metricTd(p.voucheredSales, money2, q.voucheredSales)}
      </tr>`;
      }
      return `<tr data-product-card-campaign="${row.campaignId}" data-shop-id="${row.shopId}" data-product-card-type="auto">
        ${shopCell(row)}<td><div class="campaign-name"><strong>#${row.campaignId}</strong><small>${esc(shopDisplayName(row.shopId))} · GMV Max · GMS</small></div>${adRowThumbs(row.searchItems)}</td>
        ${metricTd(p.impressions, int, q.impressions)}${metricTd(p.clicks, int, q.clicks)}${metricTd(p.ctr, pct2, q.ctr)}
        ${metricTd(p.broadOrders, int, q.broadOrders)}${metricTd(p.directOrders, int, q.directOrders)}
        ${metricTd(p.broadCvr, pct2, q.broadCvr)}${metricTd(p.directCvr, pct2, q.directCvr)}
        ${metricTd(p.costPerConversion, money2, q.costPerConversion)}${metricTd(p.costPerDirectConversion, money2, q.costPerDirectConversion)}
        ${metricTd(p.broadUnits, int, q.broadUnits)}${metricTd(p.directUnits, int, q.directUnits)}
        ${metricTd(p.broadGmv, money2, q.broadGmv)}${metricTd(p.directGmv, money2, q.directGmv)}${metricTd(p.expense, money2, q.expense)}${metricTd(p.cpc, money2, q.cpc)}
        ${metricTd(p.broadRoas, fixed2, q.broadRoas)}${metricTd(p.directRoas, fixed2, q.directRoas)}
        ${metricTd(p.broadAcos, pct2, q.broadAcos)}${metricTd(p.directAcos, pct2, q.directAcos)}
        ${metricTd(p.voucherAmount, money2, q.voucherAmount)}${metricTd(p.voucheredSales, money2, q.voucheredSales)}
      </tr>`;
    }).join('');
  }

  function shopScopeParams(ctx, params) {
    if (ctx.shopId) params.set('shop_id', String(ctx.shopId));
    else if (ctx.shopIds?.length) params.set('shop_ids', ctx.shopIds.join(','));
    return params;
  }

  async function loadProductAdsV2(type) {
    const ctx = selectedContext();
    if (!['manual', 'auto'].includes(type)) return;
    const target = type === 'manual' ? $('#manualAdRows') : $('#autoAdRows');
    const count = type === 'manual' ? $('#manualAdCount') : $('#autoAdCount');
    if (!target) return;
    if (!ctx.shopId && !ctx.shopIds?.length) {
      if (count) count.textContent = '0 个';
      target.innerHTML = `<tr><td colspan="${type === 'manual' ? MANUAL_COLUMNS.length : GMS_COLUMNS.length}" class="empty">当前筛选没有可用店铺，请调整国家 / 品牌 / 店铺筛选。</td></tr>`;
      return;
    }
    listPageState[type].page = 1;
    const previousRange = comparisonRange(ctx.startDate, ctx.endDate);
    const urlFor = (startDate, endDate) => {
      const params = shopScopeParams(ctx, new URLSearchParams({ start_date: startDate, end_date: endDate }));
      if (type === 'manual') params.set('ad_type', 'manual');
      return type === 'manual' ? `/api/shopee-analytics/product-ads?${params}` : `/api/shopee-analytics/campaigns?${params}`;
    };
    const [data, previousData] = await Promise.all([
      api(urlFor(ctx.startDate, ctx.endDate)),
      api(urlFor(previousRange.startDate, previousRange.endDate)),
    ]);
    if ($('#view-ads')?.classList.contains('hidden')) return;
    const rows = data.campaigns || [];
    const previousMap = new Map((previousData.campaigns || []).map(row => [`${row.shopId}:${row.campaignId}`, row]));
    if (count) count.textContent = `${int(rows.length)} 个`;
    target.innerHTML = rows.length
      ? productAdRowsHtml(rows, type, previousMap)
      : `<tr><td colspan="${type === 'manual' ? MANUAL_COLUMNS.length : GMS_COLUMNS.length}" class="empty">当前周期没有${type === 'manual' ? '单品广告' : '全店推'}数据。</td></tr>`;
    Array.from(target.querySelectorAll(`tr[data-product-card-campaign][data-product-card-type="${type}"]`)).forEach((rowEl, index) => {
      rowEl.__adSearchText = productAdSearchText(rows[index] || {});
    });
    applyAdListFilters(type);
    $$('[data-product-card-campaign]').forEach(row => {
      if (row.dataset.productCardType !== type) return;
      if (type === 'manual') row.title = '点击查看单品广告明细';
      row.addEventListener('click', event => {
        if (event.target.closest?.('a[href]')) return;
        loadProductAdDetailV2(type, Number(row.dataset.productCardCampaign), row, Number(row.dataset.shopId)).catch(error => {
          const target = type === 'manual' ? $('#productCardDetailModalBody') : $('#autoAdDetail');
          if (target) target.innerHTML = `<div class="empty-inline">${esc(error.message)}</div>`;
        });
      });
    });

    if (type === 'auto') {
      const detail = $('#autoAdDetail');
      const items = $('#autoAdItems');
      if (!rows.length) {
        if (detail) detail.innerHTML = '<div class="empty-inline">当前周期没有全店推 Campaign 数据。</div>';
        if (items) items.innerHTML = '<div class="empty-inline">当前周期没有可展示的全店推商品表现。</div>';
        return;
      }
      const firstCampaignId = Number(rows[0].campaignId);
      const firstShopId = Number(rows[0].shopId || ctx.shopId || 0);
      const firstRow = target.querySelector('[data-product-card-type="auto"]');
      if (firstRow) firstRow.classList.add('selected');
      try {
        await loadProductAdDetailV2('auto', firstCampaignId, firstRow, firstShopId);
      } catch (error) {
        if (detail) detail.innerHTML = `<div class="empty-inline">${esc(error.message)}</div>`;
        if (items) items.innerHTML = '<div class="empty-inline">全店推商品明细暂时读取失败。</div>';
      }
    }
  }

  function recommendedRoiCell(roi) {
    if (!roi) return '—';
    const lower = roi.lower && roi.lower.value;
    const exact = roi.exact && roi.exact.value;
    const upper = roi.upper && roi.upper.value;
    if (!present(lower) && !present(exact) && !present(upper)) return '—';
    const pct = p => (present(p) ? ` <small class="muted">P${esc(String(p))}</small>` : '');
    const range = `${present(lower) ? fixed2(lower) : '—'}${pct(roi.lower && roi.lower.percentile)} ~ ${present(upper) ? fixed2(upper) : '—'}${pct(roi.upper && roi.upper.percentile)}`;
    return present(exact) ? `${range} <small class="muted">(${fixed2(exact)}${present(roi.exact && roi.exact.percentile) ? ` · P${esc(String(roi.exact.percentile))}` : ''})</small>` : range;
  }

  function detailSection(title, subtitle, body, options = {}) {
    return `<section class="product-ad-detail-section">
      <div class="panel-head"><div><h4>${esc(title)}</h4>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
      ${options.exportable ? '<button type="button" class="ghost ad-export-btn" data-export-csv="section">导出 CSV</button>' : ''}</div>
      ${body}
    </section>`;
  }

  function epochTimeText(seconds) {
    if (!present(seconds) || Number(seconds) <= 0) return '—';
    const date = new Date(Number(seconds) * 1000);
    if (Number.isNaN(date.getTime())) return '—';
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function campaignDurationText(duration) {
    if (!duration) return '—';
    const start = epochTimeText(duration.startTime);
    const end = present(duration.endTime) && Number(duration.endTime) > 0 ? epochTimeText(duration.endTime) : '长期';
    return `${start} → ${end}`;
  }

  function keywordTable(rows) {
    if (!rows.length) return '<div class="empty-inline">当前设置未返回已选关键词。</div>';
    return `<div class="table-wrap"><table><thead><tr>
      <th>关键词</th><th>匹配方式</th><th>单次点击出价</th><th>状态</th>
    </tr></thead><tbody>${rows.map(row => `<tr>
      <td>${esc(row.keyword || '—')}</td><td>${esc(row.matchType || '—')}</td>
      ${plainTd(row.bidPricePerClick, money2)}<td>${esc(row.status || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  function discoveryLocationTable(rows) {
    if (!rows.length) return '<div class="empty-inline">当前设置未返回发现广告位出价。</div>';
    const labels = { daily_discover: 'Daily Discover', you_may_also_like: 'You May Also Like' };
    return `<div class="table-wrap"><table><thead><tr>
      <th>广告位</th><th>出价</th><th>状态</th>
    </tr></thead><tbody>${rows.map(row => `<tr>
      <td>${esc(labels[row.location] || row.location || '—')}</td>
      ${plainTd(row.bidPrice, money2)}<td>${esc(row.status || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  function jsonDetails(value, label = '查看接口原始字段') {
    if (value === null || value === undefined || (typeof value === 'object' && !Object.keys(value).length)) return '';
    let text;
    try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
    return `<details class="ad-json-details"><summary>${esc(label)}</summary><pre>${esc(text)}</pre></details>`;
  }

  function itemDailyTable(rows = []) {
    if (!rows.length) return '<div class="empty-inline">当前区间暂无商品每日表现。</div>';
    return `<div class="table-wrap"><table><thead><tr>
      <th>日期</th><th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
      <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
      <th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th><th>${sl('gmv')}</th><th>${sl('directGmv')}</th>
      <th>${sl('expense')}</th><th>CPC</th><th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th>
      <th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th><th>接口原始字段</th>
    </tr></thead><tbody>${rows.map(row => `<tr>
      <td>${esc(row.eventDate || '—')}</td>
      ${plainTd(row.impressions, int)}${plainTd(row.clicks, int)}${plainTd(row.ctr, pct2)}
      ${plainTd(row.broadOrders, int)}${plainTd(row.directOrders, int)}${plainTd(row.broadCvr, pct2)}${plainTd(row.directCvr, pct2)}
      ${plainTd(row.broadUnits, int)}${plainTd(row.directUnits, int)}${plainTd(row.broadGmv, money2)}${plainTd(row.directGmv, money2)}
      ${plainTd(row.expense, money2)}${plainTd(row.cpc, money2)}${plainTd(row.costPerConversion, money2)}${plainTd(row.costPerDirectConversion, money2)}
      ${plainTd(row.broadRoas, fixed2)}${plainTd(row.directRoas, fixed2)}${plainTd(row.broadAcos, pct2)}${plainTd(row.directAcos, pct2)}
      <td>${jsonDetails(row.source, 'report JSON')}</td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  function itemPerformanceTable(rows = []) {
    if (!rows.length) return '<div class="empty-inline">当前区间没有商品级广告表现数据。</div>';
    return `<div class="table-wrap"><table><thead><tr>
      <th>${sl('productImage')}</th><th>${sl('productName')}</th><th>${sl('productId')}</th><th>天数</th>
      <th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
      <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
      <th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th><th>${sl('gmv')}</th><th>${sl('directGmv')}</th>
      <th>${sl('expense')}</th><th>CPC</th><th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th>
      <th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th><th>每日明细</th>
    </tr></thead><tbody>${rows.map(item => `<tr>
      <td class="ad-thumb-cell">${productThumbHtml(item)}</td><td>${productNameHtml(item)}</td><td>${esc(item.itemId)}</td><td>${int(item.days)}</td>
      ${plainTd(item.impressions, int)}${plainTd(item.clicks, int)}${plainTd(item.ctr, pct2)}
      ${plainTd(item.broadOrders, int)}${plainTd(item.directOrders, int)}${plainTd(item.broadCvr, pct2)}${plainTd(item.directCvr, pct2)}
      ${plainTd(item.broadUnits, int)}${plainTd(item.directUnits, int)}${plainTd(item.broadGmv, money2)}${plainTd(item.directGmv, money2)}
      ${plainTd(item.expense, money2)}${plainTd(item.cpc, money2)}${plainTd(item.costPerConversion, money2)}${plainTd(item.costPerDirectConversion, money2)}
      ${plainTd(item.broadRoas, fixed2)}${plainTd(item.directRoas, fixed2)}${plainTd(item.broadAcos, pct2)}${plainTd(item.directAcos, pct2)}
      <td><details class="ad-json-details"><summary>${int(item.daily?.length || 0)} 天</summary>${itemDailyTable(item.daily || [])}</details></td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  function plainTd(value, formatter) {
    return `<td data-sort-value="${present(value) ? Number(value) : ''}">${formatter(value)}</td>`;
  }

  function settingHistoryTable(rows) {
    if (!rows.length) return '<div class="empty-inline">暂无设置变更历史。</div>';
    const fieldLabels = { status: '状态', biddingMethod: '竞价方式', campaignBudget: '日预算', targetRoas: '目标 ROAS', selectedKeywordCount: '关键词数' };
    return `<div class="table-wrap"><table><thead><tr>
      <th>时间</th><th>状态</th><th>${sl('biddingMethod')}</th><th>${sl('dailyBudget')}</th><th>${sl('targetRoas')}</th>
      <th>增强 CPC</th><th>已选关键词数</th><th>变更</th><th>接口原始字段</th>
    </tr></thead><tbody>${rows.map(row => `<tr>
      <td>${esc(String(row.observedAt || '').slice(0, 19).replace('T', ' '))}</td>
      <td>${esc(row.status || '—')}</td>
      <td>${esc(row.biddingMethod || '—')}</td>
      <td>${plainTd(row.campaignBudget, money2)}</td>
      <td>${plainTd(row.targetRoas, fixed2)}</td>
      <td>${row.enhancedCpc === true ? '是' : row.enhancedCpc === false ? '否' : '—'}</td>
      <td>${int(row.selectedKeywordCount)}</td>
      <td>${row.changedFields && row.changedFields.length ? esc(row.changedFields.map(key => fieldLabels[key] || key).join('、')) : '—'}</td>
      <td>${jsonDetails(row.raw, '设置 JSON')}</td>
    </tr>`).join('')}</tbody></table></div>`;
  }

  function dailyTable(rows) {
    if (!rows.length) return '<div class="empty-inline">当前周期暂无每日表现数据。</div>';
    // 加购与优惠券四项不在 Shopee Ads API 的每日表现里，只有卖家中心导出可补；
    // 这里只展示接口真实返回的指标，避免整列「—」误导为同步漏数。
    return `<div class="table-wrap"><table><thead><tr>
      <th>日期</th><th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
      <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
      <th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th><th>${sl('gmv')}</th><th>${sl('directGmv')}</th>
      <th>${sl('expense')}</th><th>CPC</th><th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th>
      <th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th>
    </tr></thead><tbody>${rows.map(row => {
      const r = row.performance || row;
      return `<tr><td>${esc(row.eventDate || row.event_date || '—')}</td>
        ${plainTd(r.impressions, int)}${plainTd(r.clicks, int)}${plainTd(r.ctr, pct2)}
        ${plainTd(r.broadOrders, int)}${plainTd(r.directOrders, int)}${plainTd(r.broadCvr, pct2)}${plainTd(r.directCvr, pct2)}
        ${plainTd(r.broadUnits, int)}${plainTd(r.directUnits, int)}${plainTd(r.broadGmv, money2)}${plainTd(r.directGmv, money2)}
        ${plainTd(r.expense, money2)}${plainTd(r.cpc, money2)}${plainTd(r.costPerConversion, money2)}${plainTd(r.costPerDirectConversion, money2)}
        ${plainTd(r.broadRoas, fixed2)}${plainTd(r.directRoas, fixed2)}${plainTd(r.broadAcos, pct2)}${plainTd(r.directAcos, pct2)}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function hourlyTable(rows) {
    if (!rows.length) return '<div class="empty-inline">当前周期暂无小时级表现数据。</div>';
    const peakHour = peakHourOf(rows);
    return `<div class="table-wrap"><table><thead><tr>
      <th>日期</th><th>${sl('hour')}</th><th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
      <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
      <th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th><th>${sl('gmv')}</th><th>${sl('directGmv')}</th>
      <th>${sl('expense')}</th><th>CPC</th><th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th>
      <th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th>
    </tr></thead><tbody>${rows.map(row => {
      const isPeak = Number(row.hour) === peakHour;
      return `<tr${isPeak ? ' class="hourly-peak-row"' : ''}>
      <td>${esc(row.eventDate || '—')}</td><td>${String(row.hour).padStart(2, '0')}:00${isPeak ? '<span class="hourly-peak-badge">峰值</span>' : ''}</td>
      ${plainTd(row.impressions, int)}${plainTd(row.clicks, int)}${plainTd(row.ctr, pct2)}
      ${plainTd(row.broadOrders, int)}${plainTd(row.directOrders, int)}${plainTd(row.broadCvr, pct2)}${plainTd(row.directCvr, pct2)}
      ${plainTd(row.broadUnits, int)}${plainTd(row.directUnits, int)}${plainTd(row.broadGmv, money2)}${plainTd(row.directGmv, money2)}
      ${plainTd(row.expense, money2)}${plainTd(row.cpc, money2)}${plainTd(row.costPerConversion, money2)}${plainTd(row.costPerDirectConversion, money2)}
      ${plainTd(row.broadRoas, fixed2)}${plainTd(row.directRoas, fixed2)}${plainTd(row.broadAcos, pct2)}${plainTd(row.directAcos, pct2)}</tr>`;
    }).join('')}</tbody></table></div>`;
  }

  async function loadProductAdDetailV2(type, campaignId, opener = null, shopId = null) {
    const ctx = selectedContext();
    const detailShopId = Number(shopId || ctx.shopId || 0);
    if (!Number.isSafeInteger(detailShopId) || detailShopId <= 0) return;
    if (type === 'manual') {
      openDetailModal({
        title: '单品广告明细',
        subtitle: `Campaign #${campaignId} · ${shopDisplayName(detailShopId)} · 正在读取`,
        html: '<div class="empty-inline">正在读取 Campaign 明细...</div>',
        variant: 'manual',
        opener,
      });
    }
    const previousRange = comparisonRange(ctx.startDate, ctx.endDate);
    const urlFor = (startDate, endDate) => {
      const params = new URLSearchParams({ shop_id: String(detailShopId), start_date: startDate, end_date: endDate });
      if (type === 'manual') params.set('ad_type', 'manual');
      return type === 'manual'
        ? `/api/shopee-analytics/product-ads/${campaignId}/detail?${params}`
        : `/api/shopee-analytics/campaigns/${campaignId}/analysis?${params}`;
    };
    const data = await api(urlFor(ctx.startDate, ctx.endDate));
    const previousData = type === 'auto' ? await api(urlFor(previousRange.startDate, previousRange.endDate)) : null;
    const detail = type === 'manual' ? null : $('#autoAdDetail');
    if (type === 'auto' && !detail) return;
    const d = data.diagnosis || {};
    const p = type === 'manual' ? (d.performance || {}) : (d.campaign || {});
    const setting = data.latestSetting || {};
    const primaryAction = Array.isArray(d.actions) ? d.actions[0] : null;
    const detailItems = type === 'manual' ? (data.items || []) : (d.items || []);
    const daily = data.daily || [];
    const hourly = data.hourly || [];
    const settingHistory = data.settingHistory || [];
    const itemPerformance = data.itemPerformance || [];
    const deletedItems = data.deletedItems || [];
    const settingFields = [
      ['状态', setting.status || '—'],
      [sl('biddingMethod'), setting.biddingMethod || data.campaign?.biddingMethod || '—'],
      [sl('dailyBudget'), money2(setting.campaignBudget)],
      [sl('targetRoas'), fixed2(setting.targetRoas ?? p.targetRoas)],
      [sl('placement'), setting.campaignPlacement || data.campaign?.campaignPlacement || '—'],
      setting.enhancedCpc !== undefined && setting.enhancedCpc !== null
        ? ['增强 CPC', setting.enhancedCpc === true ? '是' : setting.enhancedCpc === false ? '否' : String(setting.enhancedCpc)]
        : null,
      setting.selectedKeywordCount !== undefined && setting.selectedKeywordCount !== null
        ? ['已选关键词数', int(setting.selectedKeywordCount)]
        : null,
      setting.itemIds?.length
        ? ['设置关联商品数', int(setting.itemIds.length)]
        : null,
      setting.adType
        ? ['广告类型', setting.adType]
        : null,
      setting.campaignDuration
        ? ['投放周期', campaignDurationText(setting.campaignDuration)]
        : null,
      p.breakEvenRoas || d.breakEvenRoas
        ? [sl('breakEvenRoas'), fixed2(p.breakEvenRoas || d.breakEvenRoas)]
        : null,
      setting.observedAt
        ? ['设置更新时间', String(setting.observedAt).slice(0, 19).replace('T', ' ')]
        : null,
    ].filter(Boolean);
    const selectedKeywords = setting.selectedKeywords || [];
    const discoveryAdLocations = setting.discoveryAdLocations || [];
    const keywordsHtml = [
      selectedKeywords.length
        ? detailSection('关键词出价', `Shopee API · 手动出价设置 · ${int(selectedKeywords.length)} 个关键词`, keywordTable(selectedKeywords), { exportable: true })
        : '',
      discoveryAdLocations.length
        ? detailSection('发现广告位出价', `Shopee API · 手动出价设置 · ${int(discoveryAdLocations.length)} 个广告位`, discoveryLocationTable(discoveryAdLocations), { exportable: true })
        : '',
    ].join('');
    const settingHtml = `<div class="product-ad-settings-grid">${settingFields.map(([label, value]) => `<div class="product-ad-setting">${esc(label)}<strong>${esc(value)}</strong></div>`).join('')}</div>${jsonDetails(setting.raw, '设置接口完整 JSON')}`;
    const metricCards = [
      kpi(sl('conversions'), int(p.broadOrders), `${sl('directConversions')} ${int(p.directOrders)}`),
      kpi(sl('roas'), fixed2(p.broadRoas), `${sl('directRoas')} ${fixed2(p.directRoas)}`),
      kpi(sl('ctr'), pct2(p.ctr), `${int(p.clicks)} ${sl('clicks')}`),
      kpi(sl('conversionRate'), pct2(p.broadCvr), `${sl('directConversionRate')} ${pct2(p.directCvr)}`),
      kpi(sl('expense'), money2(p.expense), `${ctx.startDate} → ${ctx.endDate}`),
      kpi('CPC', money2(p.cpc), `${sl('clicks')} ${int(p.clicks)}`),
      kpi(sl('costPerConversion'), money2(p.costPerConversion), `${sl('costPerDirectConversion')} ${money2(p.costPerDirectConversion)}`),
      kpi(sl('itemsSold'), int(p.broadUnits), `${sl('directItemsSold')} ${int(p.directUnits)}`),
      kpi(sl('gmv'), money2(p.broadGmv), `${sl('directGmv')} ${money2(p.directGmv)}`),
      kpi(sl('acos'), pct2(p.broadAcos), `${sl('directAcos')} ${pct2(p.directAcos)}`),
      kpi(sl('addToCart'), int(p.addToCart), `${sl('addToCartRate')} ${pct2(p.addToCartRate)}`),
      kpi(sl('voucherAmount'), money2(p.voucherAmount), `${sl('voucheredSales')} ${money2(p.voucheredSales)}`),
      kpi(sl('targetRoas'), type === 'auto' ? (p.targetRoas == null ? '—' : fixed2(p.targetRoas)) : (setting.targetRoas == null ? '—' : fixed2(setting.targetRoas))),
    ].join('');
    const manualItemsTable = detailItems.length ? `<div class="table-wrap"><table><thead><tr>
        <th>${sl('productImage')}</th><th>${sl('productId')}</th><th>${sl('productName')}</th><th>SKU</th><th>${sl('membershipState')}</th>
        <th>${sl('recommendedRoi')}</th><th>${sl('breakEvenRoas')}</th><th>${sl('status')}</th>
      </tr></thead><tbody>${detailItems.map(item => `<tr>
        <td class="ad-thumb-cell" data-export-value="${esc(productUrlOf(item))}">${productThumbHtml(item)}</td>
        <td>${esc(item.itemId)}</td><td>${productNameHtml(item)}</td><td>${esc(item.itemSku || '—')}</td>
        <td>${esc(item.membershipState || '—')}${item.eventDate ? `<small class="muted"> ${esc(String(item.eventDate).slice(0, 10))}</small>` : ''}</td>
        <td>${recommendedRoiCell(item.recommendedRoi)}</td>
        <td>${present(item.breakEvenRoas) && Number(item.breakEvenRoas) > 0 ? fixed2(item.breakEvenRoas) : '—'}</td>
        <td>${esc(item.autoProductStatus || '—')}</td>
      </tr>`).join('')}</tbody></table></div>`
      : '<div class="empty-inline">当前周期没有关联商品记录。</div>';
    const deletedHtml = type === 'auto' && deletedItems.length
      ? detailSection(sl('deletedItems'), 'GMS API · list_gms_user_deleted_item', `<div class="table-wrap"><table><thead><tr>
          <th>${sl('productImage')}</th><th>${sl('productId')}</th><th>${sl('productName')}</th><th>SKU</th><th>${sl('status')}</th>
        </tr></thead><tbody>${deletedItems.map(item => `<tr>
          <td class="ad-thumb-cell" data-export-value="${esc(productUrlOf(item))}">${productThumbHtml(item)}</td>
          <td>${esc(item.itemId)}</td><td>${productNameHtml(item, '#' + item.itemId)}</td><td>${esc(item.itemSku || '—')}</td>
          <td>已从全店推移除</td></tr>`).join('')}</tbody></table></div>`, { exportable: true })
      : '';
    const detailHtml = `
      <div class="product-ad-detail-head">
        <div><div class="section-label">${type === 'manual' ? 'SINGLE PRODUCT AD' : 'SHOP-WIDE PRODUCT AD'}</div>
          <h3>${esc(setting.adName || data.campaign?.adName || (type === 'auto' ? ('全店推 Campaign #' + campaignId) : ('Campaign #' + campaignId)))}</h3>
          <p>${type === 'auto' ? 'GMV Max · GMS API' : (esc(setting.campaignPlacement || data.campaign?.campaignPlacement || '—') + ' · ' + esc(setting.biddingMethod || data.campaign?.biddingMethod || '—'))}</p>
        </div><span class="pill neutral">${esc(d.primarySignal || primaryAction?.title || '—')}</span>
      </div>
      <div class="product-ad-detail-metrics">${metricCards}</div>
      <div class="product-ad-action"><strong>下一步</strong><span>${esc(type === 'auto' ? (primaryAction?.action || '继续观察。') : (d.action || '继续观察。'))}</span></div>
      ${detailSection('设置详情', 'Shopee API · get_product_level_campaign_setting_info', settingHtml)}
      ${keywordsHtml}
      ${type === 'manual' ? detailSection(sl('itemList'), `Shopee API · 关联商品与建议 ROAS · ${int(detailItems.length)} 个`, manualItemsTable, { exportable: true }) : ''}
      ${type === 'manual' ? detailSection('商品级广告表现', `Product Ads 日表现接口 · ${int(itemPerformance.length)} 个商品 · ${esc(data.itemPerformanceNote || '')}`, itemPerformanceTable(itemPerformance), { exportable: true }) : ''}
      ${detailSection(sl('dailyPerformance'), `${ctx.startDate} → ${ctx.endDate}`, dailyTrendChart(daily) + dailyTable(daily), { exportable: true })}
      ${detailSection(sl('hourlyPerformance'), `Shopee API · get_product_campaign_hourly_performance · ${int(hourly.length)} 条`, hourlyExpenseChart(hourly) + hourlyTable(hourly), { exportable: true })}
      ${detailSection(sl('settingHistory'), `Shopee API · get_product_level_campaign_setting_info 快照 · ${int(settingHistory.length)} 条`, settingHistoryTable(settingHistory), { exportable: true })}
      ${deletedHtml}
      ${type === 'auto' ? `<div class="skill-analysis-toolbar"><button type="button" class="primary" data-generate-skill-analysis="${campaignId}">生成分析</button></div><div class="skill-report-host"></div>` : ''}`;
    if (type === 'manual') {
      openDetailModal({
        title: '单品广告明细',
        subtitle: `Campaign #${campaignId} · ${ctx.startDate} → ${ctx.endDate}`,
        html: detailHtml,
        variant: 'manual',
        opener,
      });
    } else {
      detail.innerHTML = detailHtml;
    }
    if (type === 'auto' && $('#autoAdItems')) {
      const items = d.items || [];
      const previousMap = new Map((previousData?.diagnosis?.items || []).map(item => [Number(item.itemId), item]));
      $('#autoAdItems').innerHTML = items.length ? `
        <div class="panel-head"><div><h3>商品明细</h3><p>全店推 · GMS Item Performance · 环比上一周期 · ${int(items.length)} 商品</p></div></div>
        <div class="table-wrap"><table><thead><tr>
          <th>${esc(window.ShopeeMetricLabels?.localeFromDocument?.() === 'en' ? 'Sequence (System)' : '排序（系统）')}</th><th>${sl('productImage')}</th><th>${sl('productName')}</th><th>${sl('productId')}</th><th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
          <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
          <th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th><th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th>
          <th>${sl('gmv')}</th><th>${sl('directGmv')}</th><th>${sl('expense')}</th><th>CPC</th><th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th>
          <th>${sl('voucherAmount')}</th><th>${sl('voucheredSales')}</th>
          <th>${sl('recommendedRoi')}</th><th>${sl('breakEvenRoas')}</th>
        </tr></thead><tbody>${items.map((item, itemIndex) => {
          const q = previousMap.get(Number(item.itemId)) || {};
          return `<tr><td>${int(itemIndex + 1)}</td><td class="ad-thumb-cell" data-export-value="${esc(productUrlOf(item))}">${productThumbHtml(item)}</td><td><div class="ad-group-item-name"><strong>${productNameHtml(item, '#' + item.itemId)}</strong><small>${esc(item.itemSku || '')}</small></div></td><td>${esc(item.itemId)}</td>
            ${metricTd(item.impressions, int, q.impressions)}${metricTd(item.clicks, int, q.clicks)}${metricTd(item.ctr, pct2, q.ctr)}
            ${metricTd(item.broadOrders, int, q.broadOrders)}${metricTd(item.directOrders, int, q.directOrders)}${metricTd(item.broadCvr, pct2, q.broadCvr)}${metricTd(item.directCvr, pct2, q.directCvr)}
            ${metricTd(item.costPerConversion, money2, q.costPerConversion)}${metricTd(item.costPerDirectConversion, money2, q.costPerDirectConversion)}
            ${metricTd(item.broadUnits, int, q.broadUnits)}${metricTd(item.directUnits, int, q.directUnits)}${metricTd(item.broadGmv, money2, q.broadGmv)}${metricTd(item.directGmv, money2, q.directGmv)}
            ${metricTd(item.expense, money2, q.expense)}${metricTd(item.clicks ? Number(item.expense || 0) / Number(item.clicks) : null, money2, q.clicks ? Number(q.expense || 0) / Number(q.clicks) : null)}${metricTd(item.broadRoas, fixed2, q.broadRoas)}${metricTd(item.directRoas, fixed2, q.directRoas)}${metricTd(item.broadAcos, pct2, q.broadAcos)}${metricTd(item.directAcos, pct2, q.directAcos)}
            ${metricTd(item.voucherAmount, money2, q.voucherAmount)}${metricTd(item.voucheredSales, money2, q.voucheredSales)}
            <td>${recommendedRoiCell(item.recommendedRoi)}</td>
            <td>${present(item.breakEvenRoas) && Number(item.breakEvenRoas) > 0 ? fixed2(item.breakEvenRoas) : '—'}</td></tr>`;
        }).join('')}</tbody></table></div>`
        : '<div class="empty-inline">当前周期没有 GMS 商品层表现。</div>';
    }
  }

  function adGroupItemTable(row, previousRow = null) {
    const items = Array.isArray(row.items) ? row.items : [];
    const promotionKeyRaw = String(row.promotion_key || row.promotionKey || '');
    const promotionKey = encodeURIComponent(promotionKeyRaw);
    const groupStartDate = sourceDateToIso(row.groupStartDate || row.group_start_date || '');
    const itemCount = Number(row.item_count ?? row.itemCount ?? items.length);
    const analysisToolbar = promotionKey
      ? `<div class="skill-analysis-toolbar">
          <button type="button" class="ghost operation-history-trigger" data-view-ad-group-operations="${esc(promotionKey)}" data-group-start-date="${esc(groupStartDate)}" data-item-count="${esc(itemCount)}">操作记录</button>
          <button type="button" class="primary" data-generate-ad-group-skill="${esc(promotionKey)}">生成分析</button>
        </div><div class="skill-report-host" data-skill-promotion-key="${esc(promotionKeyRaw)}"></div>`
      : '';
    const qualityFlags = Array.isArray(row.quality_flags)
      ? row.quality_flags.filter(Boolean).join(', ')
      : (row.quality_flags ? String(row.quality_flags) : '');
    const extraMeta = [
      row.remark ? `<span>备注：<strong>${esc(row.remark)}</strong></span>` : '',
      qualityFlags ? `<span>质量标记：<strong>${esc(qualityFlags)}</strong></span>` : '',
      row.estimated_roas != null ? `<span>预估 ROAS：<strong>${esc(fixed2(row.estimated_roas))}</strong></span>` : '',
    ].filter(Boolean).join('');
    const metaHtml = extraMeta ? `<div class="ad-group-detail-meta">${extraMeta}</div>` : '';
    if (!items.length) return `<div class="ad-group-modal-content">${analysisToolbar}${metaHtml}<div class="empty-inline">这个广告组没有保存商品层明细。</div></div>`;
    const previousMap = new Map((previousRow?.items || []).map(item => [Number(item.itemId), item]));
    return `<div class="ad-group-modal-content">${analysisToolbar}${metaHtml}<div class="table-wrap"><table><thead><tr>
        <th>${sl('sequence')}</th><th>${sl('productImage')}</th><th>${sl('adProductName')}</th><th>${sl('productId')}</th><th>${sl('impressions')}</th><th>${sl('clicks')}</th><th>${sl('ctr')}</th>
        <th>${sl('conversions')}</th><th>${sl('directConversions')}</th><th>${sl('conversionRate')}</th><th>${sl('directConversionRate')}</th>
        <th>${sl('costPerConversion')}</th><th>${sl('costPerDirectConversion')}</th><th>${sl('itemsSold')}</th><th>${sl('directItemsSold')}</th>
        <th>${sl('gmv')}</th><th>${sl('directGmv')}</th><th>${sl('expense')}</th><th>${sl('roas')}</th><th>${sl('directRoas')}</th><th>${sl('acos')}</th><th>${sl('directAcos')}</th><th>${sl('voucherAmount')}</th><th>${sl('voucheredSales')}</th>
      </tr></thead><tbody>${items.map(item => {
        const q = previousMap.get(Number(item.itemId)) || {};
        return `<tr><td>${int(item.sequence)}</td><td class="ad-thumb-cell" data-export-value="${esc(productUrlOf(item))}">${productThumbHtml(item)}</td><td><div class="ad-group-item-name"><strong>${productNameHtml(item, '#' + item.itemId)}</strong><small>${esc(item.itemSku || '')}</small></div></td><td>${esc(item.itemId)}</td>
          ${metricTd(item.impressions, int, q.impressions)}${metricTd(item.clicks, int, q.clicks)}${metricTd(item.ctr, pct2, q.ctr)}
          ${metricTd(item.orders, int, q.orders)}${metricTd(item.directConversions, int, q.directConversions)}${metricTd(item.cvr, pct2, q.cvr)}${metricTd(item.directCvr, pct2, q.directCvr)}
          ${metricTd(item.costPerConversion, money2, q.costPerConversion)}${metricTd(item.costPerDirectConversion, money2, q.costPerDirectConversion)}
          ${metricTd(item.itemsSold, int, q.itemsSold)}${metricTd(item.directItemsSold, int, q.directItemsSold)}
          ${metricTd(item.gmv, money2, q.gmv)}${metricTd(item.directGmv, money2, q.directGmv)}${metricTd(item.expense, money2, q.expense)}
          ${metricTd(item.sourceRoas, fixed2, q.sourceRoas)}${metricTd(item.directRoas, fixed2, q.directRoas)}
          ${metricTd(item.acos, pct2, q.acos)}${metricTd(item.directAcos, pct2, q.directAcos)}${metricTd(item.voucherAmount, money2, q.voucherAmount)}${metricTd(item.voucheredSales, money2, q.voucheredSales)}
        </tr>`;
      }).join('')}</tbody></table></div></div>`;
  }

  function openGroupItems(index, rowEl) {
    const row = lastGroupRows[index];
    if (!row) return;
    const previous = lastGroupPreviousRows[index] || null;
    const date = String(row.event_date || '').slice(0, 10);
    const items = Array.isArray(row.items) ? row.items : [];
    $$('#adGroupRows tr[data-ad-group-index]').forEach(el => el.classList.remove('selected'));
    rowEl.classList.add('selected');
    const ctx = selectedContext();
    const zh = skillUiLanguage() === 'zh-CN';
    openDetailModal({
      title: row.campaign_name || (zh ? '广告组明细' : 'Ad Group Detail'),
      subtitle: zh
        ? `明细快照 ${date || '—'} · AI 分析周期 ${ctx.startDate || '—'} → ${ctx.endDate || '—'} · ${int(items.length)} 商品`
        : `Detail snapshot ${date || '—'} · AI analysis period ${ctx.startDate || '—'} → ${ctx.endDate || '—'} · ${int(items.length)} items`,
      html: adGroupItemTable(row, previous),
      variant: 'group',
      opener: rowEl,
    });
    const promotionKey = String(row.promotion_key || row.promotionKey || '');
    const host = $('#productCardDetailModalBody')?.querySelector('.skill-report-host');
    if (promotionKey && host) loadLatestAdGroupSkillReport({ promotionKey, host }).catch(() => {});
  }

  async function loadAdGroupsV2() {
    const ctx = selectedContext();
    const body = $('#adGroupRows');
    if (!body) return;
    if (!ctx.shopId && !ctx.shopIds?.length) {
      body.innerHTML = `<tr><td colspan="${GROUP_COLUMNS.length}" class="empty">当前筛选没有可用店铺，请调整国家 / 品牌 / 店铺筛选。</td></tr>`;
      return;
    }
    listPageState.groups.page = 1;
    const previousRange = comparisonRange(ctx.startDate, ctx.endDate);
    const urlFor = (startDate, endDate) => `/api/shopee-analytics/ad-promotions?${shopScopeParams(ctx, new URLSearchParams({
      start_date: startDate, end_date: endDate,
      promotion_type: 'AD_GROUP', data_source: 'MANUAL_IMPORT',
    }))}`;
    const [data, previousData] = await Promise.all([
      api(urlFor(ctx.startDate, ctx.endDate)),
      api(urlFor(previousRange.startDate, previousRange.endDate)),
    ]);
    lastGroupRows = data.promotions || [];
    lastGroupPreviousRows = [];
    const compareKey = (row, date) => [row.shop_id ?? '', date, String(row.campaign_name || '').trim(), String(row.groupStartDate || '')].join('|');
    const previousMap = new Map((previousData.promotions || []).map(row => [compareKey(row, String(row.event_date).slice(0, 10)), row]));
    body.innerHTML = lastGroupRows.length ? lastGroupRows.map((row, index) => {
      const groupKey = `ad-group-${index}`;
      const date = String(row.event_date).slice(0, 10);
      const previous = previousMap.get(compareKey(row, addIsoDays(date, -previousRange.days))) || {};
      lastGroupPreviousRows[index] = previous;
      const addToCartRate = present(row.add_to_cart) && Number(row.clicks) > 0 ? Number(row.add_to_cart) / Number(row.clicks) : null;
      const previousAddToCartRate = present(previous.add_to_cart) && Number(previous.clicks) > 0 ? Number(previous.add_to_cart) / Number(previous.clicks) : null;
      return `<tr data-ad-group-index="${index}" data-shop-id="${row.shop_id ?? ''}" data-sort-group="${groupKey}" data-ad-status="${normalizeAdStatus(row.campaign_status)}" title="点击查看商品明细">
        ${shopCell({ shopId: row.shop_id })}<td><div class="campaign-name"><strong>${esc(row.campaign_name || '—')}</strong><small>${esc(row.source_ad_type || '广告组')} · ${esc(row.biddingMethod || '—')}</small><small>${esc(row.groupStartDate || date || '—')} → ${esc(row.groupEndDate || '—')} · ${int(row.item_count)} 商品 · ${esc(row.campaign_status || '—')}</small></div>${adRowThumbs(row.items)}</td>
        <td data-sort-value="${present(row.campaign_budget) ? Number(row.campaign_budget) : ''}">${money2(row.campaign_budget)}</td><td>${fixed2(row.target_roas)}</td>
        <td>${adDiagnosisCell({ expense: row.expense, orders: row.orders, roas: row.source_roas, targetRoas: row.target_roas }).html}</td>
        ${metricTd(row.expense, money2, previous.expense)}${metricTd(row.clicks ? Number(row.expense || 0) / Number(row.clicks) : null, money2, previous.clicks ? Number(previous.expense || 0) / Number(previous.clicks) : null)}${metricTd(row.gmv, money2, previous.gmv)}${metricTd(row.source_roas, fixed2, previous.source_roas)}
        ${metricTd(row.impressions, int, previous.impressions)}${metricTd(row.clicks, int, previous.clicks)}${metricTd(row.ctr, pct2, previous.ctr)}
        ${metricTd(row.add_to_cart, int, previous.add_to_cart)}${metricTd(addToCartRate, pct2, previousAddToCartRate)}
        ${metricTd(row.orders, int, previous.orders)}${metricTd(row.cvr, pct2, previous.cvr)}${metricTd(row.itemsSold, int, previous.itemsSold)}
        ${metricTd(row.costPerConversion, money2, previous.costPerConversion)}${metricTd(row.acos, pct2, previous.acos)}
        ${metricTd(row.directConversions, int, previous.directConversions)}${metricTd(row.directCvr, pct2, previous.directCvr)}${metricTd(row.directItemsSold, int, previous.directItemsSold)}
        ${metricTd(row.direct_gmv, money2, previous.direct_gmv)}${metricTd(row.direct_roas, fixed2, previous.direct_roas)}${metricTd(row.costPerDirectConversion, money2, previous.costPerDirectConversion)}${metricTd(row.directAcos, pct2, previous.directAcos)}
        ${metricTd(row.voucherAmount, money2, previous.voucherAmount)}${metricTd(row.voucheredSales, money2, previous.voucheredSales)}
        <td><span class="pill neutral">${esc(row.data_quality_status || 'COMPLETE')}</span></td></tr>`;
    }).join('') : `<tr><td colspan="${GROUP_COLUMNS.length}" class="empty">当前周期暂无广告组数据。${data.latestEventDate ? `最近有导入记录的日期：${esc(data.latestEventDate)}。` : ''}可以通过右上角【批量导入】上传 Shopee Seller Centre 报表。</td></tr>`;
    const emptyState = $('#adGroupEmptyState');
    if (emptyState) {
      emptyState.textContent = lastGroupRows.length ? '' : `当前周期暂无广告组数据。${data.latestEventDate ? `最近有导入记录的日期：${data.latestEventDate}。` : ''}可以通过右上角【批量导入】上传 Shopee Seller Centre 报表。`;
      emptyState.classList.toggle('hidden', Boolean(lastGroupRows.length));
    }
    $$('#adGroupRows tr[data-ad-group-index]').forEach(rowEl => {
      const index = Number(rowEl.dataset.adGroupIndex);
      rowEl.__adSearchText = groupAdSearchText(lastGroupRows[index] || {});
      rowEl.addEventListener('click', event => {
        if (event.target.closest?.('a[href]')) return;
        openGroupItems(index, rowEl);
      });
    });
    applyAdListFilters('groups');
  }

  async function refreshActivePanel() {
    if ($('#view-ads')?.classList.contains('hidden')) return;
    const seq = ++refreshSeq;
    const type = activeType();
    setPanelVisibility(type);
    try {
      await loadProductCardOverviewV2();
      if (type === 'manual' || type === 'auto') await loadProductAdsV2(type);
      else if (type === 'groups') await loadAdGroupsV2();
    } catch (error) {
      if (seq !== refreshSeq) return;
      if ($('#productCardDailyRowsV2')) $('#productCardDailyRowsV2').innerHTML = `<tr><td colspan="12" class="empty">${esc(error.message)}</td></tr>`;
      if (type === 'groups' && $('#adGroupRows')) $('#adGroupRows').innerHTML = `<tr><td colspan="${GROUP_COLUMNS.length}" class="empty">${esc(error.message)}</td></tr>`;
    }
  }

  function scheduleRefresh(delay = 80) {
    window.setTimeout(() => refreshActivePanel(), delay);
  }

  async function init() {
    injectStyles();
    buildHierarchy();
    ensureListPagers();
    await loadShopDirectoryV2();

    // Keep the legacy state machine/tabs for compatibility, but make the three
    // read paths below authoritative for the Product Card UI.
    window.loadCampaigns = loadProductCardOverviewV2;
    window.loadProductAds = loadProductAdsV2;
    window.loadAdGroups = loadAdGroupsV2;

    $$('.ads-type-tab').forEach(button => button.addEventListener('click', () => {
      const nextType = button.dataset.adsType;
      if (listPageState[nextType]) listPageState[nextType].page = 1;
      scheduleRefresh(40);
    }));
    $$('.ad-status-option').forEach(button => button.addEventListener('click', () => {
      const value = button.dataset.adStatus || 'all';
      if (!AD_STATUS_VALUES.has(value)) return;
      const host = $('#adStatusFilter');
      if (host) host.dataset.adStatusValue = value;
      $$('.ad-status-option').forEach(option => option.classList.toggle('active', option === button));
      const active = activeType();
      if (listPageState[active]) listPageState[active].page = 1;
      applyAdListFilters();
    }));
    const searchInput = $('#adLinkSearchInput');
    const searchClear = $('#adLinkSearchClear');
    searchInput?.addEventListener('input', () => {
      const active = activeType();
      if (listPageState[active]) listPageState[active].page = 1;
      applyAdListFilters();
    });
    searchClear?.addEventListener('click', event => {
      event.preventDefault();
      if (!searchInput) return;
      searchInput.value = '';
      searchInput.focus();
      const active = activeType();
      if (listPageState[active]) listPageState[active].page = 1;
      applyAdListFilters();
    });
    document.addEventListener('change', event => {
      const sizeSelect = event.target.closest?.('[data-ad-page-size]');
      if (!sizeSelect) return;
      const type = sizeSelect.dataset.adPageSize;
      if (!listPageState[type]) return;
      listPageState[type].size = Number(sizeSelect.value) || 20;
      listPageState[type].page = 1;
      applyAdListFilters(type);
    });
    document.addEventListener('click', event => {
      const exportButton = event.target.closest('[data-export-csv]');
      if (exportButton) {
        event.preventDefault();
        exportCsvFor(exportButton.dataset.exportCsv, exportButton);
        return;
      }
      const pageButton = event.target.closest('[data-ad-page]');
      if (pageButton) {
        event.preventDefault();
        const type = pageButton.dataset.adPageType;
        const pageState = listPageState[type];
        if (!pageState) return;
        pageState.page += pageButton.dataset.adPage === 'next' ? 1 : -1;
        applyAdListFilters(type);
        return;
      }
      const operationButton = event.target.closest('[data-view-ad-group-operations]');
      if (operationButton) {
        event.preventDefault();
        event.stopPropagation();
        openAdGroupOperationHistory(operationButton);
        return;
      }
      const groupButton = event.target.closest('[data-generate-ad-group-skill]');
      if (groupButton) {
        event.preventDefault();
        event.stopPropagation();
        runAdGroupSkillAnalysisV2(groupButton);
        return;
      }
      const button = event.target.closest('[data-generate-skill-analysis]');
      if (!button) return;
      event.preventDefault();
      runSkillAnalysisV2(button);
    });
    $$('.view-tab[data-view="ads"]').forEach(button => button.addEventListener('click', () => scheduleRefresh(80)));
    $('#shopSelect')?.addEventListener('change', () => {
      Object.values(listPageState).forEach(state => { state.page = 1; });
      scheduleRefresh(80);
    });
    window.addEventListener('shopee-date-range-changed', () => {
      Object.values(listPageState).forEach(state => { state.page = 1; });
      scheduleRefresh(20);
    });

    scheduleRefresh(0);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
  else init();
})();
