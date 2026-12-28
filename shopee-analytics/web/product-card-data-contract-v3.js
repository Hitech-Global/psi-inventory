'use strict';

(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));

  const TAB_META = Object.freeze({
    manual: {
      label: '单品广告', note: '按 Campaign 下钻', source: 'SHOPEE API', sourceClass: 'good',
      icon: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    },
    groups: {
      label: '广告组', note: 'Seller Centre 报表', source: 'MANUAL IMPORT', sourceClass: 'warn',
      icon: '<rect x="3.5" y="4" width="7" height="6" rx="1.5"/><rect x="13.5" y="4" width="7" height="6" rx="1.5"/><rect x="8.5" y="14" width="7" height="6" rx="1.5"/><path d="M7 10v2h10v-2M12 12v2"/>',
    },
    auto: {
      label: '全店推', note: '自动选品与贡献', source: 'SHOPEE API', sourceClass: 'good',
      icon: '<path d="M12 3.5 14.2 9l5.8 2.2-5.8 2.2-2.2 5.6-2.2-5.6L4 11.2 9.8 9z"/><path d="M18.5 3.5v4M16.5 5.5h4"/>',
    },
  });

  function addStyles() {
    if ($('#productCardDataContractStyles')) return;
    const style = document.createElement('style');
    style.id = 'productCardDataContractStyles';
    style.textContent = `
      #view-ads .ads-diagnosis-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;width:min(660px,100%);padding:5px;border:1px solid rgba(0,0,0,.035);border-radius:14px;background:rgba(0,0,0,.05)}
      #view-ads .ads-diagnosis-tabs .ads-type-tab{display:flex;align-items:center;gap:9px;width:100%;height:auto;min-height:50px;padding:8px 10px;text-align:left;white-space:normal;border-radius:10px}
      #view-ads .ads-diagnosis-tabs .ads-type-tab:hover{background:rgba(255,255,255,.58);color:var(--ink)}
      #view-ads .ads-diagnosis-tabs .ads-type-tab.active{background:#fff;color:#1d1d1f;box-shadow:0 1px 3px rgba(0,0,0,.11),0 0 0 .5px rgba(0,0,0,.04)}
      #view-ads .ads-tab-icon{display:grid;place-items:center;flex:0 0 30px;width:30px;height:30px;border-radius:9px;background:rgba(0,0,0,.045);color:#6e6e73;transition:background-color .16s ease,color .16s ease}
      #view-ads .ads-tab-icon svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
      #view-ads .ads-type-tab.active .ads-tab-icon{background:#eaf3ff;color:#0878e8}
      #view-ads .ads-type-tab[data-ads-type="groups"].active .ads-tab-icon{background:#fff4df;color:#a96500}
      #view-ads .ads-tab-copy{display:flex;flex-direction:column;gap:1px;min-width:0}
      #view-ads .ads-tab-label{display:block;color:inherit;font-size:12.5px;font-weight:650;line-height:1.3;letter-spacing:-.01em}
      #view-ads .ads-tab-note{display:block;overflow:hidden;color:#86868b;font-size:10.5px;font-weight:500;line-height:1.3;text-overflow:ellipsis;white-space:nowrap}
      #view-ads .ads-type-tab.active .ads-tab-note{color:#6e6e73}
      #view-ads .ads-tab-source{flex:0 0 auto;width:6px;height:6px;margin-left:auto;border-radius:50%;background:#16843c;box-shadow:0 0 0 3px rgba(22,132,60,.08)}
      #view-ads .ads-type-tab[data-ads-type="groups"] .ads-tab-source{background:#c98200;box-shadow:0 0 0 3px rgba(201,130,0,.09)}
      #view-ads .ads-type-tab:focus-visible{outline:2px solid #0071e3;outline-offset:2px}
      @media(max-width:1100px){#view-ads .ads-diagnosis-tabs{width:100%;max-width:none}}
      @media(max-width:620px){#view-ads .ads-diagnosis-tabs{display:flex;overflow-x:auto;scroll-snap-type:x mandatory}#view-ads .ads-diagnosis-tabs .ads-type-tab{flex:1 0 168px;scroll-snap-align:start}}
    `;
    document.head.appendChild(style);
  }

  function syncContext(type) {
    const meta = TAB_META[type] || TAB_META.manual;
    const context = $('#productCardContextV2');
    const source = $('#productCardSourceV2');
    if (context) context.textContent = meta.label;
    if (source) {
      source.textContent = meta.source;
      source.className = `pill ${meta.sourceClass}`;
    }
  }

  function syncTabState() {
    const tabs = $$('.ads-diagnosis-tabs .ads-type-tab[data-ads-type]');
    const active = tabs.find(button => button.classList.contains('active')) || tabs[0];
    tabs.forEach(button => {
      const selected = button === active;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', selected ? 'true' : 'false');
      button.tabIndex = selected ? 0 : -1;
    });
  }

  function bindTabKeyboard() {
    const tabs = $$('.ads-diagnosis-tabs .ads-type-tab[data-ads-type]');
    tabs.forEach((button, index) => {
      button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const nextIndex = event.key === 'Home' ? 0
          : event.key === 'End' ? tabs.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[nextIndex]?.click();
        tabs[nextIndex]?.focus();
      });
    });
  }

  function annotateTabs() {
    const tabList = $('.ads-diagnosis-tabs');
    if (tabList) tabList.setAttribute('role', 'tablist');
    $$('.ads-diagnosis-tabs .ads-type-tab[data-ads-type]').forEach(button => {
      const meta = TAB_META[button.dataset.adsType];
      if (!meta) return;
      button.innerHTML = `<span class="ads-tab-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${meta.icon}</svg></span>
        <span class="ads-tab-copy"><span class="ads-tab-label">${meta.label}</span><span class="ads-tab-note">${meta.note}</span></span>
        <span class="ads-tab-source" title="${meta.source}" aria-label="${meta.source}"></span>`;
      if (button.dataset.sourceBound === '1') return;
      button.dataset.sourceBound = '1';
      button.addEventListener('click', () => {
        syncContext(button.dataset.adsType);
        syncTabState();
      });
    });
    syncTabState();
    bindTabKeyboard();
  }

  function alignCopy() {
    const parent = $('#productCardParent');
    const parentP = parent && parent.querySelector('p');
    if (parentP) parentP.textContent = '商品广告总览与下钻';
    const groupDescription = $('#adsGroupImportPanel .panel-head p');
    if (groupDescription) groupDescription.textContent = 'Seller Centre 报表 · 手动导入';
  }

  function init() {
    addStyles();
    annotateTabs();
    alignCopy();
    syncContext($('.ads-type-tab.active')?.dataset.adsType || 'manual');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
