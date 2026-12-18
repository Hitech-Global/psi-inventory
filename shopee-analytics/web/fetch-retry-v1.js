'use strict';

// 前端兜底重试：只针对幂等的 GET/HEAD 请求，在边缘 502/503/504 或网络抖动时自动再试。
//
// 真正消除 502 的是部署链路上的 edge-proxy（容器重建时把请求挂住等新容器起来），
// 这里是在浏览器侧再加一层保险：万一某一瞬间还是碰到网关 502，页面不会立刻
// 弹出「费用闭环读取失败：HTTP 502」这类报错，而是悄悄重试拿到正常数据。
//
// 刻意保持克制：
//   - 只重试 GET/HEAD（不会重复提交表单 / 上传 / 改设置）；
//   - 带 AbortSignal 的请求不重试（调用方要能立即取消）；
//   - 最多 3 次重试（300ms / 900ms / 2000ms 退避），最终仍失败就把最后一次结果原样交回。
(function installFetchRetry(global) {
  if (!global || typeof global.fetch !== 'function' || global.__fetchRetryInstalled) return;
  const nativeFetch = global.fetch.bind(global);
  const RETRY_STATUS = new Set([502, 503, 504]);
  const RETRYABLE_METHODS = new Set(['GET', 'HEAD']);
  const BACKOFF_MS = [300, 900, 2000];

  global.fetch = async function fetchWithRetry(input, init) {
    const method = String(
      (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET',
    ).toUpperCase();
    const hasSignal = Boolean(
      (init && init.signal) || (input && typeof input === 'object' && input.signal),
    );
    if (!RETRYABLE_METHODS.has(method) || hasSignal) return nativeFetch(input, init);

    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await nativeFetch(input, init);
        const canRetry = RETRY_STATUS.has(response.status) && attempt < BACKOFF_MS.length;
        if (!canRetry) return response;
        try { if (response.body && typeof response.body.cancel === 'function') await response.body.cancel(); } catch (_) { /* ignore */ }
      } catch (error) {
        if (attempt >= BACKOFF_MS.length) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, BACKOFF_MS[attempt]));
    }
  };
  global.__fetchRetryInstalled = true;
})(typeof window !== 'undefined' ? window : undefined);
