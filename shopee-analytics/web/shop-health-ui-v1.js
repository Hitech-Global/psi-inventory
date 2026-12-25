'use strict';

/**
 * How each shop is being run.
 *
 * The platform sets a standard for each figure and reports the figure
 * beside it, so a shop is said to have met a standard only where the
 * platform's own line says it did. The figure is shown with the standard
 * it is measured against, so a reader can see what it was measured
 * against rather than being told only that it fell short.
 *
 * A shop with no reading is shown apart from one that fell short. They
 * are not the same thing: the first has not been looked at, the second
 * was looked at and did not come out well.
 */

(function () {
  let current = null;
  // The detail held against each figure, and how many there are.
  let detailGroups = new Map();
  let detailCounts = new Map();
  // 每家店的事件总条数（= 该店各指标明细之和）—— 用来在末列给出「事件 N 条 →」的钻取入口。
  let shopEventCounts = new Map();

  /**
   * The name a measure is known by on the page.
   */
  function metricLabel(metricKey) {
    const measures = (current && current.measures) || [];
    const found = measures.find(measure => measure.key === metricKey);
    if (found) return found.label;
    // ★ 没有度量归属的事件（扣分、处罚、有问题的商品）归到「违规」这一组。
    if (!metricKey) return '违规与处罚';
    return metricKey;
  }

  const STATUS_TEXT = {
    good: { label: '良好', className: 'health-pill good' },
    watch: { label: '需关注', className: 'health-pill watch' },
    poor: { label: '需改进', className: 'health-pill poor' },
    unknown: { label: '数据不足', className: 'health-pill unknown' },
    unconnected: { label: '未连接', className: 'health-pill unconnected' },
  };

  /**
   * 没有读数，是因为哪一件事没成。
   *
   * ★ 这三件事要分开 ——
   *   没授权     —— 这家店没接 ERP。要去授权。
   *   授权过期   —— 接过，但授权到期了。要重新授权。
   *   授权正常   —— 授权是好的，只是数还没取回来。要看同步。
   *
   * ★ 以前这里一律写「缺少 ERP 连接」——
   *   于是五家明明早就授权好的店，被说成「没连接」。
   *   数字和现实对不上，读者就只能怀疑自己的眼睛。
   */
  const NO_READING_REASON = {
    NOT_AUTHORIZED: {
      label: '未连接 ERP',
      note: '这家店还没有授权 ERP 应用',
      action: '去「平台接入」完成 ERP 授权',
    },
    AUTHORIZATION_LAPSED: {
      label: '授权已过期',
      note: 'ERP 授权已过期，需要重新授权',
      action: '去「平台接入」重新授权 ERP',
    },
    NOT_SYNCED_YET: {
      label: '已授权，待同步',
      note: 'ERP 授权是好的，健康读数还没有取回来',
      action: '检查同步是否跑过这家店',
    },
    UNKNOWN: {
      label: '状态未知',
      note: '这家店有没有授权 ERP，目前看不出来',
      action: '去「平台接入」确认 ERP 授权',
    },
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#039;');
  }

  function isMissing(value) {
    return value === null || value === undefined || value === '';
  }

  /**
   * A figure, the standard it is measured against, and whether it met it.
   */
  /**
   * A figure, written the way its kind is written.
   */
  function formatValue(value, kind) {
    if (isMissing(value)) return '—';
    if (kind === 'percent') return `${(Number(value) * 100).toFixed(2)}%`;
    if (kind === 'days') return `${Number(value).toFixed(2)} 天`;
    return Number(value).toFixed(2);
  }

  /**
   * A thin bar that puts the figure against its standard.
   *
   * ★ 数字下面加一条迷你进度条，读者不用自己算「离达标线还有多远」。
   *   填充长度按 value / target 得出，封顶 100% —— 超标时不再变长，
   *   而是把整条染成对应状态色。没有达标线的指标不画条。
   *   「越小越好」的指标（comparator 是 < / <=）越接近上限越危险，
   *   所以它的填充比例也用 value/target：填得越满越接近红线。
   */
  function progressBar(measure) {
    if (isMissing(measure.value) || isMissing(measure.target)) return '';
    const value = Number(measure.value);
    const line = Number(measure.target);
    if (!Number.isFinite(value) || !Number.isFinite(line) || line === 0) return '';
    const pct = Math.max(0, Math.min(100, Math.round(value / line * 100)));
    const tone = measure.status === 'met' ? 'met'
      : measure.status === 'breached' ? 'breached' : 'unknown';
    return `<span class="health-progress ${tone}"><i style="width:${pct}%"></i></span>`;
  }

  function formatMeasure(measure) {
    if (isMissing(measure.value)) return '<span class="health-empty">—</span>';
    const shown = formatValue(measure.value, measure.kind);
    // The standard is written the same way as the figure, so the two can be
    // read against each other: a standard of five per cent is not shown as
    // a fifth of a per cent.
    const target = isMissing(measure.target)
      ? ''
      : ` <span class="health-target">${escapeHtml(measure.comparator || '')} ${escapeHtml(formatValue(measure.target, measure.kind))}</span>`;
    const mark = measure.status === 'met'
      ? '<span class="health-mark met" title="达标">✓</span>'
      : measure.status === 'breached'
        ? '<span class="health-mark breached" title="未达标">!</span>'
        : '';
    return `<span class="health-value">${escapeHtml(shown)}</span>${target}${mark}${progressBar(measure)}`;
  }

  function statusPill(status) {
    const spec = STATUS_TEXT[status] || STATUS_TEXT.unknown;
    // ★ 圆点把状态从「读字」变成「看色」，扫视时更快。
    const dot = `<span class="health-pill-dot"></span>`;
    return `<span class="${spec.className}">${dot}${escapeHtml(spec.label)}</span>`;
  }

  function renderSummary(data) {
    const host = document.querySelector('#healthSummary');
    if (!host) return;
    const rows = data.rows || [];
    const missing = data.missing || [];
    const count = status => rows.filter(row => row.status === status).length;
    // ★ 「已授权但还没数」不算「没连接」——
    //   它是同步的事，不是授权的事。两个数摆在一起，读者才知道该查哪一头。
    const authorized = missing.filter(row => row.reason === 'NOT_SYNCED_YET').length;
    const lapsed = missing.filter(row => row.reason === 'AUTHORIZATION_LAPSED').length;
    const notAuthorized = missing.filter(row => row.reason === 'NOT_AUTHORIZED').length;
    // ★ 主状态四张一行，连接状态三张做成独立胶囊条 ——
    //   以前七张挤进五列网格，第六七张孤零零挂在第二行，布局是失衡的。
    //   两组各有各的语义：上面是「店做得怎么样」，下面是「店连没连上」。
    const total = rows.length || 1;
    const mainCards = [
      { label: '店铺总数', value: rows.length, hint: '当前筛选下的店铺', tone: '' },
      { label: '良好', value: count('good'), hint: '全部指标达标', tone: 'good' },
      { label: '需关注', value: count('watch'), hint: '有指标未达标', tone: 'watch' },
      { label: '需改进', value: count('poor'), hint: '店铺评分未达标', tone: 'poor' },
    ];
    const linkCards = [
      { label: '已授权待同步', value: authorized, tone: 'info' },
      { label: '授权已过期', value: lapsed, tone: 'watch' },
      { label: '未连接 ERP', value: notAuthorized, tone: 'muted' },
    ];
    const main = mainCards.map(card => {
      // ★ 占比条让读者一眼看出分布，不用自己拿数字去除以总数。
      const bar = card.tone
        ? `<span class="health-kpi-bar"><i class="${card.tone}" style="width:${Math.round(card.value / total * 100)}%"></i></span>`
        : '';
      return `
      <div class="kpi-card health-kpi ${card.tone}">
        <span class="kpi-label">${escapeHtml(card.label)}</span>
        <strong class="kpi-value">${escapeHtml(String(card.value))}</strong>
        <span class="kpi-hint">${escapeHtml(card.hint)}</span>
        ${bar}
      </div>`;
    }).join('');
    const links = linkCards.map(card => `
      <span class="health-kpi-link ${card.tone}">
        <span class="health-pill-dot"></span>${escapeHtml(card.label)} <b>${escapeHtml(String(card.value))}</b>
      </span>`).join('');
    host.innerHTML = `<div class="health-kpi-main">${main}</div><div class="health-kpi-links">${links}</div>`;
    host.classList.remove('hidden');
  }

  /**
   * 一组数是从哪来的。
   *
   * ★ 这一页摆着两种来源的数 ——
   *   那八个度量是 ERP 接口同步来的，
   *   商品流量明细是卖家中心导出来的，
   *   两者在同一个抽屉里并排出现。
   *   读者看到「转化率」会以为是实时的，
   *   而导出来的数只到导入那天为止。
   */
  function sourceTag(kind, labels) {
    if (!kind) return '';
    const label = (labels && labels[kind]) || {
      api: 'API 同步',
      import: '导出导入',
      mixed: '部分导出',
      none: '没有数据',
    }[kind] || kind;
    const hint = (labels && labels[`${kind}_hint`]) || {
      api: '由应用同步取得，会自己更新',
      import: '由卖家中心导出后导入，只到导入那天为止',
      mixed: '一部分来自导出，一部分来自同步',
      none: '这一项现在没有数',
    }[kind] || '';
    return `<span class="metric-source ${escapeHtml(kind)}" title="${escapeHtml(hint)}">${escapeHtml(label)}</span>`;
  }

  function renderHead(measures, sources) {
    const heads = measures.map(measure => `<th scope="col">${escapeHtml(measure.label)}</th>`).join('');
    // ★ 每个度量都要说清是同步来的还是导进来的 ——
    //   它们全都来自 ERP 接口，而商品流量明细不是，
    //   两者在同一个抽屉里，读者分不清就容易当成一样。
    const measureTag = sources && sources.measures
      ? `<span class="health-source-tag">${sourceTag(sources.measures.fetch)}</span>`
      : '';
    return `<tr>
      <th scope="col" class="health-country">国家</th>
      <th scope="col">店铺</th>
      <th scope="col">状态</th>
      ${heads}
      <th scope="col">违规</th>
      <th scope="col">数据日期</th>
      <th scope="col">数从哪来${measureTag}</th>
      <th scope="col">全部指标</th>
    </tr>`;
  }

  /**
   * 这一格为什么是空的。
   *
   * ★ 平台在 metric_list 里把这项指标列出来了、但 current_period 是 null ——
   *   那是「平台没给读数」，不是我们没同步，也不是 0。
   *   两件事在页面上长得一模一样（都是一个破折号），
   *   读者只能猜 —— 所以把原因写在悬停里。
   */
  function missingReason(row, measure) {
    if (!row.eventDate) return '这家店还没有健康读数（原因写在状态列）';
    return `平台这次没有返回「${measure.label}」这项读数`;
  }

  function renderRow(row, measures, detailCounts, sources) {
    const cells = measures.map(measure => {
      const found = (row.measures || []).find(item => item.key === measure.key);
      const shown = found ? formatMeasure(found) : '<span class="health-empty">—</span>';
      const count = (detailCounts && detailCounts.get(`${row.shopId}|${measure.key}`)) || 0;
      // A figure with detail behind it says so, and opens it when asked.
      if (!count) {
        // ★ 空着的格子要说清为什么空 ——
        //   平台没给读数，和这家店还没读到读数，是两回事。
        const reason = (found && isMissing(found.value)) || !found ? missingReason(row, measure) : '';
        return reason ? `<td title="${escapeHtml(reason)}">${shown}</td>` : `<td>${shown}</td>`;
      }
      return `<td class="health-cell-detail" data-shop="${escapeHtml(String(row.shopId))}"
        data-metric="${escapeHtml(measure.key)}" title="点击查看 ${count} 条明细">`
        + `${shown}<span class="health-detail-mark">${escapeHtml(String(count))}</span></td>`;
    }).join('');
    // A shop that has not been read yet is shown in the table with its
    // number, so the table is a list of the shops rather than a list of
    // the shops that happened to have figures.
    // ★ 为什么没有读数，要按各自的实情说 ——
    //   没授权、授权过期、授权正常只是没同步，是三件事。
    const reason = NO_READING_REASON[row.reason] || NO_READING_REASON.UNKNOWN;
    const note = row.status === 'unconnected'
      ? `<span class="health-breach-count">${escapeHtml(reason.label)}</span>`
      : row.breachCount
        ? `<span class="health-breach-count">${escapeHtml(String(row.breachCount))} 项未达标</span>`
        : '';
    // ★ 首列是国家 —— 这一页横着拖很长，
    //   一开始就知道这家店在哪个市场，比先横向拖到最左边看店名省事。
    const country = countryOf(row);
    // ★ 违规与处罚：平台自己报「本季度扣了几分、处罚几条」。
    //   ★ 不用 get_shop_performance 里那几个违规计数 ——
    //     那几个（严重/其他商品违规、违禁商品、假货侵权、垃圾商品）
    //     实测对所有店、所有日期都返回 null，求和永远是「—」。
    //   ★ 「平台没说过」和「平台说一条都没有」是两件事：
    //     前者显示「—」并说清原因，后者显示 0。
    const violationCell = renderViolationCell(row, detailCounts);
    // ★ 店铺名列：首字头像让人一眼认出店，国家与 ID 挪到名字下方，
    //   横向拖动时店铺这一格自己就是一张小名片。
    const displayName = row.displayName || `Shop ${row.shopId}`;
    const initial = escapeHtml(String(displayName).trim().charAt(0).toUpperCase() || '#');
    // ★ 绩效与违规事件已并入本页的「绩效与违规事件」页签 ——
    //   这家店有事件时，末列给一个入口：切过去并只看这家店（顶部店铺筛选一起带过去）。
    const eventCount = shopEventCounts.get(String(row.shopId)) || 0;
    const eventsBtn = eventCount
      ? `<button type="button" class="health-events-btn" data-health-events-shop="${escapeHtml(String(row.shopId))}" title="弹窗查看这家店的绩效与违规事件">事件 ${eventCount} 条 →</button>`
      : '';
    return `<tr class="health-row ${escapeHtml(row.status)}">
      <td class="health-country">${escapeHtml(country)}</td>
      <th scope="row">
        <span class="health-shop-cell">
          <span class="health-shop-avatar">${initial}</span>
          <span class="health-shop-meta">
            <span class="health-shop-name">${escapeHtml(displayName)}</span>
            <span class="health-shop-id">${escapeHtml(country)} · ${escapeHtml(String(row.shopId))}</span>
          </span>
        </span>
      </th>
      <td>${statusPill(row.status)}${note}</td>
      ${cells}
      ${violationCell}
      <td class="health-date">${row.eventDate ? escapeHtml(String(row.eventDate).slice(0, 10)) : '<span class="health-empty">—</span>'}</td>
      <td class="health-source-cell">${sourceTag(sources && sources.measures ? sources.measures.fetch : null)}</td>
      <td class="health-all-cell"><button type="button" class="health-all-btn"
        data-all-shop="${escapeHtml(String(row.shopId))}">查看 ${escapeHtml(String((row.allMetrics || []).length))} 项指标</button>${eventsBtn}</td>
    </tr>`;
  }

  /**
   * 一个店铺所在的国家 —— 用前端那份国家表（代码是权威）。
   */
  function countryOf(row) {
    const code = row && row.countryCode;
    const name = row && row.countryName;
    if (window.CountryNames && typeof window.CountryNames.countryLabel === 'function') {
      return window.CountryNames.countryLabel(code, name);
    }
    return String(name || code || '');
  }

  /**
   * 「违规」那一格。
   *
   * ★ 数据来自平台最近一次说的「这家店本季度扣了几条分、处罚几条」
   *   （存在接口响应快照里）。
   * ★ 三种情况要分得清：
   *   - 平台说过「N 条」 → 显示 N（平台说 0 条就是 0 条，不是没数据）
   *   - 平台还没报过   → 「—」+ 说明为什么空
   *   - 有明细          → 角标标出条数，点开看每一笔
   */
  function renderViolationCell(row, detailCounts) {
    const violation = row.violation || null;
    const parts = [];
    if (violation && !isMissing(violation.penaltyPointCount)) {
      parts.push(`扣分 ${Number(violation.penaltyPointCount)} 条`);
    }
    if (violation && !isMissing(violation.punishmentCount)) {
      parts.push(`处罚 ${Number(violation.punishmentCount)} 条`);
    }
    if (!parts.length) {
      return '<td title="平台还没有报过这家店的扣分或处罚数据 —— 这项数据还没同步"><span class="health-empty">—</span></td>';
    }
    const shown = escapeHtml(parts.join(' · '));
    const count = (detailCounts && detailCounts.get(`${row.shopId}|`)) || 0;
    if (!count) return `<td>${shown}</td>`;
    return `<td class="health-cell-detail" data-shop="${escapeHtml(String(row.shopId))}"
      data-metric="" title="点击查看 ${count} 条明细">`
      + `${shown}<span class="health-detail-mark">${escapeHtml(String(count))}</span></td>`;
  }

  function renderMissing(missing) {
    if (!missing.length) return '';
    // ★ 每家店按自己的实情写 ——
    //   「没授权」和「授权好了只是没同步」不是一回事，
    //   混成一句「缺少 ERP 连接」，读者就不知道该做什么。
    const items = missing.map(row => {
      const reason = NO_READING_REASON[row.reason] || NO_READING_REASON.UNKNOWN;
      return `
      <li>
        <span class="health-shop-name">${escapeHtml(row.displayName || `Shop ${row.shopId}`)}</span>
        <span class="health-shop-id">${escapeHtml(String(row.shopId))}</span>
        <span class="health-missing-note">${escapeHtml(reason.note)}</span>
        <span class="health-missing-action">${escapeHtml(reason.action)}</span>
      </li>`;
    }).join('');
    return `
      <section class="health-missing">
        <h3>还没有读数的店铺（${missing.length}）</h3>
        <p>这些店铺还没有健康读数。这与「读了但不达标」不同 —— 它们是还没被读到，而没被读到各有各的原因，下边逐家写着。</p>
        <ul>${items}</ul>
      </section>`;
  }

  /**
   * What is behind the figures.
   *
   * A rate says a shop's cancellations are a fraction of its orders; the
   * detail names the orders and the reason each was counted. A reader
   * looking at a shop that is not doing well needs the second, and so does
   * a diagnosis — it cannot be built on the first alone.
   */
  /**
   * The detail behind each measure, kept where it belongs.
   *
   * A reader looking at the table wants to know which figure is wrong and
   * then which orders it was wrong about. Listing every order for every
   * shop below the table answers the second question before it is asked,
   * and buries the first.
   *
   * So the detail is held against the figure it belongs to and shown only
   * when that figure is clicked.
   */
  function groupEvents(events, measures) {
    const grouped = new Map();
    if (!events || !events.length) return grouped;
    for (const event of events) {
      const key = `${event.shopId}|${event.metricKey || ''}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(event);
    }
    return grouped;
  }

  /**
   * The detail for one figure, as a table.
   */
  function renderDetailRows(list, measures) {
    const kindLabels = {
      penalty_point: '绩效罚分',
      punishment: '店铺处罚',
      listing_issue: '有问题的商品',
      late_order: '迟发订单',
      metric_source: '指标明细',
    };
    const head = `<tr>
      <th scope="col">类型</th>
      <th scope="col">订单号</th>
      <th scope="col">原因码</th>
      <th scope="col">详情</th>
    </tr>`;
    const rows = list.map(event => {
      const kind = kindLabels[event.kind] || event.kind;
      const reason = event.reasonCode ? `原因码 ${event.reasonCode}` : '—';
      const order = event.orderSn || '—';
      const parts = [event.title, event.detail].filter(Boolean).join(' · ');
      // The measure is already named above the table; saying it again in
      // every row says nothing.
      const detail = parts || (event.metricKey ? '—' : '—');
      return `<tr>
        <td>${escapeHtml(kind)}</td>
        <td class="health-detail-order">${escapeHtml(String(order))}</td>
        <td>${escapeHtml(String(reason))}</td>
        <td>${escapeHtml(detail)}</td>
      </tr>`;
    }).join('');
    return `<table class="health-detail-table"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  }

  function render(data, opts) {
    current = data;
    const head = document.querySelector('#healthHead');
    const body = document.querySelector('#healthBody');
    if (!head || !body) return;
    // 大盘看板已接管状态卡与口径浮标；明细视图只渲染表格本体。
    const tableOnly = Boolean(opts && opts.tableOnly);

    const measures = data.measures || [];
    const rows = data.rows || [];
    const missing = data.missing || [];

    if (!tableOnly) renderSummary(data);
    head.innerHTML = renderHead(measures, data.sources || null);

    // The detail is held against the figure it belongs to, and shown only
    // when that figure is clicked.
    detailGroups = groupEvents(data.events || [], measures);
    detailCounts = new Map([...detailGroups].map(([key, list]) => [key, list.length]));
    shopEventCounts = new Map();
    for (const [key, count] of detailCounts) {
      const shopId = key.split('|')[0];
      shopEventCounts.set(shopId, (shopEventCounts.get(shopId) || 0) + count);
    }

    if (!rows.length) {
      body.innerHTML = `<tr><td colspan="${measures.length + 7}" class="empty">
        当前筛选下没有店铺。先在「平台接入」页的「按店铺授权」那一块里为店铺连接 ERP，健康读数会自动开始收集。
      </td></tr>`;
    } else {
      body.innerHTML = rows.map(row => renderRow(row, measures, detailCounts, data.sources || null)).join('');
    }

    const notice = document.querySelector('#healthNotice');
    if (notice && !tableOnly) {
      const parts = [];
      if (missing.length) parts.push(renderMissing(missing));
      // ★ 这一页有两种来源的数 ——
      //   度量是 ERP 接口同步来的，商品流量明细是导出来的，
      //   而商品明细在漏斗页跟度量并排出现。
      //   不说清楚，读者看到「转化率」会以为是实时的。
      const sources = data.sources || null;
      if (sources) {
        const measures = sources.measures || {};
        const product = sources.productTraffic || {};
        const bits = [];
        if (measures.fetch) {
          bits.push(`这页的指标是<strong>${escapeHtml(sourceLabel(measures.fetch))}</strong>`
            + (measures.lastDataDate ? `，数据到 ${escapeHtml(measures.lastDataDate)} 为止` : ''));
        }
        if (product.fetch) {
          bits.push(`商品流量明细是<strong>${escapeHtml(sourceLabel(product.fetch))}</strong>`
            + (product.lastDataDate ? `，数据到 ${escapeHtml(product.lastDataDate)} 为止` : ''));
        }
        if (bits.length) {
          parts.push(`<div class="health-source-note">${bits.join('；')}。`
            + `导进来的数不会自己更新 —— 拿它跟同步来的数字比大小，比的是两个长度不一样的窗口。</div>`);
        }
      }
      const detailLabels = {
        metric_source: '指标来源明细',
        penalty_point: '绩效罚分',
        punishment: '店铺处罚',
        listing_issue: '问题商品刊登',
        late_order: '逾期订单',
      };
      const detailSummary = data.detailSummary || [];
      if (detailSummary.length) {
        const shown = detailSummary.map(item => `${escapeHtml(detailLabels[item.kind] || item.kind)} ${Number(item.count) || 0} 条`).join(' · ');
        parts.push(`<div class="health-detail-summary">已呈现的来源明细：${shown}。0 条表示平台这次没有返回这类明细，不等于问题不存在。</div>`);
      }
      if (parts.length) {
        notice.classList.remove('hidden');
        notice.innerHTML = parts.join('');
      } else {
        notice.classList.add('hidden');
        notice.innerHTML = '';
      }
    }
  }

  function sourceLabel(kind) {
    return {
      api: 'API 同步',
      import: '导出导入',
      mixed: '部分导出',
      none: '没有数据',
    }[kind] || kind;
  }

  /**
   * 平台同一批返回的全部指标。
   *
   * 核心表格只放八项常用指标；其余指标同样有本期、上期和平台达标线，
   * 只是以前被丢在 raw_json 里。这里按平台原本的口径全部展开。
   */
  function formatMetricValue(value, kind) {
    if (isMissing(value)) return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    if (kind === 'percent') return `${(number * 100).toFixed(2)}%`;
    if (kind === 'hours') return `${number.toFixed(2)} 小时`;
    if (kind === 'days') return `${number.toFixed(2)} 天`;
    if (kind === 'seconds') return `${number.toFixed(2)} 秒`;
    if (kind === 'count') return String(Math.round(number));
    return String(number);
  }

  const METRIC_STATUS = {
    met: { label: '达标', className: 'met' },
    breached: { label: '未达标', className: 'breached' },
    unknown: { label: '平台未给达标线', className: 'unknown' },
  };

  function renderAllMetricsTable(shopId) {
    const row = (current && current.rows || []).find(item => String(item.shopId) === String(shopId));
    if (!row) return '<div class="health-empty">这家店还没有读数。</div>';
    const metrics = row.allMetrics || [];
    if (!metrics.length) return '<div class="health-empty">平台这次没有返回指标列表。</div>';
    const body = metrics.map(metric => {
      const target = metric.target
        ? `${metric.target.comparator || ''} ${formatMetricValue(metric.target.value, metric.kind)}`
        : '—';
      const status = METRIC_STATUS[metric.status] || METRIC_STATUS.unknown;
      const count = ((detailGroups.get(`${shopId}|${metric.key}`)
        || detailGroups.get(`${shopId}|${metric.metricName}`) || []).length);
      const detail = count
        ? `<button type="button" class="health-metric-detail-btn" data-shop="${escapeHtml(String(shopId))}"
             data-metric="${escapeHtml(String(metric.key))}">${count} 条明细</button>`
        : '<span class="health-empty">—</span>';
      return `<tr>
        <td>${escapeHtml(metric.label)}${metric.primary ? ' <span class="health-primary-tag">核心</span>' : ''}</td>
        <td>${escapeHtml(formatMetricValue(metric.current, metric.kind))}</td>
        <td>${escapeHtml(formatMetricValue(metric.previous, metric.kind))}</td>
        <td>${escapeHtml(target)}</td>
        <td><span class="health-metric-status ${status.className}">${escapeHtml(status.label)}</span></td>
        <td>${escapeHtml(metric.metricId === null ? '—' : String(metric.metricId))}</td>
        <td>${escapeHtml(metric.exemptionEndDate || '—')}</td>
        <td>${detail}</td>
      </tr>`;
    }).join('');
    return `<table class="health-detail-table health-all-table"><thead><tr>
      <th scope="col">指标</th><th scope="col">本期</th><th scope="col">上期</th>
      <th scope="col">平台达标线</th><th scope="col">状态</th><th scope="col">指标 ID</th>
      <th scope="col">豁免到期</th><th scope="col">来源明细</th>
    </tr></thead><tbody>${body}</tbody></table>`;
  }

  function toggleAllMetrics(button) {
    const shopId = button.dataset.allShop;
    const body = document.querySelector('#healthBody');
    if (!body || !shopId) return;
    const key = `all|${shopId}`;
    const existing = body.querySelector(`tr[data-detail-key="${CSS.escape(key)}"]`);
    if (existing) {
      existing.remove();
      button.classList.remove('open');
      return;
    }
    const row = button.closest('tr');
    if (!row) return;
    const detailRow = document.createElement('tr');
    detailRow.className = 'health-detail-row';
    detailRow.dataset.detailKey = key;
    const columns = document.querySelectorAll('#healthHead th').length || 1;
    const shop = (current && current.rows || []).find(item => String(item.shopId) === String(shopId));
    detailRow.innerHTML = `<td colspan="${columns}"><div class="health-detail-box">
      <div class="health-detail-head">${escapeHtml(shop ? shop.displayName : `Shop ${shopId}`)} · 平台返回的全部指标</div>
      ${renderAllMetricsTable(shopId)}
      </div></td>`;
    row.after(detailRow);
    button.classList.add('open');
  }

  /**
   * Open the detail behind a figure, or close it again.
   */
  function toggleDetail(cell) {
    const shopId = cell.dataset.shop;
    const metricKey = cell.dataset.metric;
    const key = `${shopId}|${metricKey}`;
    const list = detailGroups.get(key);
    if (!list || !list.length) return;
    const body = document.querySelector('#healthBody');
    if (!body) return;
    const row = cell.closest('tr');
    if (!row) return;
    const existing = body.querySelector(`tr[data-detail-key="${CSS.escape(key)}"]`);
    if (existing) {
      existing.remove();
      cell.classList.remove('open');
      return;
    }
    const detailRow = document.createElement('tr');
    detailRow.className = 'health-detail-row';
    detailRow.dataset.detailKey = key;
    const columns = document.querySelectorAll('#healthHead th').length || 1;
    detailRow.innerHTML = `<td colspan="${columns}">`
      + `<div class="health-detail-box">`
      + `<div class="health-detail-head">${escapeHtml(metricLabel(metricKey))} 的明细（${list.length} 条）</div>`
      + renderDetailRows(list, current ? current.measures : [])
      + `</div></td>`;
    row.after(detailRow);
    cell.classList.add('open');
  }

  /**
   * 导出用的违规那格 —— 与页面上的说法一致。
   */
  function violationExportCell(row) {
    const violation = row.violation || null;
    const parts = [];
    if (violation && !isMissing(violation.penaltyPointCount)) {
      parts.push(`扣分 ${Number(violation.penaltyPointCount)} 条`);
    }
    if (violation && !isMissing(violation.punishmentCount)) {
      parts.push(`处罚 ${Number(violation.punishmentCount)} 条`);
    }
    return parts.join(' · ');
  }

  function exportCsv() {
    if (!current) return;
    const measures = current.measures || [];
    const head = ['国家', '店铺', '店铺ID', '状态', ...measures.map(measure => measure.label), '违规数', '数据日期'];
    const lines = [head.join(',')];
    for (const row of current.rows || []) {
      const cells = [
        countryOf(row),
        row.displayName || '',
        String(row.shopId),
        (STATUS_TEXT[row.status] || STATUS_TEXT.unknown).label,
        ...measures.map(measure => {
          const found = (row.measures || []).find(item => item.key === measure.key);
          if (!found || isMissing(found.value)) return '';
          return found.kind === 'percent' ? (Number(found.value) * 100).toFixed(2) : String(found.value);
        }),
        violationExportCell(row),
        String(row.eventDate || '').slice(0, 10),
      ];
      lines.push(cells.map(cell => `"${String(cell).replaceAll('"', '""')}"`).join(','));
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `店铺健康-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  document.addEventListener('click', event => {
    const all = event.target.closest('.health-all-btn');
    if (all) { toggleAllMetrics(all); return; }
    const metricDetail = event.target.closest('.health-metric-detail-btn');
    if (metricDetail) { toggleDetail(metricDetail); return; }
    const cell = event.target.closest('.health-cell-detail');
    if (cell) toggleDetail(cell);
  });

  window.ShopeeShopHealth = { render, exportCsv };
})();
