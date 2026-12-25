'use strict';

/**
 * 平台接入状态卡的异步名称补全缓存
 * ============================================================================
 * 背景：平台接入页的 /tiktok/marketing/status 与 /tiktok/account/status 原先
 *       为了显示广告账户名称 / 自有账号昵称，会同步请求 TikTok 外部接口。
 *       一旦出口网络抖动（例如 business-api.tiktok.com TLS 握手被重置），
 *       叠加共享退避重试，冷缓存状态接口会卡住 10~13 秒，前端整页停在「检查中…」。
 *
 * 策略：
 *   1. /status 只读缓存并立即返回；缓存未命中时后台异步补全，绝不阻塞页面。
 *   2. 后台抓取带硬超时（默认 1.5s），状态展示客户端不重试（maxAttempts=1）。
 *   3. 成功缓存 10 分钟；失败冷却 5 分钟，避免每 1 分钟重复打失败请求。
 *   4. 同一键并发只跑一个在途任务，防止频繁点「刷新状态」放大请求。
 *
 * 只读约束：本模块只做内存缓存与异步调度，不改变授权或统计口径。
 */

const SUCCESS_TTL_MS = 10 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 1500;

function createStatusMetaCache({
  fetchMeta,
  emptyValue = {},
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  successTtlMs = SUCCESS_TTL_MS,
  failureTtlMs = FAILURE_TTL_MS,
} = {}) {
  if (typeof fetchMeta !== 'function') throw new Error('fetchMeta is required');
  const cache = new Map();
  const inflight = new Map();

  /** 同步读缓存；未命中或已过期返回空值，不触发请求。 */
  function peek(id) {
    const hit = cache.get(id);
    return hit && hit.expiresAt > now() ? hit.value : emptyValue;
  }

  /** 读取（必要时抓取一次），带硬超时；供后台任务与单测使用。 */
  async function load(id) {
    const hit = cache.get(id);
    if (hit && hit.expiresAt > now()) return hit.value;
    if (inflight.has(id)) return inflight.get(id);

    const task = (async () => {
      let value = emptyValue;
      let ttlMs = failureTtlMs;
      let timer = null;
      try {
        const result = await Promise.race([
          Promise.resolve().then(() => fetchMeta(id)),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('TIKTOK_STATUS_META_TIMEOUT')), timeoutMs);
            if (timer.unref) timer.unref();
          }),
        ]);
        if (result && typeof result === 'object' && Object.keys(result).length) {
          value = result;
          ttlMs = successTtlMs;
        }
      } catch {
        // 名称补全是装饰信息，取不到就退回 null，不能拖垮状态接口。
      } finally {
        if (timer) clearTimeout(timer);
      }
      cache.set(id, { value, expiresAt: now() + ttlMs });
      return value;
    })();

    inflight.set(id, task);
    try {
      return await task;
    } finally {
      inflight.delete(id);
    }
  }

  /** 触发后台补全；不 await、不抛错，供 /status 调用。 */
  function schedule(id) {
    const hit = cache.get(id);
    if (hit && hit.expiresAt > now()) return;
    if (inflight.has(id)) return;
    load(id).catch(() => {});
  }

  return { peek, load, schedule, cache, inflight };
}

module.exports = {
  createStatusMetaCache,
  SUCCESS_TTL_MS,
  FAILURE_TTL_MS,
  DEFAULT_TIMEOUT_MS,
};
