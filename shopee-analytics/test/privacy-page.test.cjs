'use strict';

/**
 * The Privacy Policy is a published document with a fixed address:
 * https://analytics.hitechanalysis.top/Privacy
 *
 * Two things have to stay true. The address must be readable by someone who
 * has never logged in — an app review bot and a data subject both arrive
 * without a Feishu session — and the page must carry the whole document,
 * not a summary of it. The Word source has a cover sheet, a document
 * control section, a table of contents, eleven tables, numbered chapters,
 * sub-chapters and bullet lists; all of that is checked below.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const server = read('src/standalone-server.js');
const page = read('web/privacy.html');

const test = () => {
  // ── 1. The fixed address is a real route, outside the login wall ──
  const route = "app.get(['/Privacy', '/privacy']";
  const start = server.indexOf(route);
  assert(start !== -1, 'the fixed /Privacy route is missing');
  const end = server.indexOf('\n  app.get(', start + 1);
  const block = server.slice(start, end === -1 ? start + 500 : end);
  assert(!/requireWebSession|requireApiSession/.test(block),
    'the privacy page must stay reachable without a Feishu session');
  assert(block.includes('privacy.html'), 'the route must serve web/privacy.html');

  // ── 2. It is a self-contained document, not an app page ──
  assert(/<title>Privacy Policy<\/title>/.test(page),
    'the page title must be Privacy Policy');
  assert(!/<script\b/i.test(page),
    'a public policy page must not load application scripts');
  assert(!page.includes('/api/shopee-analytics'),
    'no business API belongs in this document');

  // ── 3. The document body was copied, not summarised ──
  const required = [
    'Shenzhen LiMarket Co., Ltd.',
    'Website, Merchant Services and TikTok Shop Data Analytics',
    'PP-2026-01',
    '11 December 2026',
    // ★ 2026-12-11 更新：联系邮箱统一改为 DPO 个人邮箱 martin@hitechasia.top
    //   （Word 源文档 12.11 版把 privacy@ 全部替换为 martin@）。
    'martin@hitechasia.top',
    'https://analytics.hitechanalysis.top/Privacy',
    'Document Control',
    'Table of Contents',
    '1  Introduction and Scope',
    '4  Personal Data We Collect',
    '17  Regional Addenda',
    'Appendix A  Sub-processor Register',
    '90 days after fulfilment, then pseudonymised',
    'To be confirmed',
    'End of document.',
  ];
  for (const text of required) {
    assert(page.includes(text), 'missing document text: ' + text);
  }

  // ── 4. The Word layout survived ──
  const count = pattern => (page.match(pattern) || []).length;
  assert(count(/<h1 class="doc-title"/g) === 1, 'there must be exactly one document title');
  assert(count(/<h2 class="section"/g) >= 20, 'chapter headings are missing');
  assert(count(/<h3 /g) >= 9, 'sub-chapter headings are missing');
  assert(count(/<table/g) >= 11, 'one or more of the eleven tables is missing');
  assert(count(/class="table-caption"/g) >= 10, 'table captions are missing');
  assert(count(/<ul class="doc-list">/g) >= 3, 'the bullet lists are missing');
  assert(count(/<li[ >]/g) >= 35, 'the table of contents and bullet items are missing');
  assert(count(/<thead>/g) >= 10, 'table header rows are missing');

  // Every table-of-contents entry has to land on a real section heading.
  const anchors = [...page.matchAll(/href="#(sec-[a-z0-9-]+)"/g)].map(m => m[1]);
  assert(anchors.length >= 27, 'the table of contents lost its links');
  for (const anchor of anchors) {
    assert(page.includes(`id="${anchor}"`), 'broken table-of-contents anchor: ' + anchor);
  }

  // Mail addresses and published URL stay clickable and correctly written.
  assert(page.includes('mailto:martin@hitechasia.top'), 'the privacy contact is not a mail link');
  // 旧地址必须彻底消失 —— 两个邮箱并存会让读者不知道该联系谁。
  assert(!page.includes('privacy@hitechasia.top'),
    'the retired privacy@hitechasia.top address is still present');
  assert(page.includes('<p class="doc-end">End of document.</p>'), 'the document ending is missing');

  // ★ 链接不得吞掉句末的标点
  //   正文写的是「…can be reached at martin@hitechasia.top.」，
  //   那个句点属于句子，不属于地址。若被包进 <a>，
  //   链接会变成 mailto:martin@hitechasia.top.，点开是错地址。
  //
  //   只查 href 的值 —— 不能连显示文本一起查：
  //   <a href="mailto:x@y">x@y</a>. 里句点在 </a> 之后，是正确的。
  const mailtoHrefs = [...page.matchAll(/href="mailto:([^"]*)"/g)].map(m => m[1]);
  for (const href of mailtoHrefs) {
    assert(!/[.,;:]\s*$/.test(href),
      'a mailto link swallowed its trailing punctuation: ' + href);
  }
  const urlHrefs = [...page.matchAll(/href="(https?:[^"]*)"/g)].map(m => m[1]);
  for (const href of urlHrefs) {
    assert(!/[.,;:]\s*$/.test(href),
      'a url link swallowed its trailing punctuation: ' + href);
  }
  assert(mailtoHrefs.length > 0, 'the page has no mail links at all');

  console.log('Privacy policy page tests: ok');
};

test();
