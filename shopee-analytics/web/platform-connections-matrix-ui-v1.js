'use strict';

/**
 * 「系统设置 → 平台接入」弹窗「数据健康矩阵」的增强层。
 *
 * 矩阵本体仍由主站 optimization-ui.js 从 /optimization/health-matrix 渲染，
 * 这里只加 PRD 要的：视图转置、只看异常、占比 mini 进度条、
 * 表头问号 hover 解释、单元格弹窗（同步历史/缺失原因/手动同步/跳权限页）、
 * 携带单元格状态备注的异步导出。
 */

(() => {
  const API = '/api/shopee-analytics';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const state = { transposed: false, onlyIssues: false, domains: [], enhanced: false };

  const $ = selector => document.querySelector(selector);

  function host() { return $('#optHealthMatrixHost'); }

  function toolbar() {
    const node = $('#oamMatrixToolbar');
    if (node) return node;
    const bar = document.createElement('div');
    bar.id = 'oamMatrixToolbar';
    bar.className = 'oam-matrix-toolbar';
    bar.innerHTML = `<div class="oam-matrix-toolbar-left">
      <strong>来源等级 A · 数据库一手统计</strong>
      <button type="button" class="oam-filter-btn" data-oam-matrix="transpose">切换：数据域 × 店铺</button>
      <label class="oam-matrix-check"><input type="checkbox" data-oam-matrix="issues"> 只看异常</label>
      <button type="button" class="oam-filter-btn" data-oam-matrix="refresh">刷新</button>
    </div>
    <div class="oam-matrix-toolbar-right">
      <span class="oam-filter-hint" id="oamMatrixTaskHint"></span>
      <button type="button" class="oam-filter-btn primary-btn" data-oam-matrix="export">导出矩阵（含状态备注）</button>
    </div>`;
    const root = host();
    if (root) root.insertBefore(bar, root.firstChild);
    bar.addEventListener('click', event => {
      const kind = event.target.closest('[data-oam-matrix]')?.dataset.oamMatrix;
      if (kind === 'transpose') { state.transposed = !state.transposed; transpose(); }
      else if (kind === 'refresh') {
        window.ShopeeOptimization?.loadHealthMatrix?.(true);
        window.PlatformConnectionsConsole?.createTask?.('refresh-status', '刷新数据健康矩阵');
      } else if (kind === 'export') exportMatrix();
    });
    bar.addEventListener('change', event => {
      if (event.target.dataset.oamMatrix === 'issues') { state.onlyIssues = event.target.checked; applyIssueFilter(); }
    });
    return bar;
  }

  async function loadDomains() {
    if (state.domains.length) return state.domains;
    try {
      const response = await fetch(`${API}/optimization/health-matrix`, { headers: { accept: 'application/json' } });
      const data = await response.json().catch(() => ({}));
      state.domains = data.domains || [];
    } catch (error) { state.domains = []; }
    return state.domains;
  }

  async function enhance() {
    const root = host();
    const table = root?.querySelector('table.matrix-table');
    if (!table) return;
    toolbar();
    await loadDomains();
    // 表头问号：解释来自接口里的真实数据域定义。
    const heads = Array.from(table.querySelectorAll('thead th'));
    heads.forEach((th, index) => {
      if (th.querySelector('.oam-help-dot')) return;
      const domain = state.domains[index - 1];
      if (!domain) return;
      const tip = `${domain.label} · 来源：${domain.source || '—'} · 授权要求：${domain.needs || '—'}`;
      const dot = document.createElement('span');
      dot.className = 'oam-help-dot';
      dot.textContent = '?';
      dot.title = tip;
      th.appendChild(dot);
    });
    // 占比列的 mini 进度条。
    table.querySelectorAll('tbody td.matrix-count').forEach(cell => {
      if (cell.dataset.oamProgress) return;
      const raw = (cell.textContent || '').trim();
      const match = /^(\d+)\s*\/\s*(\d+)$/.exec(raw);
      if (!match) return;
      const [value, total] = [Number(match[1]), Number(match[2])];
      cell.dataset.oamProgress = '1';
      cell.innerHTML = `<div class="oam-mini"><span>${value}/${total}</span><i><b style="width:${total ? Math.round(value / total * 100) : 0}%"></b></i></div>`;
    });
    // 单元格点击弹窗。
    if (!table.dataset.oamCells) {
      table.dataset.oamCells = '1';
      table.addEventListener('click', event => {
        const pill = event.target.closest('.matrix-pill');
        if (!pill) return;
        const cell = pill.closest('td');
        const row = pill.closest('tr');
        const colIndex = Array.from(row.children).indexOf(cell);
        const label = table.querySelectorAll('thead th')[colIndex]?.textContent.replace('?', '').trim() || '数据域';
        const shop = row.querySelector('.matrix-shop strong')?.textContent.trim() || '—';
        openCellDialog({ label, shop, text: pill.textContent.trim(), title: pill.getAttribute('title') || '' });
      });
    }
    state.enhanced = true;
  }

  function openCellDialog({ label, shop, text, title }) {
    const mgr = window.PlatformConnectionsConsole;
    if (!mgr) return;
    const needsBp = text.includes('Brand Portal') || title.includes('Brand Portal') || text.includes('◇');
    const reason = needsBp
      ? '平台只通过 Brand Portal（品牌主体）提供该域，未授权时无法自动同步，需先完成品牌主体级授权。'
      : text.includes('有数据') || text.includes('●')
        ? '该数据域已落库，可继续按日期区间核查覆盖完整度。'
        : '该数据域尚无落库数据，可能是未同步、接口权限未勾或店铺未授权。';
    mgr.track('risk.detail', { view: 'matrix', domain: label, shop });
    mgr.openDialog({
      title: `矩阵单元格 · ${label}`,
      html: `<p><strong>店铺</strong> ${esc(shop)}　<strong>状态</strong> <span class="oam-task-state ${needsBp ? 'running' : text.includes('●') ? 'succeeded' : 'cancelled'}">${esc(text)}</span></p>
        <h4>同步历史 / 依据</h4><p>${esc(title || '暂无同步记录')}</p>
        <h4>缺失原因</h4><p>${esc(reason)}</p>
        <h4>操作</h4><p>手动同步会创建后台任务；跳转权限页可查看对应 API 权限包与风险条目。</p>`,
      foot: '<button type="button" data-oam-matrix-sync>手动同步</button><button type="button" data-oam-matrix-perm>跳转权限页</button><button type="button" data-oam-matrix-close>关闭</button>',
      onFoot(foot) {
        foot.querySelector('[data-oam-matrix-close]').addEventListener('click', () => mgr.closeDialog());
        foot.querySelector('[data-oam-matrix-perm]').addEventListener('click', () => { mgr.closeDialog(); mgr.openGuideRisks(); });
        foot.querySelector('[data-oam-matrix-sync]').addEventListener('click', async () => {
          mgr.closeDialog();
          mgr.track('sync.read', { view: 'matrix', domain: label });
          const task = await mgr.createTask('read-data', `手动同步 ${label} · ${shop}`, { domain: label, shop });
          const hint = $('#oamMatrixTaskHint');
          if (hint) hint.textContent = `任务 ${String(task?.id || '').slice(0, 8)} 已创建`;
        });
      },
    });
  }

  function applyIssueFilter() {
    const table = host()?.querySelector('table.matrix-table');
    if (!table) return;
    table.querySelectorAll('tbody tr').forEach(row => {
      const pills = Array.from(row.querySelectorAll('.matrix-pill'));
      const bad = pills.some(pill => !pill.classList.contains('tone-good'));
      row.style.display = state.onlyIssues && !bad ? 'none' : '';
    });
  }

  function transpose() {
    const table = host()?.querySelector('table.matrix-table');
    if (!table) return;
    const rows = Array.from(table.querySelectorAll('tr')).map(tr =>
      Array.from(tr.children).filter(cell => /^(TD|TH)$/.test(cell.tagName)).map(cell => cell));
    if (rows.length < 2) return;
    const width = Math.max(...rows.map(row => row.length));
    const grid = rows.map(row => {
      const padded = row.slice();
      while (padded.length < width) padded.push(null);
      return padded;
    });
    const flipped = [];
    for (let col = 0; col < width; col += 1) flipped.push(grid.map(row => row[col]));
    table.innerHTML = '';
    const thead = document.createElement('thead');
    const tbody = document.createElement('tbody');
    flipped.forEach((cells, index) => {
      const tr = document.createElement('tr');
      cells.forEach(cell => {
        if (!cell) return;
        const node = cell.cloneNode(true);
        if (index === 0 && node.tagName === 'TD') {
          const th = document.createElement('th');
          th.innerHTML = node.innerHTML;
          th.className = node.className;
          node = th;
        }
        tr.appendChild(node);
      });
      (index === 0 ? thead : tbody).appendChild(tr);
    });
    table.appendChild(thead); table.appendChild(tbody);
    const button = $('[data-oam-matrix="transpose"]');
    if (button) button.textContent = state.transposed ? '切换：店铺 × 数据域' : '切换：数据域 × 店铺';
    window.PlatformConnectionsConsole?.track?.('view.transpose', { transposed: state.transposed });
    enhance();
  }

  function cellRows() {
    const table = host()?.querySelector('table.matrix-table');
    if (!table) return [];
    const heads = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.replace('?', '').trim());
    return Array.from(table.querySelectorAll('tbody tr')).flatMap(row => {
      const shop = row.querySelector('.matrix-shop strong')?.textContent.trim()
        || row.querySelector('td')?.textContent.trim() || '—';
      return Array.from(row.querySelectorAll('td.matrix-cell')).map((cell, index) => ({
        店铺: shop,
        数据域: heads[index + 1] || `数据域 ${index + 1}`,
        状态: cell.textContent.trim(),
        状态备注: cell.querySelector('.matrix-pill')?.getAttribute('title') || '',
      }));
    });
  }

  async function exportMatrix() {
    const rows = cellRows();
    const mgr = window.PlatformConnectionsConsole;
    if (!mgr) return;
    mgr.track('export', { view: 'matrix', cells: rows.length });
    const task = await mgr.createTask('export-matrix', '导出数据健康矩阵（含状态备注）', { rows });
    const hint = $('#oamMatrixTaskHint');
    if (hint) hint.textContent = `任务 ${String(task?.id || '').slice(0, 8)} 已创建，完成后铃铛推送下载链接`;
  }

  function start() {
    const root = host();
    if (root) enhance();
    let timer = 0;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => { enhance(); applyIssueFilter(); }, 160);
    });
    const watch = () => {
      const target = host();
      if (target) { observer.observe(target, { childList: true, subtree: true }); enhance(); }
      else setTimeout(watch, 300);
    };
    watch();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
