'use strict';

/**
 * A country is shown one way and one way only.
 *
 * The shop table holds two columns: country_code (ID) and country_name
 * (Indonesia). A sync sometimes brings the name and sometimes does not,
 * and the write took the new value as the whole truth — so a sync that
 * did not bring one cleared the name that was already there. The page
 * then fell back to the code, and one country appeared two ways:
 * Indonesia and ID, side by side.
 *
 * The code is the truth and the name is looked up from it, so the page
 * reads the same whatever the row happens to hold.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const { COUNTRY_NAMES, countryName } = require(path.join(root, 'src/country-names.js'));

const test = () => {
  // ── 表本身 ────────────────────────────────────────────────────
  assert(COUNTRY_NAMES.ID, 'Indonesia has no name');
  assert(COUNTRY_NAMES.MY, 'Malaysia has no name');
  assert(COUNTRY_NAMES.TH, 'Thailand has no name');
  // 一国一名，不该有两个写法
  const names = Object.values(COUNTRY_NAMES);
  assert.strictEqual(new Set(names).size, names.length, 'two countries share one name');

  // ── 取名字 ────────────────────────────────────────────────────
  assert.strictEqual(countryName('ID'), COUNTRY_NAMES.ID, 'the code does not give the name');
  assert.strictEqual(countryName('id'), COUNTRY_NAMES.ID, 'a lowercase code gives nothing');
  // 不管那一行带的是什么名字，代码说了算
  assert.strictEqual(countryName('ID', 'Indonesia'), COUNTRY_NAMES.ID, 'the old name won');
  assert.strictEqual(countryName('ID', ''), COUNTRY_NAMES.ID, 'the empty name won');
  assert.strictEqual(countryName('ID', null), COUNTRY_NAMES.ID, 'the null name won');
  // 不认识的代码保留它自己的名字，而不是变成空白
  assert.strictEqual(countryName('ZZ', 'Zedland'), 'Zedland', 'an unknown country lost its name');
  assert.strictEqual(countryName('', 'Nowhere'), 'Nowhere', 'a country with no code lost its name');
  assert.strictEqual(countryName(''), '', 'an empty country became something');

  // ── 写入那一句：空的不许覆盖已有的 ────────────────────────────
  const repo = read('src/shop-profile-repository.js');
  assert(
    repo.includes('country_name=COALESCE(NULLIF(EXCLUDED.country_name'), 
    'an empty country name still clears the one on file',
  );

  // ── 读出来的时候补全 ──────────────────────────────────────────
  const query = read('src/query-repository.js');
  assert(query.includes('countryName(row.country_code, row.country_name)'), 'the query does not fill the name in');

  // ── 页面那几处都不再自己回落 ──────────────────────────────────
  const app = read('web/app.js');
  assert(!/countryName\s*\|\|\s*[A-Za-z_$][\w$]*\.countryCode/.test(app), 'the page still falls back to the code');
  assert(app.includes('countryLabel('), 'the page does not use the shared table');

  // 前端那份表与后端那份是同一份
  const front = read('web/country-names-v1.js');
  for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
    assert(front.includes(`${code}: '${name}'`), `the front table is missing ${code}`);
  }

  console.log('Country names tests: ok');
};

test();
