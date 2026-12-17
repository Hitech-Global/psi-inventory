'use strict';

/**
 * 平台上**没有**「列出直播场次」的端点。
 *
 * ★ 2026-12-05 用真令牌把候选路径逐个问过去（生产 Redis 印尼店）：
 *   /api/v2/livestream/get_session_list           → error_not_found
 *   /api/v2/livestream/get_live_session_list       → error_not_found
 *   /api/v2/livestream/get_shop_live_session_list  → error_not_found
 *   /api/v2/live/get_session_list                  → error_not_found
 *   /api/v2/video/get_live_session_list            → error_not_found
 *   而 get_session_detail / get_session_metric 答的是
 *   「Partner_id is invalid」—— 那是签名参数不对，
 *   **说明端点是在的**：能按 session_id 查单场，
 *   但列不出「这家店播过哪几场」。
 *
 * ★ 所以同步器不再去调一个必然 404 的路径，
 *   而是把「取不到」连同原因报回去 ——
 *   店铺的直播总览要走品牌主体（Brand Portal）的
 *   /api/v2/principal/get_shop_livestream_performance。
 */

const assert = require('assert');
const test = require('node:test');

const { ENDPOINTS } = require('../src/catalog');
const { ShopeeSyncService } = require('../src/sync-service');

test('the livestream session list is marked as having no such endpoint', () => {
  const endpoint = ENDPOINTS.liveSessionList;
  assert.ok(endpoint, 'the endpoint entry must still exist — it names the path');
  assert.strictEqual(endpoint.unavailable, 'NO_SUCH_ENDPOINT');
  assert.ok(endpoint.note, 'it must say why, and where the figures come from instead');
  assert.ok(
    endpoint.note.includes('get_shop_livestream_performance'),
    'the note must name the endpoint that does give the live overview',
  );
});

test('the livestream sync reports the gap instead of calling a path that is not there', async () => {
  let called = false;
  const service = new ShopeeSyncService({
    shopId: 1520133690,
    roleClients: {
      ONLINE: {
        client: {
          async userRequest() {
            called = true;
            throw new Error('the platform has no such endpoint');
          },
        },
        async getAccessToken() { return 'token'; },
      },
    },
  });

  const result = await service.syncLivestreams({
    userId: 1520943469,
    startDate: '2026-12-01',
    endDate: '2026-12-04',
  });

  assert.strictEqual(called, false, 'it must not make a request that can only fail');
  assert.strictEqual(result.sessionCount, 0);
  assert.strictEqual(result.unavailable, 'NO_SUCH_ENDPOINT');
  assert.ok(result.note, 'the reason must travel with the result');
});
