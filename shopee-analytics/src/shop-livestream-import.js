'use strict';

/**
 * 把卖家中心导出的直播报表读进来。
 *
 * ★ 为什么要有这条通道 ——
 *   开放接口里只有「按 session_id 查单场」的直播接口，
 *   平台没有「列出这家店播过哪几场」的端点；
 *   店铺级的直播日报（一天几场、几小时、多少人看、多少单）
 *   只有 Brand Portal 的 get_shop_livestream_performance 能给，
 *   而 Brand Portal 只对官方店 / Mall 且开通品牌主体（principal）的卖家开放。
 *   普通店拿不到，只能从卖家中心后台导出直播报表，再从这里导进来。
 *
 * ★ 报表长什么样不由我们定 ——
 *   卖家中心的直播报表列名会变（中文 / 英文 / 印尼文都有），
 *   所以这里按「同义词表」认列，不写死列的位置：
 *   日期（或开播时间）、场次、时长、观看次数 / 观看人数、订单、销售额。
 *   认出来的列会在预览里列出来，让读者核对。
 *
 * ★ 导入是**覆盖**那几天的 ——
 *   盖掉的是上一次导进来的数（或 Brand Portal 同步的数），
 *   所以导入前要把「哪几天会变、哪几天是新的」摆出来，让他确认。
 *   报表里没给的字段不拿 0 去盖原来的数。
 */

const FIELD_SYNONYMS = Object.freeze({
  date: ['日期', '数据日期', '统计日期', '报表日期', '时间', 'date', 'eventdate', 'statdate', 'reportdate', 'tanggal', 'tarikh'],
  startTime: ['开播时间', '开始时间', '直播开始时间', '开播日期', 'starttime', 'startdate', 'livestarttime', 'waktumulai', 'waktumulailive'],
  sessions: ['直播场次', '场次', '直播场数', '直播次数', '开播场次', 'livesessions', 'sessioncount', 'totalsessions', 'livecount', 'lives', 'sesi', 'jumlahsesi', 'bilangansesi'],
  durationHours: ['直播时长(小时)', '直播时长小时', '开播时长(小时)', '直播总时长(小时)', 'livehours', 'livedurationhours', 'durationhours', 'durasi(jam)', 'jam'],
  durationMinutes: ['直播时长(分钟)', '直播时长分钟', '开播时长(分钟)', '直播总时长(分钟)', 'livedurationminutes', 'durationminutes', 'durasi(menit)', 'menit'],
  durationSeconds: ['直播时长(秒)', '直播时长秒', '开播时长(秒)', 'livedurationseconds', 'durationseconds', 'durasi(detik)', 'detik'],
  duration: ['直播时长', '开播时长', '直播总时长', '单场时长', 'liveduration', 'duration', 'durasi', 'durasilive'],
  views: ['观看次数', '观看量', '直播观看', '直播观看次数', '播放次数', '总观看次数', 'liveviews', 'totalviews', 'views', 'viewcount', 'tayangan', 'ditonton', 'jumlahditonton'],
  viewers: ['观看人数', '观众数', '观众人数', '观看人数(去重)', '独立观众', '直播观看人数', 'liveviewers', 'totalviewers', 'uniqueviewers', 'viewers', 'viewercount', 'penonton', 'penontonunik', 'jumlahpenonton'],
  orders: ['订单数', '订单量', '订单', '直播订单', '直播订单数', '成交订单', '成交订单数', 'confirmedorders', 'liveorders', 'orders', 'ordercount', 'totalorders', 'pesanan', 'jumlahpesanan'],
  sales: ['销售额', '成交额', '直播销售额', '直播成交额', '直播gmv', '确认销售额', '订单金额', '订单销售额', 'confirmedsales', 'livesales', 'livegmv', 'gmv', 'sales', 'revenue', 'orderamount', 'salesamount', 'penjualan', 'omzet', 'totalpenjualan'],
});

const METRIC_FIELDS = Object.freeze([
  'sessions', 'durationHours', 'durationMinutes', 'durationSeconds', 'duration',
  'views', 'viewers', 'orders', 'sales',
]);

const FIELD_LABELS = Object.freeze({
  date: '日期',
  startTime: '开播时间',
  sessions: '直播场次',
  durationHours: '直播时长（小时）',
  durationMinutes: '直播时长（分钟）',
  durationSeconds: '直播时长（秒）',
  duration: '直播时长',
  views: '观看次数',
  viewers: '观看人数',
  orders: '订单数',
  sales: '销售额',
});

function normalizeHeader(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_\-]+/g, '')
    .replace(/[：:()]/g, '');
}

const NORMALIZED_SYNONYMS = Object.freeze(
  Object.fromEntries(Object.entries(FIELD_SYNONYMS).map(([field, list]) => [
    field,
    list.map(normalizeHeader),
  ])),
);

/** 一个表头格子说的是哪一列；认不出答 null。 */
function matchField(header) {
  const norm = normalizeHeader(header);
  if (!norm) return null;
  for (const [field, list] of Object.entries(NORMALIZED_SYNONYMS)) {
    if (list.includes(norm)) return field;
  }
  // 包含匹配：最长的同义词优先 ——
  // 「直播观看人数」里既有「观看人数」也有「直播观看」，
  // 那一个是**观看人数**，不是观看次数。
  let best = null;
  for (const [field, list] of Object.entries(NORMALIZED_SYNONYMS)) {
    for (const syn of list) {
      const minLength = /[\u4e00-\u9fff]/.test(syn) ? 2 : 3;
      if (syn.length < minLength) continue;
      if (norm.includes(syn) && (!best || syn.length > best.length)) best = { field, length: syn.length };
    }
  }
  return best ? best.field : null;
}

/** 这一行列出了哪些列（第一个认出的表头为止）。 */
function mapHeaderRow(row) {
  const columns = {};
  if (!Array.isArray(row)) return { columns, hasDate: false, metrics: [] };
  row.forEach((cell, index) => {
    if (cell === null || cell === undefined || String(cell).trim() === '') return;
    const field = matchField(cell);
    if (field && columns[field] === undefined) {
      columns[field] = { index, header: String(cell).trim() };
    }
  });
  const hasDate = Boolean(columns.date || columns.startTime);
  const metrics = METRIC_FIELDS.filter(field => columns[field]);
  return { columns, hasDate, metrics };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function isoDate(year, month, day) {
  if (!(year >= 2000 && year <= 2100)) return null;
  if (!(month >= 1 && month <= 12)) return null;
  if (!(day >= 1 && day <= 31)) return null;
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 一个日期格子说的是哪天（Excel 序列号 / 2026-12-14 / 14/12/2026 都认）。 */
function parseDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return isoDate(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel 序列号（1900 日期系统）：1899-12-30 是第 0 天。
    if (value >= 20000 && value <= 80000) {
      const days = Math.floor(value);
      const date = new Date(Date.UTC(1899, 11, 30) + days * 86400000);
      return isoDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    }
    if (value >= 20000000 && value <= 30000000) {
      // 20261214 这种写法
      const text = String(Math.floor(value));
      return parseDate(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`);
    }
    return null;
  }
  const text = String(value).trim();
  if (!text) return null;
  let match = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  if (/^\d{8}$/.test(text)) return parseDate(`${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`);
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    // 第一段大于 12 一定是「日」；第二段大于 12 一定是「月」；
    // 都认不出时按卖家中心报表的习惯（日/月/年）。
    let day = first;
    let month = second;
    if (first <= 12 && second > 12) { day = second; month = first; }
    return isoDate(Number(match[3]), month, day);
  }
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return isoDate(parsed.getUTCFullYear(), parsed.getUTCMonth() + 1, parsed.getUTCDate());
  }
  return null;
}

/**
 * 一个数字格子说的是多少。
 *
 * ★ 印尼的报表用点当千分位、逗号当小数点（1.234.567,89），
 *   英文的反过来（1,234,567.89）；这里两种都认。
 *   「1,234」「1.234」这种三位一组的写法按千分位读。
 */
function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let text = String(value).trim();
  if (!text || text === '-' || text === '—' || text === '–') return null;
  const negative = /^\(.*\)$/.test(text);
  text = text.replace(/[()]/g, '').replace(/[^\d.,-]/g, '');
  if (!text || text === '-' || text === '.') return null;
  const hasDot = text.includes('.');
  const hasComma = text.includes(',');
  if (hasDot && hasComma) {
    if (text.lastIndexOf(',') > text.lastIndexOf('.')) {
      text = text.replace(/\./g, '').replace(/,/g, '.');
    } else {
      text = text.replace(/,/g, '');
    }
  } else if (hasComma) {
    text = /^-?\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(/,/g, '.');
  } else if (hasDot) {
    if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) text = text.replace(/\./g, '');
  }
  const number = Number(text);
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
}

/** 表头里写的时长单位；没写答 null，留给数据判断。 */
function durationUnitFromHeader(header) {
  const norm = normalizeHeader(header);
  if (/(小时|hour|jam)/.test(norm)) return 'hours';
  if (/(分钟|min|menit)/.test(norm)) return 'minutes';
  if (/(秒|sec|detik)/.test(norm)) return 'seconds';
  return null;
}

function toHeaderList(columns) {
  return Object.entries(columns).map(([field, info]) => ({
    field,
    label: FIELD_LABELS[field] || field,
    header: info.header,
  }));
}

function round(value, digits = 6) {
  if (value === null || value === undefined) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * 从一份工作簿里找出直播数据。
 */
function readSheets(workbook) {
  const XLSX = require('xlsx');
  let best = null;
  for (const sheetName of workbook.SheetNames || []) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null, blankrows: false });
    let headerIndex = -1;
    let mapped = null;
    const limit = Math.min(rows.length, 40);
    for (let index = 0; index < limit; index += 1) {
      const candidate = mapHeaderRow(rows[index]);
      if (candidate.hasDate && candidate.metrics.length) {
        headerIndex = index;
        mapped = candidate;
        break;
      }
    }
    if (headerIndex < 0) continue;
    const record = { sheetName, rows, headerIndex, columns: mapped.columns, metrics: mapped.metrics };
    // 多张表都有直播列时，取数据行多的那张 —— 那才是明细。
    const dataRows = rows.length - headerIndex - 1;
    if (!best || dataRows > best.dataRows) best = { ...record, dataRows };
  }
  return best;
}

function readLivestreamReport(buffer) {
  const XLSX = require('xlsx');
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  } catch (error) {
    const failure = new Error('这份文件读不出来 —— 要是卖家中心导出的直播报表，试试重新导出');
    failure.code = 'REPORT_NOT_READABLE';
    throw failure;
  }
  if (!workbook.SheetNames || !workbook.SheetNames.length) {
    const failure = new Error('这份文件读不出来 —— 要是卖家中心导出的直播报表，试试重新导出');
    failure.code = 'REPORT_NOT_READABLE';
    throw failure;
  }

  const sheet = readSheets(workbook);
  if (!sheet) {
    const failure = new Error(
      `这份文件里没有直播数据 —— 里面的表是「${workbook.SheetNames.join('、')}」，`
      + '直播报表要有日期（或开播时间）列和一列直播指标（场次、时长、观看、订单、销售额）',
    );
    failure.code = 'REPORT_HAS_NO_LIVESTREAM_SHEET';
    throw failure;
  }

  const { columns, rows, headerIndex } = sheet;
  const hasExplicitUnitColumn = Boolean(columns.durationHours || columns.durationMinutes || columns.durationSeconds);
  const genericDuration = columns.duration && !hasExplicitUnitColumn ? columns.duration : null;
  const genericUnitFromHeader = genericDuration ? durationUnitFromHeader(genericDuration.header) : null;
  const explicitSessionCount = Boolean(columns.sessions);
  const hasStartTime = Boolean(columns.startTime);

  const readCell = (row, column) => (column ? row[column.index] : null);

  // 先把每一行读成中间记录，再决定泛化「直播时长」的单位。
  const records = [];
  const rawDurationValues = [];
  let lastDate = null;
  let skipped = 0;
  for (let index = headerIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (!Array.isArray(row)) continue;
    const rawDateText = readCell(row, columns.date);
    const startText = readCell(row, columns.startTime);
    const hasAnyValue = METRIC_FIELDS.some(field => field !== 'duration' || genericDuration)
      && Object.values(columns).some(column => {
        const cell = row[column.index];
        return cell !== null && cell !== undefined && String(cell).trim() !== '';
      });
    if (!hasAnyValue) continue;
    let date = parseDate(rawDateText);
    if (!date && columns.date && (rawDateText === null || rawDateText === undefined || String(rawDateText).trim() === '')) {
      date = lastDate; // 合并单元格：只有当天第一行带日期
    }
    if (!date) date = parseDate(startText);
    if (!date) {
      // 带文字但读不出日期的行多半是「总计」或表尾 —— 跳过并计数。
      skipped += 1;
      continue;
    }
    lastDate = date;

    const numbers = {};
    for (const field of METRIC_FIELDS) {
      if (field === 'duration' && !genericDuration) continue;
      numbers[field] = parseNumber(readCell(row, columns[field]));
    }
    if (genericDuration && numbers.duration !== null) rawDurationValues.push(Math.abs(numbers.duration));
    records.push({ date, numbers, raw: row });
  }

  let genericUnit = genericUnitFromHeader;
  if (genericDuration && !genericUnit) {
    // 表头没写单位：一天不可能超过 24 小时 —— 有比 24 大的就是分钟。
    const max = rawDurationValues.length ? Math.max(...rawDurationValues) : 0;
    genericUnit = max > 24 ? 'minutes' : 'hours';
  }

  const byDate = new Map();
  for (const record of records) {
    const day = byDate.get(record.date) || {
      eventDate: record.date,
      liveSessions: null,
      liveHours: null,
      liveViews: null,
      liveViewers: null,
      confirmedOrders: null,
      confirmedSales: null,
      raw: [],
    };
    const add = (field, value) => {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return;
      day[field] = (day[field] === null ? 0 : day[field]) + Number(value);
    };
    const { numbers } = record;
    if (explicitSessionCount) add('liveSessions', numbers.sessions);
    else if (hasStartTime) add('liveSessions', 1); // 一行一场

    let hours = null;
    if (numbers.durationHours !== null && numbers.durationHours !== undefined) hours = (hours || 0) + numbers.durationHours;
    if (numbers.durationMinutes !== null && numbers.durationMinutes !== undefined) hours = (hours || 0) + numbers.durationMinutes / 60;
    if (numbers.durationSeconds !== null && numbers.durationSeconds !== undefined) hours = (hours || 0) + numbers.durationSeconds / 3600;
    if (numbers.duration !== null && numbers.duration !== undefined && genericUnit) {
      const factor = genericUnit === 'seconds' ? 1 / 3600 : genericUnit === 'minutes' ? 1 / 60 : 1;
      hours = (hours || 0) + numbers.duration * factor;
    }
    if (hours !== null) add('liveHours', hours);
    add('liveViews', numbers.views);
    add('liveViewers', numbers.viewers);
    add('confirmedOrders', numbers.orders);
    add('confirmedSales', numbers.sales);
    day.raw.push(record.raw);
    byDate.set(record.date, day);
  }

  const days = [...byDate.values()]
    .map(day => ({
      ...day,
      liveSessions: day.liveSessions === null ? null : Math.round(day.liveSessions),
      liveHours: round(day.liveHours),
      confirmedSales: round(day.confirmedSales),
    }))
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));

  if (!days.length) {
    const failure = new Error('这份报表有表头，但没有读得出的日期与数据行 —— 检查一下日期列是不是空的');
    failure.code = 'REPORT_HAS_NO_LIVESTREAM_ROWS';
    throw failure;
  }

  return {
    sheet: sheet.sheetName,
    columns: toHeaderList(columns),
    durationUnit: genericDuration ? genericUnit : null,
    skippedRows: skipped,
    days,
  };
}

/** 这些天里，哪几天已经有数了。 */
async function existingCoverage({ db, shopId, dates }) {
  if (!dates.length) return { existing: [], newDates: [] };
  const result = await db.query(
    `SELECT DISTINCT event_date FROM shopee_shop_livestream_daily
     WHERE shop_id=$1 AND event_date = ANY($2::date[])`,
    [shopId, dates],
  );
  const existing = result.rows.map(row => String(row.event_date).slice(0, 10)).sort();
  const existingSet = new Set(existing);
  return {
    existing,
    newDates: dates.filter(date => !existingSet.has(date)),
  };
}

/** 把这些天写进去。只写报表里真的有数的字段，没给的留着空。 */
async function writeLivestreamReport({ db, shopId, days, fileName = null, importedBy = null }) {
  const written = [];
  const importedAt = new Date().toISOString();
  for (const day of days) {
    if (!day.eventDate) continue;
    const raw = {
      data_source: 'SELLER_CENTRE_EXPORT',
      filename: fileName || null,
      imported_by: importedBy || null,
      imported_at: importedAt,
      rows: day.raw || [],
    };
    await db.query(
      `INSERT INTO shopee_shop_livestream_daily
       (shop_id, event_date, live_sessions, live_hours, live_views, live_viewers,
        confirmed_orders, confirmed_sales, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now())
       ON CONFLICT (shop_id, event_date) DO UPDATE SET
        live_sessions=COALESCE(EXCLUDED.live_sessions, shopee_shop_livestream_daily.live_sessions),
        live_hours=COALESCE(EXCLUDED.live_hours, shopee_shop_livestream_daily.live_hours),
        live_views=COALESCE(EXCLUDED.live_views, shopee_shop_livestream_daily.live_views),
        live_viewers=COALESCE(EXCLUDED.live_viewers, shopee_shop_livestream_daily.live_viewers),
        confirmed_orders=COALESCE(EXCLUDED.confirmed_orders, shopee_shop_livestream_daily.confirmed_orders),
        confirmed_sales=COALESCE(EXCLUDED.confirmed_sales, shopee_shop_livestream_daily.confirmed_sales),
        raw_json=EXCLUDED.raw_json,
        synced_at=now()`,
      [
        shopId,
        day.eventDate,
        day.liveSessions ?? null,
        day.liveHours ?? null,
        day.liveViews ?? null,
        day.liveViewers ?? null,
        day.confirmedOrders ?? null,
        day.confirmedSales ?? null,
        JSON.stringify(raw),
      ],
    );
    written.push(day.eventDate);
  }
  return written;
}

/** 预览：这份报表会带来什么，会盖掉什么。 */
async function previewLivestreamReport({ db, shopId, buffer, fileName }) {
  const parsed = readLivestreamReport(buffer, fileName);
  const dates = [...new Set(parsed.days.map(day => day.eventDate).filter(Boolean))].sort();
  const coverage = await existingCoverage({ db, shopId, dates });
  const withMetric = parsed.days.filter(day =>
    day.liveSessions !== null || day.liveHours !== null || day.liveViews !== null
    || day.liveViewers !== null || day.confirmedOrders !== null || day.confirmedSales !== null).length;
  const sample = parsed.days.slice(0, 5).map(day => ({
    eventDate: day.eventDate,
    liveSessions: day.liveSessions,
    liveHours: day.liveHours,
    liveViews: day.liveViews,
    liveViewers: day.liveViewers,
    confirmedOrders: day.confirmedOrders,
    confirmedSales: day.confirmedSales,
  }));
  return {
    shopId,
    fileName: fileName || null,
    sheet: parsed.sheet,
    columns: parsed.columns,
    durationUnit: parsed.durationUnit,
    skippedRows: parsed.skippedRows,
    dayCount: dates.length,
    firstDate: dates.length ? dates[0] : null,
    lastDate: dates.length ? dates[dates.length - 1] : null,
    // ★ 盖掉已有的那几天 —— 导入是覆盖的。
    willOverwrite: coverage.existing,
    willAdd: coverage.newDates,
    // 一个指标都没有 → 多半导错了表。
    looksLikeLivestream: withMetric > 0,
    sample,
    days: parsed.days,
  };
}

/** 记一笔：这次导入做了什么。 */
async function recordImport({ db, entry }) {
  const result = await db.query(
    `INSERT INTO shopee_livestream_import_history
     (shop_id, filename, recognised_by_filename, recognition_confidence,
      period_start, period_end, day_count, overwritten_days, added_days, imported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, created_at`,
    [
      entry.shopId,
      String(entry.filename || 'shop-livestream.xlsx'),
      Boolean(entry.recognisedByFilename),
      entry.recognitionConfidence ?? null,
      entry.firstDate || null,
      entry.lastDate || null,
      Number(entry.dayCount || 0),
      Number(entry.overwrittenDays || 0),
      Number(entry.addedDays || 0),
      entry.importedBy || null,
    ],
  );
  const row = result.rows[0] || null;
  return row ? { id: row.id, createdAt: row.created_at } : null;
}

/** 导入历史 —— 谁在什么时候导了什么。 */
async function readImportHistory({ db, shopId = null, limit = 40 }) {
  const capped = Math.max(1, Math.min(Number(limit) || 40, 200));
  const result = await db.query(
    `SELECT h.id, h.shop_id, h.filename, h.recognised_by_filename, h.recognition_confidence,
            h.period_start, h.period_end, h.day_count, h.overwritten_days, h.added_days,
            h.imported_by, h.created_at, p.display_name, p.country_code, p.brand_name
     FROM shopee_livestream_import_history h
     LEFT JOIN shopee_shop_profiles p ON p.shop_id = h.shop_id
     WHERE ($1::bigint IS NULL OR h.shop_id = $1)
     ORDER BY h.created_at DESC, h.id DESC
     LIMIT $2`,
    [shopId, capped],
  );
  return result.rows.map(row => ({
    id: Number(row.id),
    shopId: Number(row.shop_id),
    shopName: row.display_name || String(row.shop_id),
    countryCode: row.country_code || null,
    brandName: row.brand_name || null,
    filename: row.filename,
    recognisedByFilename: Boolean(row.recognised_by_filename),
    recognitionConfidence: row.recognition_confidence === null || row.recognition_confidence === undefined
      ? null
      : Number(row.recognition_confidence),
    firstDate: row.period_start ? String(row.period_start).slice(0, 10) : null,
    lastDate: row.period_end ? String(row.period_end).slice(0, 10) : null,
    dayCount: Number(row.day_count || 0),
    overwrittenDays: Number(row.overwritten_days || 0),
    addedDays: Number(row.added_days || 0),
    importedBy: row.imported_by || null,
    createdAt: row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at || ''),
  }));
}

module.exports = {
  FIELD_SYNONYMS,
  FIELD_LABELS,
  normalizeHeader,
  matchField,
  mapHeaderRow,
  parseDate,
  parseNumber,
  durationUnitFromHeader,
  readLivestreamReport,
  existingCoverage,
  writeLivestreamReport,
  previewLivestreamReport,
  recordImport,
  readImportHistory,
};
