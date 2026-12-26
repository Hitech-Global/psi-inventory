'use strict';

/**
 * Marketing / Accounts 两张授权卡片的前端契约。
 *
 * 这两条线与 Shop 店铺授权是三套独立凭据，各有各的登录入口。
 * 这个测试锁住：卡片确实进了 TikTok 页签、按钮与状态位都在、
 * 中英文案齐全、加载与事件都接上了 —— 防止哪次改动把它们悄悄删掉，
 * 又变成「后端全通、UI 上找不到入口」那种失联状态。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'web/platform-connections-ui-v1.js'), 'utf8');

const test = () => {
  // ── 两张卡片都在 TikTok 页签的 DOM 里 ────────────────────────
  assert(source.includes('data-platform="tiktok-marketing"'), 'the Marketing card is missing');
  assert(source.includes('data-platform="tiktok-account"'), 'the Accounts card is missing');

  // ── 每张卡片的按钮 / 状态 / 详情位都唯一 ──────────────────────
  const ids = [
    'platformMarketingConnect', 'platformMarketingState', 'platformMarketingDetail',
    'platformMarketingName', 'platformMarketingScope', 'platformMarketingConfig',
    'platformAccountConnect', 'platformAccountState', 'platformAccountDetail',
    'platformAccountName', 'platformAccountScope', 'platformAccountConfig',
  ];
  for (const id of ids) {
    const occurrences = source.split(`id="${id}"`).length - 1;
    assert.strictEqual(occurrences, 1, `DOM id ${id} must appear exactly once (found ${occurrences})`);
  }

  // ── 四语言文案齐全（每个键在 zh / en / pt / es 各定义一次）────
  for (const key of [
    'marketingName', 'marketingScope', 'marketingConnect',
    'accountName', 'accountScope', 'accountConnect',
    'advertisers', 'advertiserStores', 'accounts', 'configuredYes',
  ]) {
    const occurrences = source.split(new RegExp(`^\\s*${key}:`, 'm')).length - 1;
    assert.strictEqual(occurrences, 5, `text key ${key} must be defined in zh, en, pt, es and ja (found ${occurrences})`);
  }

  // ── 加载逻辑：两个 status 并行读取 ────────────────────────────
  assert(source.includes('/tiktok/marketing/status'), 'marketing status is not loaded');
  assert(source.includes('/tiktok/account/status'), 'account status is not loaded');
  assert(source.includes('renderBusinessStatus('), 'business status renderer is not wired');
  // ── 营销卡列表：渲染器读取 status.advertisers 并展示店铺名称 ──────────
  assert(source.includes('status.advertisers'), 'marketing card does not read the advertiser list');
  assert(source.includes("t('advertiserStores')"), 'store-name row is not rendered');

  // ── 事件委托：两个按钮各自跳对的授权入口 ──────────────────────
  assert(source.includes("beginBusinessOAuth('marketing', '/tiktok/marketing/oauth/start')"),
    'the Marketing connect button is not wired');
  assert(source.includes("beginBusinessOAuth('account', '/tiktok/account/oauth/start')"),
    'the Accounts connect button is not wired');

  // ── 配置自检：三块配置各画各的，不混到别处 ────────────────────
  assert(source.includes("renderConfigBlock('platformMarketingConfig'"), 'marketing config block not rendered');
  assert(source.includes("renderConfigBlock('platformAccountConfig'"), 'account config block not rendered');

  console.log('Platform connections business cards tests: ok');
};

test();
