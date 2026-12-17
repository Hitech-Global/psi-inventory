'use strict';

/**
 * 视频接口的参数必须是平台要的那样。
 *
 * ★ 2026-12-05 用真令牌在生产印尼店实测出来的事实：
 *   get_overview_performance
 *     period_type 必填：Day | Week | Month | Last7d | Last15d | Last30d
 *     end_date 必填："YYYY-MM-DD"，且**必须早于当天**
 *       （Week 要 end_date 是周日，Month 要是月末）
 *     → 以前只传 start_date / end_date，平台答「periodType is Illegal」。
 *   get_video_performance_list
 *     page_no / page_size（**上限 20**）/ period_type / end_date /
 *     order_by（Views | Likes | Comments | AvgViewsDuration）/ sort（asc | desc）
 *     → 以前传的是 start_date / end_date / page_size=50，两样都不对。
 */

const assert = require('assert');
const test = require('node:test');

const { fetchVideoOverview, fetchVideoList } = require('../src/sync-video');

function recorder() {
  const calls = [];
  const client = {
    async userRequest({ path, query }) {
      calls.push({ path, query });
      return { response: { key_metric: {}, engagement: {}, fetched_date_range: '2026-12-04' } };
    },
  };
  return { client, calls };
}

test('the overview asks for one day, in the words the platform uses', async () => {
  const { client, calls } = recorder();
  await fetchVideoOverview({
    client, userId: 1520943469, accessToken: 'token', startDate: '2026-12-04', endDate: '2026-12-04',
  });
  assert.strictEqual(calls.length, 1);
  const query = calls[0].query;
  assert.strictEqual(query.period_type, 'Day');
  assert.strictEqual(query.end_date, '2026-12-04');
  assert.ok(!('start_date' in query), 'the platform does not take a start date here');
});

test('the video list asks in the words the platform uses', async () => {
  const { client, calls } = recorder();
  await fetchVideoList({
    client, userId: 1520943469, accessToken: 'token',
    startDate: '2026-12-04', endDate: '2026-12-04', pageNo: 2, pageSize: 50,
  });
  const query = calls[0].query;
  assert.strictEqual(query.page_no, 2);
  assert.strictEqual(query.period_type, 'Last30d');
  assert.strictEqual(query.end_date, '2026-12-04');
  assert.strictEqual(query.order_by, 'Views');
  assert.strictEqual(query.sort, 'desc');
  assert.ok(!('start_date' in query));
});

test('the page size never goes above what the platform allows', async () => {
  const { client, calls } = recorder();
  await fetchVideoList({
    client, userId: 1520943469, accessToken: 'token',
    startDate: '2026-12-04', endDate: '2026-12-04', pageNo: 1, pageSize: 500,
  });
  assert.strictEqual(calls[0].query.page_size, 20);
});
