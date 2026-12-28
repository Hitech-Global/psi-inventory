'use strict';

/**
 * 每一个数是从哪来的。
 *
 * ★ 同一个指标可以有两个来源 ——
 *   销售额：店铺 BI 报表里有就用 BI 的，没有就用订单金额算；
 *   访客与点击：只有店铺 BI 报表里有，API 拿不到；
 *   退货与罚分：ERP 应用同步来的；
 *   联盟佣金：卖家中心导出的。
 *
 * ★ 而这些来源**可靠性不一样** ——
 *   API 同步的每天都有，导出导入的只到导入那天为止；
 *   导出导入的还可能只覆盖了其中一家店。
 *
 * ★ 所以页面上每个指标都要标出来源：
 *   读者看着一个数，要能知道它是实时取的还是某天导进来的，
 *   以及它到底覆盖了几天。
 *   不然「昨天的数比上个月涨了 20%」这句话，
 *   可能只是因为上个月的数据是另一批导入的。
 *
 * ★ 来源的写法 ——
 *   'api'      —— 应用同步来的，会自己更新
 *   'import'   —— 卖家中心导出后导入的，只到导入那天
 *   'mixed'    —— 两种都有，用了其中一种（要说是哪一种）
 *   'pending'  —— 同一份报表还没导入，缺的是导入动作，不是这个值本身
 *   'none'     —— 没有数
 */

const SOURCE_LABELS = Object.freeze({
  api: 'API 同步',
  import: '导出导入',
  mixed: '部分导出',
  pending: '待导入',
  none: '没有数据',
});

const SOURCE_HINTS = Object.freeze({
  api: '由应用同步取得，会自己更新',
  import: '由卖家中心导出后导入，只到导入那天为止',
  mixed: '一部分来自导出，一部分来自同步',
  pending: '来自卖家中心的店铺数据报表，需导入该报表后才有数',
  none: '这一项现在没有数',
});

/**
 * 总览页上每个指标的来源。
 *
 * ★ 判断的依据是**这个数实际取自哪里**，不是这家店接了哪些应用 ——
 *   接了广告应用不等于广告数据已经取回来了。
 */
function metricSources(row = {}, options = {}) {
  const shopBiAvailable = Boolean(row.shopBiAvailable);
  const hasBi = shopBiAvailable && row.sales !== null && row.sales !== undefined;
  const hasOrders = options.orderFallback !== false;

  // ★ 这五项其实来自同一份卖家中心「店铺数据」报表 ——
  //   报表整份没导进来时，不能把其中两项说成「导出导入」（像只差导入），
  //   另三项说成「没有数据」。缺的是同一个导入动作，标成同一个「待导入」。
  //   ★ 只在店铺诊断页明确传入时使用；总览页沿用原来的细分口径。
  if (options.shopBiMissing) {
    return {
      sales: 'pending',
      orders: 'pending',
      productClicks: 'pending',
      clickToOrder: 'pending',
      aov: 'pending',
    };
  }

  const sources = {
    // 销售额：BI 报表里有就用 BI 的，否则用订单金额。
    sales: hasBi ? 'api' : (hasOrders ? 'import' : 'none'),
    // 订单：同理。
    orders: hasBi ? 'api' : (hasOrders ? 'import' : 'none'),
    // 商品点击与访客：只有 BI 报表里有，API 拿不到。
    productClicks: hasBi ? 'api' : 'none',
    // 点击→订单：由上面两个算出来，所以跟着它们走。
    clickToOrder: hasBi ? 'api' : 'none',
    // 客单价：销售额 ÷ 订单。
    aov: hasBi ? 'api' : 'none',
  };

  // ★ 但 BI 报表本身可能是导入来的 ——
  //   库里那 93 天就是卖家中心导出的，
  //   而它填在 BI 报表那张表里，接口调用返回的时候分不出来。
  //   所以要看它是什么时候进来的。
  if (hasBi && options.biIsImported) {
    for (const key of Object.keys(sources)) {
      if (sources[key] === 'api') sources[key] = 'import';
    }
  }

  return sources;
}

/**
 * BI 报表里的数是同步来的，还是导进来的。
 *
 * ★ 判据是**导入的痕迹** ——
 *   一次导入会把一批日期的行在**同一瞬间**写进去，
 *   于是这些行的写入时间挨得极近；
 *   而应用同步是每天一次，每天的写入时间各不相干。
 *
 * ★ 所以看两件事 ——
 *   写这些行用了多久（跨度小 → 一次写入）；
 *   以及最后一次写入离最后那一天的数据有多久
 *   （隔得久 → 之后没再更新 → 不是自己在同步）。
 *
 * @param {object} facts
 * @param {number} facts.rowCount       写进去多少行
 * @param {number} facts.distinctWrites 写入时刻有几个不同的值
 * @param {number} facts.writeSpanSeconds 写入时刻跨度多少秒
 * @param {number} facts.latestWriteAt  最后一次写入的时刻
 * @param {number} facts.lastDataDate   数据覆盖的最后一天
 */
function biIsImported(facts = {}) {
  const {
    rowCount = 0,
    distinctWrites = 0,
    writeSpanSeconds = 0,
    latestWriteAt = null,
    lastDataDate = null,
    // ★ 表里写着来源 ——
    //   有它就用它，别去猜。
    exportedRows = 0,
    apiRows = 0,
  } = facts;
  if (!rowCount) return false;

  // ★ 来源是明写的，就用它 ——
  //   全是导进来的，那就是导进来的；
  //   有接口来的，那就不算全是导入。
  //   ★ 写入痕迹只能看出「是一次性写完的」，
  //   而一次同步碰上网络中断也会写两批 ——
  //   那种情况痕迹会误判，来源不会。
  if (exportedRows > 0 || apiRows > 0) {
    return apiRows === 0;
  }

  // ★ 一次写入 —— 所有行在几秒内写完。
  if (distinctWrites <= 1 && writeSpanSeconds <= 60) return true;
  // ★ 或者写得很集中（一天里挤着写完），也像导入。
  if (rowCount >= 5 && distinctWrites <= 3 && writeSpanSeconds <= 300) return true;

  // ★ 数据停在很久以前，之后没再写过 —— 那就不是自己在同步。
  if (latestWriteAt && lastDataDate) {
    const writeMs = new Date(latestWriteAt).getTime();
    const dataMs = new Date(lastDataDate).getTime();
    if (Number.isFinite(writeMs) && Number.isFinite(dataMs)) {
      const gapDays = (writeMs - dataMs) / 86400000;
      // 写完隔了超过两天还没有新的一天进来，就不是自动同步。
      if (gapDays > 2) return true;
    }
  }
  return false;
}

/**
 * 一次说清：这一组数里，有几个来自 API、几个来自导出。
 */
function sourceSummary(sources = {}) {
  const values = Object.values(sources).filter(Boolean);
  if (!values.length) return { kind: 'none', apiCount: 0, importCount: 0 };
  const apiCount = values.filter(value => value === 'api').length;
  const importCount = values.filter(value => value === 'import' || value === 'mixed').length;
  const pendingCount = values.filter(value => value === 'pending').length;
  if (!apiCount && !importCount && pendingCount) {
    return { kind: 'pending', apiCount: 0, importCount: 0, pendingCount };
  }
  if (apiCount && importCount) return { kind: 'mixed', apiCount, importCount, pendingCount };
  if (apiCount) return { kind: 'api', apiCount, importCount: 0, pendingCount };
  if (importCount) return { kind: 'import', apiCount: 0, importCount, pendingCount };
  return { kind: 'none', apiCount: 0, importCount: 0, pendingCount };
}

function sourceLabel(kind) {
  return SOURCE_LABELS[kind] || SOURCE_LABELS.none;
}

function sourceHint(kind) {
  return SOURCE_HINTS[kind] || SOURCE_HINTS.none;
}

module.exports = {
  SOURCE_LABELS,
  SOURCE_HINTS,
  metricSources,
  sourceSummary,
  sourceLabel,
  sourceHint,
  biIsImported,
};
