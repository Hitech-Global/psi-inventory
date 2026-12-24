'use strict';

/**
 * A shop whose authorization has lapsed says so.
 *
 * The ERP figures stopped for a day and nobody noticed: the token had
 * expired, Shopee refused it, and the three steps that read ERP were
 * optional — so the failure was swallowed and the synchronization
 * reported success.
 *
 * The difference between "this shop never authorized ERP" and "the
 * authorization has expired" now matters. The first is not a mistake
 * and is skipped. The second should have been renewed, and if it
 * cannot be, that has to be said.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const repository = read('src/token-repository.js');
const runner = read('src/shop-sync-runner.js');

const test = () => {
  // ── 令牌有三种状态 ────────────────────────────────────────────
  assert(repository.includes('async state({ appRole, shopId'), 'the token state is not read');
  assert(repository.includes("state: 'none'"), 'a shop with no token is not told apart');
  assert(repository.includes("state: accessTokenState === 'refresh_due' ? 'expired' : 'valid'"),
    'an access token due for refresh is not told apart from authorization state');
  assert(/accessTokenState,\s*authorizationState:/.test(repository), 'authorization state is not reported separately');

  // ── 同步问的是状态，不是「有没有这一行」 ───────────────────────
  assert(runner.includes("runtime.tokenRepository.state({ appRole: 'ERP', shopId })"),
    'the synchronization still asks whether a row exists');
  assert(!runner.includes("runtime.tokenRepository.exists({ appRole: 'ERP', shopId })"),
    'the old check is still there');

  // ── 没有令牌：跳过是对的 ──────────────────────────────────────
  assert(runner.includes("erpToken.state === 'none'"), 'a shop that never authorized ERP is not skipped');
  assert(runner.includes("skipped: 'NO_ERP_TOKEN'"), 'the reason is not given');

  // ── 令牌在：必须拿到数 ──────────────────────────────────────
  // 三步都要是必填 —— 失败要报出来，不能静静地跳过。
  const erpBlock = runner.slice(runner.indexOf("erpToken.state === 'none'"));
  for (const step of ['returns', 'shop-health', 'shop-traffic']) {
    const at = erpBlock.indexOf(`run('${step}'`);
    assert(at > 0, `the ${step} step is gone`);
    const segment = erpBlock.slice(at, at + 320);
    assert(segment.includes('required: true'), `the ${step} step is still optional — its failure would be swallowed`);
  }

  console.log('ERP token state is not silent tests: ok');
};

test();
