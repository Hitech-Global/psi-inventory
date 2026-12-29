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
 * ★ 一次可以传好几份 ——
 *   卖家中心一次能导出好几家店的报表，
 *   一家一家传太慢。
 *   所以先逐份读一遍，按文件名认出是哪家店，
 *   摆成一张表让他核对，确认了再一起写。
 *
 * ★ 认不出的让他选 ——
 *   猜错了比不猜更坏：
 *   不猜他还会看一眼，猜错他根本不知道。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数，
 *   所以预览要把「哪几天会变、哪几天是新的」摆出来。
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

  // ★ 每一份文件各自的状态 ——
  //   shopId 是他选定的店（认出来的也是），
  //   payload 是读出来的内容。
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

  // 店铺选项上的国家 / 类型小字标记（见 shop-tag-v1.js）。
  function tagAttrs(shop) {
    return window.ShopTags ? window.ShopTags.dataAttrs(shop) : '';
  }

  function fillShops(shops) {
    const current = targetSelect.value;
    shopOptions = shops || [];
    // ★ 分组按「国家 · 品牌 · 店铺类型」拆 —— 国家与类型的小字标在分组标题上，
    //   组里的店一定是同一国同一类型，标题不会说错话。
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

  /**
   * 把文件送到后端。
   *
   * ★ 不传 shopId 时，后端按文件名认 ——
   *   认得出就自己认，认不出会答「认不出」并带上候选。
   */
  async function send(file, { confirm, shopId }) {
    const params = new URLSearchParams({ filename: file.name || 'shop-stats.xlsx' });
    if (shopId) params.set('target_shop_id', String(shopId));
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
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
      error.code = payload.error;
      error.candidates = payload.candidates || null;
      throw error;
    }
    return payload;
  }

  /**
   * 预览：每一份读一遍，认出是哪家店。
   */
  async function runPreview() {
    const files = Array.from(fileInput.files || []);
    previewHost.textContent = files.length ? '正在读这些报表…' : '先选文件。';
    importButton.disabled = true;
    entries = [];
    if (!files.length) return;

    // ★ 手动选定的店 ——
    //   选了就是「都导到这一家」，
    //   没选就是各认各的。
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
        // ★ 认不出时把候选留着 —— 让他自己选。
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
    const rows = entries.map((entry, index) => {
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
      return `<div class="ad-group-batch-row" style="grid-template-columns:1.6fr 1.1fr .7fr .9fr">`
        + `<span>${escapeHtml(entry.file.name)}</span>`
        + `<span>${recognized ? escapeHtml(shopLabel(entry.shopId))
          + ` <small>（按文件名认的）</small>` : escapeHtml(shopLabel(entry.shopId))}</span>`
        + `<span>${num(payload.dayCount)} 天</span>`
        + `<span>${overwrite ? `会盖掉 ${num(overwrite)} 天` : `新增 ${num(added)} 天`}</span>`
        + `</div>`;
    });

    // ★ 认不出的 —— 让他选。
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

    // ★ 认不出的那份 —— 选完就重新读一遍（要读到内容才知道天数与覆盖）。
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


  /**
   * 读导入历史。
   *
   * ★ 数一旦看着不对，第一个要问的是
   *   「是哪一次导入把它放进去的」——
   *   这一块答的就是那个。
   */
  let historyShopId = null;

  async function loadImportHistory(shopId) {
    const rows = document.querySelector('#trafficImportHistoryRows');
    if (!rows) return;
    try {
      if (shopId !== undefined) historyShopId = shopId || null;
      const params = new URLSearchParams({ limit: '40' });
      if (historyShopId) params.set('shop_id', String(historyShopId));
      const response = await fetch(`/api/shopee-analytics/shop-traffic/imports?${params}`, {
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
    const rows = document.querySelector('#trafficImportHistoryRows');
    if (!rows) return;
    if (!entries.length) {
      rows.innerHTML = '<tr><td colspan="8" class="empty">还没有导入记录。</td></tr>';
      return;
    }
    rows.innerHTML = entries.map(entry => {
      // ★ 认店方式要说清 ——
      //   「按文件名认的」跟「人手动选的」不是一回事：
      //   认错了的那种，他回头查时得看得出来。
      const how = entry.recognisedByFilename
        ? `按文件名认的<span class="apps-note-detail">（像 ${Math.round(Number(entry.recognitionConfidence || 0) * 100)}%）</span>`
        : '手动选的';
      // ★ 时间按本地时区显示 ——
      //   后端给的是 ISO（UTC），
      //   直接切一刀出来的是 UTC 时间，跟他看到的不一样。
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
        <td>${how}</td>
        <td>${escapeHtml(entry.firstDate || '?')} → ${escapeHtml(entry.lastDate || '?')}</td>
        <td>${num(entry.dayCount)}</td>
        <td>${escapeHtml(cover)}</td>
        <td>${escapeHtml(entry.importedBy || '—')}</td>
      </tr>`;
    }).join('');
  }

  /**
   * 确认导入 —— 每一份各写各的。
   */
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
    // ★ 数据变了，页面上那些数也得跟着变 ——
    //   不然他导完了还要自己刷新才知道有没有进去。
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
      for (const file of Array.from(files)) transfer.items.add(file);
      fileInput.files = transfer.files;
      runPreview();
    });
  }

  fileInput.addEventListener('change', () => runPreview());

  // ★ 历史 ——
  //   历史表已收进「导入历史」弹窗：打开哪家店就读哪一家，
  //   页面一进来不再预读（预读出来的会是全部店铺的记录）。
  document.querySelector('#refreshTrafficImportHistoryBtn')
    ?.addEventListener('click', () => loadImportHistory());

  // ★ 换了店，之前读的那些就不作数了 ——
  //   那是给另一家店的数（或者是按别的店名认出来的）。
  //   所以重读一遍。
  targetSelect.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) runPreview();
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
    // 按店铺读导入历史（数据状态页操作列的「导入历史」）。
    loadHistory(shopId) {
      historyShopId = shopId ? String(shopId) : null;
      return loadImportHistory(shopId || null);
    },
  };
})();
