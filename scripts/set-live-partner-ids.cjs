'use strict';

/**
 * 把三个应用的 partner id 换成开放平台上的正式号。
 *
 * ★ 原因**：124xxxx 是测试号，Shopee 的授权页只认 204xxxx 那个正式号。
 *   之前填的是测试号，所以点「连接」过去 Shopee 回一句 invalid_partner_id。
 *
 * ★ 只改 id，不动 key —— id 和 key 是配对的，
 *   正式号要用正式的那把 key，那把 key 得从开放平台复制。
 *
 * 用法：node scripts/set-live-partner-ids.cjs <env 文件路径>
 */

const fs = require('fs');

const IDS = {
  SHOPEE_MARKETING_PARTNER_ID: '2045585',
  SHOPEE_STORE_OPS_BRAIN_PARTNER_ID: '2041936',
  SHOPEE_ORDER_ANALYSIS_PARTNER_ID: '2041187',
};

const envPath = process.argv[2];
if (!envPath) {
  console.error('用法: node scripts/set-live-partner-ids.cjs <env 文件路径>');
  process.exit(1);
}

const original = fs.readFileSync(envPath, 'utf8');
let text = original;
const changed = [];
for (const [name, value] of Object.entries(IDS)) {
  const pattern = new RegExp(`^(${name}=)(.*)$`, 'm');
  const match = text.match(pattern);
  if (!match) {
    console.log(`  跳过 ${name} —— 这一行不在文件里`);
    continue;
  }
  if (match[2].trim() === value) {
    console.log(`  ${name} 已经是 ${value} 了`);
    continue;
  }
  text = text.replace(pattern, `$1${value}`);
  changed.push(`${name}: ${match[2].trim()} → ${value}`);
}

// 备份，改回去时有个地方可看
const backup = `${envPath}.before-live-ids`;
fs.writeFileSync(backup, original, 'utf8');
fs.writeFileSync(envPath, text, 'utf8');

console.log(`\n已改 ${changed.length} 行:`);
for (const line of changed) console.log(`  · ${line}`);
console.log(`\n原文件备份在: ${backup}`);
console.log('★ partner key 还没换 —— 要去开放平台复制正式号那把 key。');
