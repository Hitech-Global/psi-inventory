'use strict';

/**
 * TikTok Shop Open API 明细页 UI。
 * 展示 19 个目录端点的覆盖与授权状态、可同步数据集的逐行明细、
 * Accounts API 自有账号表现，以及平台仅提供但未收录的能力清单。
 */
(() => {
  const BASE = '/api/shopee-analytics';
  const state = {
    catalog: null,
    meta: [],
    shopId: '',
    dataset: 'productDetail',
    rows: [],
    total: 0,
    columns: [],
    loading: false,
  };

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
  }
  async function json(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      try { const body = await res.json(); detail = body.message || body.error || detail; } catch {}
      throw new Error(detail);
    }
    return res.json();
  }
  function postJson(url, body) {
    return json(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
  }
  function ts(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return value == null ? '-' : String(value);
    const ms = n > 1e12 ? n : n * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toISOString().replace('T', ' ').slice(0, 19);
  }
  function deepGet(obj, path) {
    if (!path) return obj;
    return String(path).split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
  }
  function numText(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value ?? '-');
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }
  function formatCell(raw, column) {
    const value = column && column.derived && raw && raw._parsed
      ? raw._parsed[column.key]
      : deepGet(raw, column && column.key);
    if (value === undefined || value === null || value === '') return '-';
    switch (column.format) {
      case 'ts': return esc(ts(value));
      case 'amount': {
        const currency = raw.currency || (raw.refund_amount && raw.refund_amount.currency) || '';
        return esc(`${numText(value)}${currency ? ' ' + currency : ''}`);
      }
      case 'arrayLen': return Array.isArray(value) ? String(value.length) : '-';
      case 'object': {
        if (typeof value === 'object') {
          const entries = Object.entries(value).filter(([, v]) => v !== null && v !== '' && v !== 0);
          return esc(entries.map(([k, v]) => `${k}:${v}`).join(' · ') || '-');
        }
        return esc(value);
      }
      case 'inventorySkus': {
        if (!Array.isArray(value)) return '-';
        return esc(value.slice(0, 3).map(s => `${s.sku_id || s.id}: ${s.available_stock ?? s.stock ?? '-'}`).join('；')
          + (value.length > 3 ? ` 等 ${value.length} 个 SKU` : ''));
      }
      default:
        if (typeof value === 'object') return esc(JSON.stringify(value).slice(0, 100));
        return esc(value);
    }
  }
  function availabilityChip(item) {
    if (item.availability === 'live') {
      return item.source === 'existing'
        ? '<span class="tk-oa-chip ok">已显示</span>'
        : '<span class="tk-oa-chip ok">已补齐</span>';
    }
    if (item.availability === 'scope') return '<span class="tk-oa-chip warn">需补授权</span>';
    return '<span class="tk-oa-chip muted">仅美国站</span>';
  }
  function notice(kind, text) {
    const box = $('tiktokOpenApiNotice');
    if (!box) return;
    if (!text) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="tiktok-notice ${esc(kind)}">${esc(text)}</div>`;
  }
  function renderSummary() {
    const el = $('tiktokOpenApiSummary');
    if (!el || !state.catalog) return;
    const s = state.catalog.summary;
    const synced = state.meta.reduce((sum, item) => sum + Number(item.count || 0), 0);
    const cards = [
      ['目录端点总数', s.total, '只读端点'],
      ['已接入 / 已补齐', s.live, `${s.existing} 个已有页面 + ${s.live - s.existing} 个明细补齐`],
      ['需补 scope', s.scope, '105005 需重新授权'],
      ['仅美国站', s.region, 'SPS 区域限制'],
      ['本店明细行数', synced, state.shopId || '未选择店铺'],
    ];
    el.innerHTML = cards.map(([label, value, hint]) =>
      `<div class="kpi-card"><div class="kpi-label">${esc(label)}</div>`
      + `<div class="kpi-value">${esc(value)}</div><div class="kpi-hint">${esc(hint)}</div></div>`
    ).join('');
  }
  function renderList() {
    const el = $('tiktokOpenApiList');
    if (!el || !state.meta.length) return;
    const groups = new Map();
    for (const item of state.meta) {
      if (!groups.has(item.domain)) groups.set(item.domain, []);
      groups.get(item.domain).push(item);
    }
    let html = '<div class="tk-oa-list-title">端点覆盖清单 <span>点击切换明细</span></div>';
    for (const [domain, items] of groups.entries()) {
      html += `<div class="tk-oa-group-title">${esc(domain)}</div>`;
      for (const item of items) {
        const active = item.dataset === state.dataset ? ' active' : '';
        const selectable = (item.columns && item.columns.length) ? '' : ' disabled';
        html += `<button type="button" class="tk-oa-item${active}" data-oa-dataset="${esc(item.dataset)}"${selectable}>`
          + `<span class="tk-oa-item-top"><strong>${esc(item.name)}</strong>${availabilityChip(item)}</span>`
          + `<span class="tk-oa-item-sub">${item.count ? `${item.count} 行` : (item.availability === 'live' ? '未同步' : item.lastError ? '同步受限' : '未开放')}`
          + ` · ${esc(item.scope)}</span>`
          + '</button>';
      }
    }
    el.innerHTML = html;
    el.querySelectorAll('[data-oa-dataset]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.dataset = btn.dataset.oaDataset;
        renderList();
        loadDataset();
      });
    });
  }
  function renderTable() {
    const head = $('tiktokOpenApiHead');
    const body = $('tiktokOpenApiBody');
    const title = $('tiktokOpenApiDatasetTitle');
    const meta = $('tiktokOpenApiDatasetMeta');
    const rawBox = $('tiktokOpenApiRaw');
    if (!head || !body) return;
    const spec = state.meta.find(item => item.dataset === state.dataset);
    if (title) title.textContent = spec ? `${spec.name} · ${spec.domain}` : '数据集明细';
    if (rawBox) rawBox.classList.add('hidden');
    if (!spec || !spec.columns || !spec.columns.length) {
      if (head) head.innerHTML = '';
      if (body) body.innerHTML = `<tr><td class="empty">${esc(spec ? spec.note : '请选择数据集')}</td></tr>`;
      if (meta) meta.textContent = '';
      return;
    }
    if (meta) {
      const parts = [`共 ${state.total} 行`];
      if (spec.lastSyncedAt) parts.push(`最近同步 ${ts(spec.lastSyncedAt)}`);
      if (spec.lastCode) parts.push(`上次：${spec.lastCode}`);
      parts.push(spec.note);
      meta.textContent = parts.join(' · ');
    }
    head.innerHTML = `<tr>${spec.columns.map(c => `<th>${esc(c.label)}</th>`).join('')}<th>原始</th></tr>`;
    if (!state.rows.length) {
      body.innerHTML = '<tr><td class="empty" colspan="' + (spec.columns.length + 1) + '">'
        + (spec.availability !== 'live' && !spec.lastCode ? esc(spec.note) : '暂无明细，点击「同步全部可接入数据」后查看。')
        + '</td></tr>';
      return;
    }
    body.innerHTML = state.rows.map(row => {
      const source = row.parsed ? { ...(row.raw || {}), _parsed: row.parsed } : row.raw;
      const tds = spec.columns.map(c => `<td>${formatCell(source, c)}</td>`).join('');
      return `<tr data-oa-key="${esc(row.recordKey)}">${tds}<td><button type="button" class="ghost tk-oa-raw-btn" data-oa-raw="${esc(row.recordKey)}">查看</button></td></tr>`;
    }).join('');
    body.querySelectorAll('[data-oa-raw]').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = state.rows.find(r => r.recordKey === btn.dataset.oaRaw);
        if (row && rawBox) {
          rawBox.textContent = JSON.stringify(row.raw, null, 2);
          rawBox.classList.remove('hidden');
        }
      });
    });
  }
  function renderPlatformOnly() {
    const el = $('tiktokOpenApiPlatformOnly');
    if (!el || !state.catalog) return;
    el.innerHTML = '<h3>平台提供但目录尚未收录的能力</h3>'
      + '<p class="tk-oa-hint">下列模块需单独申请对应 API scope 与接入开发，当前系统不会伪造其数据。</p>'
      + '<div class="tk-oa-table-wrap"><table class="tiktok-table"><thead><tr>'
      + '<th>能力模块</th><th>所需权限</th><th>当前状态</th></tr></thead><tbody>'
      + state.catalog.platformOnly.map(item =>
        `<tr><td>${esc(item.name)}</td><td>${esc(item.scope)}</td><td>${esc(item.note)}</td></tr>`
      ).join('')
      + '</tbody></table></div>';
  }
  /**
   * 优先交给 Accounts 全量数据面板；模块未加载时按需加载，加载失败再回退到简版卡片，
   * 避免把已有账号信息整块弄没。
   */
  function renderAccountsSection(payload) {
    const run = () => {
      if (window.TikTokAccountsUI && typeof window.TikTokAccountsUI.render === 'function') {
        window.TikTokAccountsUI.render(payload);
        return true;
      }
      return false;
    };
    if (run()) return;
    if (typeof window.lazyLoadScript === 'function') {
      window.lazyLoadScript('/tiktok-accounts-ui-v1.js').then(() => {
        if (!run()) renderAccounts(payload);
      });
    } else {
      renderAccounts(payload);
    }
  }
  function renderAccounts(payload) {
    const el = $('tiktokOpenApiAccounts');
    if (!el) return;
    const accounts = (payload && payload.accounts) || [];
    let html = '<h3>Accounts API · 自有账号表现</h3>';
    if (!accounts.length) {
      html += '<p class="tk-oa-hint">尚未授权自有账号，或账号列表为空（可在「平台接入 › TikTok」新增授权）。</p>';
      el.innerHTML = html;
      return;
    }
    html += '<div id="tiktokOpenApiAccountRows" class="tk-oa-account-grid"></div>';
    el.innerHTML = html;
    const host = $('tiktokOpenApiAccountRows');
    for (const account of accounts) {
      const card = document.createElement('div');
      card.className = 'tk-oa-account-card';
      card.innerHTML = `<div class="tk-oa-account-head"><strong>${esc(account.displayName || account.openId)}</strong>`
        + `<code>${esc(account.openId)}</code></div><div class="tk-oa-account-body">读取中…</div>`;
      host.appendChild(card);
      const body = card.querySelector('.tk-oa-account-body');
      Promise.all([
        json(`${BASE}/tiktok/account/insights?open_id=${encodeURIComponent(account.openId)}`).catch(e => ({ error: e.message })),
        json(`${BASE}/tiktok/account/videos?open_id=${encodeURIComponent(account.openId)}`).catch(e => ({ error: e.message })),
      ]).then(([insights, videos]) => {
        const iErr = insights && insights.error;
        const vErr = videos && videos.error;
        const iData = insights && insights.data ? insights.data : insights;
        const vList = Array.isArray(videos && videos.videos) ? videos.videos
          : Array.isArray(videos && videos.data && videos.data.videos) ? videos.data.videos : [];
        const vTotal = (videos && videos.total_count) || (videos && videos.data && videos.data.total_count) || vList.length;
        const iSummary = iData && (iData.summary || iData) || {};
        const metricKeys = Object.entries(iSummary).filter(([, v]) => v !== null && typeof v !== 'object');
        body.innerHTML = `<div class="tk-oa-metrics">${metricKeys.slice(0, 8).map(([k, v]) =>
            `<span><em>${esc(k)}</em><strong>${esc(typeof v === 'number' ? numText(v) : v)}</strong></span>`
          ).join('')}</div>`
          + `<div class="tk-oa-sub">视频数：${esc(vTotal)}${vErr ? ' · ' + esc(vErr) : ''}${iErr ? ' · ' + esc(iErr) : ''}</div>`
          + (vList.length ? `<div class="tk-oa-videos">${vList.slice(0, 5).map(v =>
            `<div><code>${esc(v.id || v.video_id || '')}</code> ${esc(v.title || v.description || '')} · 播放 ${esc(numText(v.view_count || v.views || 0))}</div>`
          ).join('')}</div>` : '');
      });
    }
  }
  async function loadCatalog() {
    state.catalog = await json(`${BASE}/tiktok/openapi/catalog`);
  }
  async function loadMeta() {
    if (!state.shopId) return;
    const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/openapi/meta`);
    state.meta = res.datasets || [];
    renderSummary();
    renderList();
  }
  async function loadDataset() {
    if (!state.shopId || !state.dataset) return;
    try {
      const res = await json(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/openapi/details?dataset=${encodeURIComponent(state.dataset)}&limit=100`);
      state.rows = res.rows || [];
      state.total = res.total || 0;
      state.columns = res.columns || [];
      renderTable();
    } catch (error) {
      notice('error', `读取「${state.dataset}」明细失败：${error.message}`);
    }
  }
  async function syncAll({ force = false } = {}) {
    if (!state.shopId) { notice('error', '请先选择店铺'); return; }
    const start = $('tiktokOpenApiStartDate')?.value || '';
    const end = $('tiktokOpenApiEndDate')?.value || '';
    const btn = $('tiktokOpenApiSyncBtn');
    if (btn) { btn.disabled = true; btn.textContent = '同步中…'; }
    notice('info', force ? '正在检测受限端点授权状态…' : '正在同步全部可接入明细…');
    try {
      const res = await postJson(`${BASE}/tiktok/shops/${encodeURIComponent(state.shopId)}/openapi/sync`, {
        startDate: start, endDate: end, limit: 100, force,
      });
      const ok = res.steps || [];
      const failed = ok.filter(s => !s.ok && !s.skipped);
      const skipped = ok.filter(s => s.skipped);
      notice(failed.length ? 'warn' : 'info',
        `同步完成：成功 ${res.syncedCount} 项，受限跳过 ${res.skippedCount} 项，失败 ${res.failedCount} 项`
        + (failed.length ? `；首个失败：${failed[0].dataset}（${failed[0].code}）${failed[0].message || ''}` : '')
        + (force && skipped.length ? '' : ''));
      await loadMeta();
      await loadDataset();
    } catch (error) {
      notice('error', `同步失败：${error.message}`);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '同步全部可接入数据'; }
    }
  }
  function exportCsv() {
    const spec = state.meta.find(item => item.dataset === state.dataset);
    const head = $('tiktokOpenApiHead');
    const body = $('tiktokOpenApiBody');
    if (!spec || !head || !body || !state.rows.length) { notice('warn', '当前数据集没有可导出的行'); return; }
    const csvCell = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
    const lines = [];
    lines.push([...spec.columns.map(c => c.label), '原始JSON'].map(csvCell).join(','));
    body.querySelectorAll('tr').forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td')).slice(0, spec.columns.length + 1).map(td => td.textContent.trim());
      if (cells.length) lines.push(cells.map(csvCell).join(','));
    });
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tiktok-openapi-${state.dataset}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function render({ shopId } = {}) {
    if (shopId) state.shopId = String(shopId);
    const select = $('tiktokOpenApiSelect');
    if (select && state.shopId && !select.value) select.value = state.shopId;
    try {
      if (!state.catalog) await loadCatalog();
      renderPlatformOnly();
      await loadMeta();
      await loadDataset();
      json(`${BASE}/tiktok/account/status`).then(renderAccountsSection).catch(() => renderAccountsSection(null));
    } catch (error) {
      notice('error', `加载 TikTok Open API 目录失败：${error.message}`);
    }
  }
  window.TikTokOpenApiUI = { render, loadMeta, loadDataset, syncAll, exportCsv, state };
})();
