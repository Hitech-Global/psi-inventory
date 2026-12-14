'use strict';

/**
 * The two platform pages must be siblings, not nested.
 *
 * The window shows one page at a time by putting .hidden on the other,
 * and .hidden is display:none. If one page is a child of the other,
 * hiding one hides both — the reader sees a completely empty window.
 * That is exactly what happened on the TikTok tab: the Shopee panel was
 * never closed, so the TikTok panel ended up inside it.
 *
 * This parses the modal template the same way a browser would (a tag
 * stack) and checks the parent of each panel, rather than just looking
 * for a string that could be present even when the tags are wrong.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'web', 'platform-connections-ui-v1.js'),
  'utf8'
);

// The template that ensureModal() assigns to modal.innerHTML.
const start = source.indexOf('modal.innerHTML = `');
assert(start >= 0, 'the modal template is missing');
const bodyStart = start + 'modal.innerHTML = `'.length;
const end = source.indexOf('`;', bodyStart);
assert(end > bodyStart, 'the modal template is not terminated');
const html = source.slice(bodyStart, end)
  .replace(/<!--[\s\S]*?-->/g, '');           // comments are not elements

const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);
const TAG = /<(\/?)(div|section|details|button|p|span|ul|dl|nav|header|article|main|h[1-6]|label|select)\b([^>]*)>/gi;
const ID = /\bid="([^"]+)"/;

// Every element gets the id of the element it sits inside.
const parents = new Map();
const stack = [];
let match;
while ((match = TAG.exec(html)) !== null) {
  const closing = match[1] === '/';
  const tag = match[2].toLowerCase();
  if (VOID.has(tag)) continue;
  if (!closing) {
    const idMatch = ID.exec(match[3]);
    const id = idMatch ? idMatch[1] : null;
    parents.set(id || `@${TAG.lastIndex}`, stack.length ? stack[stack.length - 1].id : null);
    stack.push({ tag, id });
  } else {
    assert(stack.length > 0, `unexpected </${tag}> — the template closes more tags than it opens`);
    const top = stack.pop();
    assert.strictEqual(
      top.tag, tag,
      `</${tag}> closes a <${top.tag}> — the template tags are crossed`
    );
  }
}
assert.deepStrictEqual(stack, [], 'the modal template leaves unclosed elements');

for (const id of [
  'platformConnectionsBody',
  'platformPanelShopee',
  'platformPanelTiktok',
]) {
  assert(parents.has(id), `#${id} is missing from the modal template`);
}

assert.strictEqual(
  parents.get('platformPanelShopee'),
  'platformConnectionsBody',
  'the Shopee panel must be a direct child of the window body'
);
assert.strictEqual(
  parents.get('platformPanelTiktok'),
  'platformConnectionsBody',
  'the TikTok panel must be a sibling of the Shopee panel, not nested inside it'
);
assert.notStrictEqual(
  parents.get('platformPanelTiktok'),
  'platformPanelShopee',
  'nesting the TikTok panel inside the Shopee panel hides it whenever Shopee is hidden'
);

// showTab has to actually switch both pages, otherwise the sibling
// structure alone still cannot reveal the page the reader clicked.
assert(
  source.includes("panel.classList.toggle('hidden', panel.dataset.platformPanel !== tab)"),
  'showTab must toggle .hidden on every platform panel'
);

// A stray ">" on its own line silently swallowed the first rule after
// it. Keep the stylesheet free of that shape.
const css = fs.readFileSync(path.join(__dirname, '..', 'web', 'styles.css'), 'utf8');
assert(!/^\s*>\s*$/m.test(css), 'styles.css has a stray ">" selector that eats the next rule');
assert(css.includes('.connect-shell{'), '.connect-shell rule is missing from styles.css');

console.log('platform tabs structure: panels are siblings, tags balanced, stylesheet clean');
