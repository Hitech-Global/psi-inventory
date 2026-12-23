'use strict';

(() => {
  const STORAGE_KEY = 'shopee-analytics-locale';
  const UI_STATE_KEY = 'shopee-analytics-locale-ui-state';
  // 由 i18n-langs-v1.js 提供的新语言（id/th/vi）词典与元信息；可能在旧页面未引入。
  // 放进具名函数读取：i18n-langs-v1.js 在本脚本之前以 defer 加载，执行时全局已就绪。
  function readLangs() { return window.ShopeeI18nLangs || null; }
  const LANGS = readLangs();
  const extraMeta = LANGS && LANGS.META;
  const LANG_TAGS = Object.freeze({
    zh: 'zh-CN', en: 'en', pt: 'pt', es: 'es',
    ...(extraMeta ? extraMeta.langTag : {}),
  });
  const SUPPORTED = new Set(['zh', 'en', 'pt', 'es', ...(extraMeta ? Object.keys(extraMeta.langTag) : [])]);
  const TITLES = Object.freeze({
    en: 'Shopee Operations Analytics',
    pt: 'Análise de Operações Shopee',
    es: 'Analítica de Operaciones Shopee',
    ...(extraMeta ? extraMeta.title : {}),
  });
  const requested = localStorage.getItem(STORAGE_KEY);
  let locale = SUPPORTED.has(requested) ? requested : 'zh';
  const originalText = new WeakMap();
  const originalAttrs = new WeakMap();
  const defaultTitle = document.title || '电商运营系统';
  document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';

  const EXACT = new Map([
    ['电商运营系统', 'E-Commerce Operations System'],
    ['收起', 'Collapse'],
    ['展开', 'Expand'],
    ['紧凑', 'Compact'],
    ['舒适', 'Comfortable'],
    ['国家 × 品牌 × 店铺统一管理；先看经营，再下钻广告组与 SKU。', 'Country × Brand × Shop management; start with business performance, then drill down to ads and SKUs.'],
    ['检查数据源…', 'Checking data sources…'],
    ['经营总览', 'Business Overview'],
    ['店铺诊断', 'Shop Diagnosis'],
    ['广告诊断', 'Ads Diagnosis'],
    // ★ 下面这几条以前没在表里 ——
    //   所以切成英文时它们还是中文，
    //   一个英文的侧栏里夹着几个中文项，
    //   看着像是没做完。
    ['流量漏斗', 'Traffic Funnel'],
    ['ERP 数据', 'ERP Data'],
    ['店铺健康', 'Store Health'],
    ['视频与直播', 'Video & Livestream'],
    ['经营数据', 'Business Data'],
    ['达人概览', 'Creator Overview'],
    ['用户管理', 'User Management'],
    ['角色管理', 'Role Management'],
    ['数据状态', 'Data Health'],
    // ★ 那张表把次要列收起来了 ——
    //   这两句是收起与展开时按钮上写的。
    ['显示全部指标', 'Show all metrics'],
    ['收起次要指标', 'Hide extra metrics'],
    // ★ 授权出错时说的那几句话 ——
    //   每句单独一行，i18n 的对照表是整串精确匹配，
    //   拼在同一个文本节点里的后缀不会被翻译。
    ['授权未完成', 'The authorization did not finish'],
    ['你的登录状态已过期，请重新登录后再授权', 'Your sign-in has expired — sign in again before authorizing'],
    ['授权链接已过期，请重新点一次「连接」', 'The authorization link has expired — click Connect again'],
    ['这个授权链接已经用过了，请重新点一次「连接」', 'This authorization link has already been used — click Connect again'],
    ['这个授权链接对不上，请重新点一次「连接」', 'This authorization link does not match — click Connect again'],
    ['平台没有把授权码送回来', 'The platform did not send an authorization code back'],
    ['Shopee 拒绝了这次授权', 'Shopee refused this authorization'],
    ['Shopee 返回的授权结果无法识别', 'The authorization result from Shopee could not be read'],
    ['用授权码换取令牌时失败', 'Exchanging the authorization code for a token failed'],
    ['授权的店铺与本系统已配置的店铺不一致', 'The authorized shop is not one of the shops configured here'],
    ['这个应用还没有配置 partner id / partner key', 'This application has no partner id / partner key configured'],
    ['不知道这个应用', 'Unknown application'],
    ['这个应用在后台登记的回调域名不是我们的', 'The redirect domain registered for this application is not ours'],
    ['这个应用的授权被停用了', 'Authorization for this application is turned off'],
    // ★ 订单页
    ['订单', 'Orders'],
    ['订单总数', 'Orders'],
    ['已付款', 'Paid'],
    ['已取消', 'Cancelled'],
    ['取消率', 'Cancellation rate'],
    ['营业额', 'Sales'],
    ['客单价', 'Average order value'],
    ['没有拿到金额', 'No amount was reported'],
    ['平台上给到的订单 —— 多少单、多少钱、取消了多少，按天和按状态分开看。', 'The orders the platform reported — how many, how much, how many cancelled, by day and by status.'],
    ['按状态', 'By status'],
    ['点一个状态，下面的订单明细就只看它。', 'Click a status and the orders below show only that one.'],
    ['按天', 'By day'],
    ['取消掉的订单不算营业额，所以金额那一列只算没取消的。', 'Cancelled orders are not sales, so the amount column counts only the ones that were not cancelled.'],
    ['订单明细', 'Order details'],
    ['订单号', 'Order number'],
    ['下单时间', 'Placed at'],
    ['商品数', 'Items'],
    ['状态', 'Status'],
    ['金额', 'Amount'],
    ['币种', 'Currency'],
    ['占比', 'Share'],
    ['上一页', 'Previous page'],
    ['下一页', 'Next page'],
    ['已完成', 'Completed'],
    ['已发货', 'Shipped'],
    ['待确认收货', 'To confirm receipt'],
    ['待发货', 'To ship'],
    ['待出货', 'Ready to ship'],
    ['待付款', 'Unpaid'],
    ['待退货', 'To return'],
    ['取消中', 'Cancelling'],
    ['退货中', 'Returning'],
    ['待处理', 'Pending'],
    ['没有符合筛选条件的店铺', 'No shops match the filters'],
    ['这个区间没有订单。', 'No orders in this period.'],
    ['授权没有走完 —— 浏览器没有回到这个系统', 'The authorization did not finish — the browser never came back'],
    ['每一次浏览器都停在别处，没有回到我们的回调地址。如果它停在开放平台的页面上，说明那个应用在后台登记的「Redirect URL」不是我们的地址，它没地方可回。请把这个应用的「Redirect URL」登记成：', 'Each time the browser ended somewhere else instead of at our callback. If it ended on the platform\'s own page, the "Redirect URL" registered for this application is not our address, so it had nowhere to send you. Register this in the application\'s "Redirect URL" box:'],
    ['（这里填完整地址，不是上面那个只填域名的框；域名在上方那个「回调域名」里。）', '(The full address goes here — not in the domain-only box above; the domain is the one shown further up.)'],
    ['平台接入', 'Platform Connections'],
    ['店铺接口', 'Shop Connections'],
    ['Shopee', 'Shopee'],
    ['TikTok', 'TikTok'],
    ['设置', 'Settings'],
    ['ERP 已连接', 'ERP connected'],
    ['Brand Portal 已连接', 'Brand Portal connected'],
    ['TikTok Shop 已连接', 'TikTok Shop connected'],
    ['授权未完成', 'Authorization did not complete'],
    ['国家', 'Country'], ['全部国家', 'All Countries'],
    ['品牌', 'Brand'], ['全部品牌', 'All Brands'],
    ['店铺', 'Shop'], ['全部店铺', 'All Shops'],
    ['开始日期', 'Start Date'], ['结束日期', 'End Date'],
    ['读取数据', 'Load Data'], ['读取分析', 'Load Analysis'], ['生成分析', 'Generate Analysis'], ['刷新全部', 'Refresh All'], ['刷新单店', 'Refresh Shop'], ['重置', 'Reset'],
    ['等待数据。', 'Waiting for data.'], ['等待数据', 'Waiting for data'], ['等待', 'Waiting'],
    ['正在读取店铺配置…', 'Loading shop configuration…'], ['读取店铺状态中…', 'Loading shop status…'],
    ['经营变化诊断', 'Business Change Diagnosis'],
    ['与上一等长周期比较；这里显示经营信号，不把相关变化直接当作因果。', 'Compared with the previous equal-length period; signals show correlated changes, not assumed causation.'],
    ['国家 × 品牌汇总', 'Country × Brand Summary'],
    ['先看业务板块，再下钻到具体店铺。金额仍按当地币种展示。', 'Review business segments first, then drill down to shops. Monetary values remain in local currency.'],
    ['店铺经营矩阵', 'Shop Performance Matrix'],
    ['按国家、品牌和店铺比较；跨币种金额不会直接相加。', 'Compare by country, brand and shop; amounts in different currencies are not summed directly.'],
    ['币种', 'Currency'], ['销售额', 'Sales'], ['销售变化', 'Sales Change'], ['订单', 'Orders'],
    ['广告占比', 'Ad Spend Ratio'], ['销售金额占比', 'GMV Share'], ['退款金额', 'Refund Amount'],
    ['主要信号', 'Primary Signal'], ['退货/退款', 'Returns / Refunds'],
    ['销售额变化', 'Sales Change'], ['商品点击变化', 'Product Click Change'], ['点击→订单', 'Click → Order'],
    ['客单价变化', 'AOV Change'], ['估算非广告归因销售变化', 'Estimated Non-Ad Sales Change'], ['广告GMV变化', 'Ad GMV Change'],
    ['店铺诊断需要选择单个店铺', 'Shop Diagnosis requires one shop'],
    ['先按国家/品牌筛选，再选择具体店铺。', 'Filter by country/brand first, then select a shop.'],
    ['店铺经营诊断', 'Shop Performance Diagnosis'], ['与上一等长周期比较。', 'Compared with the previous equal-length period.'],
    ['每日经营趋势', 'Daily Business Trend'],
    ['双日和每月25日单独标记，避免把活动日直接当普通日基线。', 'Double-day campaigns and the 25th are flagged separately so event days are not treated as ordinary-day baselines.'],
    ['日期', 'Date'], ['事件', 'Event'], ['商品点击', 'Product Clicks'], ['客单价', 'AOV'],
    ['估算非广告归因销售', 'Estimated Non-Ad Sales'], ['商品经营矩阵', 'Product Performance Matrix'],
    ['商品总表现 × 广告表现；有 Product Card 时会补充总 CVR / 加购率。', 'Product performance × ad performance; Product Card adds total CVR / Add To Cart Rate when available.'],
    ['商品', 'Product'], ['总销售额', 'Total Sales'], ['总订单', 'Total Orders'], ['商品总转化率', 'Total Product Conversion Rate'],
    ['直接销售金额占比', 'Direct GMV Share'], ['保本ROAS', 'Break-even ROAS'], ['估算非直接归因销售', 'Estimated Non-Direct Sales'], ['商品信号', 'Product Signal'],
  ]);
  [
    ['广告诊断需要选择单个店铺', 'Ads Diagnosis requires one shop'],
    ['国家/品牌可以先筛选，再从“店铺”选择具体店铺。', 'Filter by country/brand first, then select a specific shop.'],
    ['单品广告', 'Single Product Ad'], ['广告组', 'Ad Group'], ['全店推', 'Shop GMV Max'],
    ['广告 Campaign', 'Ad Campaign'], ['按花费排序；点击查看所选周期诊断。', 'Sorted by Expense; click to view diagnosis for the selected period.'],
    ['广告组诊断', 'Ad Group Diagnosis'], ['选择左侧 Campaign。', 'Select a Campaign on the left.'],
    ['还没有选择 Campaign', 'No Campaign selected'],
    ['系统会按订单量 → ROAS → Funnel → SKU结构 → Action 分析。', 'The system analyzes Orders → ROAS → Funnel → SKU Structure → Action.'],
    ['Campaign 明细', 'Campaign Details'], ['单品广告 · Shopee API', 'Single Product Ad · Shopee API'],
    ['全店推 · Shopee API', 'Shop GMV Max · Shopee API'],
    ['广告组明细', 'Ad Group Details'],
    ['Shopee Ad Group 导出字段顺序 · 数据日期 / 商品数为系统补充', 'Shopee Ad Group export column order · Data Date / Product Count are system-added'],
    ['批量导入', 'Batch Import'], ['关闭', 'Close'],
    ['批量导入广告组', 'Batch Import Ad Groups'],
    ['先 preview 全部文件；只有全部通过正式范围校验后才可确认。', 'Preview all files first; confirmation is enabled only after every file passes formal scope validation.'],
    ['拖拽或选择 CSV / XLSX 文件', 'Drag or select CSV / XLSX files'],
    ['Preview 全部文件', 'Preview All Files'], ['确认批量导入', 'Confirm Batch Import'], ['继续导入未完成文件', 'Resume Unfinished Imports'],
    ['尚未选择文件。Preview 不会写入数据。', 'No files selected. Preview does not write data.'],
    ['注册新店铺 · Manual Import Only', 'Register New Shop · Manual Import Only'],
    ['注册店铺并继续', 'Register Shop and Continue'],
    ['全部店铺数据状态', 'All Shop Data Health'],
    ['先看哪个国家 / 品牌 / 店铺出现同步或 Token 异常，再下钻单店详情。', 'Identify sync or token issues by country / brand / shop, then drill into shop details.'],
    ['最后同步', 'Last Sync'], ['错误', 'Errors'], ['提醒', 'Warnings'],
    ['检查 API 同步、新鲜度与 Token 状态。', 'Check API sync, freshness and token status.'],
    ['历史数据完整度', 'History Coverage'], ['未配置起始日期', 'Start date not configured'],
    ['每日明细', 'Daily Details'], ['店铺级 Product Ads 汇总 · 环比上一日', 'Shop-level Product Ads summary · vs previous day'],
    ['等待店铺', 'Waiting for shop'], ['暂无API汇总', 'No API summary'],
    ['请选择单个店铺与日期范围。', 'Select one shop and a date range.'],
    ['当前周期暂无 Product Card 店铺级汇总。', 'No shop-level Product Card summary for the current period.'],
    ['选择店铺后读取 Product Card 总览。', 'Select a shop to load the Product Card overview.'],
    ['商品广告总览与下钻', 'Product Ads overview and drill-down'],
    ['总览', 'Overview'], ['商品明细', 'Product Details'], ['下一步', 'Next Step'],
    ['继续观察。', 'Continue observing.'], ['正在读取 Campaign 明细...', 'Loading Campaign details...'],
    ['单品广告明细', 'Single Product Ad Details'], ['广告明细', 'Ad Details'], ['关闭明细', 'Close details'],
    ['广告状态', 'Ad Status'], ['全部', 'All'], ['进行中', 'Ongoing'], ['暂停中', 'Paused'], ['已结束', 'Ended'], ['已删除', 'Deleted'],
    ['当前状态筛选没有单品广告。', 'No Single Product Ads match the selected status.'],
    ['当前状态筛选没有广告组。', 'No Ad Groups match the selected status.'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));
  [
    ['下一步动作', 'Next Actions'],
    ['按利润约束、订单量和 SKU 结构生成；作为验证动作，不替代人工决策。', 'Generated from profit constraints, order volume and SKU structure; use as validation actions, not as a replacement for human decisions.'],
    ['普通日 BASELINE', 'Ordinary Day BASELINE'], ['双日 / 25日 EVENT', 'Double Day / 25th EVENT'],
    ['SKU 赛马', 'SKU Competition'],
    ['Direct 指标优先判断商品自身；Broad 用于看广告组整体贡献。', 'Use Direct metrics to judge the product itself first; Broad reflects overall ad contribution.'],
    ['状态', 'Status'], ['内部A/B/C', 'Internal A/B/C'], ['放大资格', 'Scale Eligibility'],
    ['最低可接受ROAS', 'Minimum Acceptable ROAS'], ['花费占比', 'Expense Share'], ['平台预估ROAS', 'Platform Estimated ROAS'],
    ['SKU 时间线', 'SKU Timeline'],
    ['点击上面的 SKU，查看 Voucher / Discount / 退款 / 平台预估 ROAS / 操作记录。', 'Click a SKU above to view Voucher / Discount / Refund / Platform Estimated ROAS / operation history.'],
    ['选择一个 SKU 查看时间线。', 'Select a SKU to view the timeline.'],
    ['等待成熟度证据。', 'Waiting for maturity evidence.'],
    ['目标达成', 'Target Met'], ['盈利但低于目标', 'Profitable but Below Target'], ['低于保本', 'Below Break-even'],
    ['盈利但广告占比超限', 'Profitable but Over Ad Spend Limit'], ['目标未设置', 'Target Not Set'],
    ['广告占比正常', 'Ad Spend Ratio Within Limit'], ['广告占比超限', 'Ad Spend Ratio Over Limit'],
    ['暂无归因GMV', 'No Attributed GMV'], ['订单参考量达标', 'Order Reference Met'], ['订单量不足', 'Low Order Volume'],
    ['主力候选', 'Core Candidate'], ['保留探索', 'Keep Exploring'], ['探索样本不足', 'Insufficient Exploration Sample'],
    ['高风险空烧', 'High-risk Spend with Zero Orders'], ['商品优化候选', 'Product Optimization Candidate'],
    ['零订单继续测试', 'Continue Testing with Zero Orders'], ['零订单 / 缺少AOV', 'Zero Orders / Missing AOV'],
    ['继续观察', 'Continue Observing'], ['学习期', 'Learning'], ['收敛观察期', 'Converging'], ['稳定期', 'Stable'], ['长期未稳定', 'Long-term Unstable'],
    ['普通日', 'Ordinary Day'], ['双日', 'Double Day'], ['25日', '25th'],
    ['暂无经营变化信号。', 'No business change signals.'],
    ['等待周期对比数据。', 'Waiting for period comparison data.'],
    ['当前筛选没有国家 × 品牌汇总数据。', 'No Country × Brand summary data for the current filters.'],
    ['这个周期没有每日店铺数据。', 'No daily shop data for this period.'],
    ['当前周期没有商品层数据。', 'No product-level data for the current period.'],
    ['当前周期暂无广告组数据。', 'No Ad Group data for the current period.'],
    ['这个广告组没有保存商品层明细。', 'No saved product-level details for this Ad Group.'],
    ['当前周期没有 GMS 商品层表现。', 'No GMS product-level performance for the current period.'],
    ['当前周期没有全店推 Campaign 数据。', 'No Shop GMV Max Campaign data for the current period.'],
    ['当前周期没有可展示的全店推商品表现。', 'No Shop GMV Max product performance available for display.'],
    ['全店推商品明细暂时读取失败。', 'Shop GMV Max product details could not be loaded.'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));
  [
    ['只读分析服务正常', 'Read-only analytics service healthy'], ['分析服务不可用', 'Analytics service unavailable'],
    ['从未', 'Never'], ['未知', 'Unknown'], ['最新', 'Fresh'], ['待刷新', 'Refresh Due'], ['已过期', 'Stale'], ['无数据', 'No Data'],
    ['未配置', 'Not Configured'], ['正常', 'Healthy'], ['失败', 'Failed'], ['未确认', 'Unconfirmed'], ['需处理', 'Action Needed'],
    ['店铺数', 'Shops'], ['总订单', 'Total Orders'], ['总销量', 'Total Units Sold'], ['退货/退款单', 'Returns / Refunds'],
    ['来自 Shop BI', 'From Shop BI'], ['广告归因', 'Ad-attributed'], ['退款', 'Refund'],
    ['所选范围没有金额数据。', 'No monetary data for the selected scope.'],
    ['当前筛选没有店铺诊断数据。', 'No shop diagnosis data for the current filters.'], ['当前筛选没有店铺数据。', 'No shop data for the current filters.'],
    ['当前为单一币种，可直接比较金额与广告效率。', 'The current scope uses one currency, so amounts and ad efficiency are directly comparable.'],
    ['当前包含多个币种：金额按币种分别汇总，不直接做跨币种 GMV / ROAS 合计。', 'Multiple currencies are present: amounts are summarized by currency and cross-currency GMV / ROAS are not combined.'],
    ['未配置', 'Not Configured'], ['暂无经营变化信号。', 'No business change signals.'],
    ['有花费无订单', 'Spend with No Orders'], ['低于Target', 'Below Target'], ['订单样本较充分', 'Order Sample Sufficient'], ['继续积累样本', 'Keep Building Sample'],
    ['关联商品', 'Linked Product'], ['当前自动选品', 'Current Auto-selected Products'], ['无Target', 'No Target'],
    ['仅真实Membership', 'Real Membership Only'], ['不假设永远只有1个', 'Does not assume only one product'],
    ['当前没有可用的真实 Membership 快照；系统不会用广告表现反推自动选品。', 'No real Membership snapshot is available; the system does not infer auto-selected products from ad performance.'],
    ['读取中', 'Loading'], ['读取失败', 'Load Failed'], ['错误', 'Error'],
    ['当前没有结构性动作，继续观察完整周期。', 'No structural action now; continue observing a full period.'],
    ['最近结构性操作未触发冷却阻断。', 'Recent structural changes did not trigger a cooldown block.'],
    ['数据覆盖未发现明显异常。', 'No obvious data-coverage issue detected.'],
    ['没有商品层数据。', 'No product-level data.'], ['这个周期没有已记录的运营事件。', 'No recorded operational events in this period.'],
    ['加入广告组', 'Added to Ad Group'], ['移出广告组', 'Removed from Ad Group'],
    ['正常店铺', 'Healthy Shops'], ['异常店铺', 'Shops with Issues'], ['提醒数量', 'Warnings'], ['覆盖国家', 'Countries Covered'], ['最近NAS备份', 'Latest NAS Backup'],
    ['恢复验证尚未记录', 'Restore verification not recorded'], ['同步链路无严重错误；仍请关注单个数据源的新鲜度。', 'No critical sync-chain errors; continue monitoring individual source freshness.'],
    ['发现需要处理的数据连接问题，诊断结论可能不完整。', 'Data connection issues require attention; diagnosis may be incomplete.'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  [
    ['1 直接转化', '1 Direct Conversions'], ['2 ROAS/盈亏', '2 ROAS / Profitability'], ['3 SKU分配', '3 SKU Allocation'],
    ['4 CTR/CVR', '4 CTR/CVR'], ['5 Signal×Confidence', '5 Signal × Confidence'], ['6 Action', '6 Action'],
    ['当前阶段', 'Current Stage'], ['稳定证据', 'Stability Evidence'], ['SKU花费日均变动', 'Avg Daily SKU Spend Change'],
    ['直接转化样本', 'Direct Conversion Sample'], ['SKU花费分配', 'SKU Spend Allocation'], ['订单来源持续性', 'Order Source Continuity'],
    ['CVR稳定性', 'CVR Stability'], ['ROAS稳定性', 'ROAS Stability'], ['扩量承接', 'Scale Absorption'],
    ['当前卡点', 'Current Blockers'], ['已形成证据', 'Evidence Established'], ['暂无主要稳定性卡点', 'No major stability blocker'], ['继续累计数据', 'Keep accumulating data'],
    ['连续主力 SKU', 'Continuous Core SKU'], ['主力连续率', 'Core Continuity'], ['扩量 CVR 保持', 'Scale CVR Retention'], ['扩量 ROAS 保持', 'Scale ROAS Retention'],
    ['商品层花费覆盖', 'Product-level Spend Coverage'], ['成员 Performance 覆盖', 'Member Performance Coverage'], ['广告组成员', 'Ad Group Members'], ['有表现商品', 'Products with Performance'],
    ['STRUCTURAL ACTION GATES · 结构性动作前置条件', 'STRUCTURAL ACTION GATES · Preconditions'], ['允许受控验证', 'Controlled Validation Allowed'], ['当前阻断', 'Currently Blocked'],
    ['操作观察期', 'Operation Observation Period'], ['可受控验证', 'Controlled Validation'], ['暂不放大', 'Do Not Scale Yet'],
    ['商品自身保本ROAS；0表示尚未配置', 'Product break-even ROAS; 0 means not configured'],
    ['内部分析模型，不是 Shopee 官方字段', 'Internal analysis model, not an official Shopee field'],
    ['Signal 与 Confidence 分开；高ROAS小样本不会自动成为主力', 'Signal and Confidence are separate; high ROAS with a small sample does not automatically become a core SKU'],
    ['用于观察广告商品自身', 'Used to assess the advertised product itself'], ['预算利用率', 'Budget Utilization'], ['未读取日预算', 'Daily budget unavailable'],
    ['MATURITY · 成熟度判断', 'MATURITY · Maturity Assessment'], ['已满足', 'Met'], ['未满足', 'Not Met'], ['待更多数据', 'More Data Needed'],
    ['7天仅为最低观察窗口；25 Direct Orders 为内部成熟度参考，不是 Shopee 官方“学习完成”规则。', '7 days is only the minimum observation window; 25 Direct Orders is an internal maturity reference, not an official Shopee learning-completion rule.'],
    ['国家 *（例如 MY）', 'Country * (e.g. MY)'], ['品牌 *', 'Brand *'], ['内部显示名称（可选）', 'Internal Display Name (Optional)'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  // ★ 视频与直播页的列名与卡片文案 —— 原先这一页几乎一句都没进表，
  //   切成英文时表头还是中文。表头是各自独立的文本节点，所以逐条精确匹配。
  [
    ['视频表现', 'Video performance'], ['视频按天', 'Video daily'], ['店铺直播日报', 'Shop livestream daily'],
    ['视频数', 'Videos'], ['直播场次', 'Live sessions'], ['直播', 'Livestream'], ['视频', 'Video'],
    ['数据日期', 'Data date'], ['观看', 'Views'], ['有效观看', 'Effective views'], ['访客', 'Viewers'],
    ['平均观看', 'Avg watch time'], ['观看时长', 'Watch time'], ['点赞', 'Likes'], ['分享', 'Shares'],
    ['评论', 'Comments'], ['买家', 'Buyers'], ['加购', 'Add to cart'], ['销量', 'Units sold'],
    ['新增粉丝', 'New followers'], ['互动', 'Interactions'], ['总观看', 'Total views'],
    ['峰值在线', 'Peak viewers'], ['时长', 'Duration'], ['点击', 'Clicks'],
    ['直播时长', 'Live hours'], ['确认订单', 'Confirmed orders'], ['确认销售额', 'Confirmed sales'],
    ['销售额（折人民币）', 'Sales (CNY)'], ['金额显示', 'Amount display'],
    // ★ 三个页签与联盟营销页签
    ['短视频', 'Short Videos'], ['联盟营销', 'Affiliate Marketing'], ['联盟营销日报', 'Affiliate daily'],
    ['来源', 'Source'], ['联盟 GMV', 'Affiliate GMV'], ['预估佣金', 'Est. commission'],
    ['新买家', 'New buyers'], ['内容数', 'Content items'], ['内容播放', 'Content views'], ['播放', 'Views'],
    ['内容观众', 'Content viewers'], ['内容点赞', 'Content likes'], ['内容评论', 'Content comments'],
    ['内容订单', 'Content orders'], ['内容销量', 'Content units'], ['达人人数', 'Affiliates'],
    ['达人销售额', 'Affiliate sales'], ['达人订单', 'Affiliate orders'], ['达人点击', 'Affiliate clicks'],
    ['达人佣金', 'Affiliate commission'], ['API 同步', 'API sync'], ['导出导入', 'Export import'],
    ['直播天数', 'Live days'], ['单场峰值最高', 'Highest peak viewers'],
    ['全部状态', 'All statuses'], ['有订单', 'Has orders'], ['无订单', 'No orders'],
    ['全部渠道', 'All channels'], ['全部来源', 'All sources'], ['在售', 'Live'],
    ['按视频 ID 去重', 'Unique by video ID'], ['按观看量加权', 'Weighted by views'],
    ['日报覆盖的不同日期数', 'Distinct days covered by the daily report'],
    ['没有符合筛选条件的记录。', 'No rows match the current filters.'],
    ['没有符合筛选条件的记录', 'No rows match the current filters.'],

    ['联盟 GMV（折人民币）', 'Affiliate GMV (CNY)'], ['预估佣金（折人民币）', 'Est. commission (CNY)'],
    ['封面', 'Cover'], ['完播率', 'Completion rate'], ['发布', 'Posted'], ['渠道', 'Channel'],
    ['内容', 'Content'], ['达人', 'Affiliate'], ['达人明细', 'By affiliate'], ['内容明细', 'By content'],
    ['社媒', 'Social media'], ['视频链接', 'Video link'], ['确认销量', 'Confirmed units'],
    ['平均完播率', 'Avg. completion rate'], ['联盟营销达人明细', 'Affiliate partners'],
    ['联盟营销内容明细', 'Affiliate content'],
    ['联盟营销转化订单明细', 'Affiliate conversion orders'],
    ['下单买家', 'Placed buyers'], ['确认买家', 'Confirmed buyers'], ['下单订单', 'Placed orders'], ['下单销量', 'Placed units'],
    ['下单销售额', 'Placed sales'], ['下单转化率', 'Placed conversion rate'], ['确认转化率', 'Confirmed conversion rate'],
    ['点击率', 'CTR'], ['下单 ABS', 'Placed ABS'], ['确认 ABS', 'Confirmed ABS'], ['下单 GPM', 'Placed GPM'], ['确认 GPM', 'Confirmed GPM'],
    ['转化单', 'Conversion orders'], ['转化单销售额', 'Conversion sales'], ['确认转化单', 'Confirmed conversion orders'],
    ['确认转化单销售额', 'Confirmed conversion sales'], ['发现场单', 'Discovery orders'], ['发现场销售额', 'Discovery sales'],
    ['确认发现场单', 'Confirmed discovery orders'], ['确认发现场销售额', 'Confirmed discovery sales'],
    ['带货视频', 'Revenue-generating videos'], ['确认带货视频', 'Confirmed revenue-generating videos'], ['挂车视频', 'Videos with products'],
    ['订单趋势', 'Order trend'], ['销售趋势', 'Sales trend'], ['类型', 'Type'], ['上传 ID', 'Upload ID'],
    ['转化订单明细', 'Conversion order details'], ['订单号', 'Order SN'], ['订单状态', 'Order status'],
    ['核验状态', 'Verification status'], ['买家状态', 'Buyer status'], ['订单类型', 'Order type'],
    ['品牌佣金', 'Brand commission'], ['下单时间', 'Placed time'], ['完成时间', 'Completed time'],
    ['转化完成时间', 'Conversion completed time'], ['关联 MCN', 'Linked MCN'], ['活动合作方', 'Campaign partner'],
    ['商品数', 'Items'], ['件数', 'Units'], ['成交金额', 'Purchase value'], ['退款', 'Refund'],
    ['MCN 佣金', 'MCN commission'], ['服务费', 'Service fee'],
    ['商品明细', 'Item details'], ['成交来源', 'Conversion sources'], ['成交订单明细', 'Conversion orders'],
    ['导入直播报表', 'Import livestream report'], ['直播报表导入历史', 'Livestream report import history'],
    ['直播报表', 'Livestream report'],
  ].forEach(([zh, en]) => EXACT.set(zh, en));

  // 葡萄牙语 / 西班牙语词典：以中文原文为键，与上面的英文词典一一对应。
  const EXACT_PT = new Map();
  const EXACT_ES = new Map();
  [
    ['电商运营系统', 'Sistema de Operações de E-Commerce', 'Sistema de Operaciones de E-Commerce'],
    ['收起', 'Recolher', 'Contraer'],
    ['展开', 'Expandir', 'Expandir'],
    ['紧凑', 'Compacto', 'Compacto'],
    ['舒适', 'Confortável', 'Cómodo'],
    ['国家 × 品牌 × 店铺统一管理；先看经营，再下钻广告组与 SKU。', 'Gestão unificada de país × marca × loja; comece pelo desempenho e depois aprofunde em grupos de anúncios e SKUs.', 'Gestión unificada de país × marca × tienda; empieza por el rendimiento y luego profundiza en grupos de anuncios y SKU.'],
    ['检查数据源…', 'Verificando fontes de dados…', 'Comprobando fuentes de datos…'],
    ['经营总览', 'Visão geral do negócio', 'Visión general del negocio'],
    ['店铺诊断', 'Diagnóstico da loja', 'Diagnóstico de tienda'],
    ['广告诊断', 'Diagnóstico de anúncios', 'Diagnóstico de anuncios'],
    ['流量漏斗', 'Funil de tráfego', 'Embudo de tráfico'],
    ['ERP 数据', 'Dados do ERP', 'Datos del ERP'],
    ['店铺健康', 'Saúde da loja', 'Salud de la tienda'],
    ['视频与直播', 'Vídeos e lives', 'Vídeos y directos'],
    ['经营数据', 'Dados de desempenho', 'Datos de rendimiento'],
    ['达人概览', 'Visão geral de criadores', 'Resumen de creadores'],
    ['用户管理', 'Gerenciamento de usuários', 'Gestión de usuarios'],
    ['角色管理', 'Gerenciamento de funções', 'Gestión de roles'],
    ['数据状态', 'Saúde dos dados', 'Estado de los datos'],
    ['显示全部指标', 'Mostrar todas as métricas', 'Mostrar todas las métricas'],
    ['收起次要指标', 'Ocultar métricas extras', 'Ocultar métricas adicionales'],
    ['授权未完成', 'Autorização não concluída', 'Autorización no completada'],
    ['你的登录状态已过期，请重新登录后再授权', 'Sua sessão expirou — faça login novamente antes de autorizar', 'Tu sesión ha caducado: inicia sesión de nuevo antes de autorizar'],
    ['授权链接已过期，请重新点一次「连接」', 'O link de autorização expirou — clique em «Conectar» novamente', 'El enlace de autorización ha caducado: vuelve a hacer clic en «Conectar»'],
    ['这个授权链接已经用过了，请重新点一次「连接」', 'Este link de autorização já foi usado — clique em «Conectar» novamente', 'Este enlace de autorización ya se ha utilizado: vuelve a hacer clic en «Conectar»'],
    ['这个授权链接对不上，请重新点一次「连接」', 'Este link de autorização não corresponde — clique em «Conectar» novamente', 'Este enlace de autorización no coincide: vuelve a hacer clic en «Conectar»'],
    ['平台没有把授权码送回来', 'A plataforma não devolveu o código de autorização', 'La plataforma no devolvió el código de autorización'],
    ['Shopee 拒绝了这次授权', 'A Shopee recusou esta autorização', 'Shopee rechazó esta autorización'],
    ['Shopee 返回的授权结果无法识别', 'Não foi possível ler o resultado de autorização da Shopee', 'No se pudo interpretar el resultado de autorización de Shopee'],
    ['用授权码换取令牌时失败', 'Falha ao trocar o código de autorização pelo token', 'Error al canjear el código de autorización por el token'],
    ['授权的店铺与本系统已配置的店铺不一致', 'A loja autorizada não é uma das lojas configuradas neste sistema', 'La tienda autorizada no es una de las tiendas configuradas en este sistema'],
    ['这个应用还没有配置 partner id / partner key', 'Este aplicativo ainda não tem partner id / partner key configurados', 'Esta aplicación aún no tiene partner id / partner key configurados'],
    ['不知道这个应用', 'Aplicativo desconhecido', 'Aplicación desconocida'],
    ['这个应用在后台登记的回调域名不是我们的', 'O domínio de retorno registrado para este aplicativo no console não é o nosso', 'El dominio de retorno registrado para esta aplicación en la consola no es el nuestro'],
    ['这个应用的授权被停用了', 'A autorização deste aplicativo está desativada', 'La autorización de esta aplicación está desactivada'],
    ['订单', 'Pedidos', 'Pedidos'],
    ['订单总数', 'Pedidos', 'Pedidos'],
    ['已付款', 'Pago', 'Pagado'],
    ['已取消', 'Cancelado', 'Cancelado'],
    ['取消率', 'Taxa de cancelamento', 'Tasa de cancelación'],
    ['营业额', 'Vendas', 'Ventas'],
    ['客单价', 'Ticket médio', 'Ticket medio'],
    ['没有拿到金额', 'Nenhum valor informado', 'No se informó ningún importe'],
    ['平台上给到的订单 —— 多少单、多少钱、取消了多少，按天和按状态分开看。', 'Os pedidos informados pela plataforma — quantidade, valor e cancelamentos, por dia e por status.', 'Los pedidos informados por la plataforma: cuántos, cuánto y cuántos cancelados, por día y por estado.'],
    ['按状态', 'Por status', 'Por estado'],
    ['点一个状态，下面的订单明细就只看它。', 'Clique em um status e os pedidos abaixo mostrarão apenas aquele.', 'Haz clic en un estado y los pedidos de abajo mostrarán solo ese.'],
    ['按天', 'Por dia', 'Por día'],
    ['取消掉的订单不算营业额，所以金额那一列只算没取消的。', 'Pedidos cancelados não contam como vendas, por isso a coluna de valor considera apenas os não cancelados.', 'Los pedidos cancelados no cuentan como ventas, por eso la columna de importe solo incluye los no cancelados.'],
    ['订单明细', 'Detalhes do pedido', 'Detalles del pedido'],
    ['订单号', 'Nº do pedido', 'Nº de pedido'],
    ['下单时间', 'Data do pedido', 'Fecha del pedido'],
    ['商品数', 'Itens', 'Artículos'],
    ['状态', 'Status', 'Estado'],
    ['金额', 'Valor', 'Importe'],
    ['币种', 'Moeda', 'Moneda'],
    ['占比', 'Participação', 'Proporción'],
    ['上一页', 'Página anterior', 'Página anterior'],
    ['下一页', 'Próxima página', 'Página siguiente'],
    ['已完成', 'Concluído', 'Completado'],
    ['已发货', 'Enviado', 'Enviado'],
    ['待确认收货', 'A confirmar recebimento', 'Pendiente de confirmar recepción'],
    ['待发货', 'A enviar', 'Pendiente de envío'],
    ['待出货', 'Pronto para enviar', 'Listo para enviar'],
    ['待付款', 'Não pago', 'Sin pagar'],
    ['待退货', 'A devolver', 'Pendiente de devolución'],
    ['取消中', 'Cancelando', 'Cancelando'],
    ['退货中', 'Em devolução', 'En devolución'],
    ['待处理', 'Pendente', 'Pendiente'],
    ['没有符合筛选条件的店铺', 'Nenhuma loja corresponde aos filtros', 'Ninguna tienda coincide con los filtros'],
    ['这个区间没有订单。', 'Nenhum pedido neste período.', 'No hay pedidos en este período.'],
    ['授权没有走完 —— 浏览器没有回到这个系统', 'A autorização não foi concluída — o navegador não voltou ao sistema', 'La autorización no se completó: el navegador no volvió al sistema'],
    ['每一次浏览器都停在别处，没有回到我们的回调地址。如果它停在开放平台的页面上，说明那个应用在后台登记的「Redirect URL」不是我们的地址，它没地方可回。请把这个应用的「Redirect URL」登记成：', 'Todas as vezes o navegador parou em outro lugar, sem voltar ao nosso endereço de retorno. Se parou na página da plataforma, significa que a «Redirect URL» registrada para este aplicativo não é o nosso endereço. Registre nesta caixa «Redirect URL» do aplicativo:', 'Cada vez el navegador terminó en otro lugar en lugar de volver a nuestra URL de retorno. Si terminó en la página de la plataforma, la «Redirect URL» registrada para esta aplicación no es nuestra dirección. Regístrala en el campo «Redirect URL» de la aplicación:'],
    ['（这里填完整地址，不是上面那个只填域名的框；域名在上方那个「回调域名」里。）', '(Aqui vai o endereço completo — não é a caixa acima, que só aceita o domínio; o domínio é o mostrado mais acima.)', '(Aquí va la dirección completa, no el campo de arriba que solo acepta el dominio; el dominio es el que aparece más arriba.)'],
    ['平台接入', 'Conexões da plataforma', 'Conexiones de la plataforma'],
    ['店铺接口', 'Conexões da loja', 'Conexiones de tienda'],
    ['Shopee', 'Shopee', 'Shopee'],
    ['TikTok', 'TikTok', 'TikTok'],
    ['设置', 'Configurações', 'Configuración'],
    ['ERP 已连接', 'ERP conectado', 'ERP conectado'],
    ['Brand Portal 已连接', 'Brand Portal conectado', 'Brand Portal conectado'],
    ['TikTok Shop 已连接', 'TikTok Shop conectado', 'TikTok Shop conectado'],
    ['国家', 'País', 'País'],
    ['全部国家', 'Todos os países', 'Todos los países'],
    ['品牌', 'Marca', 'Marca'],
    ['全部品牌', 'Todas as marcas', 'Todas las marcas'],
    ['店铺', 'Loja', 'Tienda'],
    ['全部店铺', 'Todas as lojas', 'Todas las tiendas'],
    ['开始日期', 'Data inicial', 'Fecha de inicio'],
    ['结束日期', 'Data final', 'Fecha de fin'],
    ['读取数据', 'Carregar dados', 'Cargar datos'],
    ['读取分析', 'Carregar análise', 'Cargar análisis'],
    ['生成分析', 'Gerar análise', 'Generar análisis'],
    ['刷新全部', 'Atualizar tudo', 'Actualizar todo'],
    ['刷新单店', 'Atualizar loja', 'Actualizar tienda'],
    ['重置', 'Redefinir', 'Restablecer'],
    ['等待数据。', 'Aguardando dados.', 'Esperando datos.'],
    ['等待数据', 'Aguardando dados', 'Esperando datos'],
    ['等待', 'Aguardando', 'Esperando'],
    ['正在读取店铺配置…', 'Carregando configuração da loja…', 'Cargando configuración de la tienda…'],
    ['读取店铺状态中…', 'Carregando status da loja…', 'Cargando estado de la tienda…'],
    ['经营变化诊断', 'Diagnóstico de mudanças no negócio', 'Diagnóstico de cambios en el negocio'],
    ['与上一等长周期比较；这里显示经营信号，不把相关变化直接当作因果。', 'Comparado ao período anterior de mesma duração; os sinais mostram mudanças correlacionadas, não causalidade presumida.', 'Comparado con el período anterior de igual duración; las señales muestran cambios correlacionados, no causalidad asumida.'],
    ['国家 × 品牌汇总', 'Resumo país × marca', 'Resumen país × marca'],
    ['先看业务板块，再下钻到具体店铺。金额仍按当地币种展示。', 'Veja primeiro os segmentos de negócio e depois detalhe por loja. Os valores permanecem na moeda local.', 'Revisa primero los segmentos de negocio y luego baja al detalle por tienda. Los importes siguen en moneda local.'],
    ['店铺经营矩阵', 'Matriz de desempenho das lojas', 'Matriz de rendimiento de tiendas'],
    ['按国家、品牌和店铺比较；跨币种金额不会直接相加。', 'Compare por país, marca e loja; valores em moedas diferentes não são somados diretamente.', 'Compara por país, marca y tienda; los importes en distintas monedas no se suman directamente.'],
    ['销售额', 'Vendas', 'Ventas'],
    ['销售变化', 'Variação das vendas', 'Variación de ventas'],
    ['广告占比', 'Proporção de anúncios', 'Proporción de anuncios'],
    ['销售金额占比', 'Participação no GMV', 'Cuota de GMV'],
    ['退款金额', 'Valor reembolsado', 'Importe reembolsado'],
    ['主要信号', 'Sinal principal', 'Señal principal'],
    ['退货/退款', 'Devoluções / reembolsos', 'Devoluciones / reembolsos'],
    ['销售额变化', 'Variação das vendas', 'Variación de ventas'],
    ['商品点击变化', 'Variação de cliques em produtos', 'Variación de clics en productos'],
    ['点击→订单', 'Clique → pedido', 'Clic → pedido'],
    ['客单价变化', 'Variação do ticket médio', 'Variación del ticket medio'],
    ['估算非广告归因销售变化', 'Variação estimada das vendas não atribuídas a anúncios', 'Variación estimada de ventas no atribuidas a anuncios'],
    ['广告GMV变化', 'Variação do GMV de anúncios', 'Variación del GMV de anuncios'],
    ['店铺诊断需要选择单个店铺', 'O diagnóstico da loja exige uma loja', 'El diagnóstico de tienda requiere una tienda'],
    ['先按国家/品牌筛选，再选择具体店铺。', 'Filtre por país/marca primeiro e depois selecione uma loja.', 'Filtra primero por país/marca y luego selecciona una tienda.'],
    ['店铺经营诊断', 'Diagnóstico de desempenho da loja', 'Diagnóstico de rendimiento de la tienda'],
    ['与上一等长周期比较。', 'Comparado ao período anterior de igual duração.', 'Comparado con el período anterior de igual duración.'],
    ['每日经营趋势', 'Tendência diária do negócio', 'Tendencia diaria del negocio'],
    ['双日和每月25日单独标记，避免把活动日直接当普通日基线。', 'As campanhas de dia duplo e o dia 25 são marcados separadamente para que dias de evento não sejam tratados como linha de base de dia comum.', 'Las campañas de doble día y el día 25 se marcan por separado para que los días de evento no se traten como base de un día normal.'],
    ['日期', 'Data', 'Fecha'],
    ['事件', 'Evento', 'Evento'],
    ['商品点击', 'Cliques em produtos', 'Clics en productos'],
    ['估算非广告归因销售', 'Vendas estimadas não atribuídas a anúncios', 'Ventas estimadas no atribuidas a anuncios'],
    ['商品经营矩阵', 'Matriz de desempenho de produtos', 'Matriz de rendimiento de productos'],
    ['商品总表现 × 广告表现；有 Product Card 时会补充总 CVR / 加购率。', 'Desempenho do produto × desempenho de anúncios; o Product Card acrescenta o CVR total / taxa de adição ao carrinho quando disponível.', 'Rendimiento del producto × rendimiento de anuncios; Product Card añade el CVR total / tasa de añadir al carrito cuando está disponible.'],
    ['商品', 'Produto', 'Producto'],
    ['总销售额', 'Vendas totais', 'Ventas totales'],
    ['总订单', 'Pedidos totais', 'Pedidos totales'],
    ['商品总转化率', 'Taxa de conversão total do produto', 'Tasa de conversión total del producto'],
    ['直接销售金额占比', 'Participação do GMV direto', 'Cuota de GMV directo'],
    ['保本ROAS', 'ROAS de equilíbrio', 'ROAS de equilibrio'],
    ['估算非直接归因销售', 'Vendas estimadas não diretas', 'Ventas estimadas no directas'],
    ['商品信号', 'Sinal do produto', 'Señal del producto'],
    ['广告诊断需要选择单个店铺', 'O diagnóstico de anúncios exige uma loja', 'El diagnóstico de anuncios requiere una tienda'],
    ['国家/品牌可以先筛选，再从“店铺”选择具体店铺。', 'Filtre por país/marca primeiro e depois selecione uma loja específica.', 'Filtra primero por país/marca y luego selecciona una tienda específica.'],
    ['单品广告', 'Anúncio de produto único', 'Anuncio de producto único'],
    ['广告组', 'Grupo de anúncios', 'Grupo de anuncios'],
    ['全店推', 'Shop GMV Max', 'Shop GMV Max'],
    ['广告 Campaign', 'Campanha de anúncios', 'Campaña de anuncios'],
    ['按花费排序；点击查看所选周期诊断。', 'Ordenado por gasto; clique para ver o diagnóstico do período selecionado.', 'Ordenado por gasto; haz clic para ver el diagnóstico del período seleccionado.'],
    ['广告组诊断', 'Diagnóstico do grupo de anúncios', 'Diagnóstico del grupo de anuncios'],
    ['选择左侧 Campaign。', 'Selecione uma campanha à esquerda.', 'Selecciona una campaña a la izquierda.'],
    ['还没有选择 Campaign', 'Nenhuma campanha selecionada', 'Ninguna campaña seleccionada'],
    ['系统会按订单量 → ROAS → Funnel → SKU结构 → Action 分析。', 'O sistema analisa Pedidos → ROAS → Funil → Estrutura de SKU → Ação.', 'El sistema analiza Pedidos → ROAS → Embudo → Estructura de SKU → Acción.'],
    ['Campaign 明细', 'Detalhes da campanha', 'Detalles de la campaña'],
    ['单品广告 · Shopee API', 'Anúncio de produto único · Shopee API', 'Anuncio de producto único · Shopee API'],
    ['全店推 · Shopee API', 'Shop GMV Max · Shopee API', 'Shop GMV Max · Shopee API'],
    ['广告组明细', 'Detalhes do grupo de anúncios', 'Detalles del grupo de anuncios'],
    ['Shopee Ad Group 导出字段顺序 · 数据日期 / 商品数为系统补充', 'Ordem das colunas de exportação do Shopee Ad Group · Data / Contagem de produtos são adicionados pelo sistema', 'Orden de columnas de exportación de Shopee Ad Group · Fecha de datos / Nº de productos los añade el sistema'],
    ['批量导入', 'Importação em lote', 'Importación masiva'],
    ['关闭', 'Fechar', 'Cerrar'],
    ['批量导入广告组', 'Importar grupos de anúncios em lote', 'Importar grupos de anuncios en lote'],
    ['先 preview 全部文件；只有全部通过正式范围校验后才可确认。', 'Faça o preview de todos os arquivos primeiro; a confirmação só é liberada após todos passarem na validação de escopo.', 'Haz la vista previa de todos los archivos primero; la confirmación solo se habilita tras superar todos la validación de alcance.'],
    ['拖拽或选择 CSV / XLSX 文件', 'Arraste ou selecione arquivos CSV / XLSX', 'Arrastra o selecciona archivos CSV / XLSX'],
    ['Preview 全部文件', 'Visualizar todos os arquivos', 'Previsualizar todos los archivos'],
    ['确认批量导入', 'Confirmar importação em lote', 'Confirmar importación masiva'],
    ['继续导入未完成文件', 'Retomar arquivos não concluídos', 'Reanudar archivos incompletos'],
    ['尚未选择文件。Preview 不会写入数据。', 'Nenhum arquivo selecionado. O preview não grava dados.', 'No hay archivos seleccionados. La vista previa no guarda datos.'],
    ['注册新店铺 · Manual Import Only', 'Registrar nova loja · Somente importação manual', 'Registrar nueva tienda · Solo importación manual'],
    ['注册店铺并继续', 'Registrar loja e continuar', 'Registrar tienda y continuar'],
    ['全部店铺数据状态', 'Saúde dos dados de todas as lojas', 'Estado de datos de todas las tiendas'],
    ['先看哪个国家 / 品牌 / 店铺出现同步或 Token 异常，再下钻单店详情。', 'Veja qual país / marca / loja apresenta anomalias de sincronização ou token e depois abra os detalhes da loja.', 'Identifica qué país / marca / tienda presenta problemas de sincronización o token y luego abre el detalle de la tienda.'],
    ['最后同步', 'Última sincronização', 'Última sincronización'],
    ['错误', 'Erro', 'Error'],
    ['提醒', 'Avisos', 'Avisos'],
    ['检查 API 同步、新鲜度与 Token 状态。', 'Verifique a sincronização da API, a atualização dos dados e o status do token.', 'Comprueba la sincronización de la API, la frescura de los datos y el estado del token.'],
    ['历史数据完整度', 'Cobertura do histórico', 'Cobertura del histórico'],
    ['未配置起始日期', 'Data de início não configurada', 'Fecha de inicio no configurada'],
    ['每日明细', 'Detalhes diários', 'Detalles diarios'],
    ['店铺级 Product Ads 汇总 · 环比上一日', 'Resumo de Product Ads por loja · vs. dia anterior', 'Resumen de Product Ads por tienda · vs. día anterior'],
    ['等待店铺', 'Aguardando loja', 'Esperando tienda'],
    ['暂无API汇总', 'Sem resumo da API', 'Sin resumen de la API'],
    ['请选择单个店铺与日期范围。', 'Selecione uma loja e um intervalo de datas.', 'Selecciona una tienda y un rango de fechas.'],
    ['当前周期暂无 Product Card 店铺级汇总。', 'Sem resumo de Product Card por loja neste período.', 'No hay resumen de Product Card por tienda en este período.'],
    ['选择店铺后读取 Product Card 总览。', 'Selecione uma loja para carregar a visão geral do Product Card.', 'Selecciona una tienda para cargar la visión general de Product Card.'],
    ['商品广告总览与下钻', 'Visão geral de anúncios de produtos e detalhamento', 'Visión general de anuncios de productos y desglose'],
    ['总览', 'Visão geral', 'Visión general'],
    ['商品明细', 'Detalhes do produto', 'Detalles del producto'],
    ['下一步', 'Próximo passo', 'Siguiente paso'],
    ['继续观察。', 'Continuar observando.', 'Seguir observando.'],
    ['正在读取 Campaign 明细...', 'Carregando detalhes da campanha...', 'Cargando detalles de la campaña...'],
    ['单品广告明细', 'Detalhes do anúncio de produto único', 'Detalles del anuncio de producto único'],
    ['广告明细', 'Detalhes do anúncio', 'Detalles del anuncio'],
    ['关闭明细', 'Fechar detalhes', 'Cerrar detalles'],
    ['广告状态', 'Status do anúncio', 'Estado del anuncio'],
    ['全部', 'Todos', 'Todos'],
    ['进行中', 'Ativo', 'Activo'],
    ['暂停中', 'Pausado', 'Pausado'],
    ['已结束', 'Encerrado', 'Finalizado'],
    ['已删除', 'Excluído', 'Eliminado'],
    ['当前状态筛选没有单品广告。', 'Nenhum anúncio de produto único corresponde ao status selecionado.', 'Ningún anuncio de producto único coincide con el estado seleccionado.'],
    ['当前状态筛选没有广告组。', 'Nenhum grupo de anúncios corresponde ao status selecionado.', 'Ningún grupo de anuncios coincide con el estado seleccionado.'],
    ['下一步动作', 'Próximas ações', 'Próximas acciones'],
    ['按利润约束、订单量和 SKU 结构生成；作为验证动作，不替代人工决策。', 'Gerado a partir de restrições de lucro, volume de pedidos e estrutura de SKUs; use como ações de validação, não como substituto da decisão humana.', 'Generado a partir de restricciones de beneficio, volumen de pedidos y estructura de SKU; úsalo como acciones de validación, no como sustituto de la decisión humana.'],
    ['普通日 BASELINE', 'Dia comum BASELINE', 'Día normal BASELINE'],
    ['双日 / 25日 EVENT', 'Dia duplo / dia 25 EVENT', 'Día doble / día 25 EVENT'],
    ['SKU 赛马', 'Corrida de SKUs', 'Competencia de SKU'],
    ['Direct 指标优先判断商品自身；Broad 用于看广告组整体贡献。', 'Métricas Direct avaliam primeiro o próprio produto; Broad reflete a contribuição geral do grupo de anúncios.', 'Las métricas Direct evalúan primero el propio producto; Broad refleja la contribución general del grupo de anuncios.'],
    ['内部A/B/C', 'Interno A/B/C', 'Interno A/B/C'],
    ['放大资格', 'Elegibilidade para escala', 'Elegibilidad para escalar'],
    ['最低可接受ROAS', 'ROAS mínimo aceitável', 'ROAS mínimo aceptable'],
    ['花费占比', 'Proporção do gasto', 'Proporción del gasto'],
    ['平台预估ROAS', 'ROAS estimado da plataforma', 'ROAS estimado de la plataforma'],
    ['SKU 时间线', 'Linha do tempo do SKU', 'Línea de tiempo del SKU'],
    ['点击上面的 SKU，查看 Voucher / Discount / 退款 / 平台预估 ROAS / 操作记录。', 'Clique em um SKU acima para ver Voucher / Desconto / Reembolso / ROAS estimado da plataforma / histórico de operações.', 'Haz clic en un SKU arriba para ver Cupón / Descuento / Reembolso / ROAS estimado de la plataforma / historial de operaciones.'],
    ['选择一个 SKU 查看时间线。', 'Selecione um SKU para ver a linha do tempo.', 'Selecciona un SKU para ver la línea de tiempo.'],
    ['等待成熟度证据。', 'Aguardando evidências de maturidade.', 'Esperando evidencias de madurez.'],
    ['目标达成', 'Meta atingida', 'Objetivo cumplido'],
    ['盈利但低于目标', 'Lucrativo, mas abaixo da meta', 'Rentable pero por debajo del objetivo'],
    ['低于保本', 'Abaixo do equilíbrio', 'Por debajo del equilibrio'],
    ['盈利但广告占比超限', 'Lucrativo, mas acima do limite de gasto em anúncios', 'Rentable pero por encima del límite de gasto en anuncios'],
    ['目标未设置', 'Meta não definida', 'Objetivo no definido'],
    ['广告占比正常', 'Proporção de anúncios dentro do limite', 'Proporción de anuncios dentro del límite'],
    ['广告占比超限', 'Proporção de anúncios acima do limite', 'Proporción de anuncios por encima del límite'],
    ['暂无归因GMV', 'Sem GMV atribuído', 'Sin GMV atribuido'],
    ['订单参考量达标', 'Volume de referência de pedidos atingido', 'Volumen de referencia de pedidos cumplido'],
    ['订单量不足', 'Volume de pedidos baixo', 'Volumen de pedidos bajo'],
    ['主力候选', 'Candidato principal', 'Candidato principal'],
    ['保留探索', 'Manter em exploração', 'Mantener en exploración'],
    ['探索样本不足', 'Amostra de exploração insuficiente', 'Muestra de exploración insuficiente'],
    ['高风险空烧', 'Gasto de alto risco sem pedidos', 'Gasto de alto riesgo sin pedidos'],
    ['商品优化候选', 'Candidato à otimização de produto', 'Candidato a optimización de producto'],
    ['零订单继续测试', 'Continuar testando com zero pedidos', 'Seguir probando con cero pedidos'],
    ['零订单 / 缺少AOV', 'Zero pedidos / AOV ausente', 'Cero pedidos / AOV ausente'],
    ['继续观察', 'Continuar observando', 'Seguir observando'],
    ['学习期', 'Aprendizado', 'Aprendizaje'],
    ['收敛观察期', 'Convergência', 'Convergencia'],
    ['稳定期', 'Estável', 'Estable'],
    ['长期未稳定', 'Instável há longo prazo', 'Inestable a largo plazo'],
    ['普通日', 'Dia comum', 'Día normal'],
    ['双日', 'Dia duplo', 'Día doble'],
    ['25日', 'Dia 25', 'Día 25'],
    ['暂无经营变化信号。', 'Sem sinais de mudança no negócio.', 'Sin señales de cambio en el negocio.'],
    ['等待周期对比数据。', 'Aguardando dados de comparação de períodos.', 'Esperando datos de comparación de períodos.'],
    ['当前筛选没有国家 × 品牌汇总数据。', 'Sem dados de resumo país × marca para os filtros atuais.', 'Sin datos de resumen país × marca para los filtros actuales.'],
    ['这个周期没有每日店铺数据。', 'Sem dados diários de lojas neste período.', 'Sin datos diarios de tiendas en este período.'],
    ['当前周期没有商品层数据。', 'Sem dados no nível de produto neste período.', 'Sin datos a nivel de producto en este período.'],
    ['当前周期暂无广告组数据。', 'Sem dados de grupos de anúncios neste período.', 'Sin datos de grupos de anuncios en este período.'],
    ['这个广告组没有保存商品层明细。', 'Nenhum detalhe de produto salvo para este grupo de anúncios.', 'No hay detalles de producto guardados para este grupo de anuncios.'],
    ['当前周期没有 GMS 商品层表现。', 'Sem desempenho de produtos GMS neste período.', 'Sin rendimiento de productos GMS en este período.'],
    ['当前周期没有全店推 Campaign 数据。', 'Sem dados de campanhas Shop GMV Max neste período.', 'Sin datos de campañas Shop GMV Max en este período.'],
    ['当前周期没有可展示的全店推商品表现。', 'Sem desempenho de produtos Shop GMV Max para exibir neste período.', 'Sin rendimiento de productos Shop GMV Max disponible para mostrar en este período.'],
    ['全店推商品明细暂时读取失败。', 'Não foi possível carregar os detalhes de produtos do Shop GMV Max.', 'No se pudieron cargar los detalles de productos de Shop GMV Max.'],
    ['只读分析服务正常', 'Serviço de análise somente leitura saudável', 'Servicio de análisis de solo lectura operativo'],
    ['分析服务不可用', 'Serviço de análise indisponível', 'Servicio de análisis no disponible'],
    ['从未', 'Nunca', 'Nunca'],
    ['未知', 'Desconhecido', 'Desconocido'],
    ['最新', 'Atualizado', 'Al día'],
    ['待刷新', 'Atualização pendente', 'Pendiente de actualizar'],
    ['已过期', 'Desatualizado', 'Obsoleto'],
    ['无数据', 'Sem dados', 'Sin datos'],
    ['未配置', 'Não configurado', 'No configurado'],
    ['正常', 'Saudável', 'Correcto'],
    ['失败', 'Falhou', 'Fallido'],
    ['未确认', 'Não confirmado', 'Sin confirmar'],
    ['需处理', 'Ação necessária', 'Requiere acción'],
    ['店铺数', 'Lojas', 'Tiendas'],
    ['总销量', 'Unidades vendidas', 'Unidades vendidas'],
    ['退货/退款单', 'Devoluções / reembolsos', 'Devoluciones / reembolsos'],
    ['来自 Shop BI', 'Do Shop BI', 'De Shop BI'],
    ['广告归因', 'Atribuído a anúncios', 'Atribuido a anuncios'],
    ['退款', 'Reembolso', 'Reembolso'],
    ['所选范围没有金额数据。', 'Sem dados de valores para o escopo selecionado.', 'Sin datos de importes para el alcance seleccionado.'],
    ['当前筛选没有店铺诊断数据。', 'Sem dados de diagnóstico de loja para os filtros atuais.', 'Sin datos de diagnóstico de tienda para los filtros actuales.'],
    ['当前筛选没有店铺数据。', 'Sem dados de lojas para os filtros atuais.', 'Sin datos de tiendas para los filtros actuales.'],
    ['当前为单一币种，可直接比较金额与广告效率。', 'O escopo atual usa uma única moeda, então valores e eficiência de anúncios são comparáveis diretamente.', 'El alcance actual usa una sola moneda, por lo que los importes y la eficiencia de anuncios son comparables directamente.'],
    ['当前包含多个币种：金额按币种分别汇总，不直接做跨币种 GMV / ROAS 合计。', 'Há várias moedas: os valores são somados por moeda e GMV / ROAS não são combinados entre moedas.', 'Hay varias monedas: los importes se resumen por moneda y GMV / ROAS no se combinan entre monedas.'],
    ['有花费无订单', 'Gasto sem pedidos', 'Gasto sin pedidos'],
    ['低于Target', 'Abaixo da meta', 'Por debajo del objetivo'],
    ['订单样本较充分', 'Amostra de pedidos suficiente', 'Muestra de pedidos suficiente'],
    ['继续积累样本', 'Continuar acumulando amostra', 'Seguir acumulando muestra'],
    ['关联商品', 'Produto vinculado', 'Producto vinculado'],
    ['当前自动选品', 'Produtos selecionados automaticamente', 'Productos seleccionados automáticamente'],
    ['无Target', 'Sem meta', 'Sin objetivo'],
    ['仅真实Membership', 'Somente Membership real', 'Solo Membership real'],
    ['不假设永远只有1个', 'Não presume que haja sempre apenas um produto', 'No asume que haya siempre un solo producto'],
    ['当前没有可用的真实 Membership 快照；系统不会用广告表现反推自动选品。', 'Nenhum snapshot real de Membership disponível; o sistema não deduz produtos selecionados automaticamente a partir do desempenho de anúncios.', 'No hay una instantánea real de Membership disponible; el sistema no deduce productos seleccionados automáticamente a partir del rendimiento de anuncios.'],
    ['读取中', 'Carregando', 'Cargando'],
    ['读取失败', 'Falha ao carregar', 'Error de carga'],
    ['当前没有结构性动作，继续观察完整周期。', 'Sem ação estrutural agora; continue observando um período completo.', 'Sin acción estructural ahora; sigue observando un período completo.'],
    ['最近结构性操作未触发冷却阻断。', 'Mudanças estruturais recentes não acionaram bloqueio de resfriamento.', 'Los cambios estructurales recientes no activaron un bloqueo de enfriamiento.'],
    ['数据覆盖未发现明显异常。', 'Nenhum problema evidente de cobertura de dados detectado.', 'No se detectó ningún problema evidente de cobertura de datos.'],
    ['没有商品层数据。', 'Sem dados no nível de produto.', 'Sin datos a nivel de producto.'],
    ['这个周期没有已记录的运营事件。', 'Sem eventos operacionais registrados neste período.', 'Sin eventos operativos registrados en este período.'],
    ['加入广告组', 'Adicionado ao grupo de anúncios', 'Añadido al grupo de anuncios'],
    ['移出广告组', 'Removido do grupo de anúncios', 'Eliminado del grupo de anuncios'],
    ['正常店铺', 'Lojas saudáveis', 'Tiendas saludables'],
    ['异常店铺', 'Lojas com problemas', 'Tiendas con problemas'],
    ['提醒数量', 'Avisos', 'Avisos'],
    ['覆盖国家', 'Países cobertos', 'Países cubiertos'],
    ['最近NAS备份', 'Backup mais recente no NAS', 'Última copia en NAS'],
    ['恢复验证尚未记录', 'Verificação de restauração não registrada', 'Verificación de restauración no registrada'],
    ['同步链路无严重错误；仍请关注单个数据源的新鲜度。', 'Sem erros críticos na cadeia de sincronização; continue monitorando a atualização de cada fonte.', 'Sin errores críticos en la cadena de sincronización; sigue vigilando la frescura de cada fuente.'],
    ['发现需要处理的数据连接问题，诊断结论可能不完整。', 'Problemas de conexão de dados exigem atenção; o diagnóstico pode estar incompleto.', 'Hay problemas de conexión de datos que requieren atención; el diagnóstico puede estar incompleto.'],
    ['1 直接转化', '1 Conversões diretas', '1 Conversiones directas'],
    ['2 ROAS/盈亏', '2 ROAS / Rentabilidade', '2 ROAS / Rentabilidad'],
    ['3 SKU分配', '3 Alocação de SKU', '3 Asignación de SKU'],
    ['4 CTR/CVR', '4 CTR/CVR', '4 CTR/CVR'],
    ['5 Signal×Confidence', '5 Signal × Confidence', '5 Signal × Confidence'],
    ['6 Action', '6 Action', '6 Action'],
    ['当前阶段', 'Estágio atual', 'Etapa actual'],
    ['稳定证据', 'Evidências de estabilidade', 'Evidencias de estabilidad'],
    ['SKU花费日均变动', 'Variação diária média do gasto do SKU', 'Variación diaria media del gasto del SKU'],
    ['直接转化样本', 'Amostra de conversão direta', 'Muestra de conversión directa'],
    ['SKU花费分配', 'Alocação de gasto por SKU', 'Asignación de gasto por SKU'],
    ['订单来源持续性', 'Continuidade da origem dos pedidos', 'Continuidad del origen de pedidos'],
    ['CVR稳定性', 'Estabilidade do CVR', 'Estabilidad del CVR'],
    ['ROAS稳定性', 'Estabilidade do ROAS', 'Estabilidad del ROAS'],
    ['扩量承接', 'Absorção de escala', 'Absorción de escala'],
    ['当前卡点', 'Bloqueios atuais', 'Bloqueos actuales'],
    ['已形成证据', 'Evidência formada', 'Evidencia establecida'],
    ['暂无主要稳定性卡点', 'Sem bloqueio principal de estabilidade', 'Sin bloqueo principal de estabilidad'],
    ['继续累计数据', 'Continuar acumulando dados', 'Seguir acumulando datos'],
    ['连续主力 SKU', 'SKU principal contínuo', 'SKU principal continuo'],
    ['主力连续率', 'Continuidade do principal', 'Continuidad del principal'],
    ['扩量 CVR 保持', 'Retenção de CVR ao escalar', 'Retención de CVR al escalar'],
    ['扩量 ROAS 保持', 'Retenção de ROAS ao escalar', 'Retención de ROAS al escalar'],
    ['商品层花费覆盖', 'Cobertura de gasto por produto', 'Cobertura de gasto por producto'],
    ['成员 Performance 覆盖', 'Cobertura de Performance dos membros', 'Cobertura de Performance de los miembros'],
    ['广告组成员', 'Membros do grupo de anúncios', 'Miembros del grupo de anuncios'],
    ['有表现商品', 'Produtos com desempenho', 'Productos con rendimiento'],
    ['STRUCTURAL ACTION GATES · 结构性动作前置条件', 'STRUCTURAL ACTION GATES · Pré-condições de ações estruturais', 'STRUCTURAL ACTION GATES · Condiciones previas de acciones estructurales'],
    ['允许受控验证', 'Validação controlada permitida', 'Validación controlada permitida'],
    ['当前阻断', 'Bloqueado no momento', 'Bloqueado actualmente'],
    ['操作观察期', 'Período de observação da operação', 'Período de observación de la operación'],
    ['可受控验证', 'Validação controlada', 'Validación controlada'],
    ['暂不放大', 'Não escalar ainda', 'No escalar todavía'],
    ['商品自身保本ROAS；0表示尚未配置', 'ROAS de equilíbrio do produto; 0 indica que ainda não foi configurado', 'ROAS de equilibrio del producto; 0 indica que aún no se ha configurado'],
    ['内部分析模型，不是 Shopee 官方字段', 'Modelo interno de análise, não é um campo oficial da Shopee', 'Modelo interno de análisis, no es un campo oficial de Shopee'],
    ['Signal 与 Confidence 分开；高ROAS小样本不会自动成为主力', 'Signal e Confidence são separados; um ROAS alto com amostra pequena não se torna automaticamente um SKU principal', 'Signal y Confidence son independientes; un ROAS alto con una muestra pequeña no se convierte automáticamente en un SKU principal'],
    ['用于观察广告商品自身', 'Usado para avaliar o próprio produto anunciado', 'Se usa para evaluar el propio producto anunciado'],
    ['预算利用率', 'Utilização do orçamento', 'Utilización del presupuesto'],
    ['未读取日预算', 'Orçamento diário indisponível', 'Presupuesto diario no disponible'],
    ['MATURITY · 成熟度判断', 'MATURITY · Avaliação de maturidade', 'MATURITY · Evaluación de madurez'],
    ['已满足', 'Atendido', 'Cumplido'],
    ['未满足', 'Não atendido', 'No cumplido'],
    ['待更多数据', 'Mais dados necessários', 'Se necesitan más datos'],
    ['7天仅为最低观察窗口；25 Direct Orders 为内部成熟度参考，不是 Shopee 官方“学习完成”规则。', '7 dias é apenas a janela mínima de observação; 25 Direct Orders é uma referência interna de maturidade, não uma regra oficial de «aprendizado concluído» da Shopee.', '7 días es solo la ventana mínima de observación; 25 Direct Orders es una referencia interna de madurez, no una regla oficial de «aprendizaje completado» de Shopee.'],
    ['国家 *（例如 MY）', 'País * (ex.: MY)', 'País * (p. ej. MY)'],
    ['品牌 *', 'Marca *', 'Marca *'],
    ['内部显示名称（可选）', 'Nome de exibição interno (opcional)', 'Nombre de visualización interno (opcional)'],
    ['视频表现', 'Desempenho de vídeos', 'Rendimiento de vídeos'],
    ['视频按天', 'Vídeos por dia', 'Vídeos por día'],
    ['店铺直播日报', 'Relatório diário de lives da loja', 'Informe diario de directos de la tienda'],
    ['视频数', 'Vídeos', 'Vídeos'],
    ['直播场次', 'Sessões ao vivo', 'Sesiones en directo'],
    ['直播', 'Lives', 'Directos'],
    ['视频', 'Vídeo', 'Vídeo'],
    ['数据日期', 'Data dos dados', 'Fecha de datos'],
    ['观看', 'Visualizações', 'Visualizaciones'],
    ['有效观看', 'Visualizações efetivas', 'Visualizaciones efectivas'],
    ['访客', 'Espectadores', 'Espectadores'],
    ['平均观看', 'Tempo médio assistido', 'Tiempo medio visto'],
    ['观看时长', 'Tempo assistido', 'Tiempo visto'],
    ['点赞', 'Curtidas', 'Me gusta'],
    ['分享', 'Compartilhamentos', 'Compartidos'],
    ['评论', 'Comentários', 'Comentarios'],
    ['买家', 'Compradores', 'Compradores'],
    ['加购', 'Adições ao carrinho', 'Añadidos al carrito'],
    ['销量', 'Unidades vendidas', 'Unidades vendidas'],
    ['新增粉丝', 'Novos seguidores', 'Nuevos seguidores'],
    ['互动', 'Interações', 'Interacciones'],
    ['总观看', 'Visualizações totais', 'Visualizaciones totales'],
    ['峰值在线', 'Pico de espectadores', 'Pico de espectadores'],
    ['时长', 'Duração', 'Duración'],
    ['点击', 'Cliques', 'Clics'],
    ['直播时长', 'Horas ao vivo', 'Horas en directo'],
    ['确认订单', 'Pedidos confirmados', 'Pedidos confirmados'],
    ['确认销售额', 'Vendas confirmadas', 'Ventas confirmadas'],
    ['销售额（折人民币）', 'Vendas (em CNY)', 'Ventas (en CNY)'],
    ['金额显示', 'Exibição do valor', 'Visualización del importe'],
    ['短视频', 'Vídeos curtos', 'Vídeos cortos'],
    ['联盟营销', 'Marketing de afiliados', 'Marketing de afiliados'],
    ['联盟营销日报', 'Diário de afiliados', 'Diario de afiliados'],
    ['来源', 'Origem', 'Origen'],
    ['联盟 GMV', 'GMV de afiliados', 'GMV de afiliados'],
    ['预估佣金', 'Comissão estimada', 'Comisión estimada'],
    ['新买家', 'Novos compradores', 'Nuevos compradores'],
    ['内容数', 'Itens de conteúdo', 'Elementos de contenido'],
    ['内容播放', 'Visualizações de conteúdo', 'Visualizaciones de contenido'],
    ['播放', 'Visualizações', 'Visualizaciones'],
    ['内容观众', 'Espectadores de conteúdo', 'Espectadores de contenido'],
    ['内容点赞', 'Curtidas em conteúdo', 'Me gusta en contenido'],
    ['内容评论', 'Comentários em conteúdo', 'Comentarios en contenido'],
    ['内容订单', 'Pedidos por conteúdo', 'Pedidos por contenido'],
    ['内容销量', 'Unidades por conteúdo', 'Unidades por contenido'],
    ['达人人数', 'Afiliados', 'Afiliados'],
    ['达人销售额', 'Vendas de afiliados', 'Ventas de afiliados'],
    ['达人订单', 'Pedidos de afiliados', 'Pedidos de afiliados'],
    ['达人点击', 'Cliques de afiliados', 'Clics de afiliados'],
    ['达人佣金', 'Comissão de afiliados', 'Comisión de afiliados'],
    ['API 同步', 'Sincronização API', 'Sincronización API'],
    ['导出导入', 'Exportar/importar', 'Exportar/importar'],
    ['直播天数', 'Dias ao vivo', 'Días en directo'],
    ['单场峰值最高', 'Maior pico por sessão', 'Mayor pico por sesión'],
    ['全部状态', 'Todos os status', 'Todos los estados'],
    ['有订单', 'Com pedidos', 'Con pedidos'],
    ['无订单', 'Sem pedidos', 'Sin pedidos'],
    ['全部渠道', 'Todos os canais', 'Todos los canales'],
    ['全部来源', 'Todas as origens', 'Todos los orígenes'],
    ['在售', 'À venda', 'En venta'],
    ['按视频 ID 去重', 'Único por ID de vídeo', 'Único por ID de vídeo'],
    ['按观看量加权', 'Ponderado por visualizações', 'Ponderado por visualizaciones'],
    ['日报覆盖的不同日期数', 'Dias distintos cobertos pelo relatório diário', 'Días distintos cubiertos por el informe diario'],
    ['没有符合筛选条件的记录。', 'Nenhum registro corresponde aos filtros atuais.', 'Ningún registro coincide con los filtros actuales.'],
    ['没有符合筛选条件的记录', 'Nenhum registro corresponde aos filtros atuais', 'Ningún registro coincide con los filtros actuales'],
    ['联盟 GMV（折人民币）', 'GMV de afiliados (em CNY)', 'GMV de afiliados (en CNY)'],
    ['预估佣金（折人民币）', 'Comissão estimada (em CNY)', 'Comisión estimada (en CNY)'],
    ['封面', 'Capa', 'Portada'],
    ['完播率', 'Taxa de conclusão', 'Tasa de finalización'],
    ['发布', 'Publicado', 'Publicado'],
    ['渠道', 'Canal', 'Canal'],
    ['内容', 'Conteúdo', 'Contenido'],
    ['达人', 'Afiliado', 'Afiliado'],
    ['达人明细', 'Por afiliado', 'Por afiliado'],
    ['内容明细', 'Por conteúdo', 'Por contenido'],
    ['社媒', 'Redes sociais', 'Redes sociales'],
    ['视频链接', 'Link do vídeo', 'Enlace del vídeo'],
    ['确认销量', 'Unidades confirmadas', 'Unidades confirmadas'],
    ['平均完播率', 'Taxa média de conclusão', 'Tasa media de finalización'],
    ['联盟营销达人明细', 'Parceiros afiliados', 'Socios afiliados'],
    ['联盟营销内容明细', 'Conteúdo de afiliados', 'Contenido de afiliados'],
    ['联盟营销转化订单明细', 'Pedidos de conversão de afiliados', 'Pedidos de conversión de afiliados'],
    ['下单买家', 'Compradores que fizeram pedido', 'Compradores con pedido'],
    ['确认买家', 'Compradores confirmados', 'Compradores confirmados'],
    ['下单订单', 'Pedidos realizados', 'Pedidos realizados'],
    ['下单销量', 'Unidades pedidas', 'Unidades pedidas'],
    ['下单销售额', 'Vendas pedidas', 'Ventas pedidas'],
    ['下单转化率', 'Taxa de conversão de pedidos', 'Tasa de conversión de pedidos'],
    ['确认转化率', 'Taxa de conversão confirmada', 'Tasa de conversión confirmada'],
    ['点击率', 'CTR', 'CTR'],
    ['下单 ABS', 'ABS de pedidos', 'ABS de pedidos'],
    ['确认 ABS', 'ABS confirmado', 'ABS confirmado'],
    ['下单 GPM', 'GPM de pedidos', 'GPM de pedidos'],
    ['确认 GPM', 'GPM confirmado', 'GPM confirmado'],
    ['转化单', 'Pedidos de conversão', 'Pedidos de conversión'],
    ['转化单销售额', 'Vendas de conversão', 'Ventas de conversión'],
    ['确认转化单', 'Pedidos de conversão confirmados', 'Pedidos de conversión confirmados'],
    ['确认转化单销售额', 'Vendas de conversão confirmadas', 'Ventas de conversión confirmadas'],
    ['发现场单', 'Pedidos de descoberta', 'Pedidos de descubrimiento'],
    ['发现场销售额', 'Vendas de descoberta', 'Ventas de descubrimiento'],
    ['确认发现场单', 'Pedidos de descoberta confirmados', 'Pedidos de descubrimiento confirmados'],
    ['确认发现场销售额', 'Vendas de descoberta confirmadas', 'Ventas de descubrimiento confirmadas'],
    ['带货视频', 'Vídeos que geram receita', 'Vídeos que generan ingresos'],
    ['确认带货视频', 'Vídeos que geram receita confirmados', 'Vídeos que generan ingresos confirmados'],
    ['挂车视频', 'Vídeos com produtos', 'Vídeos con productos'],
    ['订单趋势', 'Tendência de pedidos', 'Tendencia de pedidos'],
    ['销售趋势', 'Tendência de vendas', 'Tendencia de ventas'],
    ['类型', 'Tipo', 'Tipo'],
    ['上传 ID', 'ID de upload', 'ID de subida'],
    ['转化订单明细', 'Detalhes de pedidos de conversão', 'Detalles de pedidos de conversión'],
    ['订单状态', 'Status do pedido', 'Estado del pedido'],
    ['核验状态', 'Status de verificação', 'Estado de verificación'],
    ['买家状态', 'Status do comprador', 'Estado del comprador'],
    ['订单类型', 'Tipo de pedido', 'Tipo de pedido'],
    ['品牌佣金', 'Comissão da marca', 'Comisión de la marca'],
    ['完成时间', 'Data de conclusão', 'Fecha de finalización'],
    ['转化完成时间', 'Data de conclusão da conversão', 'Fecha de finalización de la conversión'],
    ['关联 MCN', 'MCN vinculada', 'MCN vinculada'],
    ['活动合作方', 'Parceiro da campanha', 'Socio de la campaña'],
    ['件数', 'Unidades', 'Unidades'],
    ['成交金额', 'Valor da compra', 'Importe de la compra'],
    ['MCN 佣金', 'Comissão da MCN', 'Comisión de la MCN'],
    ['服务费', 'Taxa de serviço', 'Tarifa de servicio'],
    ['成交来源', 'Origens de conversão', 'Orígenes de conversión'],
    ['成交订单明细', 'Pedidos de conversão', 'Pedidos de conversión'],
    ['导入直播报表', 'Importar relatório de lives', 'Importar informe de directos'],
    ['直播报表导入历史', 'Histórico de importação de relatórios de lives', 'Historial de importación de informes de directos'],
    ['直播报表', 'Relatório de lives', 'Informe de directos'],
  ].forEach(([zh, pt, es]) => { EXACT_PT.set(zh, pt); EXACT_ES.set(zh, es); });
  EXACT.set('排序（系统）', 'Sequence (System)');
  EXACT_PT.set('排序（系统）', 'Ordem (sistema)');
  EXACT_ES.set('排序（系统）', 'Orden (sistema)');

  const PATTERNS = [
    [/^已授权店铺数 (\d+)$/, 'Authorized $1 shops'],
    [/^已连接店铺数 (\d+)$/, 'Connected $1 shops'],
    [/^尝试授权次数：(\d+)$/, 'Authorization attempts: $1'],
    [/^(\d+) 需关注$/, '$1 need attention'],
    [/^(\d+) 组$/, '$1 groups'], [/^(\d+) 店$/, '$1 shops'], [/^(\d+) 商品$/, '$1 products'], [/^(\d+) 天$/, '$1 days'],
    [/^(\d+) 个$/, '$1'], [/^(\d+) SKU$/, '$1 SKU'],
    [/^较上期 (.+)$/, 'vs previous $1'], [/^环比 (.+)$/, 'vs previous $1'],
    [/^当前 (.+) → (.+)，对比上一等长周期 (.+) → (.+)。$/, 'Current $1 → $2; previous equal-length period $3 → $4.'],
    [/^Seller Centre 覆盖 (\d+)\/(\d+) 天$/, 'Seller Centre coverage $1/$2 days'],
    [/^当前周期没有单品广告数据。$/, 'No Single Product Ad data for the current period.'],
    [/^当前周期没有全店推数据。$/, 'No Shop GMV Max data for the current period.'],
    [/^(.+) · 环比上一周期 · (\d+) 商品$/, '$1 · vs previous period · $2 products'],
    [/^(\d{4}-\d{2}-\d{2}) · (\d+) 商品 · 环比上一周期$/, '$1 · $2 products · vs previous period'],
    [/^全店推 · GMS Item Performance · 环比上一周期 · (\d+) 商品$/, 'Shop GMV Max · GMS Item Performance · vs previous period · $1 products'],
    [/^Campaign #(\d+) · 正在读取$/, 'Campaign #$1 · Loading'],
    [/^最新数据：(.+)$/, 'Latest data: $1'], [/^同步：(.+)$/, 'Synced: $1'], [/^过期：(.+)$/, 'Expires: $1'], [/^上次刷新：(.+)$/, 'Last refresh: $1'],
    [/^最近成功：(.+)$/, 'Latest success: $1'], [/^最近失败：(.+)$/, 'Latest failure: $1'],
    [/^恢复验证 (.+)$/, 'Restore verified $1'], [/^日预算 (.+) \/ 日均花费 (.+)$/, 'Daily budget $1 / Avg daily spend $2'],
    [/^周等效 (.+)$/, 'Weekly equivalent $1'], [/^门槛 (.+)$/, 'Threshold $1'],
    [/^当前自动选品范围 · (\d+) 个商品$/, 'Current auto-selected scope · $1 products'],
    [/^当前 (\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})，对比上一等长周期 (\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})。经营信号用于定位下钻方向，不直接视为因果结论。$/, 'Current $1 → $2; previous equal-length period $3 → $4. Business signals guide drill-down and are not treated as causal conclusions.'],
    [/^已匹配当前周期 Product Card；店内总CVR中位数 (.+)，(\d+) 个商品需优先关注。$/, 'Product Card matched for the current period; shop median total CVR $1, $2 products need priority attention.'],
    [/^当前周期没有精确匹配的 Product Card；先显示 API 广告数据，(\d+) 个商品出现广告侧风险信号。$/, 'No exact Product Card match for the current period; API ad data is shown first, with $1 products showing ad-side risk signals.'],
    // ★ 视频与直播页：面板右上角与名称列第二行的小字
    [/^共 (\d+) 条 · 数据截至 (.+)$/, '$1 rows · latest $2'],
    [/^共 (\d+) 条 · 数据截至 (.+) · (.+)$/, '$1 rows · latest $2 · $3'],
    [/^状态 (.+)$/, 'Status $1'], [/^发布 (.+)$/, 'Published $1'],
    [/^场次 (.+)$/, 'Session $1'], [/^开播 (.+)$/, 'Started $1'], [/^下播 (.+)$/, 'Ended $1'],
    [/^视频已连 (\d+) · 直播已连 (\d+)$/, 'Video connected $1 · Livestream connected $2'],
    [/^视频已连 (\d+)$/, 'Video connected $1'],
    [/^未配汇率：(.+)，未计入$/, 'FX missing: $1 (excluded)'],
  ];
  // 与 PATTERNS 按顺序一一对应（同一条正则的 pt / es 替换串）。
  const PATTERNS_PT = [
    '$1 lojas autorizadas',
    '$1 lojas conectadas',
    'Tentativas de autorização: $1',
    '$1 precisam de atenção',
    '$1 grupos',
    '$1 lojas',
    '$1 produtos',
    '$1 dias',
    '$1',
    '$1 SKU',
    'vs. $1 anterior',
    'vs. $1 anterior',
    'Atual $1 → $2; período anterior de mesma duração $3 → $4.',
    'Cobertura do Seller Centre $1/$2 dias',
    'Sem dados de anúncios de produto único para o período atual.',
    'Sem dados de Shop GMV Max para o período atual.',
    '$1 · vs. período anterior · $2 produtos',
    '$1 · $2 produtos · vs. período anterior',
    'Shop GMV Max · GMS Item Performance · vs. período anterior · $1 produtos',
    'Campanha #$1 · Carregando',
    'Dados mais recentes: $1',
    'Sincronizado: $1',
    'Expira: $1',
    'Última atualização: $1',
    'Último sucesso: $1',
    'Última falha: $1',
    'Restauração verificada $1',
    'Orçamento diário $1 / Gasto diário médio $2',
    'Equivalente semanal $1',
    'Limite $1',
    'Escopo atual de seleção automática · $1 produtos',
    'Atual $1 → $2; período anterior de mesma duração $3 → $4. Os sinais de negócio orientam o detalhamento e não são tratados como conclusões causais.',
    'Product Card correspondente ao período atual; mediana do CVR total da loja $1, $2 produtos precisam de atenção prioritária.',
    'Sem correspondência exata de Product Card para o período atual; os dados de anúncios da API são exibidos primeiro, com $1 produtos apresentando sinais de risco no lado dos anúncios.',
    '$1 linhas · mais recente $2',
    '$1 linhas · mais recente $2 · $3',
    'Status $1',
    'Publicado $1',
    'Sessão $1',
    'Início $1',
    'Fim $1',
    'Vídeo conectado $1 · Live conectada $2',
    'Vídeo conectado $1',
    'Câmbio ausente: $1 (excluído)',
  ];
  const PATTERNS_ES = [
    '$1 tiendas autorizadas',
    '$1 tiendas conectadas',
    'Intentos de autorización: $1',
    '$1 requieren atención',
    '$1 grupos',
    '$1 tiendas',
    '$1 productos',
    '$1 días',
    '$1',
    '$1 SKU',
    'vs. $1 anterior',
    'vs. $1 anterior',
    'Actual $1 → $2; período anterior de igual duración $3 → $4.',
    'Cobertura de Seller Centre $1/$2 días',
    'Sin datos de anuncios de producto único para el período actual.',
    'Sin datos de Shop GMV Max para el período actual.',
    '$1 · vs. período anterior · $2 productos',
    '$1 · $2 productos · vs. período anterior',
    'Shop GMV Max · GMS Item Performance · vs. período anterior · $1 productos',
    'Campaña #$1 · Cargando',
    'Últimos datos: $1',
    'Sincronizado: $1',
    'Caduca: $1',
    'Última actualización: $1',
    'Último éxito: $1',
    'Último fallo: $1',
    'Restauración verificada $1',
    'Presupuesto diario $1 / Gasto diario medio $2',
    'Equivalente semanal $1',
    'Umbral $1',
    'Alcance actual de selección automática · $1 productos',
    'Actual $1 → $2; período anterior de igual duración $3 → $4. Las señales de negocio orientan el desglose y no se tratan como conclusiones causales.',
    'Product Card coincidente para el período actual; mediana del CVR total de la tienda $1, $2 productos requieren atención prioritaria.',
    'Sin coincidencia exacta de Product Card para el período actual; se muestran primero los datos de anuncios de la API, con $1 productos con señales de riesgo en anuncios.',
    '$1 filas · más reciente $2',
    '$1 filas · más reciente $2 · $3',
    'Estado $1',
    'Publicado $1',
    'Sesión $1',
    'Inicio $1',
    'Fin $1',
    'Vídeo conectado $1 · Directo conectado $2',
    'Vídeo conectado $1',
    'Tipo de cambio ausente: $1 (excluido)',
  ];


  function translateCore(text, target = locale) {
    if (target === 'zh') return text;
    if (target === 'en') {
      if (EXACT.has(text)) return EXACT.get(text);
      // 英文补全：EXACT 未覆盖的词条由 i18n-langs-v1.js 提供
      if (LANGS) {
        const extra = LANGS.DICTS?.en;
        if (extra?.has(text)) return extra.get(text);
      }
      for (const [pattern, replacement] of PATTERNS) {
        if (pattern.test(text)) return text.replace(pattern, replacement);
      }
      return text;
    }
    // pt / es 沿用原有词典；id / th / vi 来自 i18n-langs-v1.js
    let table = null;
    let replacements = null;
    if (target === 'pt') { table = EXACT_PT; replacements = PATTERNS_PT; }
    else if (target === 'es') { table = EXACT_ES; replacements = PATTERNS_ES; }
    else if (LANGS) {
      table = LANGS.table ? LANGS.table(target) : LANGS.DICTS?.[target];
      replacements = LANGS.PATTERNS?.[target];
    }
    if (!table) return text;
    if (table.has(text)) return table.get(text);
    if (replacements) {
      for (let index = 0; index < PATTERNS.length; index += 1) {
        const pattern = PATTERNS[index][0];
        if (index < replacements.length && pattern.test(text)) {
          return text.replace(pattern, replacements[index]);
        }
      }
    }
    return text;
  }

  /** 当前节点里的文字是否仍是原文或我们任一语言的译文 —— 用来在切换语言时从原文重译。 */
  function renderedByAnyLocale(original, value) {
    if (value === original) return true;
    for (const target of SUPPORTED) {
      if (target === 'zh' || target === locale) continue;
      if (translateCore(original, target) === value) return true;
    }
    return false;
  }

  function translatedRaw(raw, target = locale) {
    const core = String(raw || '').trim();
    if (!core) return raw;
    const translated = translateCore(core, target);
    if (translated === core) return raw;
    const start = raw.slice(0, raw.indexOf(core));
    const end = raw.slice(raw.indexOf(core) + core.length);
    return `${start}${translated}${end}`;
  }

  function translateTextNode(node) {
    if (!node || node.nodeType !== Node.TEXT_NODE) return;
    const parent = node.parentElement;
    if (!parent || parent.closest('script,style,[data-i18n-skip]')) return;
    if (locale === 'zh') {
      if (!originalText.has(node)) return;
      const original = originalText.get(node);
      originalText.delete(node);
      if (node.nodeValue !== original) node.nodeValue = original;
      return;
    }
    if (originalText.has(node)) {
      const original = originalText.get(node);
      const current = node.nodeValue || '';
      if (renderedByAnyLocale(original, current)) {
        const translated = translatedRaw(original);
        if (translated !== current) node.nodeValue = translated;
        return;
      }
      originalText.delete(node);
    }
    const raw = node.nodeValue || '';
    const translated = translatedRaw(raw);
    if (translated === raw) return;
    originalText.set(node, raw);
    node.nodeValue = translated;
  }

  function translateElementAttributes(element) {
    if (!(element instanceof Element) || element.matches('[data-i18n-skip]')) return;
    const attrs = ['placeholder', 'title', 'aria-label'];
    if (locale === 'zh') {
      const saved = originalAttrs.get(element);
      if (!saved) return;
      for (const attr of attrs) {
        if (!saved.has(attr)) continue;
        const original = saved.get(attr);
        if (element.getAttribute(attr) !== original) element.setAttribute(attr, original);
      }
      originalAttrs.delete(element);
      return;
    }
    let saved = originalAttrs.get(element);
    for (const attr of attrs) {
      const value = element.getAttribute(attr);
      if (!value) continue;
      if (saved?.has(attr)) {
        const previous = saved.get(attr);
        if (renderedByAnyLocale(previous, value)) {
          const translated = translateCore(previous.trim());
          if (translated !== value) element.setAttribute(attr, translated);
          continue;
        }
        saved.delete(attr);
      }
      const translated = translateCore(value.trim());
      if (translated === value.trim()) continue;
      if (!saved) { saved = new Map(); originalAttrs.set(element, saved); }
      saved.set(attr, value);
      element.setAttribute(attr, translated);
    }
  }

  function translateTree(root = document) {
    if (!root) return;
    if (root.nodeType === Node.TEXT_NODE) translateTextNode(root);
    if (root.nodeType === Node.ELEMENT_NODE) translateElementAttributes(root);
    const scope = root.nodeType === Node.DOCUMENT_NODE ? root.documentElement : root;
    if (!scope?.querySelectorAll) return;
    scope.querySelectorAll('*').forEach(translateElementAttributes);
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) translateTextNode(walker.currentNode);
    document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';
    document.title = locale === 'zh' ? defaultTitle : (TITLES[locale] || TITLES.en);
    window.ShopeeMetricLabels?.apply?.(scope);
  }

  function captureUiState() {
    const value = id => document.getElementById(id)?.value ?? '';
    const activeView = document.querySelector('.view-tab.active')?.dataset.view || 'overview';
    const activeAdsType = document.querySelector('.ads-type-tab.active')?.dataset.adsType || 'manual';
    const adStatus = document.querySelector('.ad-status-option.active')?.dataset.adStatus || 'all';
    return {
      view: activeView,
      adsType: activeAdsType,
      adStatus,
      country: value('countryFilter'),
      brand: value('brandFilter'),
      shopId: value('shopSelect'),
      startDate: value('startDate'),
      endDate: value('endDate'),
      adGroupImportOpen: !document.getElementById('adGroupImportModal')?.classList.contains('hidden'),
    };
  }

  function setLocale(next) {
    if (!SUPPORTED.has(next) || next === locale) return;
    locale = next;
    localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.lang = LANG_TAGS[locale] || 'zh-CN';
    updateToggle();
    translateTree(document);
    window.dispatchEvent(new CustomEvent('shopee:localechange', { detail: { locale } }));
  }

  function updateToggle() {
    const host = document.getElementById('languageSwitch');
    if (!host) return;
    // 下拉形式：让当前语言成为选中项。
    if (host.tagName === 'SELECT') {
      if (host.value !== locale) host.value = locale;
      return;
    }
    // 兼容旧版按钮形式。
    host.querySelectorAll('[data-locale]').forEach(button => {
      const value = button.getAttribute('data-locale');
      button.classList.toggle('active', value === locale);
      button.setAttribute('aria-pressed', value === locale ? 'true' : 'false');
    });
  }

  function mountToggle() {
    const host = document.getElementById('languageSwitch');
    if (!host) return;
    // 下拉形式：监听 change，切换语言。
    if (host.tagName === 'SELECT') {
      host.addEventListener('change', () => setLocale(host.value));
    } else {
      host.querySelectorAll('[data-locale]').forEach(button => {
        button.addEventListener('click', () => setLocale(button.getAttribute('data-locale')));
      });
    }
    updateToggle();
  }

  const api = Object.freeze({
    locale: () => locale,
    isEnglish: () => locale === 'en',
    isChinese: () => locale === 'zh',
    intlLocale: () => ({
      zh: 'zh-CN', en: 'en-US', pt: 'pt-BR', es: 'es-ES',
      ...(extraMeta ? extraMeta.intlLocale : {}),
    }[locale] || 'zh-CN'),
    translate: translateCore,
    apply: translateTree,
    setLocale,
  });
  window.ShopeeI18n = api;

  function boot() {
    mountToggle();
    translateTree(document);
    // ★ 性能：详情弹窗等一次会插入成百上千节点，原来每条 mutation 都对新增子树做全量遍历，
    //   单次打开要多花几十毫秒，还会和翻译自身写回形成空转。
    //   · zh：新增节点本来就是中文原文，无需翻译（切语言时 setLocale 已整体还原），
    //         只处理此前保存过译文的字符/属性节点；
    //   · 其他语言：把同一轮记录合并成一批处理，祖先已覆盖的节点不重复扫描，
    //         处理完用 takeRecords() 丢弃翻译自身产生的写回记录。
    const pendingAdded = new Set();
    const pendingText = new Set();
    const pendingAttrs = new Set();
    let scheduled = false;
    let observer = null;
    const flush = () => {
      scheduled = false;
      const added = Array.from(pendingAdded);
      const texts = Array.from(pendingText);
      const attrs = Array.from(pendingAttrs);
      pendingAdded.clear(); pendingText.clear(); pendingAttrs.clear();
      try {
        const connected = added.filter(node => node && node.isConnected);
        const roots = connected.filter(node => !connected.some(other =>
          other !== node && typeof other.contains === 'function' && other.contains(node)));
        for (const root of roots) translateTree(root);
        for (const node of texts) { if (node.isConnected) translateTextNode(node); }
        for (const element of attrs) { if (element.isConnected) translateElementAttributes(element); }
      } finally {
        if (observer) observer.takeRecords();
      }
    };
    observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'characterData') pendingText.add(record.target);
        else if (record.type === 'attributes') pendingAttrs.add(record.target);
        else if (record.addedNodes && record.addedNodes.length) record.addedNodes.forEach(node => pendingAdded.add(node));
      }
      if (locale === 'zh') {
        pendingAdded.clear();
        if (pendingText.size || pendingAttrs.size) {
          const texts = Array.from(pendingText); pendingText.clear();
          const attrs = Array.from(pendingAttrs); pendingAttrs.clear();
          for (const node of texts) { if (originalText.has(node)) translateTextNode(node); }
          for (const element of attrs) { if (originalAttrs.has(element)) translateElementAttributes(element); }
        }
        return;
      }
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(flush);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
