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
    const label = collapsed ? (isEnglish() ? 'Expand' : '展开') : (isEnglish() ? 'Collapse' : '收起');
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', isEnglish() ? `${label} navigation` : `${label}导航`);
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
