'use strict';

/**
 * 「系统设置 → 平台接入」弹窗的全局增强层。
 *
 * 负责：平台隔离的筛选/视图/列宽缓存、
 * 异步任务中心与消息铃铛、埋点、异步导出、危险操作二次确认、
 * 骨架屏/空态/错误态、弹窗规则、列拖拽、分辨率提示、只读角色。
 *
 * 四个分区的内容本身不是这里重写的：
 * 它们复用主站 platform-connections-ui-v1.js / optimization-ui.js /
 * capability-auth-ui-v1.js 的真实数据与弹窗，保证口径一致。
 * 本模块由弹窗打开后懒加载并调用 PlatformConnectionsConsoleInit()，
 * 不接管主站导航、不改 URL、不伪造任何数据。
 */

(() => {
  const API = '/api/shopee-analytics';
  const TASK_API = `${API}/platform-connections`;
  const PLATFORMS = ['shopee', 'tiktok'];
  const TABS = [
    { key: 'auth', label: '授权与店铺' },
    { key: 'overview', label: '数据概览' },
    { key: 'matrix', label: '数据健康矩阵' },
    { key: 'guide', label: '能力边界与说明' },
  ];
  const STORE_PREFIX = 'platformConnectionsConsole.v1.';
  const POLL_ACTIVE_MS = 6000;
  const POLL_IDLE_MS = 60000;

  const state = {
    platform: 'shopee',
    tab: 'auth',
    role: null,
    readOnly: false,
    tasks: [],
    knownTaskStatus: new Map(),
    pollTimer: 0,
    pollInFlight: null,
    visibilityBound: false,
    store: null,
    booted: false,
    observedPanel: false,
  };

  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ── 平台隔离的本地缓存 ──────────────────────────────────────
  function emptyStore() {
    return { tab: 'auth', subTab: null, filters: {}, views: [], columns: {}, widths: {}, columnOrder: {} };
  }

  function readStore(platform) {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_PREFIX + platform) || 'null');
      return raw && typeof raw === 'object' ? { ...emptyStore(), ...raw } : emptyStore();
    } catch (error) { return emptyStore(); }
  }

  function saveStore() {
    try { localStorage.setItem(STORE_PREFIX + state.platform, JSON.stringify(state.store)); } catch (error) { /* storage unavailable */ }
  }

  function patchStore(patch) {
    state.store = { ...state.store, ...patch };
    saveStore();
  }

  // ── 请求与埋点 ─────────────────────────────────────────────
  async function request(path, options = {}) {
    const response = await fetch(path, {
      headers: { accept: 'application/json', ...(options.body ? { 'content-type': 'application/json' } : {}) },
      ...options,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
      error.requestId = payload.request_id || payload.requestId || response.headers.get('x-request-id') || '—';
      throw error;
    }
    return payload;
  }

  function track(event, meta = {}) {
    const body = {
      event,
      platform: state.platform,
      tab: state.tab,
      meta: { ...meta, at: new Date().toISOString() },
    };
    fetch(`${TASK_API}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  }

  function toast(message, tone = '', action) {
    const node = document.createElement('div');
    node.className = `oam-toast ${tone}`;
    node.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
    if (action) node.querySelector('button').addEventListener('click', () => { action.run(); node.remove(); });
    $('#oamToastStack').appendChild(node);
    setTimeout(() => node.remove(), action ? 12000 : 6000);
  }

  // 同类报错（例如 TikTok 页签打开时对每个店铺逐个自动补检）会在几秒内重复十几次，
  // 按错误文案 5 秒节流，避免 request_id 提示刷屏；不同错误仍各自提示。
  const lastErrorToast = new Map();
  function showInterfaceError(error, retry) {
    const key = `${error.message || '接口读取失败'}`;
    const now = Date.now();
    if (now - (lastErrorToast.get(key) || 0) < 5000) return;
    lastErrorToast.set(key, now);
    toast(`${key} · request_id: ${error.requestId || '—'}`, 'bad',
      retry ? { label: '重试', run: retry } : null);
  }

  // ── 任务中心 ───────────────────────────────────────────────
  async function createTask(type, label, payload = {}) {
    const requestId = (window.crypto && typeof window.crypto.randomUUID === 'function')
      ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const task = await request(`${TASK_API}/tasks`, {
        method: 'POST',
        body: JSON.stringify({ type, label, platform: state.platform, requestId, payload }),
      });
      state.knownTaskStatus.set(task.id, task.status);
      await refreshTasks();
      toast(`后台任务已创建：${label}（${task.id.slice(0, 8)}）`);
      return task;
    } catch (error) { showInterfaceError(error); return null; }
  }

  function scheduleTaskPoll() {
    clearTimeout(state.pollTimer);
    if (document.hidden) return;
    const active = state.tasks.some(task => ['RUNNING', 'QUEUED'].includes(task.status));
    state.pollTimer = setTimeout(() => { refreshTasks().catch(() => {}); }, active ? POLL_ACTIVE_MS : POLL_IDLE_MS);
  }

  function bindTaskPolling() {
    if (state.visibilityBound) return;
    state.visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTimeout(state.pollTimer);
      else refreshTasks().catch(() => {});
    });
  }

  async function refreshTasks() {
    if (document.hidden) return;
    if (state.pollInFlight) return state.pollInFlight;
    const platform = state.platform;
    state.pollInFlight = (async () => {
      try {
        const data = await request(`${TASK_API}/tasks?platform=${platform}`);
        if (platform !== state.platform) return;
        state.tasks = data.tasks || [];
        for (const task of state.tasks) {
          const before = state.knownTaskStatus.get(task.id);
          if (before && before !== task.status && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(task.status)) {
            toast(`${task.label}：${task.status === 'SUCCEEDED' ? '已完成' : task.status === 'FAILED' ? '失败' : '已取消'}`,
              task.status === 'SUCCEEDED' ? 'good' : task.status === 'FAILED' ? 'bad' : 'warn',
              task.downloadUrl ? { label: '下载', run: () => { window.location.href = task.downloadUrl; } } : null);
          }
          state.knownTaskStatus.set(task.id, task.status);
        }
        renderNotice();
        const badge = $('#oamBellBadge');
        const unread = state.tasks.filter(t => ['RUNNING', 'QUEUED'].includes(t.status)).length;
        if (badge) {
          badge.hidden = unread === 0;
          badge.textContent = String(unread);
        }
        window.dispatchEvent(new CustomEvent('pc:tasks-updated'));
      } catch (error) { /* 轮询失败不打断页面 */ }
    })();
    try { return await state.pollInFlight; }
    finally {
      state.pollInFlight = null;
      scheduleTaskPoll();
    }
  }

  function renderNotice() {
    const body = $('#oamNoticeBody');
    if (!body) return;
    if (!state.tasks.length) { body.innerHTML = '<p class="oam-empty">暂无任务</p>'; return; }
    body.innerHTML = state.tasks.slice(0, 20).map(task => {
      const percent = Number(task.progress?.percent || 0);
      const cls = String(task.status || '').toLowerCase();
      const download = task.downloadUrl && task.status === 'SUCCEEDED'
        ? `<a href="${esc(task.downloadUrl)}" download>下载文件</a>` : '';
      const cancel = ['QUEUED', 'RUNNING'].includes(task.status)
        ? `<button type="button" data-oam-cancel="${esc(task.id)}">取消</button>` : '';
      return `<div class="oam-task">
        <div class="oam-task-head"><strong>${esc(task.label)}</strong><span class="oam-task-state ${esc(cls)}">${esc(task.status)}</span></div>
        <div class="oam-progress"><i style="width:${percent}%"></i></div>
        <div class="oam-task-meta"><span>${esc(task.progress?.label || '')} ${percent}%</span><span class="oam-task-id">${esc(String(task.id).slice(0, 8))}</span></div>
        <div class="oam-task-meta"><span>${esc(task.progress?.detail || '')}</span><span>${esc(new Date(task.createdAt).toLocaleTimeString('zh-CN', { hour12: false }))}</span></div>
        ${task.error ? `<div class="oam-task-meta" style="color:var(--oam-p0)">${esc(task.error)}</div>` : ''}
        ${download || cancel ? `<div class="oam-task-actions">${download}${cancel}</div>` : ''}
      </div>`;
    }).join('');
  }

  // ── 弹窗 ───────────────────────────────────────────────────
  function openDialog({ title, html, foot = '', onFoot }) {
    $('#oamDialogTitle').textContent = title;
    $('#oamDialogBody').innerHTML = html;
    $('#oamDialogFoot').innerHTML = foot;
    $('#oamOverlay').classList.remove('hidden');
    if (onFoot) onFoot($('#oamDialogFoot'));
  }

  function closeDialog() { $('#oamOverlay').classList.add('hidden'); }

  function confirmDanger(message, onConfirm) {
    openDialog({
      title: '危险操作二次确认',
      html: `<p>${esc(message)}</p><p style="color:var(--oam-ink3);font-size:11.5px">此操作会改变开放平台授权状态，确认后才会继续。</p>`,
      foot: '<button type="button" data-oam-dialog-cancel>取消</button><button type="button" class="oam-danger" data-oam-dialog-ok>确认继续</button>',
      onFoot(foot) {
        foot.querySelector('[data-oam-dialog-cancel]').addEventListener('click', closeDialog);
        foot.querySelector('[data-oam-dialog-ok]').addEventListener('click', () => { closeDialog(); onConfirm(); });
      },
    });
  }

  // ── 导航 ───────────────────────────────────────────────────
  /** 导航由主站弹窗的 showTab / showShopeeSub 驱动，这里不改 URL、不抢高亮。 */
  function syncNav() { /* no-op：保留调用点，避免改动任务与缓存主流程 */ }

  function showSkeleton(on) {
    const node = $('#oamSkeleton');
    if (!node) return;
    // 注入时带的是 .hidden class，只改 DOM 属性会被 `display:none!important` 压住，
    // 两处一起切，骨架屏才真的显示 / 收起。
    node.hidden = !on;
    node.classList.toggle('hidden', !on);
  }

  function setTab(tab, { trackEvent = true } = {}) {
    const next = TABS.some(item => item.key === tab) ? tab : 'auth';
    state.tab = next;
    patchStore({ tab: next });
    syncNav();
    if (trackEvent) track('page.switch', { to: next });
    showSkeleton(true);
    // 分区切换由宿主 showShopeeSub 负责，这里只更新状态与表格增强，避免相互递归调用。
    // TikTok 侧目前只有真实授权入口，四个一级 Tab 固定但不伪造诊断数据。
    setTimeout(() => { showSkeleton(false); applyTableFeatures(); }, 260);
  }

  function setPlatform(platform, { trackEvent = true } = {}) {
    const next = PLATFORMS.includes(platform) ? platform : 'shopee';
    if (next === state.platform) return;
    // 先保存当前平台的一切状态，再载入目标平台 —— 筛选、视图、列宽互不串。
    saveStore();
    state.platform = next;
    state.store = readStore(next);
    try { sessionStorage.setItem('platformConnectionsTab', next); } catch (error) { /* storage */ }
    // 平台切换由宿主 showTab 负责，这里只做缓存与任务的平台隔离。
    if (trackEvent) track('platform.switch', { to: next });
    if (next === 'tiktok') toast('TikTok Shop 侧当前提供授权入口与连接状态；数据诊断视图仅 Shopee 侧有真实数据。', 'warn');
    setTab(state.store.tab || 'auth', { trackEvent: false });
    syncNav();
    refreshTasks();
  }

  // ── 导出：一律走后台异步任务 ───────────────────────────────
  function currentTableRows() {
    const tables = $$('#settingsPanelPlatform table').filter(table => table.offsetParent !== null);
    if (!tables.length) return [];
    const table = tables.find(item => item.querySelector('tbody tr')) || tables[0];
    const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim().replace(/\s+/g, ' '));
    const rows = Array.from(table.querySelectorAll('tbody tr')).map(tr =>
      Array.from(tr.querySelectorAll('td,th')).map(cell => cell.textContent.trim().replace(/\s+/g, ' ')));
    if (!headers.length || !rows.length) return [];
    return rows.map(cells => {
      const row = {};
      headers.forEach((head, index) => { row[head || `列${index + 1}`] = cells[index] ?? '—'; });
      return row;
    });
  }

  function exportType() {
    if (state.tab === 'matrix') return 'export-matrix';
    if (state.tab === 'guide') return 'export-risks';
    return 'export-ledger';
  }

  async function exportCurrentView() {
    const rows = currentTableRows();
    track('export', { tab: state.tab, rows: rows.length });
    await createTask(exportType(), `导出${TABS.find(t => t.key === state.tab)?.label || '当前视图'}`, { rows, tab: state.tab });
    $('#oamNoticePanel').classList.remove('hidden');
  }

  // ── 列拖拽排序 / 宽度缓存 ──────────────────────────────────
  function applyTableFeatures() {
    const tables = $$('#settingsPanelPlatform table').filter(table => {
      if (table.dataset.oamReady) return false;
      const ths = table.querySelectorAll('thead th');
      return ths.length > 1 && table.querySelector('tbody');
    });
    tables.forEach(table => {
      table.dataset.oamReady = '1';
      const key = table.id || table.className.replace(/\s+/g, '.') || 'table';
      const ths = Array.from(table.querySelectorAll('thead th'));
      ths.forEach((th, index) => {
        th.draggable = true;
        th.classList.add('oam-draggable');
        th.dataset.oamCol = String(index);
        th.addEventListener('dragstart', event => {
          th.classList.add('oam-dragging');
          event.dataTransfer.setData('text/plain', `${key}:${index}`);
        });
        th.addEventListener('dragend', () => {
          th.classList.remove('oam-dragging');
          $$('.oam-drag-over').forEach(node => node.classList.remove('oam-drag-over'));
        });
        th.addEventListener('dragover', event => { event.preventDefault(); th.classList.add('oam-drag-over'); });
        th.addEventListener('dragleave', () => th.classList.remove('oam-drag-over'));
        th.addEventListener('drop', event => {
          event.preventDefault();
          th.classList.remove('oam-drag-over');
          const raw = event.dataTransfer.getData('text/plain') || '';
          const [fromTable, from] = raw.split(':');
          if (fromTable !== key) return;
          const to = Number(th.dataset.oamCol);
          const source = Number(from);
          if (!Number.isInteger(source) || !Number.isInteger(to) || source === to) return;
          moveColumn(table, source, to);
          const order = Array.from(table.querySelectorAll('thead th')).map(node => node.textContent.trim());
          patchStore({ columnOrder: { ...(state.store.columnOrder || {}), [key]: order } });
          track('column.reorder', { table: key, from: source, to });
        });
      });
      const widths = state.store.widths?.[key];
      if (widths) {
        Array.from(table.querySelectorAll('thead th')).forEach((th, index) => {
          if (widths[index]) { th.style.width = `${widths[index]}px`; th.style.minWidth = `${widths[index]}px`; }
        });
      }
      table.addEventListener('dblclick', event => {
        const th = event.target.closest('thead th');
        if (!th) return;
        const index = Array.from(th.parentElement.children).indexOf(th);
        const next = window.prompt('列宽度（px，留空恢复默认）', String(widths?.[index] || ''));
        if (next === null) return;
        const all = { ...(state.store.widths || {}), [key]: { ...(state.store.widths?.[key] || {}) } };
        if (!next.trim()) delete all[key][index]; else all[key][index] = Math.max(60, Number(next) || 120);
        patchStore({ widths: all });
        applyWidths(table, key);
      });
    });
  }

  function applyWidths(table, key) {
    const widths = state.store.widths?.[key] || {};
    Array.from(table.querySelectorAll('thead th')).forEach((th, index) => {
      th.style.width = widths[index] ? `${widths[index]}px` : '';
      th.style.minWidth = widths[index] ? `${widths[index]}px` : '';
    });
  }

  function moveColumn(table, from, to) {
    Array.from(table.querySelectorAll('tr')).forEach(tr => {
      const cells = Array.from(tr.children).filter(cell => /^(TD|TH)$/.test(cell.tagName));
      if (cells.length <= Math.max(from, to)) return;
      const cell = cells[from];
      const anchor = cells[to];
      if (!cell || !anchor) return;
      tr.insertBefore(cell, from < to ? anchor.nextSibling : anchor);
    });
  }

  // ── 全局动作 ───────────────────────────────────────────────
  function openHelp() {
    track('help.open');
    openDialog({
      title: '平台接入 · 使用说明',
      html: `<p>「系统设置 → 平台接入」集中管理 Shopee Open Platform 与 TikTok Shop 开放平台的授权、数据覆盖与能力边界。</p>
        <h4>状态语义</h4>
        <ul class="oam-help-list">
          <li><span class="oam-task-state succeeded">绿色</span> 已连通 / 有数据</li>
          <li><span class="oam-task-state cancelled">黄色</span> 待同步 / 待办 P1</li>
          <li style="color:var(--oam-p2)">橙色：异常 P2</li>
          <li><span class="oam-task-state failed">红色</span> 阻断 P0 / 高风险</li>
          <li><span class="oam-task-state running">蓝色</span> 需 Brand Portal 授权</li>
        </ul>
        <h4>异步任务</h4>
        <p>读取数据、刷新状态、批量操作与所有导出都走后台任务，带任务 ID 与进度，完成后由弹窗右上角消息铃铛推送下载链接。导出的 CSV 携带当前视图的单元格状态备注。</p>
        <h4>平台隔离</h4>
        <p>切换 Shopee / TikTok Shop 时，筛选、视图、列配置、列宽与任务通知分别保存与恢复，互不覆盖。列配置与视图保存在本机浏览器，刷新页面保留。</p>
        <h4>交互规则</h4>
        <p>弹窗右上角关闭、遮罩点击不关闭；危险操作二次确认；接口报错显示 request_id 并提供重试。表头可拖拽换列，双击表头可设列宽。</p>`,
      foot: '<button type="button" data-oam-dialog-close>知道了</button>',
      onFoot(foot) { foot.querySelector('[data-oam-dialog-close]').addEventListener('click', closeDialog); },
    });
  }

  function refreshStatus() {
    track('sync.read');
    const button = $('[data-oam-action="refresh"]');
    if (button) button.disabled = true;
    createTask('refresh-status', '刷新授权与连接状态', { tab: state.tab }).finally(() => {
      if (button) button.disabled = false;
      try { document.getElementById('platformConnectionsRefresh')?.click(); } catch (error) { /* noop */ }
    });
  }

  // ── 事件绑定 ───────────────────────────────────────────────
  function bindEvents() {
    document.addEventListener('click', event => {
      const cancel = event.target.closest('[data-oam-cancel]');
      if (cancel) {
        request(`${TASK_API}/tasks/${encodeURIComponent(cancel.dataset.oamCancel)}/cancel`, { method: 'POST' })
          .then(() => refreshTasks()).catch(error => showInterfaceError(error));
        return;
      }
      const action = event.target.closest('[data-oam-action]');
      if (action) {
        const kind = action.dataset.oamAction;
        if (kind === 'refresh') refreshStatus();
        else if (kind === 'help') openHelp();
        else if (kind === 'export') exportCurrentView();
        else if (kind === 'bell') {
          const panel = $('#oamNoticePanel');
          panel.classList.toggle('hidden');
          action.setAttribute('aria-expanded', panel.classList.contains('hidden') ? 'false' : 'true');
          if (!panel.classList.contains('hidden')) { renderNotice(); refreshTasks(); }
        }
        else if (kind === 'close-notice') $('#oamNoticePanel').classList.add('hidden');
        else if (kind === 'close-dialog') closeDialog();
        return;
      }
      // 埋点：重新授权、同步读取、批量、导出、风险详情
      const tracked = event.target.closest('[data-oam-track]');
      if (tracked) { track(tracked.dataset.oamTrack); return; }
      const label = (event.target.closest('button')?.textContent || '').trim();
      if (/重新授权|批量重新授权/.test(label)) track('reauth');
      else if (/读取数据|刷新状态|手动同步/.test(label)) track('sync.read');
      else if (/批量操作|执行|批量同步/.test(label)) track('batch');
      else if (/导出台账|导出|操作日志/.test(label)) track('export');
      else if (/查看详情|风险详情/.test(label)) track('risk.detail');
    });

    // 遮罩点击不关闭；Esc 只关最上层。
    $('#oamOverlay').addEventListener('click', event => {
      if (event.target.id === 'oamOverlay') return;
      if (event.target.closest('[data-oam-dialog-close]')) closeDialog();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!$('#oamOverlay').classList.contains('hidden')) { closeDialog(); return; }
      if (!$('#oamNoticePanel').classList.contains('hidden')) $('#oamNoticePanel').classList.add('hidden');
    });

    // 授权台的「导出台账」原本是前端直接下载；独立后台里所有导出统一走
    // 后台异步任务，完成后由消息铃铛推送下载链接。
    document.addEventListener('click', event => {
      if (!event.target.closest('#authExportBtn')) return;
      event.preventDefault();
      event.stopPropagation();
      exportCurrentView();
    }, true);

    // 危险操作二次确认：拦在捕获阶段，确认后再放行原点击。
    document.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.dataset.oamDangerConfirmed) return;
      const text = (button.textContent || '').trim();
      if (!/重新授权|删除店铺|批量重新授权/.test(text)) return;
      if (button.closest('.oam-dialog-foot')) return;
      event.preventDefault();
      event.stopPropagation();
      confirmDanger(`即将执行「${text}」。`, () => {
        button.dataset.oamDangerConfirmed = '1';
        button.click();
        delete button.dataset.oamDangerConfirmed;
      });
    }, true);

    window.addEventListener('resize', checkWidth);
  }

  function checkWidth() {
    const node = $('#oamNarrow');
    if (!node) return;
    // 与骨架屏同理：.hidden class 与 DOM hidden 属性要一致，否则分辨率提示不显示。
    const narrow = window.innerWidth < 1200;
    node.hidden = !narrow;
    node.classList.toggle('hidden', !narrow);
  }

  // ── 接口报错统一展示 request_id + 重试 ─────────────────────
  function wrapFetch() {
    const original = window.fetch.bind(window);
    window.fetch = async (...args) => {
      try {
        const response = await original(...args);
        const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
        if (!response.ok && String(url).includes('/api/shopee-analytics')) {
          const clone = response.clone();
          const payload = await clone.json().catch(() => ({}));
          const error = new Error(payload.message || payload.error || `HTTP ${response.status}`);
          error.requestId = payload.request_id || payload.requestId || '—';
          showInterfaceError(error, () => original(...args));
        }
        return response;
      } catch (error) {
        if (!error.requestId) showInterfaceError(error);
        throw error;
      }
    };
  }

  // ── 只读角色：隐藏所有写操作 ───────────────────────────────
  function applyReadOnly() {
    if (!state.readOnly) return;
    $('#oamReadonly').hidden = false;
    document.documentElement.classList.add('oam-readonly');
    let style = document.getElementById('oamReadonlyStyle');
    if (!style) {
      style = document.createElement('style');
      style.id = 'oamReadonlyStyle';
      // 只读角色隐藏新增、重新授权、批量、导出、同步等写操作按钮。
      style.textContent = `html.oam-readonly [data-oam-action="export"],
        html.oam-readonly [data-auth-kpi-write],
        html.oam-readonly .auth-batch-bar,
        html.oam-readonly [data-auth-batch],
        html.oam-readonly #authAddShopBtn,
        html.oam-readonly #shopAddSubmit,
        html.oam-readonly #platformShopeeAdd,
        html.oam-readonly .connections-refresh,
        html.oam-readonly .oam-primary-tools{display:none!important}`;
      document.head.appendChild(style);
    }
    // 通用兜底：按按钮文案隐藏写操作。
    const hideByText = /新增店铺|重新授权|批量|导出台账|读取数据|同步状态|执行/;
    const observer = () => {
      $$('#settingsPanelPlatform button').forEach(button => {
        if (hideByText.test((button.textContent || '').trim())) button.style.display = 'none';
      });
    };
    new MutationObserver(observer).observe($('#settingsPanelPlatform'), { childList: true, subtree: true });
    observer();
  }

  async function resolveRole() {
    try {
      const me = await fetch('/api/shopee-auth/me', { headers: { accept: 'application/json' } });
      const data = await me.json().catch(() => ({}));
      const role = data?.user?.role || data?.role || null;
      state.role = role;
      state.readOnly = role === 'REVIEWER';
      applyReadOnly();
    } catch (error) { /* 角色未知时按可写处理，由后端权限兜底 */ }
  }

  /** 把铃铛、任务面板、弹窗、toast、骨架屏等全局层注入主站顶栏与 body。 */
  function injectShell() {
    // 铃铛常驻「系统页面右上角」的顶栏工具区（index.html 已静态提供 #pcBell），
    // 不再往平台接入弹窗头部塞图标。其它宿主没有顶栏时动态补一个同款铃铛。
    const tools = $('#appTopTools') || $('.connections-head-actions');
    if (tools && !$('#pcBell')) {
      const bell = document.createElement('button');
      bell.type = 'button';
      bell.id = 'pcBell';
      bell.className = 'top-bell';
      bell.dataset.oamAction = 'bell';
      bell.setAttribute('aria-label', '消息通知');
      bell.setAttribute('title', '异步任务通知');
      bell.setAttribute('aria-expanded', 'false');
      bell.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
        stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
        <path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
        <span class="top-bell-badge" id="oamBellBadge" hidden>0</span>`;
      tools.appendChild(bell);
    }
    // 只读角色提示也放在系统页面右上角，不再占弹窗头部空间。
    if (tools && !$('#oamReadonly')) {
      const readonly = document.createElement('span');
      readonly.id = 'oamReadonly';
      readonly.className = 'oam-readonly';
      readonly.hidden = true;
      readonly.textContent = '只读角色 · 写操作已隐藏';
      tools.insertBefore(readonly, $('#pcBell'));
    }
    if ($('#oamOverlay')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="oam-notice-panel hidden" id="oamNoticePanel">
        <div class="oam-notice-head"><strong>消息通知 · 后台任务</strong>
          <button type="button" class="oam-icon-btn" data-oam-action="close-notice" aria-label="关闭">✕</button></div>
        <div class="oam-notice-body" id="oamNoticeBody"></div>
      </div>
      <div class="oam-overlay hidden" id="oamOverlay">
        <div class="oam-dialog" role="dialog" aria-modal="true">
          <div class="oam-dialog-head"><h3 id="oamDialogTitle"></h3>
            <button type="button" class="oam-icon-btn" data-oam-action="close-dialog" aria-label="关闭">✕</button></div>
          <div class="oam-dialog-body" id="oamDialogBody"></div>
          <div class="oam-dialog-foot" id="oamDialogFoot"></div>
        </div>
      </div>
      <div class="oam-toast-stack" id="oamToastStack"></div>
      <div class="oam-narrow hidden" id="oamNarrow"><strong>请放大窗口</strong>
        <p>平台接入管理台建议 1920px，最低 1200px。放大浏览器窗口后自动恢复。</p></div>`;
    while (wrap.firstElementChild) document.body.appendChild(wrap.firstElementChild);
    const panel = $('#settingsPanelPlatform');
    if (panel) {
      const skeleton = document.createElement('div');
      skeleton.id = 'oamSkeleton';
      skeleton.className = 'oam-skeleton hidden';
      skeleton.innerHTML = '<div class="oam-skeleton-row"></div>'.repeat(5);
      panel.appendChild(skeleton);
    }
  }

  /**
   * 全局铃铛 / 任务中心启动层：主站加载后立即调用，不依赖平台接入弹窗是否打开。
   * 事件绑定与 fetch 包装不是幂等的，因此用 state.booted 保证只装一次；
   * 弹窗打开时的 init() 复用同一层，不重复绑定。
   */
  function boot() {
    injectShell();
    if (state.booted) return;
    state.booted = true;
    state.store = readStore(state.platform);
    state.tab = state.store.tab || 'auth';
    bindEvents();
    wrapFetch();
    resolveRole();
    bindTaskPolling();
    refreshTasks().catch(() => {});
  }

  /** 弹窗打开后由宿主调用；脚本本身不自动启动，避免影响主站其它页面。 */
  function init() {
    boot();
    state.platform = window.ShopeePlatformConnections?.currentTab?.() === 'tiktok' ? 'tiktok' : 'shopee';
    state.store = readStore(state.platform);
    state.tab = state.store.tab || 'auth';
    checkWidth();
    const panel = $('#settingsPanelPlatform');
    if (panel && !state.observedPanel) {
      state.observedPanel = true;
      let timer = 0;
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(applyTableFeatures, 180);
      }).observe(panel, { childList: true, subtree: true });
    }
    applyTableFeatures();
    refreshTasks();
    track('page.open');
  }

  window.PlatformConnectionsConsoleBellInit = boot;
  window.PlatformConnectionsConsoleInit = init;
  window.PlatformConnectionsConsole = {
    state, setPlatform, setTab, createTask, track, refreshTasks, exportCurrentView, TABS,
    openDialog, closeDialog, toast, request,
    /** 「缺了怎么办」统一跳到能力边界 → 风险与限制 对应条目。 */
    openGuideRisks() {
      const from = state.tab;
      document.querySelector('[data-shopee-subtab="guide"]')?.click();
      setTimeout(() => {
        document.querySelector('[data-capauth-tab="risks"]')?.click();
        document.querySelector('#shopeeCapabilityGuide')?.scrollIntoView({ block: 'start' });
      }, 320);
      track('risk.detail', { from });
    },
  };
})();
