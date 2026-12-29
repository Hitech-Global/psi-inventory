'use strict';

/**
 * 店铺下拉的「国家 + 店铺类型」小字标记。
 *
 * ★ 为什么不用原生 <select> 直接改：
 *   原生下拉的每一项只能是纯文本，字号、颜色、标签一概画不了 ——
 *   「小字标记」只能自己画。所以这里把原生 <select> 原样留在 DOM 里
 *   （值、options、change 事件、权限/联动的读写全照旧），
 *   只在它上面盖一个自己的触发按钮和一个浮层列表：
 *     · 触发按钮：店名 + 小字「国家 · 本土店/跨境店-3PF」
 *     · 展开列表：每项左边店名，右边小字标签
 *   原生 select 只是视觉上藏起来，所有 `select.value` / `select.innerHTML`
 *   的既有代码都不用改 —— 我们监听它的变化，把新选项同步到浮层。
 *
 * ★ 元数据来自 <option> 上的 data-*（见 shop-tag-v1.js）：
 *   data-country / data-type / data-tone。
 *   没有这些属性的下拉（比如「全部店铺」）照常显示，只是没有小字。
 */
(function () {
  const PICKER_IDS = [
    'shopSelect',
    'tiktokShopSelect', 'tiktokOrdersSelect', 'tiktokProductsSelect', 'tiktokStoreSelect',
    'tiktokAdsDiagnosisSelect', 'tiktokHealthSelect', 'tiktokCreatorsSelect',
    'tiktokPromotionsSelect', 'tiktokFunnelSelect', 'tiktokOpenApiSelect',
    'adGroupTargetShop', 'shopTrafficTargetShop', 'sellerCentreAdShop',
  ];
  const SELECTOR = ['select[data-shop-picker]', ...PICKER_IDS.map(id => '#' + id)].join(',');
  const NATIVE_VALUE = (typeof HTMLSelectElement !== 'undefined' && HTMLSelectElement.prototype)
    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
    : null;

  let panel = null;
  let activeSelect = null;
  let activeTrigger = null;
  let activeValue = null;

  function esc(value) {
    if (window.ShopTags && typeof window.ShopTags.esc === 'function') return window.ShopTags.esc(value);
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function tagsHtmlFromDataset(dataset) {
    const data = dataset || {};
    const country = data.country || '';
    const type = data.type || '';
    const tone = data.tone || 'unknown';
    if (!country && !type) return '';
    let html = '<span class="sp-tags">';
    if (country) html += `<span class="sp-tag sp-tag-country">${esc(country)}</span>`;
    if (type) html += `<span class="sp-tag sp-tag-type" data-tone="${esc(tone)}">${esc(type)}</span>`;
    html += '</span>';
    return html;
  }

  function tagsHtmlFromOption(option) {
    if (!option) return '';
    return tagsHtmlFromDataset(option.dataset);
  }

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'spPanel';
    panel.className = 'sp-panel';
    panel.setAttribute('role', 'listbox');
    panel.hidden = true;
    panel.addEventListener('mousedown', event => event.preventDefault());
    panel.addEventListener('click', event => {
      const item = event.target.closest('.sp-opt');
      if (!item || item.classList.contains('sp-disabled')) return;
      const select = activeSelect;
      if (!select) return;
      const value = item.dataset.value;
      const trigger = activeTrigger;
      if (NATIVE_VALUE) NATIVE_VALUE.set.call(select, value);
      else select.value = value;
      closePanel();
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (trigger && typeof trigger.focus === 'function') trigger.focus();
    });
    document.body.appendChild(panel);
    return panel;
  }

  function panelHtmlFor(select) {
    let html = '';
    for (const child of Array.from(select.children)) {
      if (child.tagName === 'OPTGROUP') {
        const label = child.getAttribute('label') || '';
        // ★ 分组标题行放国家 / 店铺类型的小字 —— 跟截图一致：
        //   「ID · JOYPEER  [印度尼西亚] [本土店]」，下面每行只剩店名。
        const groupTags = tagsHtmlFromDataset(child.dataset);
        if (label || groupTags) {
          html += `<div class="sp-group"><span class="sp-group-label">${esc(label)}</span>${groupTags}</div>`;
        }
        for (const option of Array.from(child.children)) {
          html += optionHtml(select, option, Boolean(groupTags));
        }
      } else if (child.tagName === 'OPTION') {
        html += optionHtml(select, child, false);
      }
    }
    return html;
  }

  function optionHtml(select, option, hideTags) {
    const main = String(option.textContent || '').trim() || '—';
    // 有分组小字时，选项行不再重复画国家/类型（小字已经在上一行）。
    const tags = hideTags ? '' : tagsHtmlFromOption(option);
    const selected = option.selected ? 'true' : 'false';
    const disabled = option.disabled ? ' sp-disabled' : '';
    const title = option.title ? ` title="${esc(option.title)}"` : '';
    return `<div class="sp-opt${disabled}" role="option" aria-selected="${selected}" data-value="${esc(option.value)}"${title}>`
      + `<span class="sp-opt-main">${esc(main)}</span>${tags}</div>`;
  }

  function positionPanel() {
    if (!panel || !activeTrigger) return;
    const rect = activeTrigger.getBoundingClientRect();
    const width = Math.max(rect.width, 240);
    panel.style.width = width + 'px';
    panel.style.maxWidth = Math.max(width, 560) + 'px';
    const panelHeight = panel.hidden ? 0 : panel.scrollHeight;
    const viewportW = window.innerWidth || document.documentElement.clientWidth;
    const viewportH = window.innerHeight || document.documentElement.clientHeight;
    const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));
    const spaceBelow = viewportH - rect.bottom;
    const openUp = spaceBelow < panelHeight + 12 && rect.top > spaceBelow;
    const top = openUp
      ? Math.max(8, rect.top - panelHeight - 6)
      : Math.min(rect.bottom + 6, Math.max(8, viewportH - panelHeight - 8));
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  function setActiveValue(select, value) {
    activeValue = value;
    if (!panel) return;
    let match = null;
    for (const item of panel.querySelectorAll('.sp-opt')) {
      const isActive = item.dataset.value === value;
      item.classList.toggle('sp-active', isActive);
      if (isActive) match = item;
    }
    if (match && typeof match.scrollIntoView === 'function') {
      match.scrollIntoView({ block: 'nearest' });
    }
  }

  function openPanel(select, trigger) {
    ensurePanel();
    activeSelect = select;
    activeTrigger = trigger;
    panel.innerHTML = panelHtmlFor(select);
    panel.hidden = false;
    panel.dataset.for = select.id || '';
    trigger.setAttribute('aria-expanded', 'true');
    setActiveValue(select, select.value);
    positionPanel();
  }

  function closePanel() {
    if (panel) panel.hidden = true;
    if (activeTrigger) activeTrigger.setAttribute('aria-expanded', 'false');
    activeSelect = null;
    activeTrigger = null;
    activeValue = null;
  }

  function isOpenFor(select) {
    return Boolean(panel && !panel.hidden && activeSelect === select);
  }

  function enhance(select) {
    if (!select || select.dataset.spReady === '1') return;
    select.dataset.spReady = '1';

    const wrapper = document.createElement('span');
    wrapper.className = 'sp-select';
    if (!select.parentNode) return;
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);

    select.classList.add('sp-native');
    select.setAttribute('aria-hidden', 'true');
    select.tabIndex = -1;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'sp-trigger';
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (select.id) trigger.setAttribute('aria-controls', 'spPanel');
    wrapper.appendChild(trigger);

    function sync() {
      const option = select.options[select.selectedIndex] || null;
      trigger.disabled = Boolean(select.disabled);
      const main = option ? String(option.textContent || '').trim() : '';
      trigger.innerHTML = `<span class="sp-trigger-main">${esc(main || '—')}</span>${tagsHtmlFromOption(option)}`;
      trigger.title = option && option.title ? option.title : main;
      if (panel && !panel.hidden && activeSelect === select) {
        panel.innerHTML = panelHtmlFor(select);
        positionPanel();
      }
    }

    // ★ 拦截对 select.value 的赋值 —— 页面里不少地方直接 `select.value = x`，
    //   不派发 change 事件，光靠监听 change 追不上。
    try {
      Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return NATIVE_VALUE.get.call(select); },
        set(next) { NATIVE_VALUE.set.call(select, next); sync(); },
      });
    } catch (error) { /* 用原生行为兜底 */ }

    select.addEventListener('change', sync);

    // ★ 选项是页面异步填进来的（innerHTML = ...），用 MutationObserver 追。
    const observer = new MutationObserver(() => sync());
    observer.observe(select, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['disabled', 'label', 'data-country', 'data-type', 'data-tone'],
    });

    trigger.addEventListener('click', event => {
      // 下拉框常常被 <label> 包着 —— 不拦住的话点按钮会被 label 转发一次点击。
      event.preventDefault();
      event.stopPropagation();
      if (select.disabled) return;
      if (isOpenFor(select)) { closePanel(); return; }
      openPanel(select, trigger);
    });
    trigger.addEventListener('keydown', event => {
      const key = event.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault();
        if (!isOpenFor(select)) { openPanel(select, trigger); return; }
        const items = Array.from(panel.querySelectorAll('.sp-opt:not(.sp-disabled)'));
        if (!items.length) return;
        let index = items.findIndex(item => item.dataset.value === activeValue);
        if (index < 0) index = 0;
        index = key === 'ArrowDown' ? Math.min(items.length - 1, index + 1) : Math.max(0, index - 1);
        setActiveValue(select, items[index].dataset.value);
      } else if (key === 'Enter') {
        if (isOpenFor(select)) {
          event.preventDefault();
          const item = panel.querySelector('.sp-opt.sp-active:not(.sp-disabled)') || panel.querySelector('.sp-opt:not(.sp-disabled)');
          if (item) item.click();
        }
      } else if (key === 'Escape') {
        if (isOpenFor(select)) { event.preventDefault(); closePanel(); }
      } else if (key === 'Tab') {
        closePanel();
      }
    });

    sync();
  }

  function scanRoot(root) {
    if (!root || !root.querySelectorAll) return;
    for (const select of root.querySelectorAll(SELECTOR)) enhance(select);
    if (root.matches && root.matches('select[data-shop-picker]')) enhance(root);
  }

  document.addEventListener('pointerdown', event => {
    if (!panel || panel.hidden) return;
    if (panel.contains(event.target)) return;
    if (activeTrigger && activeTrigger.contains(event.target)) return;
    closePanel();
  }, true);

  window.addEventListener('resize', closePanel);
  window.addEventListener('scroll', event => {
    if (!panel || panel.hidden) return;
    if (event && event.target === panel) return;
    closePanel();
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scanRoot(document));
  } else {
    scanRoot(document);
  }

  // 弹窗里后生成的店铺下拉（例如访客导入「认不出的文件」临时 select）
  const bodyObserver = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches && node.matches('select[data-shop-picker]')) enhance(node);
        else if (node.querySelectorAll) {
          for (const select of node.querySelectorAll('select[data-shop-picker]')) enhance(select);
        }
      }
    }
  });
  if (document.body) {
    bodyObserver.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', () => {
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    });
  }

  window.ShopSelectUi = { enhance, refresh: () => scanRoot(document) };
})();
