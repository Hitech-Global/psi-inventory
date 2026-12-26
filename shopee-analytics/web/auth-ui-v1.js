'use strict';

(() => {
  const ROLE_ADMIN = 'SUPER_ADMIN';
  const ROLE_REVIEWER = 'REVIEWER';
  const state = { me: null, users: [], shops: [], editing: null };
  const dict = {
    zh: { settings:'设置', shopConnections:'店铺接口', platformAccess:'平台接入', users:'用户管理', roles:'角色管理', logout:'退出登录', add:'添加用户', edit:'编辑', userTitle:'用户管理', userSub:'管理飞书用户、角色和可访问店铺', roleTitle:'角色管理', roleSub:'系统固定两个角色；运营的店铺范围在用户管理中设置。', name:'姓名', account:'飞书账号', role:'角色', shops:'店铺权限', status:'状态', active:'启用', disabled:'禁用', admin:'超级管理员', operator:'运营', allShops:'全部店铺', save:'保存', cancel:'取消', close:'关闭', selectShop:'运营角色必须至少分配一个店铺', accountHint:'邮箱或 Open ID', noUsers:'暂无用户', shopCount:'家店铺', localLogin:'本地账号（用户名 + 密码）', username:'用户名', usernameHint:'3-32 位小写字母、数字或 . _ -', password:'密码', passwordKeep:'已设置，留空保持不变', passwordRule:'至少 8 位', needPassword:'设置用户名时请同时填写密码（至少 8 位）', needUsername:'填写密码时请同时填写用户名', passwordTooShort:'密码至少 8 位', feishuEmail:'飞书邮箱', openIdOptional:'Open ID（可选）', assignedShopsOnly:'仅已分配店铺' },
    en: { settings:'Settings', shopConnections:'Shop connections', platformAccess:'Platform access', users:'Users', roles:'Roles', logout:'Sign out', add:'Add user', edit:'Edit', userTitle:'User Management', userSub:'Manage Feishu users, roles and assigned shops', roleTitle:'Role Management', roleSub:'Two fixed roles. Operator shop scope is managed per user.', name:'Name', account:'Feishu account', role:'Role', shops:'Shop access', status:'Status', active:'Active', disabled:'Disabled', admin:'Super Admin', operator:'Operator', allShops:'All shops', save:'Save', cancel:'Cancel', close:'Close', selectShop:'Operators need at least one assigned shop', accountHint:'Email or Open ID', noUsers:'No users', shopCount:'shops', localLogin:'Local account (username + password)', username:'Username', usernameHint:'3-32 lowercase letters, digits or . _ -', password:'Password', passwordKeep:'Set; leave blank to keep', passwordRule:'At least 8 characters', needPassword:'Enter a password (at least 8 characters) for a username', needUsername:'Enter a username when setting a password', passwordTooShort:'Password must be at least 8 characters', feishuEmail:'Feishu email', openIdOptional:'Open ID (optional)', assignedShopsOnly:'Assigned shops only' },
    pt: { settings:'Configurações', shopConnections:'Conexões da loja', platformAccess:'Conexões da plataforma', users:'Gerenciamento de usuários', roles:'Gerenciamento de funções', logout:'Sair', add:'Adicionar usuário', edit:'Editar', userTitle:'Gerenciamento de usuários', userSub:'Gerencie usuários do Feishu, funções e lojas acessíveis', roleTitle:'Gerenciamento de funções', roleSub:'O sistema tem duas funções fixas; o escopo de lojas do operador é definido em usuários.', name:'Nome', account:'Conta Feishu', role:'Função', shops:'Acesso a lojas', status:'Status', active:'Ativo', disabled:'Desativado', admin:'Superadministrador', operator:'Operador', allShops:'Todas as lojas', save:'Salvar', cancel:'Cancelar', close:'Fechar', selectShop:'Operadores precisam de pelo menos uma loja atribuída', accountHint:'E-mail ou Open ID', noUsers:'Nenhum usuário', shopCount:'lojas', localLogin:'Conta local (usuário + senha)', username:'Usuário', usernameHint:'3-32 caracteres: letras minúsculas, números ou . _ -', password:'Senha', passwordKeep:'Definida, deixe em branco para manter', passwordRule:'Pelo menos 8 caracteres', needPassword:'Ao definir o usuário, informe também a senha (mínimo 8 caracteres)', needUsername:'Ao informar a senha, informe também o usuário', passwordTooShort:'A senha deve ter pelo menos 8 caracteres', feishuEmail:'E-mail do Feishu', openIdOptional:'Open ID (opcional)', assignedShopsOnly:'Apenas lojas atribuídas' },
    es: { settings:'Configuración', shopConnections:'Conexiones de tienda', platformAccess:'Conexiones de la plataforma', users:'Gestión de usuarios', roles:'Gestión de roles', logout:'Cerrar sesión', add:'Añadir usuario', edit:'Editar', userTitle:'Gestión de usuarios', userSub:'Gestiona usuarios de Feishu, roles y tiendas accesibles', roleTitle:'Gestión de roles', roleSub:'El sistema tiene dos roles fijos; el alcance de tiendas del operador se define en usuarios.', name:'Nombre', account:'Cuenta de Feishu', role:'Rol', shops:'Acceso a tiendas', status:'Estado', active:'Activo', disabled:'Desactivado', admin:'Superadministrador', operator:'Operador', allShops:'Todas las tiendas', save:'Guardar', cancel:'Cancelar', close:'Cerrar', selectShop:'Los operadores necesitan al menos una tienda asignada', accountHint:'Correo electrónico o Open ID', noUsers:'Sin usuarios', shopCount:'tiendas', localLogin:'Cuenta local (usuario + contraseña)', username:'Usuario', usernameHint:'3-32 caracteres: letras minúsculas, números o . _ -', password:'Contraseña', passwordKeep:'Definida, déjala en blanco para mantenerla', passwordRule:'Al menos 8 caracteres', needPassword:'Al definir el usuario, indica también la contraseña (mínimo 8 caracteres)', needUsername:'Al indicar la contraseña, indica también el usuario', passwordTooShort:'La contraseña debe tener al menos 8 caracteres', feishuEmail:'Correo de Feishu', openIdOptional:'Open ID (opcional)', assignedShopsOnly:'Solo tiendas asignadas' },
    ja: {
      settings: "設定",
      shopConnections: "店舗インターフェース",
      platformAccess: "プラットフォーム接続",
      users: "ユーザー管理",
      roles: "ロール管理",
      logout: "ログアウト",
      add: "ユーザーを追加",
      edit: "編集",
      userTitle: "ユーザー管理",
      userSub: "Feishuユーザー・ロール・アクセス可能店舗を管理",
      roleTitle: "ロール管理",
      roleSub: "システムは2つのロールを固定。運営の店舗範囲はユーザー管理で設定します。",
      name: "氏名",
      account: "Feishuアカウント",
      role: "ロール",
      shops: "店舗権限",
      status: "状態",
      active: "有効",
      disabled: "無効",
      admin: "スーパー管理者",
      operator: "運営",
      allShops: "すべての店舗",
      save: "保存",
      cancel: "キャンセル",
      close: "閉じる",
      selectShop: "運営ロールには少なくとも1店舗を割り当てる必要があります",
      accountHint: "メールまたはOpen ID",
      noUsers: "ユーザーなし",
      shopCount: "店舗",
      localLogin: "ローカルアカウント（ユーザー名 + パスワード）",
      username: "ユーザー名",
      usernameHint: "3～32文字の小文字英数字または . _ -",
      password: "パスワード",
      passwordKeep: "設定済み。空欄のままにすると変更されません",
      passwordRule: "少なくとも8文字",
      needPassword: "ユーザー名を設定する際は同時にパスワードを入力してください（少なくとも8文字）",
      needUsername: "パスワードを入力する際は同時にユーザー名を入力してください",
      passwordTooShort: "パスワードは少なくとも8文字",
      feishuEmail: "Feishuメール",
      openIdOptional: "Open ID（任意）",
      assignedShopsOnly: "割り当て済み店舗のみ",
    },
  };
  const lang = () => { const l = String(document.documentElement.lang || '').toLowerCase(); if (l.startsWith('zh')) return 'zh'; if (l.startsWith('pt')) return 'pt'; if (l.startsWith('es')) return 'es'; if (l.startsWith('ja')) return 'ja'; return 'en'; };
  const t = key => dict[lang()]?.[key] || dict.en[key] || dict.zh[key] || key;
  const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');

  async function request(url, options = {}) {
    const response = await fetch(url, { headers: { accept:'application/json', ...(options.body ? {'content-type':'application/json'} : {}) }, ...options });
    if (response.status === 401) { location.href='/login?return='+encodeURIComponent(location.pathname+location.search+location.hash); throw new Error('AUTH_REQUIRED'); }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
    return payload;
  }

  /**
   * ★ 用户管理 / 角色管理不再弹窗 —— 内容内嵌到设置页的对应页签里。
   *   openModal 把 html 塞进设置页的某个面板（settingsPanelUsers / settingsPanelRoles）。
   */
  function openModal(html, panelId = 'settingsPanelUsers') {
    const panel = document.getElementById(panelId) || document.body;
    panel.innerHTML = html;
  }

  /**
   * Put the reader's own menu at the foot of the sidebar, and show the two
   * administrative entries to the people who can use them.
   *
   * The entries live in the page rather than in a popover: the sidebar is
   * where the reader now looks for what the system can do, and a menu
   * behind a button is a thing to be hunted for.
   */
  function renderToolbar() {
    if (!state.me?.enabled || !state.me?.authenticated) return;
    // The chip belongs at the top right, beside the language and the state
    // of the data sources — the things a reader looks for before they look
    // at anything else. It was in the bottom corner of the sidebar, where
    // nobody looks.
    const foot = document.querySelector('#appTopTools');
    if (!foot || document.getElementById('authUserChip')) return;
    const user = state.me.user;
    if (user.role === ROLE_ADMIN) {
      // ★ 用户管理 / 角色管理内嵌在设置页的两个页签里 ——
      //   只有超级管理员看得到这两个页签。
      document.querySelectorAll('.settings-tab[data-settings-tab="users"], .settings-tab[data-settings-tab="roles"]').forEach(button => {
        button.hidden = false;
      });
    }
    // ★ 把用户管理 / 角色管理的渲染接口挂到全局，
    //   设置页切到对应页签时由 app.js 调用。
    window.ShopeeAuth = { openUsers, openRoles, renderUsersModal };

    const chip = document.createElement('div');
    chip.className = 'auth-user-menu'; chip.id = 'authUserChip';
    chip.innerHTML = `<button type="button" class="auth-user-chip">${user.avatarUrl ? `<img src="${esc(user.avatarUrl)}" alt="">` : '<span class="auth-avatar-fallback">👤</span>'}<span>${esc(user.name || user.email || 'Feishu')}</span><span class="auth-chevron">⌄</span></button><div class="auth-user-popover"><div class="auth-user-meta">${esc(user.email || '')}</div><button type="button" id="logoutBtn">${t('logout')}</button></div>`;
    foot.appendChild(chip);
    chip.querySelector('#logoutBtn').addEventListener('click', logout);
  }

  async function logout() {
    try { await request('/api/shopee-auth/logout', { method:'POST', body:'{}' }); } catch {}
    location.href='/login';
  }

  function userRows() {
    if (!state.users.length) return `<tr><td colspan="5" class="empty">${t('noUsers')}</td></tr>`;
    return state.users.map(user => {
      const shopText = user.role === ROLE_ADMIN ? t('allShops') : `${user.shopIds.length} ${t('shopCount')}`;
      const account = user.username ? `@${user.username}${user.email ? ` · ${user.email}` : ''}` : (user.email || user.openId || '');
      return `<tr><td><div class="admin-user-name">${esc(user.name)}</div><div class="admin-user-account">${esc(account)}</div></td><td>${user.role === ROLE_ADMIN ? t('admin') : t('operator')}</td><td>${esc(shopText)}</td><td><span class="admin-status ${user.status === 'ACTIVE' ? 'active' : 'disabled'}">${user.status === 'ACTIVE' ? t('active') : t('disabled')}</span></td><td><button class="admin-link" type="button" data-edit-user="${user.id}">${t('edit')}</button></td></tr>`;
    }).join('');
  }

  function renderUsersModal() {
    openModal(`<div class="admin-modal-head"><div><h2>${t('userTitle')}</h2><p>${t('userSub')}</p></div><button class="admin-close" type="button" data-close-admin>×</button></div><div class="admin-toolbar"><button class="primary admin-add-user" type="button" data-add-user>＋ ${t('add')}</button></div><div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>${t('name')}</th><th>${t('role')}</th><th>${t('shops')}</th><th>${t('status')}</th><th></th></tr></thead><tbody>${userRows()}</tbody></table></div>`, 'settingsPanelUsers');
    document.querySelector('[data-close-admin]')?.addEventListener('click', () => window.showSettingsTab?.('platform'));
    document.querySelector('[data-add-user]')?.addEventListener('click', () => editUser(null));
    document.querySelectorAll('[data-edit-user]').forEach(button => button.addEventListener('click', () => editUser(Number(button.dataset.editUser))));
  }

  async function openUsers() {
    try {
      const [users, shops] = await Promise.all([request('/api/shopee-auth/admin/users'), request('/api/shopee-auth/admin/shops')]);
      state.users = users.users || []; state.shops = shops.shops || [];
      renderUsersModal();
    } catch (error) { alert(error.message); }
  }  function shopCheckboxes(selected = []) {
    const selectedSet = new Set((selected || []).map(Number));
    const groups = new Map();
    for (const shop of state.shops) {
      const country = window.CountryNames ? window.CountryNames.countryLabel(shop.countryCode, shop.countryName) : (shop.countryName || shop.countryCode || 'Other');
      const key = `${country} · ${shop.brandName || shop.brandCode || 'Other'}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(shop);
    }
    return Array.from(groups.entries()).map(([label, shops]) => `<div class="admin-shop-group"><div class="admin-shop-group-title">${esc(label)}</div>${shops.map(shop => `<label class="admin-shop-option"><input type="checkbox" data-user-shop value="${shop.shopId}" ${selectedSet.has(shop.shopId) ? 'checked' : ''}><span>${esc(shop.displayName || `Shop ${shop.shopId}`)}</span></label>`).join('')}</div>`).join('');
  }

  function editUser(id) {
    const existing = id ? state.users.find(user => user.id === id) : null;
    state.editing = existing || { role:'OPERATOR', status:'ACTIVE', shopIds:[] };
    const user = state.editing;
    const emailLabel = t('feishuEmail');
    const openIdLabel = t('openIdOptional');
    openModal(`<div class="admin-modal-head"><div><h2>${existing ? t('edit') : t('add')}</h2><p>${t('userSub')}</p></div><button class="admin-close" type="button" data-close-admin>×</button></div><form id="adminUserForm" class="admin-user-form"><label>${t('name')}<input name="name" maxlength="120" value="${esc(user.name || '')}" required></label><label>${emailLabel}<input name="email" type="email" value="${esc(user.email || '')}" placeholder="name@company.com"></label><label>${openIdLabel}<input name="openId" value="${esc(user.openId || '')}" placeholder="ou_xxx"></label><div class="admin-section-title">${t('localLogin')} <span>${t('passwordRule')}</span></div><div class="admin-form-grid"><label>${t('username')}<input name="username" maxlength="32" value="${esc(user.username || '')}" placeholder="${t('usernameHint')}" autocomplete="off"></label><label>${t('password')}<input name="password" type="password" autocomplete="new-password" placeholder="${existing && existing.hasPassword ? t('passwordKeep') : t('passwordRule')}"></label></div><div class="admin-form-grid"><label>${t('role')}<select name="role"><option value="OPERATOR" ${user.role !== ROLE_ADMIN ? 'selected' : ''}>${t('operator')}</option><option value="SUPER_ADMIN" ${user.role === ROLE_ADMIN ? 'selected' : ''}>${t('admin')}</option></select></label><label>${t('status')}<select name="status"><option value="ACTIVE" ${user.status !== 'DISABLED' ? 'selected' : ''}>${t('active')}</option><option value="DISABLED" ${user.status === 'DISABLED' ? 'selected' : ''}>${t('disabled')}</option></select></label></div><section id="operatorShopSection"><div class="admin-section-title">${t('shops')} <span>${t('selectShop')}</span></div><div class="admin-shop-picker">${shopCheckboxes(user.shopIds)}</div></section><div id="adminUserError" class="admin-form-error hidden"></div><div class="admin-modal-actions"><button type="button" class="ghost" data-cancel-user>${t('cancel')}</button><button type="submit" class="primary">${t('save')}</button></div></form>`, 'settingsPanelUsers');
    const form = document.getElementById('adminUserForm');
    const syncRole = () => document.getElementById('operatorShopSection').classList.toggle('hidden', form.role.value === ROLE_ADMIN);
    form.role.addEventListener('change', syncRole); syncRole();
    document.querySelector('[data-close-admin]').addEventListener('click', renderUsersModal);
    document.querySelector('[data-cancel-user]').addEventListener('click', renderUsersModal);
    form.addEventListener('submit', saveUser);
  }

  async function saveUser(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const error = document.getElementById('adminUserError');
    const shopIds = Array.from(form.querySelectorAll('[data-user-shop]:checked')).map(input => Number(input.value));
    const username = form.username ? form.username.value.trim().toLowerCase() : '';
    const password = form.password ? form.password.value : '';
    const body = { name:form.name.value.trim(), email:form.email.value.trim(), openId:form.openId.value.trim(), username, password, role:form.role.value, status:form.status.value, shopIds };
    if (body.role === 'OPERATOR' && !shopIds.length) { error.textContent=t('selectShop'); error.classList.remove('hidden'); return; }
    if (password && !username && !state.editing?.username) { error.textContent=t('needUsername'); error.classList.remove('hidden'); return; }
    if (!state.editing?.id && username && !password) { error.textContent=t('needPassword'); error.classList.remove('hidden'); return; }
    if (password && password.length < 8) { error.textContent=t('passwordTooShort'); error.classList.remove('hidden'); return; }
    try {
      const id = state.editing?.id;
      await request(id ? `/api/shopee-auth/admin/users/${id}` : '/api/shopee-auth/admin/users', { method:id ? 'PUT' : 'POST', body:JSON.stringify(body) });
      state.users = (await request('/api/shopee-auth/admin/users')).users || [];
      renderUsersModal();
    } catch (e) { error.textContent=e.message; error.classList.remove('hidden'); }
  }

  async function openRoles() {
    try {
      const data = await request('/api/shopee-auth/admin/roles');
      const roles = data.roles || [];
      openModal(`<div class="admin-modal-head"><div><h2>${t('roleTitle')}</h2><p>${t('roleSub')}</p></div><button class="admin-close" type="button" data-close-admin>×</button></div><div class="role-card-grid">${roles.map(role => `<article class="role-card"><div class="role-card-head"><strong>${role.key === ROLE_ADMIN ? t('admin') : t('operator')}</strong><span>${role.key}</span></div><ul>${role.allShops ? `<li>✓ ${t('allShops')}</li>` : `<li>✓ ${t('assignedShopsOnly')}</li>`}<li>${role.manageUsers ? '✓' : '×'} ${t('users')}</li><li>${role.manageRoles ? '✓' : '×'} ${t('roles')}</li></ul></article>`).join('')}</div><div class="admin-modal-actions"><button type="button" class="primary" data-close-admin-bottom>${t('close')}</button></div>`, 'settingsPanelRoles');
      document.querySelector('[data-close-admin]').addEventListener('click', () => window.showSettingsTab?.('platform'));
      document.querySelector('[data-close-admin-bottom]').addEventListener('click', () => window.showSettingsTab?.('platform'));
    } catch (error) { alert(error.message); }
  }

  async function init() {
    try {
      const me = await request('/api/shopee-auth/me');
      state.me = me;
      if (me?.user?.role === ROLE_REVIEWER) document.documentElement.classList.add('reviewer-mode');
      if (me.enabled && me.authenticated) renderToolbar();
    } catch (error) { if (error.message !== 'AUTH_REQUIRED') console.warn('[Auth UI]', error.message); }
  }

  window.addEventListener('shopee:localechange', () => {
    const settings = document.getElementById('settingsMenuWrap');
    const chip = document.getElementById('authUserChip');
    if (settings) settings.remove(); if (chip) chip.remove();
    renderToolbar();
  });
  document.addEventListener('DOMContentLoaded', init);
})();
