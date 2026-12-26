'use strict';

(() => {
  const SIDEBAR_KEY = 'shopee-analytics-sidebar-collapsed';
  const DENSITY_KEY = 'shopee-analytics-table-density';

  const read = (key) => {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, value); } catch (_) { /* storage is optional */ }
  };
  const isEnglish = () => Boolean(window.ShopeeI18n && window.ShopeeI18n.isEnglish());
  const uiLocale = () => {
    const fromApi = window.ShopeeI18n && typeof window.ShopeeI18n.locale === 'function' ? window.ShopeeI18n.locale() : null;
    if (fromApi === 'zh' || fromApi === 'en' || fromApi === 'pt' || fromApi === 'es' || fromApi === 'id' || fromApi === 'th' || fromApi === 'vi' || fromApi === 'ja') return fromApi;
    const htmlLang = String((document.documentElement && document.documentElement.lang) || '').toLowerCase();
    if (htmlLang.startsWith('pt')) return 'pt';
    if (htmlLang.startsWith('es')) return 'es';
    if (htmlLang.startsWith('id')) return 'id';
    if (htmlLang.startsWith('th')) return 'th';
    if (htmlLang.startsWith('vi')) return 'vi';
    if (htmlLang.startsWith('ja')) return 'ja';
    if (htmlLang.startsWith('en') || isEnglish()) return 'en';
    return 'zh';
  };
  const SIDEBAR_COPY = {
    zh: { expand: '展开', collapse: '收起', nav: label => label + '导航' },
    en: { expand: 'Expand', collapse: 'Collapse', nav: label => label + ' navigation' },
    pt: { expand: 'Expandir', collapse: 'Recolher', nav: label => label + ' de navegação' },
    es: { expand: 'Expandir', collapse: 'Contraer', nav: label => label + ' de navegación' },
    id: { expand: 'Luaskan', collapse: 'Ciutkan', nav: label => label + ' navigasi' },
    th: { expand: 'ขยาย', collapse: 'ยุบ', nav: label => 'การนำทาง' + label },
    vi: { expand: 'Mở rộng', collapse: 'Thu gọn', nav: label => label + ' điều hướng' },
    ja: { expand: '展開', collapse: '折りたたむ', nav: label => label + ' ナビ' },
  };

  const prepareSideItems = () => {
    document.querySelectorAll('.side-item').forEach((button) => {
      if (!button.querySelector('.side-item-label')) {
        const text = button.textContent.trim();
        if (!text) return;
        button.textContent = '';
        const label = document.createElement('span');
        label.className = 'side-item-label';
        label.textContent = text;
        button.appendChild(label);
      }
      const label = button.querySelector('.side-item-label');
      if (!label) return;
      button.dataset.short = label.textContent.trim().slice(0, 1);
      button.title = label.textContent.trim();
      button.setAttribute('aria-label', label.textContent.trim());
    });
  };

  const refreshSideItemLabels = () => {
    document.querySelectorAll('.side-item').forEach((button) => {
      const label = button.querySelector('.side-item-label');
      const text = label ? label.textContent.trim() : button.textContent.trim();
      if (!text) return;
      button.dataset.short = text.slice(0, 1);
      button.title = text;
      button.setAttribute('aria-label', text);
    });
  };

  const applySidebar = (collapsed) => {
    document.body.classList.toggle('sidebar-collapsed', collapsed);
    const button = document.getElementById('sidebarCollapseBtn');
    if (!button) return;
    const copy = SIDEBAR_COPY[uiLocale()] || SIDEBAR_COPY.zh;
    const label = collapsed ? copy.expand : copy.collapse;
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', copy.nav(label));
    button.title = button.getAttribute('aria-label');
    const labelNode = button.querySelector('.sidebar-collapse-label');
    const icon = button.querySelector('.sidebar-collapse-icon');
    if (labelNode) labelNode.textContent = label;
    if (icon) icon.textContent = collapsed ? '›' : '‹';
  };

  const applyDensity = (density) => {
    const next = density === 'comfortable' ? 'comfortable' : 'compact';
    document.body.dataset.density = next;
    document.querySelectorAll('#densitySwitch [data-density]').forEach((button) => {
      const active = button.dataset.density === next;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  };

  const init = () => {
    prepareSideItems();
    applySidebar(read(SIDEBAR_KEY) === '1');
    applyDensity(read(DENSITY_KEY));

    const sidebarButton = document.getElementById('sidebarCollapseBtn');
    if (sidebarButton) {
      sidebarButton.addEventListener('click', () => {
        const collapsed = !document.body.classList.contains('sidebar-collapsed');
        write(SIDEBAR_KEY, collapsed ? '1' : '0');
        applySidebar(collapsed);
      });
    }

    document.querySelectorAll('#densitySwitch [data-density]').forEach((button) => {
      button.addEventListener('click', () => {
        write(DENSITY_KEY, button.dataset.density);
        applyDensity(button.dataset.density);
      });
    });

    window.addEventListener('shopee:localechange', () => {
      requestAnimationFrame(() => {
        refreshSideItemLabels();
        applySidebar(document.body.classList.contains('sidebar-collapsed'));
      });
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
