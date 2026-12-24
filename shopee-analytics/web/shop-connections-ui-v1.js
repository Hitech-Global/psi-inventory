/**
 * The settings panel's shop connections view.
 *
 * Three Shopee roles each bring a different piece of the shop's data: the
 * shop report brings traffic and the shop total, the returns role brings
 * refunds, and the livestream figures come with the shop report. The panel
 * shows all of them for every shop in one place, so the reader can see
 * which shop is missing which connection without opening each shop's page.
 *
 * A source with no data reads as a dash and says why, rather than as a
 * zero. A shop that has never had its report fetched is in a different
 * position from one whose report says nothing happened on a given day.
 */
(function () {
  'use strict';

  const DASH = '—';

  /**
   * Why the Brand Portal connection may refuse to be made.
   *
   * Shopee only opens Brand Portal to official and mall sellers. A shop that
   * is neither has no principal to authorize, and the page says so in terms
   * that do not help the reader: "all linked principals are inactive". Saying
   * it here, before they go and meet that page, saves them the round trip —
   * and points at where the same figures can be read instead.
   */
  /**
   * The markets a shop can trade in, and what to call them.
   *
   * The country decides the timezone the shop's days are counted in, so it
   * is not a free-text field: a shop in the wrong one would have its
   * figures counted against the wrong midnight.
   */
  const MARKETS = [
    { code: 'ID', label: '印度尼西亚' },
    { code: 'MY', label: '马来西亚' },
    { code: 'TH', label: '泰国' },
    { code: 'VN', label: '越南' },
    { code: 'PH', label: '菲律宾' },
    { code: 'SG', label: '新加坡' },
    { code: 'TW', label: '中国台湾' },
    { code: 'BR', label: '巴西' },
    { code: 'MX', label: '墨西哥' },
  ];

  /**
   * How to get past Brand Portal's own sign-in page.
   *
   * The page asks for credentials in a way that differs from every other
   * Shopee sign-in, and saying so here saves a reader from trying the
   * credentials that work everywhere else. The three cases are the ones
   * Shopee itself sets out: an account that used the older marketing
   * portal, one that has never used it, and one whose password has been
   * forgotten.
   *
   * ★ Shopee 只有**一套账号**：主账号（`企业编号:main`）与子账号（`企业编号:用户名`）。
   *   主账号激活后，公司旗下店铺**自动绑定**在它下面 ——
   *   所以「能访问这家店的主账号」就是**店铺主账号**，
   *   授权页与卖家中心用的是同一套账号密码，只是入口不同
   *   （授权页属于开放平台）。
   * ★ 而「品牌主体」（principal）**不是账号** ——
   *   它是平台上的品牌实体，跟 **partner** 绑定。
   *   所以会出现「账号登录成功、授权却失败」：
   *   登录成功只说明凭证对，失败可能是因为这个 partner 名下的
   *   品牌主体还没激活 —— 那是 Shopee 侧的状态，换哪个账号都一样。
   * ★ 授权成功时平台回一个 `principal_id_list`，这个账号下面必须**只有一个**
   *   品牌主体 —— 多于一个，系统会明确报错，不会悄悄取一个。
   */
  // ★ 这段是**纯文本** —— 页面直接把它打印出来，
  //   所以里面不能有 markdown 的加粗标记，
  //   否则那两个星号会露在屏幕上。
  const BRAND_PORTAL_HINT = 'Brand Portal 仅对官方店 / Mall 卖家开放，'
    + '而且要已经开通了品牌主体的账号。'
    + '★ 有两个页面，别搞混：'
    + '「品牌门户」（brandportal.shopee.com/seller/login）是品牌运营人员看报表的后台；'
    + '「授权页」（open.shopee.com/auth）是我们这个应用取令牌的那一步。'
    + '★ 两个页面用的是同一套 Brand Portal 账号 ——'
    + '实测 2026-12-06：同一个邮箱在两处都答「Incorrect password」（10009），'
    + '而没注册的邮箱答的是「The email is not registered」（10008）。'
    + '★ 所以在授权页填品牌门户那套邮箱与密码就行；'
    + '不要填店铺主账号 —— 授权页只认「Brand Portal Account」这一种账号类型'
    + '（平台的账号系统给这一页传的是 login_types=[6]，'
    + '而 auth_type=seller 那一类是 [1,4,2]，邮箱·手机·用户名都收）。'
    + '★ 若登录后出现下面几种提示，含义各不相同：'
    + '「All linked principals are inactive」= 品牌主体没激活（Shopee 侧状态，换账号无用，找 Key Account Manager）；'
    + '「Internal user login is not supported」= 内部账号，不能在这里登；'
    + '「Your role is xxx, don\'t have permission to authorize this app」= '
    + '这个账号没有授权角色，要找该品牌主体的管理员（principal_admins）授权。'
    + '★ 若页面提示「为了安全起见，我们已保护您的帐户，请重设您的密码以继续」—— '
    + '那是平台要求先重设密码，重设完再回来登录即可。'
    + '★ 重设密码要去品牌门户那一页做'
    + '（brandportal.shopee.com/seller/login，上面的「Forgot Password」）：'
    + '授权页上那行「Reset Password」是常驻文案，点了没有反应。'
    + '★ 授权一次，同一品牌下的所有店铺会一起生效；'
    + '但每家店仍要单独填一次「品牌时区」，否则那一家的同步与回填会被跳过。'
    + '★ 这一类应用能给出访客、浏览、点击与转化率'
    + '（v2.principal.get_shop_sales_performance_detail，官方公告写明 Indonesia 在支持站点内）'
    + '—— 后台那个叫「Marketing」的应用实测调不通，别去那儿找。';

  /**
   * Why a returns connection may not reach the shop it was asked for.
   *
   * A returns token belongs to one shop. When the reader authorizes a main
   * account, Shopee offers the shops under it, and the token covers only
   * those — so a shop under a different account never appears and never
   * connects, however many times the authorization is repeated.
   */
  const ERP_HINT = 'ERP 授权按店铺独立生效：令牌只覆盖授权页里勾选的店铺。若本店铺没出现在授权列表中，说明它不在该账号下，需要换用能访问它的账号授权。';

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function pill(text, kind) {
    return `<span class="pill ${kind || 'neutral'}">${esc(text)}</span>`;
  }

  function shopTitle(shop) {
    const parts = [shop.countryName, shop.brandName, shop.displayName]
      .filter(Boolean)
      .map(part => String(part));
    return parts.join(' · ') || `店铺 ${shop.shopId}`;
  }

  /**
   * The details that tell two shops apart.
   *
   * Two shops can be registered from the same store under different names,
   * and the names alone are often indistinguishable — "Redragon Indonesia
   * Official" and "Redragon Indonesia OS" say nothing about why there are
   * two of them. The name the shop was registered under, its number, and
   * where it trades do.
   */
  function shopDetails(shop) {
    const parts = [];
    if (shop.importSourceShopName) parts.push(`来源店铺 ${shop.importSourceShopName}`);
    if (shop.countryName) parts.push(shop.countryName);
    if (shop.brandName) parts.push(shop.brandName);
    if (shop.dataSourceCapability === 'MANUAL_IMPORT') parts.push('仅手动导入');
    return parts.join(' · ');
  }

  /**
   * The shop report: traffic, the shop total, and the livestream figures.
   *
   * The report and the livestream figures both come from the Brand Portal,
   * so they are described together. Whether the connection can be made is
   * said first: a reader whose App credential is missing needs to be told
   * that, not shown a button that leads nowhere.
   */
  function renderShopReport(shop) {
    const bi = shop.shopBi || {};
    const portal = shop.brandPortal;
    // Whether the shop is authorized comes first. The figures that are
    // already here may be from an authorization that has since lapsed —
    // they are old numbers, and showing them as "synced" without saying
    // so leaves the reader thinking the shop is still connected.
    if (portal && portal.tokenPresent && bi.days > 0) {
      return {
        state: pill(`已同步 ${bi.days} 天`, 'good'),
        note: bi.latestDate ? `数据到 ${bi.latestDate}` : '',
        action: '',
      };
    }
    if (!portal) {
      return {
        state: pill('不可用', 'neutral'),
        note: '营业额、访客与转化率',
        action: '',
      };
    }
    if (!portal.credentialConfigured) {
      return {
        state: pill('未配置凭据', 'warn'),
        note: '需先在服务端配置 Brand Portal Partner ID / Key',
        action: '',
      };
    }
    if (!portal.redirectUrl) {
      return {
        state: pill('未配置回调', 'warn'),
        note: 'Brand Portal OAuth 回调地址尚未配置',
        action: '',
      };
    }
    if (portal.tokenPresent) {
      if (portal.tokenRefreshError) {
        if (portal.tokenNeedsReauthorization) {
          return {
            state: pill('需重新授权', 'warn'),
            note: '平台已拒绝当前授权，请重新授权',
            action: '<button type="button" class="connections-action" data-connect="brand-portal" data-shop-id="' + esc(shop.shopId) + '">重新授权</button>',
          };
        }
        return {
          state: pill('续期重试中', 'warn'),
          note: '最近一次自动续期失败，系统将继续重试；无需立即重新授权',
          action: '',
        };
      }
      return {
        state: pill('已授权，待同步', 'warn'),
        note: '营业额、访客与转化率',
        action: '',
      };
    }
    // ★ 上一次尝试的结果要说清楚 ——
    //   「授权没成」有两种完全不同的成因：
    //     · 回调回来了但失败 → 那是授权本身被拒
    //     · 压根没回到回调   → 卡在登录页上
    //   ★ 而后一种几乎总是因为**这一页要 Brand Portal 专用账号** ——
    //     读者看到「授权页还没走完」，才知道该去换账号而不是反复点。
    const attempt = portal.lastAttempt;
    let attemptNote = '';
    if (attempt) {
      if (attempt.outcome === 'not_returned') {
        attemptNote = '上次点「连接」后没有回到本系统 —— '
          + '多半是停在登录页上（这一页要 Brand Portal 专用账号，卖家中心的邮箱登不进去）';
      } else if (attempt.outcome === 'failed') {
        attemptNote = `上次授权被平台拒绝（${attempt.failureCode}）`;
      }
    }
    return {
      state: pill(bi.days > 0 ? '需重新授权' : '待授权', 'warn'),
      note: [bi.days > 0 ? `旧数据 ${bi.days} 天，授权已失效` : '营业额、访客与转化率', attemptNote]
        .filter(Boolean).join('；'),
      action: '<button type="button" class="connections-action" data-connect="brand-portal" data-shop-id="' + esc(shop.shopId) + '">连接 Brand Portal</button>',
      hint: BRAND_PORTAL_HINT,
    };
  }

  function renderErp(shop) {
    const erp = shop.erp;
    if (!erp) return { state: pill('不可用', 'neutral'), note: '', action: '' };
    if (erp.tokenPresent) {
      // A token that has gone stale shows as needing the authorization again.
      // The access token's own expiry is not worth showing: it is replaced
      // every few hours and the reader has nothing to do about it.
      if (erp.tokenRefreshError) {
        if (erp.tokenNeedsReauthorization) {
          return {
            state: pill('需重新授权', 'warn'),
            note: '平台已拒绝当前授权，请重新授权',
            action: '<button type="button" class="connections-action" data-connect="erp" data-shop-id="' + esc(shop.shopId) + '">重新授权</button>',
          };
        }
        return {
          state: pill('续期重试中', 'warn'),
          note: '最近一次自动续期失败，系统将继续重试；无需立即重新授权',
          action: '',
        };
      }
      return {
        state: pill('已连接', 'good'),
        note: '令牌每 4 小时自动续期，无需手动操作',
        action: '',
      };
    }
    if (!erp.credentialConfigured) {
      return { state: pill('未配置凭据', 'warn'), note: '需先在服务端配置 ERP Partner ID / Key', action: '' };
    }
    if (!erp.redirectUrl) {
      return { state: pill('未配置回调', 'warn'), note: 'ERP OAuth 回调地址尚未配置', action: '' };
    }
    return {
      state: pill('待授权', 'warn'),
      note: '退货与退款数据来自这里',
      action: '<button type="button" class="connections-action" data-connect="erp" data-shop-id="' + esc(shop.shopId) + '">连接 ERP</button>',
      hint: ERP_HINT,
      hintClass: 'info',
    };
  }

  /**
   * One of the applications a shop may be connected to, said in one line.
   *
   * A shop that has no token for it is offered the door to get one; a shop
   * that has one is left alone, because a connection that is already made
   * does not need another button beside it.
   */
  function renderShopApp(app, appKey, label, scope) {
    if (!app) {
      return { state: pill('不可用', 'neutral'), note: scope, action: '' };
    }
    if (!app.credentialConfigured) {
      return {
        state: pill('未配置凭据', 'warn'),
        note: `需先在服务端配置 ${label} 的 Partner ID / Key`,
        action: '',
      };
    }
    if (app.tokenPresent) {
      return {
        state: pill('已连接', 'good'),
        note: '令牌每 4 小时自动续期，无需手动操作',
        action: '',
      };
    }
    return {
      state: pill('待授权', 'warn'),
      note: scope,
      action: `<button type="button" class="connections-action" data-connect-app="${esc(appKey)}" data-shop-id="${esc(app.shopId || '')}">连接${esc(label)}</button>`,
    };
  }

  function renderShop(shop) {
    const report = renderShopReport(shop);
    const erp = renderErp(shop);
    const livestream = shop.livestream || {};
    const video = renderShopApp(shop.video, 'video', '视频', '视频与视频表现');
    const online = renderShopApp(shop.online, 'online', '直播', '直播与直播表现');
    const rows = [
      ['店铺营业额 · 访客 · 转化率', report.state, report.note, report.action],
      ['退货退款', erp.state, erp.note, erp.action],
      ['视频表现', video.state, video.note, video.action],
      ['直播表现', online.state, online.note, online.action],
      [
        '直播表现（品牌大盘）',
        livestream.days > 0 ? pill(`已同步 ${livestream.days} 天`, 'good') : pill('未同步', 'neutral'),
        livestream.latestDate
          ? `数据到 ${livestream.latestDate}`
          : '与营业额同一套授权，独立接口同步',
        '',
      ],
    ]
      .map(([role, state, note, action]) => `
        <li class="connections-row">
          <span class="connections-role">${esc(role)}</span>
          <span class="connections-state">${state}</span>
          <span class="connections-note">${esc(note)}</span>
          <span class="connections-action-slot">${action}</span>
        </li>`)
      .join('');

    const details = shopDetails(shop);
    return `
      <section class="connections-shop">
        <div class="connections-shop-head">
          <strong>${esc(shopTitle(shop))}</strong>
          <span class="connections-shop-id">${esc(shop.shopId)}</span>
        </div>
        ${details ? `<div class="connections-shop-details">${esc(details)}</div>` : ''}
        <ul class="connections-list">${rows}</ul>
      </section>`;
  }

  /**
   * What each application covers, said once.
   *
   * The same paragraph under every shop is a paragraph nobody reads: by
   * the third shop the eye has gone past it. And it is not the same
   * paragraph each time — one is about an application, not about a shop,
   * so it belongs above the shops rather than inside each of them.
   */
  function renderSources(payload) {
    const apps = (payload && payload.apps) || {};
    const partner = name => (apps[name] ? `Partner ID ${apps[name]}` : '');
    return `<section class="connections-sources">
      <div class="connections-source">
        <div class="connections-source-head">
          <strong>Brand Portal</strong>
          <span>${esc(partner('brandPortal'))}</span>
        </div>
        <p class="connections-source-scope">
          覆盖：品牌旗舰店权限 · 品牌物料 · 品牌活动 · 品牌主体的店铺表现（访客、浏览、点击、转化率、直播与联盟表现）
          <br />拿不到：普通卖家的订单与广告数据 —— 访客与转化率由 Brand Portal 提供（后台的 Marketing 类应用实测调不通，平台答「没有这个接口」），联盟归 Affiliate 类，广告归 Ads Service 类
        </p>
        <p class="connections-hint warn">${esc(BRAND_PORTAL_HINT)}</p>
      </div>
      <div class="connections-source">
        <div class="connections-source-head">
          <strong>ERP</strong>
          <span>${esc(partner('erp'))}</span>
        </div>
        <p class="connections-source-scope">覆盖：退货与退款数据</p>
        <p class="connections-hint info">${esc(ERP_HINT)}</p>
      </div>
      <div class="connections-source">
        <div class="connections-source-head">
          <strong>Video</strong>
          <span>${esc(partner('video'))}</span>
        </div>
        <p class="connections-source-scope">覆盖：店铺视频与视频表现</p>
        <p class="connections-hint info">按店铺独立授权：卖家在授权页勾选店铺后，令牌只覆盖勾选的那些。</p>
      </div>
      <div class="connections-source">
        <div class="connections-source-head">
          <strong>Online</strong>
          <span>${esc(partner('online'))}</span>
        </div>
        <p class="connections-source-scope">覆盖：自己直播间的开播与实时数据</p>
        <p class="connections-hint info">平台上没有「列出直播场次」的端点，所以店铺的直播总览（场次、时长、观看、成交）来自 Brand Portal。按店铺独立授权：卖家在授权页勾选店铺后，令牌只覆盖勾选的那些。</p>
      </div>
    </section>`;
  }

  function renderBody(payload) {
    const shops = payload && Array.isArray(payload.shops) ? payload.shops : [];
    if (!shops.length) {
      return '<div class="empty">还没有配置店铺档案。</div>';
    }
    return renderSources(payload) + shops.map(renderShop).join('');
  }

  function ensureModal() {
    let modal = document.getElementById('shopConnectionsModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'shopConnectionsModal';
    modal.className = 'connections-backdrop hidden';
    modal.innerHTML = `
      <div class="connections-modal" role="dialog" aria-modal="true" aria-labelledby="shopConnectionsTitle">
        <div class="connections-head">
          <div>
            <h2 id="shopConnectionsTitle">店铺接口</h2>
            <p>Shopee 的三个角色各管一段数据。授权后，同步与回填会自动把对应的数据带出来。</p>
          </div>
          <div class="connections-head-actions">
            <button type="button" class="connections-refresh" id="shopConnectionsRefresh">刷新</button>
            <button type="button" class="connections-close" id="shopConnectionsClose" aria-label="关闭">✕</button>
          </div>
        </div>
        <div class="connections-body" id="shopConnectionsBody"><div class="empty">读取中…</div></div>
        <form class="connections-add" id="shopConnectionsAdd" hidden>
          <div class="connections-add-head">
            <strong>新增店铺</strong>
            <span>授权后系统会自动登记该店铺并建立连接。</span>
          </div>
          <div class="connections-add-fields">
            <label>国家
              <select id="shopAddCountry"></select>
            </label>
            <label>品牌
              <input type="text" id="shopAddBrand" placeholder="REDRAGON" autocomplete="off" />
            </label>
            <label>显示名
              <input type="text" id="shopAddName" placeholder="Redragon Indonesia Official" autocomplete="off" />
            </label>
            <button type="submit" class="connections-action primary" id="shopAddSubmit">开始授权</button>
          </div>
          <p class="connections-add-note" id="shopAddError" hidden></p>
        </form>
        <p class="connections-apps" id="shopConnectionsApps" hidden></p>
        <div class="connections-foot">
          <button type="button" class="connections-add-trigger" id="shopAddTrigger">＋ 新增店铺</button>
          <span>访问令牌每 4 小时自动续期；授权有效期由 Shopee 授权页决定（最长 365 天），到期后才需重新授权。TikTok 等其它平台在「平台接入」页授权。</span>
          <a class="connections-link" id="shopConnectionsToPlatform" href="/connections" role="button">前往平台接入 →</a>
        </div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('#shopConnectionsClose').addEventListener('click', close);
    modal.querySelector('#shopConnectionsRefresh').addEventListener('click', () => open());
    // ★ 「前往平台接入」直接开那个窗口，不要绕 /connections 一圈。
    //   绕一圈会 302 到 /?panel=connections，而首页 app.js 跑在
    //   platform-connections-ui-v1.js 之前（defer 按顺序执行），
    //   那一刻全局还没挂上 —— 于是点了像"没反应"。
    const platformLink = modal.querySelector('#shopConnectionsToPlatform');
    if (platformLink) {
      platformLink.addEventListener('click', event => {
        const opener = window.ShopeePlatformConnections?.open;
        if (!opener) return;   // 全局不在就保留原来的跳转兜底
        event.preventDefault();
        close();
        opener();
      });
    }
    wireAddShop(modal);
    modal.addEventListener('click', event => {
      if (event.target === modal) close();
      const button = event.target.closest('[data-connect], [data-connect-app]');
      if (!button) return;
      const shopId = button.dataset.shopId;
      if (button.dataset.connect === 'erp') {
        location.href = `/api/shopee-analytics/erp/oauth/start?shop_id=${encodeURIComponent(shopId)}`;
      } else if (button.dataset.connectApp) {
        location.href = `/api/shopee-analytics/shop/oauth/start?app=${encodeURIComponent(button.dataset.connectApp)}`
          + `&shop_id=${encodeURIComponent(shopId)}`;
      } else {
        location.href = `/api/shopee-analytics/brand-portal/oauth/start?shop_id=${encodeURIComponent(shopId)}`;
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !modal.classList.contains('hidden')) close();
    });
    return modal;
  }

  /**
   * Adding a shop that is not known here yet.
   *
   * The reader says where it trades and what to call it, then goes to
   * Shopee to authorize it. The shop's own number is only known on the
   * way back, so the details travel with the request and the shop is
   * registered then.
   */
  function wireAddShop(modal) {
    const trigger = modal.querySelector('#shopAddTrigger');
    const form = modal.querySelector('#shopConnectionsAdd');
    const country = modal.querySelector('#shopAddCountry');
    const brand = modal.querySelector('#shopAddBrand');
    const name = modal.querySelector('#shopAddName');
    const submit = modal.querySelector('#shopAddSubmit');
    const error = modal.querySelector('#shopAddError');
    if (!trigger || !form) return;

    if (country && !country.options.length) {
      country.innerHTML = MARKETS
        .map(market => `<option value="${esc(market.code)}">${esc(market.label)}（${esc(market.code)}）</option>`)
        .join('');
    }

    trigger.addEventListener('click', () => {
      const showing = !form.hidden;
      form.hidden = showing;
      trigger.textContent = showing ? '＋ 新增店铺' : '收起';
      if (!showing) name.focus();
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const payload = {
        country_code: (country.value || '').trim(),
        brand_code: (brand.value || '').trim(),
        display_name: (name.value || '').trim(),
      };
      if (!payload.country_code || !payload.brand_code || !payload.display_name) {
        error.hidden = false;
        error.textContent = '国家、品牌与显示名都要填。';
        return;
      }
      error.hidden = true;
      submit.disabled = true;
      submit.textContent = '正在跳转…';
      try {
        const response = await fetch('/api/shopee-analytics/shop-connections/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
        location.href = body.authorizationUrl;
      } catch (submitError) {
        error.hidden = false;
        error.textContent = submitError.message || String(submitError);
        submit.disabled = false;
        submit.textContent = '开始授权';
      }
    });
  }

  function close() {
    const modal = document.getElementById('shopConnectionsModal');
    if (modal) modal.classList.add('hidden');
  }

  async function open() {
    const modal = ensureModal();
    modal.classList.remove('hidden');
    const body = modal.querySelector('#shopConnectionsBody');
    // 刷新时保留原来的内容，只在第一次打开时显示读取中 ——
    // 清空再填会让屏幕闪一下，反而看不出数据变了没有。
    if (!body.childElementCount) body.innerHTML = '<div class="empty">读取中…</div>';
    try {
      const response = await fetch('/api/shopee-analytics/shop-connections', {
        headers: { accept: 'application/json' },
      });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        location.href = `/login?return=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      if (!response.ok) throw new Error(payload.message || `HTTP ${response.status}`);
      body.innerHTML = renderBody(payload);
      renderAppNote(modal, payload.apps);
    } catch (error) {
      body.innerHTML = `<div class="empty">读取失败：${esc(error.message)}</div>`;
    }
  }

  /**
   * Which applications the reader should open in the console.
   *
   * When a connection is refused because the platform has not finished
   * preparing it, the next step is in the console — and the reader needs
   * to know which of the partner's applications to open to do that.
   */
  function renderAppNote(modal, apps) {
    const note = modal.querySelector('#shopConnectionsApps');
    if (!note || !apps) return;
    const parts = [];
    if (apps.brandPortal) parts.push(`Brand Portal ${apps.brandPortal}`);
    if (apps.erp) parts.push(`ERP ${apps.erp}`);
    if (apps.ads) parts.push(`ADS ${apps.ads}`);
    if (!parts.length) {
      note.hidden = true;
      return;
    }
    note.hidden = false;
    note.textContent = `开放平台应用 Partner ID：${parts.join(' · ')}`;
  }

  // The same reading is shown in two places: in the panel that opens over
  // the application, and on the page where every platform is connected.
  // Both are wanted — the reader arrives at one from inside the
  // application and at the other from the platform list — so the reading
  // is rendered here and used by both.
  window.ShopeeShopConnections = {
    open,
    close,
    renderShop,
    renderBody,
    renderSources,
    renderShopReport,
    renderErp,
    renderShopApp,
    shopTitle,
  };
})();
