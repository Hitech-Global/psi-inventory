'use strict';

/**
 * 那些查询店铺的语句，得真的能跑。
 *
 * ★ 一列少一个逗号，整条语句就废了 ——
 *   而这个系统里的每个页面都要问「这些店接了哪些应用」，
 *   于是每一个页面都成了「待授权」。
 *   读文件看不出少一个逗号：那句话读着通顺，语法却不成立。
 *
 * ★ 所以这里把它送到数据库去跑 ——
 *   语句从源文件里取出来，占位符换成真值，执行，
 *   然后看结果里有没有那几个列。
 *
 * ★ 需要一个能连上的数据库；连不上就跳过，
 *   但那一步要说明白，不能当成通过了。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

/**
 * 从源文件里取出那条语句，把占位符换成能用的值。
 */
function extractStatement(file) {
  const source = read(file);
  // ★ 只取那一条「列出店铺」的语句 ——
  //   文件里还有别的语句（检查一家店接没接某个应用的那种），
  //   按 SELECT 去找会找到那一条，再一路拉到下一个 ORDER BY，
  //   于是两个语句被拼在一起，拿去执行当然不成立。
  //   主查询是反引号后紧跟换行的那种，只有它是多行的。
  const match = source.match(/`SELECT\n[\s\S]*?ORDER BY[^`]*`/);
  assert(match, `${file} must have a statement to check`);
  return match[0]
    .slice(1, -1)
    .replace(/\$\{[^}]*\}/g, 'NULL')
    .replace(/\$\d+/g, 'FALSE');
}

/**
 * 每个应用各有一列 —— 少一个，应用就显示不出来。
 */
const REQUIRED_COLUMNS = ['oauth_authorized', 'erp_authorized', 'marketing_authorized', 'store_ops_brain_authorized'];

async function main() {
  let pool;
  try {
    const { createAnalyticsPool } = require('../src/pg');
    pool = createAnalyticsPool();
  } catch (error) {
    console.log('SKIP: no database available —', error.message);
    return;
  }

  const files = ['src/shop-profile-repository.js', 'src/query-repository.js'];
  let checked = 0;
  for (const file of files) {
    const sql = extractStatement(file);

    try {
      const result = await pool.query(sql);
      assert(result.rows.length > 0, `${file}: the statement must return the shops`);
      const row = result.rows[0];
      for (const column of REQUIRED_COLUMNS) {
        assert(
          Object.prototype.hasOwnProperty.call(row, column),
          `${file}: the statement must answer with ${column}`,
        );
      }
      checked += 1;
      console.log(`${file}: the statement runs and answers with every application's column`);
    } catch (error) {
      assert.fail(`${file}: the statement does not run — ${error.message}`);
    }
  }

  await pool.end();
  assert(checked === files.length, 'every statement must be checked');
  console.log('Shop statements run against the database: ok');
}

main().catch(error => {
  console.error(error.message || error);
  process.exit(1);
});
