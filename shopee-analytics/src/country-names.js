'use strict';

/**
 * The name of each country the shops trade in.
 *
 * ★ 为什么要这张表：
 *   店铺表里有两列 —— country_code（ID、MY、TH）和 country_name（Indonesia）。
 *   同步时有时带全名、有时不带，而写入那一句是「以新值为准」，
 *   所以不带的时候就把已有的全名清成了空。页面再把空值回落到代码，
 *   同一个国家于是出现了两种写法：Indonesia 和 ID 并排。
 *
 *   这里给出唯一的一份名字。代码是权威，全名由这里补上，
 *   页面于是只有一种写法 —— 无论那一行的 name 是空的还是旧的。
 */

const COUNTRY_NAMES = Object.freeze({
  ID: '印度尼西亚',
  MY: '马来西亚',
  TH: '泰国',
  PH: '菲律宾',
  SG: '新加坡',
  VN: '越南',
  TW: '中国台湾',
  BR: '巴西',
  MX: '墨西哥',
});

/**
 * The name of a country, from its code.
 *
 * A code this table does not know keeps whatever name came with it —
 * a country we have not been told about is better shown by its own
 * name than turned into nothing.
 *
 * @param {string} code
 * @param {string} [fallback] the name on file, if there is one
 * @returns {string}
 */
function countryName(code, fallback) {
  const key = String(code || '').trim().toUpperCase();
  if (!key) return String(fallback || '').trim();
  const known = COUNTRY_NAMES[key];
  if (known) return known;
  return String(fallback || '').trim() || key;
}

module.exports = { COUNTRY_NAMES, countryName };
