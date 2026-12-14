'use strict';

/**
 * 一轮多店同步的退出码。
 *
 * ★ 为什么要有 3 这个码
 *   以前只有两种：0 = 成功，非 0 = 失败。
 *   于是一家店出问题，**整轮 11 家店都被记成失败** ——
 *   而其余店的数据其实已经写进库里了。
 *   「这一轮白跑了」这句话与事实不符，运维看着只有一句
 *   "sync-all-shops.cjs exited with code 1"，
 *   既不知道是哪家店，也不知道是哪些步骤。
 *
 *   现在分三种：
 *     0 —— 全部成功
 *     3 —— **部分失败**：有店失败，其余店都成了。
 *          数据是写进去了的，只是有几家的某几个步骤没成
 *          （最常见的是某家店的授权过期、或撞上平台限流）。
 *          告警照响，但不把整轮判死 —— 否则调度器会把这一轮
 *          记成失败，而实际上大部分数据是好的。
 *     1 —— 整体失败：所有店都失败，或脚本本身崩了。
 *
 *   ★ 用 3 而不是复用 1，是因为 0/1 是进程退出码的传统含义
 *     （成功 / 一般错误），1 留给「真的整体失败」更不容易搞混。
 */
const PARTIAL_FAILURE_EXIT = 3;

/**
 * 一轮同步里，有几家店失败了。
 *
 * @param {Array<{ok?: boolean}>} summaries
 * @returns {{shopCount: number, okShopCount: number, failedShopCount: number, partialFailure: boolean}}
 */
function summariseOutcome(summaries = []) {
  const list = Array.isArray(summaries) ? summaries : [];
  const failed = list.filter(summary => summary && summary.ok === false);
  return {
    shopCount: list.length,
    okShopCount: list.length - failed.length,
    failedShopCount: failed.length,
    partialFailure: failed.length > 0 && failed.length < list.length,
  };
}

module.exports = { PARTIAL_FAILURE_EXIT, summariseOutcome };
