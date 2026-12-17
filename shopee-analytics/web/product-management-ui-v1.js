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
          <strong>${escapeHtml(name)}</strong>
          ${row.itemSku ? `<small class="content-sub">${escapeHtml(row.itemSku)}</small>` : ''}
        </td>
        <td class="num">${escapeHtml(formatNumber(row.skuCount))}</td>
        <td>${statusPill(row.itemStatus)}</td>
        ${categoryCell(row)}
        <td class="num">${priceRange({ ...row, currency })}</td>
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
