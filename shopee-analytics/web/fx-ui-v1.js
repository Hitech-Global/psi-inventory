'use strict';

/**
 * 金额显示口径：原币 / 人民币 / 双显示。
 *
 * ★ 换算值由后端用 exchange_rates 表（1 人民币 = X 外币）算好后随订单数据一起返回 ——
 *   前端不再自己换算汇率，也不在浏览器里存汇率，避免前后端口径不一致。
 * ★ 没汇率的币种返回 null → 这里显示「—（未配置汇率）」并保留原币金额；
 *   绝不把 0 或者别的币种的数拿来顶。
 * ★ 显示偏好只存在浏览器 localStorage，不影响别人。
 */

(function () {
  const KEY = 'shopeeAnalyticsCurrencyMode';
  const MODES = ['original', 'cny', 'both'];

  function mode() {
    try {
      const value = window.localStorage ? window.localStorage.getItem(KEY) : null;
      return MODES.includes(value) ? value : 'original';
    } catch (error) {
      return 'original';
    }
  }

  function setMode(next) {
    const value = MODES.includes(next) ? next : 'original';
    try { if (window.localStorage) window.localStorage.setItem(KEY, value); } catch (error) { /* 隐私模式忽略 */ }
    mountAll();
    // 各订单模块缓存了上一份数据 —— 通知它们按新口径重绘，不用重新请求接口。
    window.dispatchEvent(new CustomEvent('fx:modechange', { detail: { mode: value } }));
    return value;
  }

  /** 页面上所有金额口径切换器（订单页、系统设置、各 TikTok 分析页）。 */
  const SWITCHERS = [
    ['#fxModeSwitch', '#fxModeHint'],
    ['#fxSettingsMode', '#fxModeHint'],
    ['#fxModeSwitchTikTok', '#fxModeHintTikTok'],
    ['#fxModeSwitchTkOverview', '#fxModeHintTkOverview'],
    ['#fxModeSwitchTkProducts', '#fxModeHintTkProducts'],
    ['#fxModeSwitchTkStore', '#fxModeHintTkStore'],
    ['#fxModeSwitchTkAds', '#fxModeHintTkAds'],
    ['#fxModeSwitchTkHealth', '#fxModeHintTkHealth'],
    ['#fxModeSwitchTkCreators', '#fxModeHintTkCreators'],
    ['#fxModeSwitchTkFunnel', '#fxModeHintTkFunnel'],
    // ★ 视频与直播页的成交金额 —— 口径与订单页一致（原币 / 人民币 / 双显示）。
    ['#contentFxSwitch', '#contentFxHint'],
  ];

  function mountAll() {
    for (const [selector, hintSelector] of SWITCHERS) mountSwitcher(selector, hintSelector);
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function isMissing(value) { return value === null || value === undefined || value === ''; }

  function number(value, digits = 2) {
    if (isMissing(value)) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { maximumFractionDigits: digits });
  }

  /**
   * 金额格式化 —— 三态显示。
   * @param {number|null} amount 原币金额
   * @param {string} currency 原币币种
   * @param {number|null} cnyAmount 后端换算好的 CNY 金额（没配汇率时为 null）
   * @param {object} opts digits 小数位；title 附加提示
   * @returns {string} 已转义的 HTML
   */
  function money(amount, currency, cnyAmount, opts = {}) {
    const digits = Number.isInteger(opts.digits) ? opts.digits : 2;
    const code = String(currency || '');
    const original = `${number(amount)} <small>${esc(code)}</small>`.trim();
    const current = mode();
    // 平台没给金额时是「—」，不是「未配置汇率」；两者不能混。
    if (isMissing(amount) || !Number.isFinite(Number(amount))) return original;
    if (current === 'original' || !code) return original;
    if (code === 'CNY') return `<span class="fx-cny">¥${number(amount)}</span>`;
    const converted = cnyAmount === null || cnyAmount === undefined || !Number.isFinite(Number(cnyAmount))
      ? null : Number(cnyAmount);
    if (converted === null) {
      return `<span class="fx-missing" title="系统设置里未配置 ${esc(code)} 汇率">— <small>未配置汇率</small></span>`;
    }
    const cny = `<span class="fx-cny">¥${number(converted.toFixed(digits))}</span>`;
    if (current === 'cny') return cny;
    return `${cny}<span class="fx-original">${original}</span>`;
  }

  /** 供原页面使用的「原币格式化」—— 与 money() 同一套数字格式。 */
  function originalMoney(amount, currency, digits = 2) {
    const code = String(currency || '');
    return `${number(amount)} <small>${esc(code)}</small>`.trim();
  }

  /** 在页面上渲染并显示金额口径切换器。 */
  function mountSwitcher(selector = '#fxModeSwitch', hintSelector = '#fxModeHint') {
    const host = document.querySelector(selector);
    if (!host) return;
    host.innerHTML = [
      { key: 'original', label: '原币' },
      { key: 'cny', label: '¥ 人民币' },
      { key: 'both', label: '双显示' },
    ].map(item => `<button type="button" data-fx-mode="${item.key}" `
      + `aria-pressed="${mode() === item.key ? 'true' : 'false'}" `
      + `class="${mode() === item.key ? 'active' : ''}">${item.label}</button>`).join('');
    if (!host.dataset.fxBound) {
      host.dataset.fxBound = '1';
      host.addEventListener('click', event => {
        const button = event.target && typeof event.target.closest === 'function'
          ? event.target.closest('[data-fx-mode]') : null;
        if (button) setMode(button.dataset.fxMode);
      });
    }
    const hint = document.querySelector(hintSelector);
    if (hint) {
      hint.textContent = mode() === 'original'
        ? '金额按订单原币显示；在系统设置里录入汇率后可切换人民币。'
        : '历史订单按当前配置的汇率换算，仅供查看，不作财务结算依据。';
    }
  }

  window.FxUi = { mode, setMode, money, originalMoney, mountSwitcher, mountAll, MODES };
})();
