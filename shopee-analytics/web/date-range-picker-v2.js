'use strict';

/**
 * 日期范围选择器（双月日历 + 左侧快捷区间 + 应用）。
 *
 * ★ 全站统一的一套日期控件：
 *   1) 顶部筛选条的「开始日期 / 结束日期」（#startDate / #endDate）；
 *   2) TikTok 订单页的「开始日期 / 结束日期」
 *      （#tiktokOrdersStartDate / #tiktokOrdersEndDate）。
 *   两个日期输入仍留在页面里（值、change 事件、既有读写全照旧），
 *   只是视觉上藏起来，由这里画成同一种按钮 + 浮层。
 *
 * ★ 顶部那一个保留原来的 id（dateRangeField / dateRangeButton / dateRangePopover …），
 *   其他位置用各自的 id 前缀，互不干扰。
 */
(() => {
  const $ = (selector, root = document) => root.querySelector(selector);

  const toIso = date => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };
  const parseIso = value => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  const monthStart = (date, delta = 0) => new Date(date.getFullYear(), date.getMonth() + delta, 1, 12);
  const monthTitle = date => `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;

  function presetRange(name) {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const s = new Date(today);
    const e = new Date(today);
    if (name === 'today') return [toIso(s), toIso(e)];
    if (name === 'yesterday') { s.setDate(s.getDate() - 1); e.setDate(e.getDate() - 1); }
    else if (name === 'month') s.setDate(1);
    else if (name === 'last-month') { s.setMonth(s.getMonth() - 1, 1); e.setDate(0); }
    else if (name === '7d') s.setDate(s.getDate() - 6);
    else if (name === '30d') s.setDate(s.getDate() - 29);
    else if (name === '6m') s.setMonth(s.getMonth() - 6);
    return [toIso(s), toIso(e)];
  }

  function formatDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    return match ? `${match[1]}/${match[2]}/${match[3]}` : '选择日期';
  }

  if (!$('#dateRangePickerV2Styles')) {
    const style = document.createElement('style');
    style.id = 'dateRangePickerV2Styles';
    style.textContent = `
      .date-source-hidden{display:none!important}
      .multi-filter{grid-template-columns:minmax(130px,.75fr) minmax(130px,.75fr) minmax(220px,1.15fr) minmax(250px,1.35fr) auto!important}
      .date-range-field{display:flex;flex-direction:column;gap:7px;min-width:0;position:relative}
      .date-range-label{font-size:12px;font-weight:600;color:#6e6e73}
      .date-range-tools{display:flex;align-items:center;gap:6px;min-width:0}
      .date-range-button{height:40px;border:1px solid #d8d8dc;border-radius:10px;background:#fff;color:#1d1d1f;padding:0 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
      .date-range-button:hover{background:#f8f8fa}.date-range-button:focus{outline:2px solid rgba(0,113,227,.22);outline-offset:1px;border-color:#0071e3}
      .date-range-icon{font-size:15px;color:#6e6e73}
      .date-range-popover{position:absolute;z-index:60;top:calc(100% + 8px);background:#fff;border:1px solid #dedee2;box-shadow:0 14px 40px rgba(0,0,0,.12)}
      .date-range-popover.hidden{display:none!important}
      .date-range-apply{height:34px;border:0;border-radius:9px;padding:0 14px;background:#0071e3;color:#fff;font-weight:700;cursor:pointer}
      #dateRangeField .date-range-tools{display:block!important;white-space:normal!important}
      #dateRangeField .date-range-button{width:100%;min-width:250px}
      #dateRangeField .date-range-popover{left:auto!important;right:0!important;width:740px!important;padding:0!important;border-radius:var(--radius);x!important;overflow:hidden!important}
      /* TikTok 订单页那种挤在筛选条里的一行式日期选择器 —— 同样是按钮 + 双月浮层 */
      .date-range-field-compact{display:flex;flex-direction:row;align-items:center;gap:6px;min-width:0;position:relative}
      .date-range-field-compact .date-range-label{font-size:11px;font-weight:600;color:#6b7280;white-space:nowrap}
      .date-range-field-compact .date-range-tools{display:block!important;white-space:normal!important}
      .date-range-field-compact .date-range-button{width:auto;min-width:206px;height:32px;padding:0 10px;border-radius:8px;font-size:12px;border-color:#d0d5dd}
      .date-range-field-compact .date-range-popover{left:auto!important;right:0!important;width:740px!important;padding:0!important;border-radius:var(--radius);overflow:hidden!important}
      .date-picker-shell{display:grid;grid-template-columns:124px 1fr;min-height:338px}
      .date-picker-presets{padding:10px 8px;border-right:1px solid #ececf0;display:flex;flex-direction:column;gap:2px;background:#fbfbfc}
      .date-picker-presets .date-preset{height:36px;border:0!important;border-radius:7px!important;background:transparent!important;text-align:left;padding:0 12px!important;font-size:12px!important;cursor:pointer}
      .date-picker-presets .date-preset:hover{background:#f1f3f7!important}
      .date-picker-presets .date-preset.active{background:#eef5ff!important;color:#0066cc!important}
      .date-picker-main{padding:12px 16px 10px;min-width:0}
      .date-calendar-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}
      .date-calendar-header{height:34px;display:grid;grid-template-columns:32px 1fr 32px;align-items:center}
      .date-calendar-title{text-align:center;font-size:14px;font-weight:700;color:#1d1d1f}
      .date-month-nav{width:30px;height:30px;border:0;border-radius:7px;background:transparent;color:#6e6e73;font-size:20px;cursor:pointer}
      .date-month-nav:hover{background:#f3f4f6;color:#1d1d1f}
      .date-weekdays,.date-days{display:grid;grid-template-columns:repeat(7,1fr)}
      .date-weekdays span{height:28px;display:flex;align-items:center;justify-content:center;color:#8a8a8e;font-size:11px}
      .date-day{position:relative;height:34px;border:0;background:transparent;color:#1d1d1f;font-size:12px;cursor:pointer;padding:0}
      .date-day.blank{cursor:default}.date-day::before{content:"";position:absolute;left:0;right:0;top:3px;bottom:3px;background:transparent}
      .date-day.in-range::before{background:#eef5ff}.date-day.range-start::before{left:50%;background:#eef5ff}.date-day.range-end::before{right:50%;background:#eef5ff}
      .date-day span{position:relative;z-index:1;width:28px;height:28px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center}
      .date-day:hover span{background:#f1f3f5}.date-day.range-start span,.date-day.range-end span{background:#0071e3;color:#fff;font-weight:700}
      .date-day.today span{box-shadow:inset 0 0 0 1px #0071e3}
      .date-picker-footer{margin-top:10px;padding-top:10px;border-top:1px solid #ececf0;display:flex;align-items:center;justify-content:space-between;gap:12px}
      .date-picker-selection{font-size:11px;color:#6e6e73}.date-picker-selection strong{color:#1d1d1f}
      @media(max-width:900px){#dateRangeField .date-range-popover,.date-range-field-compact .date-range-popover{width:min(740px,calc(100vw - 40px))!important}.date-picker-shell{grid-template-columns:112px 1fr}.date-calendar-grid{gap:10px}}
      @media(max-width:640px){.date-picker-shell{grid-template-columns:1fr}.date-picker-presets{border-right:0;border-bottom:1px solid #ececf0;display:grid;grid-template-columns:repeat(3,1fr)}.date-calendar-grid{grid-template-columns:1fr}.date-calendar:nth-child(2){display:none}}
    `;
    document.head.appendChild(style);
  }

  const PRIMARY_IDS = Object.freeze({
    button: 'dateRangeButton',
    text: 'dateRangeText',
    popover: 'dateRangePopover',
    left: 'dateCalendarLeft',
    right: 'dateCalendarRight',
    selection: 'dateRangeSelection',
    apply: 'dateRangeApply',
  });

  function markupFor(prefix) {
    // ★ 顶部筛选条的 id 保持字面量 —— 样式与外部脚本按这些 id 找它。
    const markup = `
    <span class="date-range-label">日期</span>
    <div class="date-range-tools">
      <button id="dateRangeButton" class="date-range-button" type="button" aria-haspopup="dialog" aria-expanded="false">
        <span id="dateRangeText"></span><span class="date-range-icon">▣</span>
      </button>
    </div>
    <div id="dateRangePopover" class="date-range-popover hidden" role="dialog" aria-label="日期范围">
      <div class="date-picker-shell">
        <div class="date-picker-presets">
          <button class="date-preset" type="button" data-date-preset="month">本月</button>
          <button class="date-preset" type="button" data-date-preset="last-month">上月</button>
          <button class="date-preset" type="button" data-date-preset="today">今天</button>
          <button class="date-preset" type="button" data-date-preset="yesterday">昨天</button>
          <button class="date-preset" type="button" data-date-preset="7d">近7天</button>
          <button class="date-preset" type="button" data-date-preset="30d">近30天</button>
          <button class="date-preset" type="button" data-date-preset="6m">近半年</button>
        </div>
        <div class="date-picker-main">
          <div class="date-calendar-grid"><div id="dateCalendarLeft" class="date-calendar"></div><div id="dateCalendarRight" class="date-calendar"></div></div>
          <div class="date-picker-footer"><div id="dateRangeSelection" class="date-picker-selection"></div><button id="dateRangeApply" class="date-range-apply" type="button">应用</button></div>
        </div>
      </div>
    </div>`;
    if (!prefix) return markup;
    return markup
      .replace(/dateRangeButton/g, `${prefix}DateRangeButton`)
      .replace(/dateRangeText/g, `${prefix}DateRangeText`)
      .replace(/dateRangePopover/g, `${prefix}DateRangePopover`)
      .replace(/dateCalendarLeft/g, `${prefix}DateCalendarLeft`)
      .replace(/dateCalendarRight/g, `${prefix}DateCalendarRight`)
      .replace(/dateRangeSelection/g, `${prefix}DateRangeSelection`)
      .replace(/dateRangeApply/g, `${prefix}DateRangeApply`);
  }

  // 同一时间只开一个日期浮层 —— 两个选择器同时摊开会让读者分不清在改哪个。
  const openClosers = new Set();

  function mountRangePicker(config) {
    const start = typeof config.startInput === 'string' ? $(config.startInput) : config.startInput;
    const end = typeof config.endInput === 'string' ? $(config.endInput) : config.endInput;
    if (!start || !end) return;

    let field = document.getElementById(config.fieldId);
    const startLabel = start.closest('label');
    const endLabel = end.closest('label');
    if (!field) {
      if (!startLabel || !endLabel || !startLabel.parentNode) return;
      field = document.createElement('div');
      field.id = config.fieldId;
      field.className = config.fieldClass;
      startLabel.parentNode.insertBefore(field, startLabel);
    }
    startLabel?.classList.add('date-source-hidden');
    endLabel?.classList.add('date-source-hidden');
    if (field.dataset.calendarV2 === '1') return;
    field.dataset.calendarV2 = '1';

    const prefix = config.prefix || '';
    const ids = prefix
      ? {
        button: `${prefix}DateRangeButton`,
        text: `${prefix}DateRangeText`,
        popover: `${prefix}DateRangePopover`,
        left: `${prefix}DateCalendarLeft`,
        right: `${prefix}DateCalendarRight`,
        selection: `${prefix}DateRangeSelection`,
        apply: `${prefix}DateRangeApply`,
      }
      : PRIMARY_IDS;

    field.innerHTML = markupFor(prefix);

    const button = document.getElementById(ids.button);
    const popover = document.getElementById(ids.popover);
    const left = document.getElementById(ids.left);
    const right = document.getElementById(ids.right);
    const selection = document.getElementById(ids.selection);
    const textEl = document.getElementById(ids.text);

    let draftStart = start.value;
    let draftEnd = end.value;
    let awaitingRangeEnd = false;
    let anchorMonth = monthStart(parseIso(draftEnd) || new Date(), -1);

    function chooseAnchor() {
      const s = parseIso(start.value);
      const e = parseIso(end.value);
      if (!s && !e) return monthStart(new Date());
      if (!s || !e) return monthStart(s || e);
      if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth()) return monthStart(s);
      return monthStart(e, -1);
    }

    function refreshCommitted() {
      textEl.textContent = `${formatDate(start.value)} – ${formatDate(end.value)}`;
      field.querySelectorAll('[data-date-preset]').forEach(preset => {
        const [presetStart, presetEnd] = presetRange(preset.dataset.datePreset);
        preset.classList.toggle('active', start.value === presetStart && end.value === presetEnd);
      });
    }

    function dayButton(iso, day, todayIso) {
      const classes = ['date-day'];
      if (draftStart && draftEnd && iso > draftStart && iso < draftEnd) classes.push('in-range');
      if (iso === draftStart) classes.push('range-start');
      if (iso === draftEnd) classes.push('range-end');
      if (iso === todayIso) classes.push('today');
      return `<button type="button" class="${classes.join(' ')}" data-range-day="${iso}"><span>${day}</span></button>`;
    }

    function renderCalendar(target, month, side) {
      const firstWeekday = new Date(month.getFullYear(), month.getMonth(), 1, 12).getDay();
      const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12).getDate();
      const todayIso = toIso(new Date());
      const blanks = Array.from({ length: firstWeekday }, () => '<span class="date-day blank"></span>').join('');
      const days = Array.from({ length: daysInMonth }, (_, index) => {
        const day = index + 1;
        return dayButton(toIso(new Date(month.getFullYear(), month.getMonth(), day, 12)), day, todayIso);
      }).join('');
      target.innerHTML = `
      <div class="date-calendar-header">
        ${side === 'left' ? '<button type="button" class="date-month-nav" data-month-nav="-1" aria-label="上一个月">‹</button>' : '<span></span>'}
        <div class="date-calendar-title">${monthTitle(month)}</div>
        ${side === 'right' ? '<button type="button" class="date-month-nav" data-month-nav="1" aria-label="下一个月">›</button>' : '<span></span>'}
      </div>
      <div class="date-weekdays"><span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span></div>
      <div class="date-days">${blanks}${days}</div>`;
    }

    function renderCalendars() {
      renderCalendar(left, anchorMonth, 'left');
      renderCalendar(right, monthStart(anchorMonth, 1), 'right');
      if (draftStart && draftEnd) {
        // 顶部那个保持原来的 id 写法；其余位置写各自的按钮文字。
        if (ids === PRIMARY_IDS) $('#dateRangeText').textContent = `${formatDate(draftStart)} – ${formatDate(draftEnd)}`;
        else textEl.textContent = `${formatDate(draftStart)} – ${formatDate(draftEnd)}`;
      }
      selection.innerHTML = awaitingRangeEnd && draftStart && draftEnd
        ? `<strong>${formatDate(draftStart)}</strong> · 已选单日；可直接应用，或再点一个日期扩展范围`
        : draftStart && draftEnd
          ? `<strong>${formatDate(draftStart)} – ${formatDate(draftEnd)}</strong>`
          : '请选择日期';
    }

    function openPopover() {
      for (const closer of Array.from(openClosers)) {
        if (closer !== closePopover) closer();
      }
      draftStart = start.value;
      draftEnd = end.value;
      awaitingRangeEnd = false;
      anchorMonth = chooseAnchor();
      renderCalendars();
      popover.classList.remove('hidden');
      button.setAttribute('aria-expanded', 'true');
      openClosers.add(closePopover);
    }
    function closePopover() {
      popover.classList.add('hidden');
      button.setAttribute('aria-expanded', 'false');
      openClosers.delete(closePopover);
      refreshCommitted();
    }
    function commitRange(nextStart, nextEnd) {
      if (!nextStart || !nextEnd || nextStart > nextEnd) return false;
      start.value = nextStart;
      end.value = nextEnd;
      draftStart = nextStart;
      draftEnd = nextEnd;
      awaitingRangeEnd = false;
      refreshCommitted();
      if (config.source === 'tiktok-orders') {
        window.dispatchEvent(new CustomEvent('tiktok-orders-date-range-changed', {
          detail: { startDate: nextStart, endDate: nextEnd },
        }));
      } else {
        window.dispatchEvent(new CustomEvent('shopee-date-range-changed', {
          detail: { startDate: nextStart, endDate: nextEnd },
        }));
      }
      return true;
    }

    function syncFromInputs() {
      draftStart = start.value;
      draftEnd = end.value;
      awaitingRangeEnd = false;
      anchorMonth = chooseAnchor();
      refreshCommitted();
      if (!popover.classList.contains('hidden')) renderCalendars();
    }

    button.addEventListener('click', event => {
      event.preventDefault();
      if (popover.classList.contains('hidden')) openPopover();
      else closePopover();
    });

    field.addEventListener('click', event => {
      // Calendar clicks re-render their own DOM. Stop bubbling first so the
      // document-level outside-click handler does not mistake the detached
      // original click target for an outside click and immediately close/reset.
      event.stopPropagation();
      const preset = event.target.closest('[data-date-preset]');
      if (preset) {
        event.preventDefault();
        const [nextStart, nextEnd] = presetRange(preset.dataset.datePreset);
        commitRange(nextStart, nextEnd);
        closePopover();
        return;
      }
      const nav = event.target.closest('[data-month-nav]');
      if (nav) {
        event.preventDefault();
        anchorMonth = monthStart(anchorMonth, Number(nav.dataset.monthNav));
        renderCalendars();
        return;
      }
      const day = event.target.closest('[data-range-day]');
      if (!day) return;
      event.preventDefault();
      const value = day.dataset.rangeDay;
      if (!awaitingRangeEnd) {
        draftStart = value;
        draftEnd = value;
        awaitingRangeEnd = true;
      } else {
        if (value < draftStart) { draftEnd = draftStart; draftStart = value; }
        else draftEnd = value;
        awaitingRangeEnd = false;
      }
      renderCalendars();
    });

    document.getElementById(ids.apply).addEventListener('click', event => {
      event.preventDefault();
      if (!draftStart || !draftEnd) return;
      if (commitRange(draftStart, draftEnd)) closePopover();
    });
    document.addEventListener('click', event => {
      if (!field.contains(event.target)) closePopover();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closePopover();
    });
    start.addEventListener('change', syncFromInputs);
    end.addEventListener('change', syncFromInputs);
    window.addEventListener('shopee-date-range-sync', syncFromInputs);

    refreshCommitted();
  }

  // 顶部筛选条：开始日期 / 结束日期。
  mountRangePicker({
    startInput: '#startDate',
    endInput: '#endDate',
    fieldId: 'dateRangeField',
    fieldClass: 'date-range-field',
    prefix: '',
  });

  // TikTok 订单页：同样是「按钮 + 双月浮层」，不再是两个原生 date 输入框。
  mountRangePicker({
    startInput: '#tiktokOrdersStartDate',
    endInput: '#tiktokOrdersEndDate',
    fieldId: 'tiktokOrdersDateRangeField',
    fieldClass: 'date-range-field date-range-field-compact',
    prefix: 'tiktokOrders',
    source: 'tiktok-orders',
  });
})();
