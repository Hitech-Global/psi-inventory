'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TikTokAccountClient } = require('../src/tiktok-account-client');

test('Accounts client sends Access-Token and JSON-encodes fields', async () => {
  let call;
  const client = new TikTokAccountClient({
    fetchImpl: async (url, options) => {
      call = { url, options };
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { display_name: 'Owned' } }) };
    },
  });
  const data = await client.businessGet({
    accessToken: 'owned-token', businessId: 'owned-open-id', fields: ['display_name', 'followers_count'],
  });
  assert.equal(data.display_name, 'Owned');
  assert.equal(call.options.headers['Access-Token'], 'owned-token');
  const url = new URL(call.url);
  assert.equal(url.pathname, '/open_api/v1.3/business/get/');
  assert.equal(url.searchParams.get('business_id'), 'owned-open-id');
  assert.deepEqual(JSON.parse(url.searchParams.get('fields')), ['display_name', 'followers_count']);
});

test('Accounts client rejects non-business endpoints', async () => {
  const client = new TikTokAccountClient({ fetchImpl: async () => assert.fail('unexpected request') });
  await assert.rejects(client.request({ path: '/creator/search/', accessToken: 't' }), /Only Accounts business/);
});
