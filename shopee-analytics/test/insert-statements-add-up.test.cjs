'use strict';

/**
 * 每一条 INSERT 的列数、占位符数、参数数必须对得上。
 *
 * ★ 对不上的时候，PostgreSQL 报的是：
 *   · 参数多一个 → $16 收到一个 jsonb 该收的东西之外的值
 *     → 「invalid input syntax for type json」
 *   · 列清单比 VALUES 多 → 「INSERT has more target columns than expressions」
 *   · ON CONFLICT 推断的列跟唯一索引不一致
 *     → 「there is no unique or exclusion constraint matching the ON CONFLICT specification」
 *
 * ★ ★ 这三种错都**不会**在开发机上露出来 ——
 *   只有真的跑那条 SQL 才会。
 *   而有的路径**从来没跑过**：
 *   平台的访客端点压根不存在，
 *   所以写访客的那条同步路径一直没被执行，
 *   错就藏在那里。
 *   ★ 所以这里把它钉住 ——
 *     免得改完代码又错一次，而没有人跑得到它。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const files = [
  'src/shop-bi-repository.js',
  'src/shop-traffic-import.js',
  'src/livestream-repository.js',
  'src/shop-livestream-repository.js',
  'src/token-repository.js',
];

// ── 先把 schema 的最终列与主键读出来 ──
const schemaText = [
  read('schema.sql'),
  read('schema-traffic-import-history.sql'),
  read('schema-import-jobs.sql'),
  read('schema-shop-profile-corrections.sql'),
  read('schema-product-ads-overview.sql'),
  read('schema-product-ad-source-metrics.sql'),
  read('schema-brand-portal-principal.sql'),
  read('schema-exchange-rates.sql'),
].join('\n');

/** 表名 → 最终列集合 */
function tableColumns(table) {
  const create = new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\s*\\(([\\s\\S]*?)\\n\\);`);
  const match = schemaText.match(create);
  if (!match) return null;
  const columns = new Set();
  for (const line of match[1].split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('--')) continue;
    // 跳过表级约束（PRIMARY KEY (…) / UNIQUE (…) / CHECK / FOREIGN KEY）
    if (/^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b/i.test(trimmed)) continue;
    const name = trimmed.split(/[\s,]/)[0].replace(/"/g, '');
    if (name) columns.add(name);
  }
  // ALTER TABLE ... ADD COLUMN IF NOT EXISTS x
  const alter = new RegExp(`ALTER TABLE ${table}[\\s\\S]*?;`, 'g');
  for (const statement of (schemaText.match(alter) || [])) {
    const add = statement.match(/ADD COLUMN IF NOT EXISTS\s+(\w+)/g) || [];
    for (const one of add) columns.add(one.replace(/ADD COLUMN IF NOT EXISTS\s+/, '').trim());
  }
  return columns;
}

/** 表名 → 主键列 */
function tablePrimaryKey(table) {
  const match = schemaText.match(
    new RegExp(`ALTER TABLE ${table}[\\s\\S]*?ADD PRIMARY KEY\\s*\\(([^)]*)\\)`),
  );
  if (match) return match[1].split(',').map(s => s.trim()).filter(Boolean);
  const create = schemaText.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table}\\s*\\(([\\s\\S]*?)\\n\\);`));
  if (!create) return null;
  const inline = create[1].match(/PRIMARY KEY\s*\(([^)]*)\)/);
  if (inline) return inline[1].split(',').map(s => s.trim()).filter(Boolean);
  return null;
}

/** 把一段 SQL 拆成「列清单 / VALUES / 参数数组」 */
function parseInsert(source, marker) {
  const start = source.indexOf(marker);
  if (start < 0) return null;
  const insert = source.indexOf('INSERT INTO', start);
  if (insert < 0) return null;
  const open = source.indexOf('(', insert);
  // ★ 开括号本身已经算进去了 ——
  //   从它后面开始扫，深度从 1 起。
  let depth = 1;
  let close = open;
  for (let i = open + 1; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') { depth -= 1; if (depth === 0) { close = i; break; } }
  }
  assert(close > open, 'the column list must be closed');
  const columnList = source.slice(open + 1, close)
    .split(',').map(s => s.trim()).filter(Boolean);

  const valuesMatch = source.slice(close).match(/VALUES\s*\(([^)]*)\)/);
  if (!valuesMatch) return null;
  const values = valuesMatch[1].split(',').map(s => s.trim()).filter(Boolean);
  const placeholders = (valuesMatch[1].match(/\$\d+/g) || []).length;

  // 参数数组：VALUES 之后的第一个 [ ... ]
  const after = source.slice(close + valuesMatch[0].length);
  const arrayStart = after.indexOf('[');
  if (arrayStart < 0) return null;
  let arrayDepth = 1;
  let arrayEnd = arrayStart;
  for (let i = arrayStart + 1; i < after.length; i += 1) {
    if (after[i] === '[') arrayDepth += 1;
    else if (after[i] === ']') { arrayDepth -= 1; if (arrayDepth === 0) { arrayEnd = i; break; } }
  }
  const arrayText = after.slice(arrayStart + 1, arrayEnd);
  // 数参数：顶层逗号分隔的项
  let count = 0;
  let inner = 0;
  let inString = false;
  let quote = '';
  let current = '';
  const items = [];
  for (const ch of arrayText) {
    if (inString) {
      current += ch;
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { inString = true; quote = ch; current += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') inner += 1;
    if (ch === ')' || ch === ']' || ch === '}') inner -= 1;
    if (ch === ',' && inner === 0) { items.push(current); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) items.push(current);
  count = items.filter(item => item.trim()).length;

  const conflict = source.slice(close).match(/ON CONFLICT\s*\(([^)]*)\)/);
  return {
    columnList,
    values,
    placeholders,
    parameterCount: count,
    conflictColumns: conflict ? conflict[1].split(',').map(s => s.trim()).filter(Boolean) : null,
    table: (source.slice(insert).match(/INSERT INTO\s+(\w+)/) || [])[1],
  };
}

// ── 逐条核对 ──
const TARGETS = [
  { file: 'src/shop-bi-repository.js', marker: 'async upsertDaily', label: '平台同步访客' },
  { file: 'src/shop-traffic-import.js', marker: 'async function writeTrafficReport', label: '卖家中心导入' },
  { file: 'src/shop-traffic-import.js', marker: 'async function recordImport', label: '导入历史' },
  { file: 'src/livestream-repository.js', marker: 'async upsertDaily', label: '直播（拼错表名的那张）' },
  { file: 'src/shop-livestream-repository.js', marker: 'async upsertDaily', label: '直播（另一张）' },
];

for (const target of TARGETS) {
  const source = read(target.file);
  const parsed = parseInsert(source, target.marker);
  assert(parsed, `${target.label}: the insert must be there`);

  // ★ 表必须存在
  const columns = tableColumns(parsed.table);
  assert(columns, `${target.label}: the table ${parsed.table} must be in the schema`);

  // ★ 列清单里的每一列都要在表里
  for (const column of parsed.columnList) {
    assert(columns.has(column),
      `${target.label}: ${parsed.table} has no column ${column}`);
  }

  // ★ 列数与 VALUES 项数一致
  assert.strictEqual(parsed.columnList.length, parsed.values.length,
    `${target.label}: ${parsed.columnList.length} columns but ${parsed.values.length} values`);

  // ★ 占位符数与参数个数一致
  assert.strictEqual(parsed.placeholders, parsed.parameterCount,
    `${target.label}: ${parsed.placeholders} placeholders but ${parsed.parameterCount} parameters`);

  // ★ ON CONFLICT 推断的列必须跟主键完全一致
  if (parsed.conflictColumns) {
    const primaryKey = tablePrimaryKey(parsed.table);
    if (primaryKey) {
      assert.deepStrictEqual(parsed.conflictColumns, primaryKey,
        `${target.label}: the conflict target must be the primary key (${primaryKey.join(', ')})`);
    }
  }
}

console.log('Every insert adds up: ok');
