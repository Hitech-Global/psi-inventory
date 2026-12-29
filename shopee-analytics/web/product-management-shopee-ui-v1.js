/**
 * Shopee 官方「我的商品」布局 —— 产品管理页重做。
 *
 * 目标：复刻 Shopee 卖家中心「我的商品」页的操作型布局：
 *   - 顶部页标题「我的商品」+「新增商品 / 批量上传」按钮
 *   - 筛选行：搜索框 + 类目下拉 + 状态 Tab（全部/在售/已下架/审核中/违规/已删除）
 *   - 列表 / 卡片双视图切换
 *   - 商品行/卡片：缩略图 + 名称 + 价格 + 库存 + 销量 + 状态 + 操作按钮
 *   - 批量操作栏（上下架 / 删除 / 导出）+ 分页
 *
 * 数据口径：复用后端 `/api/shopee-analytics/product-management`（只读数据中台）。
 * 本系统是只读分析中台，不具备对 Shopee 平台的写操作能力，因此：
 *   - 「编辑 / 复制」→ 打开商品详情弹窗（window.ShopeeProductDetail.open，已存在）。
 *   - 「上架 / 下架 / 删除」→ 明确提示需在 Shopee 卖家中心执行，并附商品链接。
 *   绝不伪造「已上架 / 已删除」等平台写操作结果。
 */
(function () {
  'use strict';

  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const esc = value => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const num = value => (value === null || value === undefined || value === '' ? null : Number(value));
  const fmtCount = value => (value === null || value === undefined || value === '' ? '—' : Number(value).toLocaleString('en-US'));

  const STATUS_LABEL = {
    NORMAL: '在售',
    UNLIST: '已下架',
    BANNED: '违规',
    DELETED: '已删除',
    IN_REVIEW: '审核中',
    PENDING: '待上架',
    DISPLAY_HIDDEN: '隐藏中',
  };

  // ★ 状态 Tab 顺序（Shopee 官方风格）。
  const STATUS_TABS = ['', 'NORMAL', 'UNLIST', 'IN_REVIEW', 'BANNED', 'DELETED'];

  const state = {
    status: '',
    query: '',
    categoryId: null,
    view: 'list', // list | grid
    page: 1,
    pageSize: 20,
    total: 0,
    items: [],
    categories: [],
    shops: [],
    selected: new Set(), // 选中的 itemId（字符串）
    currency: '',
  };

  function api(url, options = {}) {
    return fetch(url, { credentials: 'same-origin', ...options }).then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
  }

  function globalFilters() {
    const params = new URLSearchParams();
    const country = $('#countryFilter')?.value || $('#shopCountryFilter')?.value || '';
    const brand = $('#brandFilter')?.value || '';
    const shop = $('#shopFilter')?.value || $('#shopSelect')?.value || '';
    const start = $('#startDate')?.value || '';
    const end = $('#endDate')?.value || '';
    if (country) params.set('country', country);
    if (brand) params.set('brand', brand);
    if (shop) params.set('shop_id', shop);
    if (start) params.set('start_date', start);
    if (end) params.set('end_date', end);
    return params;
  }

  // ★ 解析当前可见店铺的币种（用于价格显示）。接口 shops[].currency。
  function currencyOf() {
    return state.currency || '';
  }

  function itemStatus(row) {
    return String(row.itemStatus || '').toUpperCase();
  }

  function statusText(row) {
    const s = itemStatus(row);
    return STATUS_LABEL[s] || (s ? s.toLowerCase() : '—');
  }

  function statusTone(row) {
    const s = itemStatus(row);
    if (s === 'NORMAL') return 'normal';
    if (s === 'BANNED') return 'danger';
    if (s === 'DELETED') return 'muted';
    if (s === 'UNLIST') return 'muted';
    if (s === 'IN_REVIEW' || s === 'PENDING') return 'warn';
    return 'neutral';
  }

  function thumb(row) {
    const urls = Array.isArray(row.imageUrls) ? row.imageUrls.filter(u => typeof u === 'string' && u.trim()) : [];
    if (!urls.length) return '<span class="pm-thumb pm-thumb--empty">无图</span>';
    return `<img class="pm-thumb" src="${esc(urls[0])}" alt="" loading="lazy" onerror="this.classList.add('pm-thumb--broken');this.alt='图';" />`;
  }

  function money(value) {
    if (value === null || value === undefined || value === '') return '—';
    const currency = currencyOf();
    const n = Number(value);
    const text = n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? `${currency} ${text}` : text;
  }

  function priceText(row) {
    const min = row.priceMin;
    const max = row.priceMax;
    if (min === null && max === null) return '—';
    if (min !== null && max !== null && min !== max) {
      return `${money(min)} – ${money(max)}`;
    }
    return money(min !== null ? min : max);
  }

  function salesText(row) {
    const perf = row.performance || {};
    const units = num(perf.orderUnits);
    if (units === null) return '—';
    return fmtCount(units);
  }

  function stockText(row) {
    const total = row.stockTotal;
    if (total === null || total === undefined) return '—';
    if (total === 0) return '<span class="pm-stock-out">0（缺货）</span>';
    return fmtCount(total);
  }

  // ★ 列表视图：表头。
  function renderHead() {
    const th = (label, key, { sortable = true } = {}) => {
      const sort = sortable ? ' pm-sortable' : '';
      return `<th scope="col" class="${esc(label === '' ? 'pm-th-col' : '')}${sort}" data-sort-key="${esc(key)}">${esc(label)}</th>`;
    };
    return `<tr>
      <th scope="col" class="pm-check-col"><input type="checkbox" id="pmHeadCheckAll" aria-label="全选" /></th>
      ${th('商品', 'itemName')}
      ${th('价格', 'priceMin')}
      ${th('库存', 'stockTotal')}
      ${th('销量', 'orderUnits')}
      ${th('状态', 'itemStatus')}
      ${th('类目', 'categoryName')}
      <th scope="col" class="pm-actions-col">操作</th>
    </tr>`;
  }

  function renderRow(row) {
    const key = String(row.itemId);
    const checked = state.selected.has(key);
    const name = row.itemName || row.itemSku || '(未命名商品)';
    const status = statusText(row);
    const tone = statusTone(row);
    return `<tr class="pm-row" data-item-id="${esc(key)}">
      <td class="pm-check-col"><input type="checkbox" class="pm-row-check" data-item-id="${esc(key)}" ${checked ? 'checked' : ''} aria-label="选择商品" /></td>
      <td class="pm-item-cell">
        <button type="button" class="pm-item-link" data-pm-open="${esc(key)}">
          ${thumb(row)}
          <span class="pm-item-text">
            <span class="pm-item-name" title="${esc(name)}">${esc(name.length > 60 ? name.slice(0, 60) + '…' : name)}</span>
            <span class="pm-item-meta">${esc(row.itemSku || '')}${row.skuCount > 1 ? ` · ${row.skuCount} 规格` : ''}</span>
          </span>
        </button>
      </td>
      <td class="pm-num">${priceText(row)}</td>
      <td class="pm-num">${stockText(row)}</td>
      <td class="pm-num">${salesText(row)}</td>
      <td><span class="pm-status pm-status--${esc(tone)}">${esc(status)}</span></td>
      <td class="pm-muted">${esc(row.categoryName || '—')}</td>
      <td class="pm-actions-col">${renderActions(row)}</td>
    </tr>`;
  }

  function renderActions(row) {
    const key = String(row.itemId);
    return `<div class="pm-actions">
      <button type="button" class="pm-action-btn" data-pm-action="edit" data-item-id="${esc(key)}" title="编辑（打开详情）">编辑</button>
      <button type="button" class="pm-action-btn" data-pm-action="copy" data-item-id="${esc(key)}" title="复制">复制</button>
      <button type="button" class="pm-action-btn" data-pm-action="more" data-item-id="${esc(key)}" title="更多操作">更多 ▾</button>
    </div>`;
  }

  // ★ 卡片视图：商品卡片。
  function renderCard(row) {
    const key = String(row.itemId);
    const checked = state.selected.has(key);
    const name = row.itemName || row.itemSku || '(未命名商品)';
    const status = statusText(row);
    const tone = statusTone(row);
    return `<article class="pm-card" data-item-id="${esc(key)}">
      <label class="pm-card-check"><input type="checkbox" class="pm-row-check" data-item-id="${esc(key)}" ${checked ? 'checked' : ''} aria-label="选择商品" /></label>
      <button type="button" class="pm-card-thumb" data-pm-open="${esc(key)}">${thumb(row)}</button>
      <div class="pm-card-body">
        <button type="button" class="pm-card-name" data-pm-open="${esc(key)}" title="${esc(name)}">${esc(name.length > 48 ? name.slice(0, 48) + '…' : name)}</button>
        <span class="pm-card-meta">${esc(row.itemSku || '')}</span>
        <div class="pm-card-price">${priceText(row)}</div>
        <div class="pm-card-stats">
          <span>库存 ${stockText(row)}</span>
          <span>销量 ${salesText(row)}</span>
        </div>
        <div class="pm-card-foot">
          <span class="pm-status pm-status--${esc(tone)}">${esc(status)}</span>
          <div class="pm-actions">${renderActions(row)}</div>
        </div>
      </div>
    </article>`;
  }

  // ★ 渲染列表 / 卡片。
  function renderList() {
    const body = $('#pmBody');
    const head = $('#pmHead');
    if (!body || !head) return;
    head.innerHTML = renderHead();
    if (!state.items.length) {
      body.innerHTML = '<tr><td class="empty" colspan="8">没有符合条件的商品。</td></tr>';
    } else {
      body.innerHTML = state.items.map(renderRow).join('');
    }
    syncHeadCheck();
  }

  function renderGrid() {
    const grid = $('#pmGridView');
    if (!grid) return;
    if (!state.items.length) {
      grid.innerHTML = '<div class="pm-grid-empty">没有符合条件的商品。</div>';
    } else {
      grid.innerHTML = state.items.map(renderCard).join('');
    }
  }

  function renderPager() {
    const totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));
    const info = $('#pmPageInfo');
    if (info) info.textContent = `第 ${state.page} / ${totalPages} 页 · 共 ${fmtCount(state.total)} 个商品`;
    const prev = $('#pmPrevBtn');
    const next = $('#pmNextBtn');
    if (prev) prev.disabled = state.page <= 1;
    if (next) next.disabled = state.page >= totalPages;
  }

  function renderMeta() {
    const meta = $('#pmHeadMeta');
    if (meta) meta.innerHTML = `共 <b>${fmtCount(state.total)}</b> 个商品`;
    const sync = $('#pmSyncNote');
    if (sync && state.items.length) {
      const latest = state.items.map(i => i.syncedAt).filter(Boolean).sort().pop();
      sync.textContent = latest ? `最近同步 ${String(latest).replace('T', ' ').slice(0, 19)}` : '';
    }
  }

  function renderSelected() {
    const count = $('#pmSelectedCount');
    if (count) count.textContent = `已选 ${state.selected.size} 项`;
  }

  function syncHeadCheck() {
    const all = $('#pmHeadCheckAll');
    if (!all) return;
    const rows = $$('.pm-row-check');
    all.checked = rows.length > 0 && rows.every(c => c.checked);
  }

  function renderView() {
    const list = $('#pmListView');
    const grid = $('#pmGridView');
    const listBtn = $('#pmViewListBtn');
    const gridBtn = $('#pmViewGridBtn');
    if (state.view === 'grid') {
      list.classList.add('hidden');
      grid.classList.remove('hidden');
      listBtn.classList.remove('active');
      gridBtn.classList.add('active');
      renderGrid();
    } else {
      list.classList.remove('hidden');
      grid.classList.add('hidden');
      listBtn.classList.add('active');
      gridBtn.classList.remove('active');
      renderList();
    }
    renderPager();
    renderMeta();
    renderSelected();
  }

  function toast(message, kind = '') {
    const el = $('#pmToast');
    if (!el) return;
    el.textContent = message;
    el.className = `products-toast${kind ? ' products-toast--' + kind : ''}`;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.classList.add('hidden'); }, 2600);
  }

  // ★ 加载商品列表。
  async function load() {
    const notice = $('#pmNotice');
    if (notice) notice.classList.add('hidden');
    try {
      const params = globalFilters();
      if (state.status) params.set('status', state.status);
      if (state.query) params.set('q', state.query);
      if (state.categoryId) params.set('category_id', String(state.categoryId));
      params.set('limit', String(state.pageSize));
      params.set('offset', String((state.page - 1) * state.pageSize));

      const data = await api(`/api/shopee-analytics/product-management?${params.toString()}`);
      state.items = Array.isArray(data.items) ? data.items : [];
      state.total = Number(data.total || 0);
      state.shops = Array.isArray(data.shops) ? data.shops : [];
      state.categories = Array.isArray(data.categories) ? data.categories : [];
      // 取第一个有币种的店铺作为显示币种。
      const shopWithCurrency = state.shops.find(s => s.currency);
      if (shopWithCurrency) state.currency = shopWithCurrency.currency;

      // 填充类目下拉（仅首次或选项变化时）。
      populateCategories();
      renderView();
      if (state.selected.size > state.items.length * 2) state.selected.clear();
    } catch (error) {
      if (notice) {
        notice.textContent = `加载失败：${error.message}`;
        notice.classList.remove('hidden');
      }
      const body = $('#pmBody');
      if (body) body.innerHTML = '<tr><td class="empty" colspan="8">加载失败，请重试。</td></tr>';
    }
  }

  function populateCategories() {
    const sel = $('#pmCategoryFilter');
    if (!sel) return;
    const current = sel.value;
    const options = ['<option value="">全部类目</option>'];
    for (const c of state.categories) {
      const id = String(c.categoryId != null ? c.categoryId : '');
      const name = c.categoryName || c.category_name || id;
      options.push(`<option value="${esc(id)}">${esc(name)}</option>`);
    }
    const html = options.join('');
    if (sel.innerHTML !== html) {
      sel.innerHTML = html;
      if (current) sel.value = current;
    }
  }

  // ★ 状态 Tab 切换。
  function setStatus(status) {
    state.status = status;
    state.page = 1;
    state.selected.clear();
    $$('.pm-status-tab').forEach(tab => {
      const active = (tab.dataset.pmStatus || '') === status;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    load();
  }

  // ★ 视图切换。
  function setView(view) {
    state.view = view;
    renderView();
  }

  // ★ 打开商品详情（复用已有弹窗）。
  function openDetail(itemId) {
    const row = state.items.find(i => String(i.itemId) === String(itemId));
    if (!row) return;
    if (window.ShopeeProductDetail && typeof window.ShopeeProductDetail.open === 'function') {
      window.ShopeeProductDetail.open(row.shopId, row.itemId);
    } else {
      toast('商品详情组件未加载');
    }
  }

  function itemUrl(row) {
    const shop = state.shops.find(s => Number(s.shopId) === Number(row.shopId));
    const country = shop ? String(shop.countryCode || '').toLowerCase() : '';
    const id = row.itemId;
    // Shopee 商品前台链接：{country 子域}/product-name-i.{shopId}.{itemId}
    const domain = country ? `https://${country}.shopee.co.id` : 'https://shopee.co.id';
    const slug = (row.itemName || 'product').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    return `${domain}/${slug}-i.${row.shopId}.${id}`;
  }

  // ★ 操作按钮处理。上下架/删除是平台写操作，本系统只读，明确提示去卖家中心。
  function handleAction(action, itemId) {
    const row = state.items.find(i => String(i.itemId) === String(itemId));
    if (!row) return;
    if (action === 'edit' || action === 'copy') {
      openDetail(itemId);
      return;
    }
    if (action === 'more') {
      const map = {
        NORMAL: '下架商品',
        UNLIST: '上架商品',
        BANNED: '商品已被平台封禁',
        DELETED: '商品已删除',
      };
      const s = itemStatus(row);
      const primary = map[s] || (s === 'NORMAL' ? '下架商品' : '上架商品');
      const url = itemUrl(row);
      toast(`${primary}：请前往 Shopee 卖家中心操作（本系统为只读数据中台）`);
      // 提供复制链接能力。
      if (navigator.clipboard) {
        navigator.clipboard.writeText(url).then(() => {
          toast(`已复制商品链接：${url}`);
        }).catch(() => {});
      }
      return;
    }
  }

  // ★ 批量操作。
  async function runBulk(action) {
    if (!state.selected.size) {
      toast('请先勾选商品');
      return;
    }
    const count = state.selected.size;
    if (action === 'export') {
      await exportSelected();
      return;
    }
    if (action === 'list' || action === 'unlist' || action === 'delete') {
      const label = { list: '批量上架', unlist: '批量下架', delete: '批量删除' }[action];
      toast(`${label}：请前往 Shopee 卖家中心操作（本系统为只读数据中台），已选 ${count} 个商品`);
      return;
    }
  }

  async function exportSelected() {
    const rows = state.items.filter(i => state.selected.has(String(i.itemId)));
    if (!rows.length) {
      toast('没有可导出的商品');
      return;
    }
    const head = ['商品ID', '商品名', 'SKU', '状态', '类目', '价格下限', '价格上限', '库存', '销量'];
    const lines = [head.join(',')];
    for (const r of rows) {
      const cells = [
        r.itemId, r.itemName || '', r.itemSku || '', itemStatus(r), r.categoryName || '',
        r.priceMin ?? '', r.priceMax ?? '', r.stockTotal ?? '', num(r.performance?.orderUnits) ?? '',
      ];
      lines.push(cells.map(c => `"${String(c).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `我的商品-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast(`已导出 ${rows.length} 个商品`);
  }

  // ★ 事件绑定（幂等：重复进入视图不重复绑定）。
  let bound = false;
  function bind() {
    if (bound) return;
    bound = true;
    // 状态 Tab。
    $$('.pm-status-tab').forEach(tab => {
      tab.addEventListener('click', () => setStatus(tab.dataset.pmStatus || ''));
    });

    // 视图切换。
    $('#pmViewListBtn')?.addEventListener('click', () => setView('list'));
    $('#pmViewGridBtn')?.addEventListener('click', () => setView('grid'));

    // 搜索（回车触发，带防抖）。
    const search = $('#pmSearch');
    if (search) {
      let t;
      search.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(() => {
          state.query = search.value.trim();
          state.page = 1;
          load();
        }, 400);
      });
    }

    // 类目筛选。
    $('#pmCategoryFilter')?.addEventListener('change', e => {
      state.categoryId = e.target.value ? Number(e.target.value) : null;
      state.page = 1;
      load();
    });

    // 分页。
    $('#pmPrevBtn')?.addEventListener('click', () => { if (state.page > 1) { state.page -= 1; load(); } });
    $('#pmNextBtn')?.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(state.total / state.pageSize));
      if (state.page < totalPages) { state.page += 1; load(); }
    });
    $('#pmPageSize')?.addEventListener('change', e => {
      state.pageSize = Number(e.target.value) || 20;
      state.page = 1;
      load();
    });

    // 全选。
    $('#pmHeadCheckAll')?.addEventListener('change', e => {
      const rows = $$('.pm-row-check');
      rows.forEach(c => { c.checked = e.target.checked; });
      syncSelection();
    });

    // 行复选框 + 操作按钮 + 打开详情（事件委托）。
    document.addEventListener('change', e => {
      if (e.target.classList.contains('pm-row-check')) {
        syncSelection();
      }
    });
    document.addEventListener('click', e => {
      const open = e.target.closest('[data-pm-open]');
      if (open) {
        openDetail(open.dataset.pmOpen);
        return;
      }
      const action = e.target.closest('[data-pm-action]');
      if (action) {
        handleAction(action.dataset.pmAction, action.dataset.itemId);
        return;
      }
    });

    // 批量执行。
    $('#pmBulkRun')?.addEventListener('click', () => {
      const action = $('#pmBulkAction')?.value;
      if (action) runBulk(action);
    });

    // 新增商品 / 批量上传（只读中台，提示）。
    $('#pmCreateBtn')?.addEventListener('click', () => {
      toast('新增商品：请前往 Shopee 卖家中心操作（本系统为只读数据中台）');
    });
    $('#pmBulkUploadBtn')?.addEventListener('click', () => {
      toast('批量上传：请前往 Shopee 卖家中心操作（本系统为只读数据中台）');
    });
  }

  function syncSelection() {
    const checks = $$('.pm-row-check');
    state.selected = new Set(
      checks.filter(c => c.checked).map(c => c.dataset.itemId).filter(Boolean),
    );
    renderSelected();
    syncHeadCheck();
  }

  // ★ 暴露给 app.js 调用（覆盖旧的 ShopeeProductManagement）。
  window.ShopeeProductManagement = { bind, load, switchTab: () => load() };
})();
