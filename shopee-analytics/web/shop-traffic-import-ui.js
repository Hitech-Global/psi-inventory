'use strict';

/**
 * 访客数据的导入。
 *
 * ★ 平台的开放接口取不到访客 ——
 *   实测过两个应用类别（2026-12-03）：
 *   后台的 Marketing 类答「这个应用类别没有这个接口的权限」，
 *   ERP System 类答 404（这个接口的适用范围是巴西，
 *   我们的店在印尼与马来西亚）。
 *   而那个本该给店铺营业额与访客的端点，平台上压根不存在。
 *   → 访客数据只存在于卖家中心的导出里，那就从那里读。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数，
 *   所以先预览：哪几天是新的、哪几天会被盖掉，
 *   摆出来让他确认了才写。
 */
(function () {
  const fileInput = document.querySelector('#shopTrafficFile');
  const targetSelect = document.querySelector('#shopTrafficTargetShop');
  const previewHost = document.querySelector('#shopTrafficPreview');
  const resultHost = document.querySelector('#shopTrafficResult');
  const previewButton = document.querySelector('#shopTrafficPreviewBtn');
  const importButton = document.querySelector('#shopTrafficImportBtn');
  const modal = document.querySelector('#shopTrafficImportModal');
  const closeButton = document.querySelector('#closeShopTrafficImportBtn');
  const dropzone = document.querySelector('#shopTrafficDropzone');
  if (!fileInput || !targetSelect || !previewHost || !previewButton || !importButton) return;

  // ★ 上一次预览的结果 ——
  //   确认导入时要用它，
  //   而不能重新读一遍文件（中间文件可能换了，
  //   而他要确认的是他看过的那一份）。
  let previewed = null;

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

  function fillShops(shops) {
    const current = targetSelect.value;
    const groups = new Map();
    for (const shop of shops || []) {
      const key = `${shop.countryCode || ''} · ${shop.brandName || shop.brandCode || ''}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(shop);
    }
    let html = '<option value="">请选择店铺…</option>';
    for (const [label, group] of groups.entries()) {
      html += `<optgroup label="${escapeHtml(label)}">`;
      html += group.map(shop =>
        `<option value="${shop.shopId}">${escapeHtml(shop.displayName)} (#${shop.shopId})</option>`
      ).join('');
      html += '</optgroup>';
    }
    targetSelect.innerHTML = html;
    if (current && groups.size) targetSelect.value = current;
  }

  /**
   * 把文件送到后端。
   */
  async function send(file, { confirm }) {
    const shopId = targetSelect.value;
    if (!shopId) throw new Error('先选导入到哪个店铺');
    const params = new URLSearchParams({
      target_shop_id: String(shopId),
      filename: file.name || 'shop-stats.xlsx',
    });
    if (confirm) params.set('confirm', 'YES');
    const response = await fetch(`/api/shopee-analytics/shop-traffic/import?${params}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': file.type || 'application/octet-stream',
        'x-filename': encodeURIComponent(file.name || 'shop-stats.xlsx'),
      },
      body: file,
    });
    const payload = await response.json().catch(() => ({}));
    if (response.status === 401) {
      location.href = `/login?return=${encodeURIComponent(location.pathname + location.search)}`;
      throw new Error('请先登录');
    }
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  /**
   * 预览：这份报表会带来什么，会盖掉什么。
   */
  async function runPreview() {
    const file = fileInput.files && fileInput.files[0];
    previewHost.textContent = file ? '正在读这份报表…' : '先选一个文件。';
    importButton.disabled = true;
    previewed = null;
    if (!file) return;
    try {
      const payload = await send(file, { confirm: false });
      previewed = { file, payload };
      renderPreview(payload);
      importButton.disabled = false;
    } catch (error) {
      previewHost.innerHTML = `<span class="negative">${escapeHtml(error.message)}</span>`;
    }
  }

  function renderPreview(payload) {
    const overwrite = payload.willOverwrite || [];
    const added = payload.willAdd || [];
    const sample = (payload.sample || [])[0] || null;
    const parts = [];

    parts.push(`<div><strong>${escapeHtml(payload.fileName || '这份报表')}</strong>`
      + ` —— ${num(payload.dayCount)} 天，${escapeHtml(payload.firstDate || '?')} 至 ${escapeHtml(payload.lastDate || '?')}</div>`);

    // ★ 文件名里认出的店铺 —— 它常常就是那家店，
    //   但不一定，所以只是提示。
    if (payload.username) {
      parts.push(`<div class="apps-note-detail">文件名里认出的店铺是 `
        + `<strong>${escapeHtml(payload.username)}</strong> ——`
        + `导入到的是你选的那一家，请核对。</div>`);
    }

    // ★ 覆盖与新增要分开说 ——
    //   导入是覆盖那几天的。
    if (overwrite.length) {
      parts.push(`<div class="apps-note-warn">会盖掉已���的 ${overwrite.length} 天：`
        + `${escapeHtml(overwrite.slice(0, 6).join('、'))}${overwrite.length > 6 ? ' …' : ''}`
        + ` —— 导进来的数不会自己更新，重复导入同一份就会用新的一份盖掉旧的。</div>`);
    }
    if (added.length) {
      parts.push(`<div>新增 ${added.length} 天：`
        + `${escapeHtml(added.slice(0, 6).join('、'))}${added.length > 6 ? ' …' : ''}</div>`);
    }

    // ★ 这份报表带什么数 —— 让读者知道读到了什么。
    parts.push(`<div class="apps-note-detail">`
      + `带访客数的有 ${num(payload.daysWithVisitors)} 天，`
      + `带商品点击的有 ${num(payload.daysWithClicks)} 天`
      + `${sample ? `。例如 ${escapeHtml(sample.eventDate)}：访客 ${num(sample.visitors)}，`
        + `商品点击 ${num(sample.productClicks)}，订单 ${num(sample.orders)}` : ''}`
      + `</div>`);

    previewHost.innerHTML = parts.join('');
    previewHost.classList.remove('empty-inline');
  }

  /**
   * 确认导入。
   */
  async function runImport() {
    if (!previewed) return;
    const { file, payload } = previewed;
    importButton.disabled = true;
    resultHost.textContent = '正在写入…';
    try {
      const done = await send(file, { confirm: true });
      const overwritten = (done.willOverwrite || []).length;
      resultHost.innerHTML = `<div class="positive">`
        + `已写入 ${num(done.writtenDays)} 天（${escapeHtml(done.firstDate || '')} 至 ${escapeHtml(done.lastDate || '')}）`
        + `${overwritten ? `，其中 ${num(overwritten)} 天覆盖了原来的数` : ''}。`
        + `</div>`;
      resultHost.classList.remove('empty-inline');
      previewed = null;
      importButton.disabled = true;
      previewHost.innerHTML = '已导入。再导一份请重新选文件。';
      previewHost.classList.add('empty-inline');
      // ★ 数据变了，页面上那些数也得跟着变。
      if (typeof window.loadCurrentView === 'function') window.loadCurrentView();
    } catch (error) {
      resultHost.innerHTML = `<span class="negative">${escapeHtml(error.message)}</span>`;
      importButton.disabled = false;
    }
  }

  previewButton.addEventListener('click', () => runPreview());
  importButton.addEventListener('click', () => runImport());

  if (closeButton && modal) {
    closeButton.addEventListener('click', () => {
      modal.classList.add('hidden');
      previewed = null;
      importButton.disabled = true;
    });
  }

  // ★ 拖拽也要能放 ——
  //   读者从文件夹里把文件拖进来，比去点文件选择器快。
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
      // ★ 不能直接给 input.files 赋值（只读）——
      //   用 DataTransfer 换一个新的。
      const transfer = new DataTransfer();
      transfer.items.add(files[0]);
      fileInput.files = transfer.files;
      runPreview();
    });
  }

  fileInput.addEventListener('change', () => runPreview());
  targetSelect.addEventListener('change', () => {
    // ★ 换了店，之前那份预览就不作数了 ——
    //   它是给另一家店的数。
    previewed = null;
    importButton.disabled = true;
    previewHost.textContent = fileInput.files && fileInput.files[0]
      ? '换了店铺，请重新预览。'
      : '尚未选择文件。预览不会写入数据。';
    previewHost.classList.add('empty-inline');
  });

  // ★ 打开的时候把店铺填上 ——
  //   读者不用每次都找下拉。
  window.addEventListener('shopee:shops-loaded', event => {
    fillShops(event.detail && event.detail.shops);
  });
  if (window.state && window.state.shops) fillShops(window.state.shops);

  window.ShopeeTrafficImport = {
    open(shops) {
      if (shops) fillShops(shops);
      else if (window.state && window.state.shops) fillShops(window.state.shops);
      modal && modal.classList.remove('hidden');
    },
  };
})();
