'use strict';

/**
 * 产品管理页：这家店有哪些商品、上没上架、价格与库存是多少。
 *
 * ★ 商品档案来自 Product Management 应用（后台 Product Management · Live 2058445）——
 *   官方那一类管的是商品本身：商品列表、刊登状态、类目、SKU 价格与库存。
 *   ★ 页面不替它吹牛：没授权就明说「还没授权」，
 *     不把 ADS 顺带拉来的那部分说成是商品管理的数。
 *
 * ★ 商品是「一家店一个商品」，而同一家店在不同市场是不同的钱 ——
 *   所以价格一律带这家店自己的币种，不折人民币。
 */

(function () {
  const PAGE_SIZE = 20;
  let current = null;
  let page = 1;
  let total = 0;
  let detailBound = false;

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  /**
   * 商品主图缩略图。取 image_urls 的第一张；没有就画一个占位块。
   * ★ 图片是 Shopee CDN 直链；加载失败时把这一张藏掉，不留破图。
   */
  function thumbCell(row) {
    const urls = Array.isArray(row.imageUrls) ? row.imageUrls : [];
    const first = urls.find(u => typeof u === 'string' && u.trim());
    if (!first) return '<td class="content-thumb-cell"><span class="content-thumb content-thumb--empty"></span></td>';
    const safe = escapeHtml(first);
    return `<td class="content-thumb-cell"><img class="content-thumb" src="${safe}" alt="" loading="lazy" `
      + `onerror="this.classList.add('content-thumb--empty');this.removeAttribute('src');"></td>`;
  }

  /** 类目单元格：有名称显示名称（ID 作小字），没有就只显示 ID。 */
  function categoryCell(row) {
    const id = row.categoryId ? String(row.categoryId) : '';
    if (!id) return '<td class="num">—</td>';
    if (row.categoryName) {
      return `<td>${escapeHtml(row.categoryName)}<small class="content-sub">${escapeHtml(id)}</small></td>`;
    }
    return `<td class="num">${escapeHtml(id)}</td>`;
  }

  function formatNumber(value) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return number.toLocaleString('zh-CN');
  }

  function formatTime(epochSeconds) {
    if (isMissing(epochSeconds)) return '—';
    const value = Number(epochSeconds);
    if (!Number.isFinite(value)) return '—';
    return new Date(value * 1000).toLocaleString('zh-CN', { hour12: false });
  }

  /** 价格：带这家店的币种，不折人民币（商品价是市场里的价）。 */
  function formatPrice(value, currency) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    const text = number.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
    return currency ? `${text} ${escapeHtml(currency)}` : text;
  }

  function priceRange(row) {
    const min = row.priceMin;
    const max = row.priceMax;
    if (isMissing(min) && isMissing(max)) return '—';
    if (!isMissing(min) && !isMissing(max) && Number(min) !== Number(max)) {
      return `${formatPrice(min, row.currency)} ~ ${formatPrice(max, row.currency)}`;
    }
    return formatPrice(isMissing(min) ? max : min, row.currency);
  }

  /**
   * 价格单元格。
   * ★ 单规格（含合成的 model_id=0 那行）：只显示一个价。
   * ★ 多规格：区间看不出「哪个 SKU 多少钱」，所以在区间下挂一个可展开的
   *   「N 个规格价格」，逐个列出 规格名 · SKU · 价格 · 库存；不点开不占地方。
   */
  function priceCell(row, currency) {
    const range = priceRange({ ...row, currency });
    const models = Array.isArray(row.models) ? row.models : [];
    if (models.length <= 1) return `<td class="num">${range}</td>`;
    const lines = models.map(model => {
      const label = model.modelName || model.modelSku || `规格 ${model.modelId}`;
      const sku = model.modelName && model.modelSku
        ? `<small class="sku-price-sku">${escapeHtml(model.modelSku)}</small>` : '';
      const stock = isMissing(model.stock)
        ? ''
        : `<small class="sku-price-stock">库存 ${escapeHtml(formatNumber(model.stock))}</small>`;
      return `<li><span class="sku-price-name">${escapeHtml(label)}${sku}</span>`
        + `<span class="sku-price-value">${formatPrice(model.currentPrice, currency)}</span>${stock}</li>`;
    }).join('');
    return `<td class="num price-cell">
        <span class="price-range">${range}</span>
        <details class="sku-prices">
          <summary>${models.length} 个规格价格</summary>
          <ul class="sku-price-list">${lines}</ul>
        </details>
      </td>`;
  }

  const STATUS_TEXT = {
    NORMAL: '在售',
    BANNED: '被封禁',
    UNLIST: '已下架',
    DELETED: '已删除',
    DISPLAY_HIDDEN: '展示中隐藏',
    IN_REVIEW: '审核中',
    PENDING: '待上架',
  };

  function statusLabel(status) {
    if (!status) return '—';
    const key = String(status).toUpperCase();
    return STATUS_TEXT[key] || String(status);
  }

  function statusPill(status) {
    if (!status) return '<span class="health-empty">—</span>';
    const key = String(status).toUpperCase();
    const cls = key === 'NORMAL' ? 'good' : (key === 'DELETED' ? 'muted' : 'watch');
    return `<span class="health-pill ${cls}"><span class="health-pill-dot"></span>${escapeHtml(statusLabel(key))}</span>`;
  }

  function shopOf(shopId) {
    const shops = (current && current.shops) || [];
    return shops.find(shop => Number(shop.shopId) === Number(shopId)) || null;
  }

  function shopTitle(shopId) {
    const shop = shopOf(shopId);
    return shop ? (shop.displayName || shop.shopId) : shopId;
  }

  function appStateLabel(app) {
    if (!app) return '<span class="health-empty">—</span>';
    if (!app.credentialConfigured) return '<span class="health-pill poor"><span class="health-pill-dot"></span>未配置凭据</span>';
    if (app.tokenRefreshError) return '<span class="health-pill poor"><span class="health-pill-dot"></span>授权已失效</span>';
    if (app.tokenPresent) return '<span class="health-pill good"><span class="health-pill-dot"></span>已授权</span>';
    return '<span class="health-pill watch"><span class="health-pill-dot"></span>未授权</span>';
  }

  function renderSummary(summary) {
    const host = document.querySelector('#productsSummary');
    if (!host) return;
    const cards = [
      { label: '商品总数', value: formatNumber(summary.itemCount), hint: '当前筛选下的商品' },
      { label: '在售商品', value: formatNumber(summary.normalItemCount), hint: '状态为在售' },
      { label: 'SKU 数', value: formatNumber(summary.skuCount), hint: '规格总数' },
      { label: '库存合计', value: formatNumber(summary.stockTotal), hint: '所有 SKU 加起来 · 平台没报库存时为 —' },
      { label: '缺货 SKU', value: formatNumber(summary.outOfStockSkuCount), hint: '库存为 0 的规格 · 同样是 —' },
      { label: '已接应用', value: `${formatNumber(summary.authorizedShopCount)} / ${formatNumber(summary.shopCount)}`, hint: '连了 Product Management 的店' },
    ];
    host.innerHTML = cards.map(card => `
      <div class="kpi">
        <div class="label">${escapeHtml(card.label)}</div>
        <div class="value">${escapeHtml(card.value)}</div>
        <div class="kpi-sub">${escapeHtml(card.hint)}</div>
      </div>`).join('');
    host.classList.remove('hidden');
  }

  function renderNotice(data) {
    const host = document.querySelector('#productsNotice');
    if (!host) return;
    const summary = data.summary || {};
    const lines = [];
    if (!summary.credentialConfigured) {
      lines.push('系统还没有配置 Product Management 应用的凭据（SHOPEE_PRODUCT_PARTNER_ID / SHOPEE_PRODUCT_PARTNER_KEY），暂时连不了它。');
    } else if (Number(summary.authorizedShopCount || 0) < Number(summary.shopCount || 0)) {
      lines.push(`有 ${Number(summary.shopCount) - Number(summary.authorizedShopCount)} 家店还没授权 Product Management 应用 —— 商品的刊登状态、类目与库存以它为准，页面上现有的部分来自广告应用的商品读数。`);
      lines.push('去「平台接入」给这些店授权；在 Shopee 开放平台给该应用登记 Redirect URL Domain：analytics.hitechanalysis.top。');
    } else {
      lines.push('所有可见店铺都已授权 Product Management 应用，商品状态与库存以它为准。');
    }
    host.innerHTML = lines.map(line => `<p>${escapeHtml(line)}</p>`).join('');
    host.classList.remove('hidden');
  }

  function renderItems(data) {
    const head = document.querySelector('#productsHead');
    const body = document.querySelector('#productsBody');
    const meta = document.querySelector('#productsMeta');
    if (!head || !body) return;
    const columns = ['图片', '店铺', '商品', 'SKU', '状态', '类目', '价格', '库存', '更新时间'];
    head.innerHTML = `<tr>${columns.map(label => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
    const rows = data.items || [];
    if (meta) {
      meta.textContent = `${formatNumber(data.total || 0)} 个商品 · 第 ${page} 页`;
    }
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">还没有商品数据。授权 Product Management 应用（或先跑一次同步）后，这里会显示每家店的商品、状态、价格与库存。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const shop = shopOf(row.shopId);
      const currency = (shop && shop.currency) || '';
      const updated = row.updateTime
        ? new Date(Number(row.updateTime) * 1000).toLocaleString('zh-CN', { hour12: false })
        : (row.syncedAt ? String(row.syncedAt).slice(0, 16).replace('T', ' ') : '—');
      const name = row.itemName || `商品 ${row.itemId}`;
      return `
      <tr>
        ${thumbCell(row)}
        <td>${escapeHtml(shopTitle(row.shopId))}</td>
        <td class="content-title-cell">
          <button type="button" class="product-detail-link" data-product-detail="${escapeHtml(row.shopId)}:${escapeHtml(row.itemId)}" title="查看商品详情"><strong>${escapeHtml(name)}</strong></button>
          ${row.itemSku ? `<small class="content-sub">${escapeHtml(row.itemSku)}</small>` : ''}
        </td>
        <td class="num">${escapeHtml(formatNumber(row.skuCount))}</td>
        <td>${statusPill(row.itemStatus)}</td>
        ${categoryCell(row)}
        ${priceCell(row, currency)}
        <td class="num">${escapeHtml(formatNumber(row.stockTotal))}</td>
        <td class="num">${escapeHtml(updated)}</td>
      </tr>`;
    }).join('');
  }

  function renderShops(data) {
    const head = document.querySelector('#productsShopHead');
    const body = document.querySelector('#productsShopBody');
    if (!head || !body) return;
    const columns = ['店铺', '国家', '商品数', '在售', 'SKU', '库存', '缺货 SKU', '最近同步', 'Product Management'];
    head.innerHTML = `<tr>${columns.map(label => `<th>${escapeHtml(label)}</th>`).join('')}</tr>`;
    const rows = data.shops || [];
    if (!rows.length) {
      body.innerHTML = `<tr><td class="empty" colspan="${columns.length}">没有可见的店铺。</td></tr>`;
      return;
    }
    body.innerHTML = rows.map(row => {
      const summary = row.summary || {};
      const synced = summary.lastSyncedAt
        ? String(summary.lastSyncedAt).slice(0, 16).replace('T', ' ')
        : '—';
      return `
      <tr>
        <td>${escapeHtml(row.displayName || row.shopId)}</td>
        <td>${escapeHtml(row.countryName || row.countryCode || '—')}</td>
        <td class="num">${escapeHtml(formatNumber(summary.itemCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.normalItemCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.skuCount))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.stockTotal))}</td>
        <td class="num">${escapeHtml(formatNumber(summary.outOfStockSkuCount))}</td>
        <td class="num">${escapeHtml(synced)}</td>
        <td>${appStateLabel(row.productApp)}</td>
      </tr>`;
    }).join('');
  }

  /* ───────────────────────── 商品详情弹窗 ─────────────────────────
   * ★ 点商品标题打开，读 /product-management/item-detail 的已入库数据：
   *   图片/视频/描述/属性/规格价格库存 —— 不再另外调平台接口。
   * ★ 所有文本一律 escapeHtml；图片只取 http(s) 直链。
   */
  let detailSeq = 0;

  function detailFact(label, html) {
    return `<div class="product-detail-fact"><div class="product-detail-fact-label">${escapeHtml(label)}</div>`
      + `<div class="product-detail-fact-value">${html}</div></div>`;
  }

  function conditionLabel(condition) {
    if (!condition) return '—';
    const key = String(condition).toUpperCase();
    if (key === 'NEW') return '全新';
    if (key === 'USED') return '二手';
    return escapeHtml(condition);
  }

  function renderProductDetail(data) {
    const item = (data && data.item) || {};
    const shop = (data && data.shop) || {};
    const currency = shop.currency || '';
    const title = document.getElementById('productDetailTitle');
    const sub = document.getElementById('productDetailSub');
    const body = document.getElementById('productDetailBody');
    const name = item.itemName || `商品 ${item.itemId}`;
    if (title) title.textContent = name;
    if (sub) {
      sub.innerHTML = `${escapeHtml(shop.displayName || item.shopId)} · 商品 ID ${escapeHtml(String(item.itemId))}`
        + `${item.itemSku ? ` · SKU ${escapeHtml(item.itemSku)}` : ''} ${statusPill(item.itemStatus)}`;
    }
    if (!body) return;

    // 图片 + 视频
    const images = (Array.isArray(item.images) ? item.images : [])
      .filter(url => typeof url === 'string' && /^https?:\/\//i.test(url));
    const main = images[0] || '';
    const video = item.video && item.video.url && /^https?:\/\//i.test(item.video.url) ? item.video : null;
    const gallery = (images.length || video) ? `
      <div class="product-detail-gallery">
        ${main ? `<a class="product-detail-hero" id="productDetailHeroLink" href="${escapeHtml(main)}" target="_blank" rel="noopener">
          <img id="productDetailHeroImg" src="${escapeHtml(main)}" alt="" onerror="this.classList.add('content-thumb--empty');this.removeAttribute('src');">
        </a>` : '<span class="product-detail-hero content-thumb--empty"></span>'}
        ${images.length > 1 ? `<div class="product-detail-thumbs">${images.map((url, idx) =>
          `<button type="button" class="product-detail-thumb${idx === 0 ? ' active' : ''}" data-detail-image="${escapeHtml(url)}" title="查看第 ${idx + 1} 张">
            <img src="${escapeHtml(url)}" alt="" loading="lazy" onerror="this.parentElement.classList.add('hidden');this.removeAttribute('src');">
          </button>`).join('')}</div>` : ''}
        ${video ? `<a class="product-detail-video" href="${escapeHtml(video.url)}" target="_blank" rel="noopener" title="在新窗口打开视频">
          ${video.thumbnailUrl && /^https?:\/\//i.test(video.thumbnailUrl)
            ? `<img src="${escapeHtml(video.thumbnailUrl)}" alt="" loading="lazy" onerror="this.removeAttribute('src');">` : ''}
          <span>▶ 商品视频${video.duration ? ` · ${escapeHtml(String(video.duration))} 秒` : ''}</span>
        </a>` : ''}
      </div>` : '';

    // 关键事实
    const dim = item.dimension || {};
    const dimParts = [dim.length, dim.width, dim.height].map(v => (isMissing(v) ? 0 : Number(v)));
    const dimText = dimParts.some(v => v > 0) ? `${dimParts.join(' × ')} cm` : '—';
    const facts = [
      detailFact('价格区间', escapeHtml(priceRange({ priceMin: item.priceMin, priceMax: item.priceMax, currency }))),
      detailFact('库存合计', escapeHtml(formatNumber(item.stockTotal))),
      detailFact('规格数', escapeHtml(formatNumber((item.models || []).length))),
      detailFact('品牌', escapeHtml(item.brandName || '—')),
      detailFact('类目', item.categoryName
        ? `${escapeHtml(item.categoryName)}${item.categoryId ? ` <small class="content-sub">${escapeHtml(String(item.categoryId))}</small>` : ''}`
        : (item.categoryId ? escapeHtml(String(item.categoryId)) : '—')),
      detailFact('成色', conditionLabel(item.condition)),
      detailFact('重量', isMissing(item.weight) ? '—' : `${escapeHtml(formatPrice(item.weight, ''))} kg`),
      detailFact('包装尺寸', escapeHtml(dimText)),
      detailFact('预购', item.preOrder ? `是${item.daysToShip ? `（${escapeHtml(String(item.daysToShip))} 天发货）` : ''}` : '否'),
      detailFact('促销', item.hasPromotion === true ? '有' : (item.hasPromotion === false ? '无' : '—')),
      detailFact('创建时间', escapeHtml(formatTime(item.createTime))),
      detailFact('更新时间', escapeHtml(formatTime(item.updateTime))),
    ].join('');

    // 规格价格表
    const models = Array.isArray(item.models) ? item.models : [];
    const skuSection = models.length ? `
      <section class="product-detail-section">
        <h3>规格与价格 <span class="content-meta">${models.length} 个规格</span></h3>
        <div class="product-detail-table-wrap">
          <table class="product-detail-sku-table">
            <thead><tr><th>规格</th><th>SKU</th><th class="num">现价</th><th class="num">原价</th><th class="num">库存</th></tr></thead>
            <tbody>${models.map(model => `<tr>
              <td>${escapeHtml(model.modelName || (Number(model.modelId) === 0 ? '默认规格（无多规格）' : `规格 ${model.modelId}`))}</td>
              <td>${escapeHtml(model.modelSku || '—')}</td>
              <td class="num">${formatPrice(model.currentPrice, currency)}</td>
              <td class="num">${formatPrice(model.originalPrice, currency)}</td>
              <td class="num">${escapeHtml(formatNumber(model.stock))}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </section>` : '';

    // 属性
    const attrs = Array.isArray(item.attributes) ? item.attributes : [];
    const attrSection = attrs.length ? `
      <section class="product-detail-section">
        <h3>商品属性 <span class="content-meta">${attrs.length} 项</span></h3>
        <dl class="product-detail-attrs">${attrs.map(attr =>
          `<div class="product-detail-attr"><dt>${escapeHtml(attr.name)}</dt><dd>${escapeHtml(attr.value)}</dd></div>`).join('')}</dl>
      </section>` : '';

    // 描述
    const descSection = item.description ? `
      <section class="product-detail-section">
        <h3>商品描述</h3>
        <div class="product-detail-desc">${escapeHtml(item.description)}</div>
      </section>` : '';

    // 物流
    const logistics = Array.isArray(item.logistics) ? item.logistics : [];
    const logisticSection = logistics.length ? `
      <section class="product-detail-section">
        <h3>可用物流 <span class="content-meta">${logistics.length} 种</span></h3>
        <div class="product-detail-chips">${logistics.map(text => `<span class="product-detail-chip">${escapeHtml(text)}</span>`).join('')}</div>
      </section>` : '';

    body.innerHTML = `
      ${gallery}
      <section class="product-detail-section">
        <h3>基本信息</h3>
        <div class="product-detail-facts">${facts}</div>
      </section>
      ${skuSection}
      ${attrSection}
      ${descSection}
      ${logisticSection}
      <p class="content-meta product-detail-foot">数据来自已入库的商品档案${item.syncedAt ? ` · 同步于 ${escapeHtml(String(item.syncedAt).slice(0, 16).replace('T', ' '))}` : ''} · 不实时调平台接口</p>
    `;
  }

  async function openProductDetail(shopId, itemId) {
    const modal = document.getElementById('productDetailModal');
    if (!modal) return;
    const body = document.getElementById('productDetailBody');
    const title = document.getElementById('productDetailTitle');
    const sub = document.getElementById('productDetailSub');
    if (title) title.textContent = '商品详情';
    if (sub) sub.textContent = '';
    if (body) body.innerHTML = '<p class="content-meta">加载中…</p>';
    modal.classList.remove('hidden');
    modal.dataset.shopId = String(shopId);
    modal.dataset.itemId = String(itemId);
    const seq = ++detailSeq;
    try {
      const data = await json(`/api/shopee-analytics/product-management/item-detail?shop_id=${encodeURIComponent(shopId)}&item_id=${encodeURIComponent(itemId)}`);
      if (seq !== detailSeq || modal.classList.contains('hidden')) return;
      renderProductDetail(data);
    } catch (error) {
      if (seq !== detailSeq) return;
      if (body) {
        body.innerHTML = `<p class="content-meta">详情加载失败：${escapeHtml((error && error.message) || '未知错误')}</p>`;
      }
    }
  }

  function closeProductDetail() {
    const modal = document.getElementById('productDetailModal');
    if (modal) modal.classList.add('hidden');
  }

  function renderPageInfo() {
    const info = document.querySelector('#productsPageInfo');
    if (!info) return;
    const pages = Math.max(1, Math.ceil((total || 0) / PAGE_SIZE));
    info.textContent = `第 ${page} / ${pages} 页 · 共 ${formatNumber(total)} 个商品`;
  }

  function render(data) {
    current = data || current;
    total = Number((current && current.total) || 0);
    renderSummary((current && current.summary) || {});
    renderNotice(current || {});
    renderItems(current || {});
    renderShops(current || {});
    renderPageInfo();
  }

  function readFilters() {
    const params = new URLSearchParams();
    const country = document.querySelector('#countryFilter');
    const brand = document.querySelector('#brandFilter');
    const shop = document.querySelector('#shopSelect');
    if (country && country.value) params.set('country', country.value);
    if (brand && brand.value) params.set('brand', brand.value);
    if (shop && shop.value) params.set('shop_id', shop.value);
    const status = document.querySelector('#productsStatusFilter');
    if (status && status.value) params.set('status', status.value);
    const search = document.querySelector('#productsSearch');
    if (search && search.value.trim()) params.set('q', search.value.trim());
    params.set('limit', String(PAGE_SIZE));
    params.set('offset', String((page - 1) * PAGE_SIZE));
    return params;
  }

  async function load() {
    const params = readFilters();
    const data = await json(`/api/shopee-analytics/product-management?${params.toString()}`);
    render(data);
  }

  function bind() {
    const search = document.querySelector('#productsSearch');
    if (search && !search.dataset.bound) {
      search.dataset.bound = '1';
      let timer = 0;
      search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { page = 1; load().catch(() => {}); }, 260);
      });
    }
    const status = document.querySelector('#productsStatusFilter');
    if (status && !status.dataset.bound) {
      status.dataset.bound = '1';
      status.addEventListener('change', () => { page = 1; load().catch(() => {}); });
    }
    const refresh = document.querySelector('#productsRefreshBtn');
    if (refresh && !refresh.dataset.bound) {
      refresh.dataset.bound = '1';
      refresh.addEventListener('click', () => { load().catch(() => {}); });
    }
    const prev = document.querySelector('#productsPrevBtn');
    if (prev && !prev.dataset.bound) {
      prev.dataset.bound = '1';
      prev.addEventListener('click', () => {
        if (page <= 1) return;
        page -= 1;
        load().catch(() => {});
      });
    }
    const next = document.querySelector('#productsNextBtn');
    if (next && !next.dataset.bound) {
      next.dataset.bound = '1';
      next.addEventListener('click', () => {
        const pages = Math.max(1, Math.ceil((total || 0) / PAGE_SIZE));
        if (page >= pages) return;
        page += 1;
        load().catch(() => {});
      });
    }
    // ★ 子 SKU 价格浮层：点页面任何空白处（或按 Esc）就收起 ——
    //   否则浮层会一直挂在表格上挡住下一行。点浮层内部/自己那行「N 个规格价格」不收。
    if (!document.documentElement.dataset.skuPriceDismissBound) {
      document.documentElement.dataset.skuPriceDismissBound = '1';
      document.addEventListener('click', event => {
        document.querySelectorAll('details.sku-prices[open]').forEach(node => {
          if (!node.contains(event.target)) node.removeAttribute('open');
        });
      });
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        document.querySelectorAll('details.sku-prices[open]').forEach(node => node.removeAttribute('open'));
      });
    }
    // 商品详情弹窗：点商品标题打开；关闭按钮 / 点遮罩 / Esc 收起；点缩略图换主图。
    if (!detailBound) {
      detailBound = true;
      document.addEventListener('click', event => {
        const trigger = event.target.closest('[data-product-detail]');
        if (trigger) {
          event.preventDefault();
          const [shopId, itemId] = String(trigger.dataset.productDetail || '').split(':');
          if (shopId && itemId) openProductDetail(shopId, itemId);
          return;
        }
        const thumb = event.target.closest('[data-detail-image]');
        if (thumb) {
          const url = thumb.dataset.detailImage || '';
          const hero = document.getElementById('productDetailHeroImg');
          const heroLink = document.getElementById('productDetailHeroLink');
          if (url && hero) {
            hero.src = url;
            hero.classList.remove('content-thumb--empty');
          }
          if (url && heroLink) heroLink.href = url;
          const rail = thumb.parentElement;
          if (rail) rail.querySelectorAll('.product-detail-thumb').forEach(node => node.classList.toggle('active', node === thumb));
        }
      });
      const detailModal = document.getElementById('productDetailModal');
      const detailClose = document.getElementById('productDetailCloseBtn');
      if (detailClose) detailClose.addEventListener('click', closeProductDetail);
      if (detailModal) {
        detailModal.addEventListener('click', event => {
          if (event.target === detailModal) closeProductDetail();
        });
      }
      document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const node = document.getElementById('productDetailModal');
        if (node && !node.classList.contains('hidden')) closeProductDetail();
      });
    }
    document.querySelectorAll('[data-products-tab]').forEach(button => {
      if (button.dataset.bound) return;
      button.dataset.bound = '1';
      button.addEventListener('click', () => {
        const tab = button.dataset.productsTab;
        document.querySelectorAll('[data-products-tab]').forEach(other => {
          const active = other === button;
          other.classList.toggle('active', active);
          other.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        document.querySelectorAll('[data-products-panel]').forEach(panel => {
          panel.classList.toggle('hidden', panel.dataset.productsPanel !== tab);
        });
      });
    });
  }

  window.ShopeeProductManagement = {
    load,
    render,
    bind,
  };
})();
