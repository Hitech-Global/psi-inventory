'use strict';
/*
 * wac-guard-schema-scope.test.cjs — WAC 守卫 catalog 查询的 schema 限定守护
 *
 * 锁住 2026-12-11 修复的一个真实数据保护缺口。
 *
 * 【原缺陷】
 *   守卫函数的 catalog 查询不带 schema 限定：
 *     SELECT prosrc FROM pg_proc WHERE proname = 'trg_block_wac_history_update'
 *   而触发器侧的查询用的是 'wac_history'::regclass（跟随 search_path）。
 *   两边口径不一致 → 在多 schema 环境下会看到**别的 schema** 的同名函数，
 *   判断随之失真：
 *
 *     · 本 schema 的守卫函数缺失，但别的 schema 有函数
 *       → 误判为"不需要建" → 本 schema 的守卫永远建不出来
 *       → is_locked=1 的 WAC 行可以被人 UPDATE/DELETE，锁保护静默失效。
 *
 *     · ensureGuardInTx 在**事务内**误判为"需要建"，于是执行
 *       CREATE OR REPLACE FUNCTION（DDL）→ 与并发事务的行锁冲突
 *       → "tuple concurrently updated" → 冲销接口返回 500。
 *       （实测 B4-R10 用例：并发冲销两个共享 PI 的 CI，必有一个 500）
 *
 * 【实测证据】
 *   · 测试库里同时存在 15 个 trg_block_wac_history_update（分布在各测试 schema），
 *     其中若干个不含 app.wac_unlock（fail-secure 新守卫的标志）——
 *     不限定时 rows[0] 取到的是任意一条，断言结果随机。
 *   · 去掉 schema 限定 → wave1-ci-reverse-pg 的 B4-R10 立刻复现失败；
 *     恢复 → 连续 2 次通过。
 *
 * 【为什么用静态断言】
 *   这个缺陷的本质是"查询口径不一致"，读代码即可判定；
 *   真实行为验证需要真 PG + 多 schema + 并发事务，成本高且不稳定。
 *   所以这里锁住"查询必须限定 schema"这条不变量，
 *   行为层面的验证交给 schema-consolidation / wave1-ci-reverse-pg 这两个真 PG 用例。
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const GUARD_FILE = path.join(ROOT, 'db-migrations', 'wac-trigger-guard.cjs');
const DB_FILE = path.join(ROOT, 'db.js');
const SERVER_FILE = path.join(ROOT, 'server.js');

const guardSrc = fs.readFileSync(GUARD_FILE, 'utf8');
const dbSrc = fs.readFileSync(DB_FILE, 'utf8');
const serverSrc = fs.readFileSync(SERVER_FILE, 'utf8');

/**
 * 去掉注释行，只留真正的代码。
 *
 * ★ 为什么必须去注释
 *   这个文件里的注释大量引用了 SQL 片段（说明"为什么"），
 *   其中还特意写了反面例子（"SELECT prosrc FROM pg_proc WHERE proname = ..."）。
 *   不去注释的话，正则会连注释里的示例一起匹配，判定必然出错。
 */
function stripComments(src) {
  return src
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join('\n');
}

/**
 * 判断一条 SQL 片段是否限定到了 wac_history 所在的 schema。
 *
 * 判定标准：查询里同时出现 pg_proc 和「按 wac_history 定位 schema」的条件。
 * 两种合法写法：
 *   a) JOIN pg_namespace + n.nspname = (SELECT ... to_regclass('wac_history'))
 *   b) 直接用 to_regclass(...) 拿 oid 去比对 pg_proc 的 pronamespace
 */
function isSchemaScoped(sql) {
  if (!/pg_proc/i.test(sql)) return false;
  if (!/pg_namespace/i.test(sql)) return false;
  // 出现了 wac_history 的 schema 定位子查询
  return /to_regclass\(\s*'wac_history'\s*\)/i.test(sql) || /wac_history'\s*::\s*regclass/i.test(sql);
}

/**
 * 从源码里抽出所有「真正执行的」pg_proc 查询片段。
 *
 * 做法：按「SELECT 起始 → 下一个分号」切段。
 *
 * ★ 为什么不是「到下一个 SELECT 为止」
 *   限定 schema 的子查询本身就是一个嵌套 SELECT：
 *     SELECT p.prosrc FROM pg_proc p
 *      JOIN pg_namespace n ...
 *      WHERE ... AND n.nspname = (SELECT nn.nspname FROM pg_class c ... )
 *   按「下一个 SELECT」切会在嵌套处提前截断，
 *   恰好把 to_regclass('wac_history') 那一段切掉 → 判定误报。
 */
function extractPgProcQueries(codeOnly) {
  const out = [];
  const re = /\bSELECT\b/gi;
  const starts = [];
  let m;
  while ((m = re.exec(codeOnly)) !== null) starts.push(m.index);
  for (const from of starts) {
    // 从这个 SELECT 起，找到其后第一个分号（分号可能在字符串里，但本仓库的 SQL 不用分号结尾的字符串常量）
    const semi = codeOnly.indexOf(';', from);
    const to = semi >= 0 ? semi : codeOnly.length;
    const seg = codeOnly.slice(from, to);
    if (/FROM\s+pg_proc/i.test(seg)) out.push(seg);
  }
  // 去重（同一段可能被多个起点命中）
  const seen = new Set();
  return out.filter((x) => {
    const k = x.replace(/\s+/g, ' ').trim();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

test('守卫函数的 catalog 查询必须限定到 wac_history 所在 schema', () => {
  // 抽出所有对 pg_proc 的查询，逐条判定
  const queries = extractPgProcQueries(stripComments(guardSrc));
  assert.ok(queries.length > 0, '守卫模块里应当有 pg_proc 查询');

  for (const q of queries) {
    assert.ok(
      isSchemaScoped(q),
      '守卫模块里的 pg_proc 查询必须限定 schema：\n' + q.trim().slice(0, 300)
    );
  }
});

test('GUARD_FN_LOOKUP_SQL 存在且是单一出处', () => {
  assert.match(guardSrc, /const GUARD_FN_LOOKUP_SQL/, '必须导出共享的查询 SQL');
  assert.match(
    guardSrc,
    /module\.exports\s*=\s*\{[\s\S]*?GUARD_FN_LOOKUP_SQL/,
    'GUARD_FN_LOOKUP_SQL 必须在 module.exports 里'
  );
  assert.ok(
    isSchemaScoped(guardSrc.match(/const GUARD_FN_LOOKUP_SQL = `([\s\S]*?)`/)[1]),
    'GUARD_FN_LOOKUP_SQL 本身必须限定 schema'
  );
});

test('ensureGuardInTx 必须用限定后的查询，不能自己另写一份', () => {
  const body = guardSrc.match(/function ensureGuardInTx[\s\S]*?\n}/);
  assert.ok(body, '必须能找到 ensureGuardInTx');
  assert.match(
    body[0],
    /GUARD_FN_LOOKUP_SQL/,
    'ensureGuardInTx 必须复用 GUARD_FN_LOOKUP_SQL'
  );
  assert.ok(
    !/FROM\s+pg_proc\s+WHERE\s+proname/.test(body[0]),
    'ensureGuardInTx 里不得出现无 schema 限定的 pg_proc 查询'
  );
});

test('db.js 的 bootstrap 必须复用同一个限定查询', () => {
  // db.js 里这段 bootstrap 的代码（去注释后）
  const code = stripComments(dbSrc);
  // 从 require 行切到该 try 块自己的 catch（用下一个 catch 而不是固定长度上限 ——
  // 固定长度会随代码增删而失配，段一长就悄悄匹配不到）。
  const start = code.indexOf('var WAC_TRIGGER_GUARD');
  assert.ok(start >= 0, '必须能找到 db.js 里的 WAC guard bootstrap 段');
  const seg = code.slice(start, code.indexOf('catch (e)', start) + 8);
  assert.ok(seg, '必须能找到 db.js 里的 WAC guard bootstrap 段');
  assert.match(
    seg,
    /GUARD_FN_LOOKUP_SQL/,
    'db.js 的 bootstrap 必须用共享的 schema 限定查询'
  );
  assert.ok(
    !/SELECT prosrc FROM pg_proc WHERE proname = 'trg_block_wac_history_update'/.test(seg),
    'db.js 里不得残留无 schema 限定的守卫函数查询'
  );

  // 整个 db.js 都不该再有「只按 proname 找守卫函数」的裸查询
  const bare = code.match(/FROM\s+pg_proc\s+WHERE\s+proname\s*=\s*'trg_block_wac_history_update'/g) || [];
  assert.equal(bare.length, 0, 'db.js 里不得出现无 schema 限定的守卫函数查询');
});

test('server.js 的 reverse 事务路径不得自己另写 pg_proc 查询', () => {
  // reverse 事务里如果自己查 pg_proc 而不限定 schema，会重蹈 ensureGuardInTx 的覆辙
  const hits = stripComments(serverSrc).match(/FROM\s+pg_proc\s+WHERE\s+proname\s*=\s*'trg_block_wac_history_update'/g) || [];
  assert.equal(
    hits.length,
    0,
    'server.js 不得直接查 pg_proc 判定守卫状态 —— 必须走 WAC_TRIGGER_GUARD.ensureGuardInTx'
  );
});

test('schema-consolidation 测试自身的 catalog 查询也必须限定 schema', () => {
  // 测试侧同一个坑：不限定时 rows[0] 是任意 schema 的函数，断言随机。
  // （实测 T5 因此随机失败 —— 前置断言查到的根本不是当前 schema 的函数）
  const t = fs.readFileSync(path.join(ROOT, 'test', 'schema-consolidation.test.cjs'), 'utf8');
  const queries = extractPgProcQueries(stripComments(t));
  assert.ok(queries.length > 0, '该测试里应当有 pg_proc 查询');
  for (const q of queries) {
    assert.ok(
      isSchemaScoped(q),
      'schema-consolidation 的 pg_proc 查询必须限定 schema：\n' + q.trim().slice(0, 300)
    );
  }
});

test('守卫模块的说明注释写清了为什么必须限定 schema', () => {
  // 注释是这次修复的"为什么"——防止后来人觉得限定多余又去掉。
  assert.match(guardSrc, /schema/, '注释必须提到 schema');
  assert.match(
    guardSrc,
    /app\.wac_unlock|silent|静默|失效/,
    '注释必须说明不限定会导致守卫失效'
  );
});
