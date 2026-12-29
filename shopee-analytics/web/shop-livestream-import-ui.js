'use strict';

/**
 * 直播报表的导入（卖家中心导出的直播数据）。
 *
 * ★ 为什么要有这条通道 ——
 *   平台把「店铺级直播日报」只给了 Brand Portal（品牌主体），
 *   普通店拿不到；Livestream 应用只能按已知 session_id 查单场，
 *   没有「列出这家店播过哪几场」的端点。
 *   所以普通店的直播数据只能从卖家中心后台导出，再从这里导进来。
 *
 * ★ 与访客导入同一套流程 ——
 *   一次可以传好几份；先逐份预览、认店、看会盖掉哪几天，确认了才写入。
 *   导入是**覆盖**那几天的（盖掉上一次导进来的数）。
 */

(function () {
  const fileInput = document.querySelector('#shopLivestreamFile');
  const targetSelect = document.querySelector('#shopLivestreamTargetShop');
  const previewHost = document.querySelector('#shopLivestreamPreview');
  const resultHost = document.querySelector('#shopLivestreamResult');
  const previewButton = document.querySelector('#shopLivestreamPreviewBtn');
  const importButton = document.querySelector('#shopLivestreamImportBtn');
  const modal = document.querySelector('#shopLivestreamImportModal');
  const closeButton = document.querySelector('#closeShopLivestreamImportBtn');
  const dropzone = document.querySelector('#shopLivestreamDropzone');
  if (!fileInput || !targetSelect || !previewHost || !previewButton || !importButton) return;

  let entries = [];
  let shopOptions = [];

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function num(value) {
    if (value === null || value === undefined || value === '') return '—';
    return Number(value).toLocaleString('zh-CN');
  }

  function tagAttrs(shop) {
    return window.ShopTags ? window.ShopTags.dataAttrs(shop) : '';
  }

  function fillShops(shops) {
    const current = targetSelect.value;
    shopOptions = shops || [];
    const groups = new Map();
    for (const shop of shopOptions) {
      const brand = shop.brandName || shop.brandCode || '';
      const typeCode = (shop.shopType && shop.shopType.code) || 'none';
      const key = `${shop.countryCode || ''} · ${brand} · ${typeCode}`;
      if (!groups.has(key)) groups.set(key, { label: `${shop.countryCode || ''} · ${brand}`, tagsShop: shop, shops: [] });
      groups.get(key).shops.push(shop);
    }
    let html = '<option value="">按文件名自动认店</option>';
    for (const group of groups.values()) {
      html += `<optgroup label="${escapeHtml(group.label)}"${tagAttrs(group.tagsShop)}>`;
      html += group.shops.map(shop =>
        `<option value="${shop.shopId}"${tagAttrs(shop)}>${escapeHtml(shop.displayName)} (#${shop.shopId})</option>`
      ).join('');
      html += '</optgroup>';
    }
    targetSelect.innerHTML = html;
    if (current && groups.size) targetSelect.value = current;
  }

  function shopLabel(shopId) {
    const shop = shopOptions.find(entry => Number(entry.shopId) === Number(shopId));
    if (!shop) return shopId ? `#${shopId}` : '—';
    return `${shop.displayName} (#${shop.shopId})`;
  }

  async function send(file, { confirm, shopId }) {
    const params = new URLSearchParams({ filename: file.name || 'shop-livestream.xlsx' });
    if (shopId) params.set('target_shop_id', String(shopId));
    if (confirm) params.set('confirm', 'YES');
    const response = await fetch(`/api/shopee-analytics/shop-livestream/import?${params}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': file.type || 'application/octet-stream',
        'x-filename': encodeURIComponent(file.name || 'shop-livestream.xlsx'),
      },
      body: file,
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      location.href = `/login?return=${encodeURIComponent(location.pathname + location.search)}`;
      throw new Error('请先登录');
    }
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
      error.code = payload.error;
      error.candidates = payload.candidates || null;
      throw error;
    }
    return payload;
  }

  async function runPreview() {
    const files = Array.from(fileInput.files || []);
    previewHost.textContent = files.length ? '正在读这些报表…' : '先选文件。';
    importButton.disabled = true;
    entries = [];
    if (!files.length) return;

    const forced = targetSelect.value ? Number(targetSelect.value) : null;

    for (const file of files) {
      const entry = { file, shopId: forced, payload: null, error: null, candidates: [] };
      entries.push(entry);
      try {
        const payload = await send(file, { confirm: false, shopId: forced });
        entry.payload = payload;
        entry.shopId = forced || payload.targetShopId;
        entry.recognized = !forced && payload.recognition && payload.recognition.byFileName;
      } catch (error) {
        entry.error = error;
        entry.candidates = error.candidates || [];
      }
      renderPreview();
    }
    importButton.disabled = !entries.some(entry => entry.payload);
  }

  function renderPreview() {
    if (!entries.length) {
      previewHost.textContent = '尚未选择文件。预览不会写入数据。';
      previewHost.classList.add('empty-inline');
      return;
    }
    const rows = entries.map(entry => {
      if (entry.error) {
        return `<div class="ad-group-batch-row" style="grid-template-columns:1.6fr 1fr .8fr">`
          + `<span>${escapeHtml(entry.file.name)}</span>`
          + `<span class="negative">${escapeHtml(entry.error.message)}</span>`
          + `<span class="negative">读不出来</span></div>`;
      }
      const payload = entry.payload;
      const overwrite = (payload.willOverwrite || []).length;
      const added = (payload.willAdd || []).length;
      const recognized = entry.recognized;
      const columns = (payload.columns || []).map(column => column.header).join('、');
      return `<div class="ad-group-batch-row" style="grid-template-columns:1.6fr 1.1fr .7fr .9fr">`
        + `<span>${escapeHtml(entry.file.name)}`
        + `<small class="apps-note-detail">认到的列：${escapeHtml(columns || '—')}</small></span>`
        + `<span>${recognized ? escapeHtml(shopLabel(entry.shopId))
          + ` <small>（按文件名认的）</small>` : escapeHtml(shopLabel(entry.shopId))}</span>`
        + `<span>${num(payload.dayCount)} 天</span>`
        + `<span>${overwrite ? `会盖掉 ${num(overwrite)} 天` : `新增 ${num(added)} 天`}</span>`
        + `</div>`;
    });

    const unresolved = entries.filter(entry => entry.error);
    const pickers = unresolved.map((entry, index) => {
      const options = entry.candidates.length
        ? entry.candidates.map(candidate =>
          `<option value="${candidate.shopId}"${tagAttrs(candidate)}>${escapeHtml(candidate.displayName)} (#${candidate.shopId})</option>`
        ).join('')
        : shopOptions.map(shop =>
          `<option value="${shop.shopId}"${tagAttrs(shop)}>${escapeHtml(shop.displayName)} (#${shop.shopId})</option>`
        ).join('');
      return `<div class="ad-group-batch-row" style="grid-template-columns:1.6fr 1.1fr">`
        + `<span>${escapeHtml(entry.file.name)}</span>`
        + `<select data-pick="${index}" data-shop-picker="1"><option value="">选一家店…</option>${options}</select></div>`;
    });

    const totals = entries.filter(entry => entry.payload);
    const summary = totals.length
      ? `<div class="apps-note-detail">共 ${totals.length} 份报表`
      + `${unresolved.length ? `，另有 ${unresolved.length} 份认不出、要你选` : ''}`
      + `。导入是覆盖那几天的。</div>`
      : '';

    previewHost.innerHTML = summary + rows.join('') + pickers.join('');
    previewHost.classList.remove('empty-inline');

    previewHost.querySelectorAll('select[data-pick]').forEach(select => {
      select.addEventListener('change', async () => {
        const index = Number(select.dataset.pick);
        const entry = entries[index];
        const shopId = select.value ? Number(select.value) : null;
        if (!shopId) return;
        entry.shopId = shopId;
        try {
          const payload = await send(entry.file, { confirm: false, shopId });
          entry.payload = payload;
          entry.error = null;
          entry.recognized = false;
        } catch (error) {
          entry.error = error;
          entry.payload = null;
        }
        renderPreview();
        importButton.disabled = !entries.some(item => item.payload);
      });
    });
  }

  let historyShopId = null;

  async function loadImportHistory(shopId) {
    const rows = document.querySelector('#livestreamImportHistoryRows');
    if (!rows) return;
    try {
      if (shopId !== undefined) historyShopId = shopId || null;
      const params = new URLSearchParams({ limit: '40' });
      if (historyShopId) params.set('shop_id', String(historyShopId));
      const response = await fetch(`/api/shopee-analytics/shop-livestream/imports?${params}`, {
        headers: { accept: 'application/json' },
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.message || `HTTP ${response.status}`);
      renderImportHistory(payload.entries || []);
    } catch (error) {
      rows.innerHTML = `<tr><td colspan="8" class="empty">读不到导入历史：${escapeHtml(error.message)}</td></tr>`;
    }
  }

  function renderImportHistory(entries) {
    const rows = document.querySelector('#livestreamImportHistoryRows');
    if (!rows) return;
    if (!entries.length) {
      rows.innerHTML = '<tr><td colspan="8" class="empty">还没有导入记录。</td></tr>';
      return;
    }
    rows.innerHTML = entries.map(entry => {
      const how = entry.recognisedByFilename
        ? `按文件名认的<span class="apps-note-detail">（像 ${Math.round(Number(entry.recognitionConfidence || 0) * 100)}%）</span>`
        : '手动选的';
      const when = entry.createdAt
        ? new Date(entry.createdAt).toLocaleString('zh-CN', {
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hour12: false,
        }).replace(/\//g, '-')
        : '—';
      const cover = entry.overwrittenDays
        ? `盖掉 ${num(entry.overwrittenDays)} 天`
        : `新增 ${num(entry.addedDays)} 天`;
      return `<tr>
        <td>${escapeHtml(when)}</td>
        <td>${escapeHtml(entry.shopName || entry.shopId)}</td>
        <td>${escapeHtml(entry.filename || '')}</td>
        <td>${escapeHtml(how)}</td>
        <td>${escapeHtml(entry.firstDate || '?')} → ${escapeHtml(entry.lastDate || '?')}</td>
        <td>${num(entry.dayCount)}</td>
        <td>${escapeHtml(cover)}</td>
        <td>${escapeHtml(entry.importedBy || '—')}</td>
      </tr>`;
    }).join('');
  }

  async function runImport() {
    const ready = entries.filter(entry => entry.payload && entry.shopId);
    if (!ready.length) return;
    importButton.disabled = true;
    resultHost.textContent = `正在写入 ${ready.length} 份…`;
    const done = [];
    const failed = [];
    for (const entry of ready) {
      try {
        const result = await send(entry.file, { confirm: true, shopId: entry.shopId });
        done.push({ file: entry.file.name, shopId: entry.shopId, ...result });
      } catch (error) {
        failed.push({ file: entry.file.name, message: error.message });
      }
    }
    const parts = [];
    if (done.length) {
      parts.push(`<div class="positive">已写入 ${done.length} 份：`
        + done.map(item =>
          `${escapeHtml(shopLabel(item.shopId))}（${num(item.writtenDays)} 天）`).join('、')
        + `</div>`);
    }
    if (failed.length) {
      parts.push(`<div class="negative">${failed.length} 份没写成：`
        + failed.map(item => `${escapeHtml(item.file)} —— ${escapeHtml(item.message)}`).join('；')
        + `</div>`);
    }
    resultHost.innerHTML = parts.join('');
    resultHost.classList.remove('empty-inline');
    entries = [];
    importButton.disabled = true;
    previewHost.innerHTML = '已导入。再导一批请重新选文件。';
    previewHost.classList.add('empty-inline');
    if (typeof window.loadCurrentView === 'function') await window.loadCurrentView();
    await loadImportHistory();
  }

  previewButton.addEventListener('click', () => runPreview());
  importButton.addEventListener('click', () => runImport());

  if (closeButton && modal) {
    closeButton.addEventListener('click', () => {
      modal.classList.add('hidden');
      entries = [];
      importButton.disabled = true;
    });
  }

  if (dropzone) {
    ['dragenter', 'dragover'].forEach(name => dropzone.addEventListener(name, event => {
      event.preventDefault();
      dropzone.classList.add('dragging');
    }));
    ['dragleave', 'drop'].forEach(name => dropzone.addEventListener(name, event => {
      event.preventDefault();
      dropzone.classList.remove('dragging');
    }));
    dropzone.addEventListener('drop', event => {
      const files = event.dataTransfer && event.dataTransfer.files;
      if (!files || !files.length) return;
      const transfer = new DataTransfer();
      for (const file of Array.from(files)) transfer.items.add(file);
      fileInput.files = transfer.files;
      runPreview();
    });
  }

  fileInput.addEventListener('change', () => runPreview());

  // 历史表已收进「导入历史」弹窗：打开哪家店就读哪一家，页面加载时不再预读。
  document.querySelector('#refreshLivestreamImportHistoryBtn')
    ?.addEventListener('click', () => loadImportHistory());

  targetSelect.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) runPreview();
  });

  window.addEventListener('shopee:shops-loaded', event => {
    fillShops(event.detail && event.detail.shops);
  });
  if (window.state && window.state.shops) fillShops(window.state.shops);

  window.ShopeeLivestreamImport = {
    open(shops) {
      if (shops) fillShops(shops);
      else if (window.state && window.state.shops) fillShops(window.state.shops);
      modal && modal.classList.remove('hidden');
    },
    // 按店铺读导入历史（数据状态页操作列的「导入历史」）。
    loadHistory(shopId) {
      historyShopId = shopId ? String(shopId) : null;
      return loadImportHistory(shopId || null);
    },
  };
})();
