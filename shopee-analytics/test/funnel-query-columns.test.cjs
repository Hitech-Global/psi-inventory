'use strict';

const assert = require('assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'query-repository.js'), 'utf8');
const lines = source.split('\n');

/**
 * The funnel query is one big WITH clause, and every column it reads has to
 * exist in the CTE it reads it from.
 *
 * ★ A misspelled column name is invisible on the screen — both the CTE and
 *   the reference look right — but postgres refuses the whole query:
 *   "column af.affiliate_product_clicks does not exist".
 *   ★ And the failure is silent until the endpoint is called:
 *     the file parses, node --check passes, and every test that does not
 *     run the query still passes.
 *   ★ So the names are checked here, against the CTE definitions
 *     themselves — the authoritative list, not a copy of it.
 */

/** The CTE names and the alias each one is joined under. */
const CTE_ALIASES = [
  { cte: 'bi', alias: 'bi' },
  { cte: 'ads', alias: 'a' },
  { cte: 'affiliate', alias: 'af' },
  { cte: 'orders_agg', alias: 'o' },
  { cte: 'returns_agg', alias: 'r' },
  { cte: 'health', alias: 'h' },
  { cte: 'live', alias: 'l' },
];

/** The columns of one CTE, read from its own definition. */
function cteOutputs(cteName, fromLine) {
  const start = lines.findIndex((line, index) => index >= fromLine && line.trim() === `${cteName} AS (`);
  if (start < 0) return null;
  const names = new Set();
  let depth = 0;
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    depth += (line.match(/\(/g) || []).length - (line.match(/\)/g) || []).length;
    const match = /AS (\w+)/g;
    let found;
    while ((found = match.exec(line)) !== null) {
      if (index > start) names.add(found[1]);
    }
    if (depth === 0 && index > start) break;
  }
  return names;
}

/** The funnel query only — the other queries in this file have their own aliases. */
function funnelQueryRange() {
  const method = lines.findIndex(line => line.includes('async getShopFunnelDaily('));
  assert.ok(method >= 0, 'the funnel query must exist');
  const withClause = lines.findIndex((line, index) => index > method && /WITH dates AS \(/.test(line));
  const select = lines.findIndex((line, index) => index > method && line.trim().startsWith('SELECT d.event_date,'));
  const from = lines.findIndex((line, index) => index > select && line.trim().startsWith('FROM dates d'));
  assert.ok(withClause >= 0 && select >= 0 && from > select, 'the funnel query must have a with, a select and a from');
  return { start: withClause, end: from };
}

const range = funnelQueryRange();

for (const { cte, alias } of CTE_ALIASES) {
  const outputs = cteOutputs(cte, range.start);
  assert.ok(outputs, `the ${cte} CTE must exist in the funnel query`);
  assert.ok(outputs.size > 0, `the ${cte} CTE must produce columns`);

  // Every reference to that alias inside the funnel query must name a column
  // the CTE actually produces.
  const pattern = new RegExp(`\\b${alias}\\.(\\w+)\\b`, 'g');
  for (let index = range.start; index <= range.end; index += 1) {
    const line = lines[index];
    let match;
    while ((match = pattern.exec(line)) !== null) {
      const referenced = match[1];
      assert.ok(
        outputs.has(referenced),
        `line ${index + 1} reads ${alias}.${referenced}, `
        + `but the ${cte} CTE produces only: ${[...outputs].sort().join(', ')}`,
      );
    }
  }
}

// ★ And the reading of the row in JavaScript must use the name the query
//   gives it — the alias in the select list.
const affiliateOutputs = cteOutputs('affiliate', range.start);
const selectAlias = /af\.(\w+)\s+AS\s+(\w+)/.exec(
  lines.slice(range.start, range.end).find(line => line.includes('af.affiliate_gmv')) || '',
);
assert.ok(selectAlias, 'the affiliate columns must be aliased in the select list');
assert.ok(
  affiliateOutputs.has(selectAlias[2]),
  `the select list aliases ${selectAlias[1]} as ${selectAlias[2]}, `
  + `but the row is read as affiliate_${selectAlias[2].replace(/^affiliate_/, '')}`,
);

console.log('shopee funnel query column names: ok');
