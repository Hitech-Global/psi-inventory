'use strict';

/**
 * 联盟营销（AMS）扩展数据：活动表现 / 开放推广商品 / 结算对账 / 平台更新时间。
 *
 * ★ 与既有联盟表分开存（shopee_affiliate_*）：粒度不同 ——
 *   活动关键指标按天 × 活动类型，开放推广商品按天 × item，定向活动按天 × campaign，
 *   账单按月，对账明细按订单 × 商品行。
 * ★ 金额单位都是店铺币种（平台给的原始数值），页面读的时候按店铺币种折人民币。
 */

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function withTotal(rows, rawRows) {
  const total = rawRows && rawRows.length ? (Number(rawRows[0].total_count) || rows.length) : 0;
  Object.defineProperty(rows, 'total', { value: total, enumerable: false, configurable: true });
  return rows;
}

function epochOrIso(value) {
  const number = num(value);
  if (number === null || number <= 0) return null;
  const date = new Date(number * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

class ShopeeAffiliateCampaignRepository {
  constructor({ pool }) {
    if (!pool || typeof pool.query !== 'function') throw new Error('pg pool/query adapter is required');
    this.pool = pool;
  }

  /** 平台数据更新时间（每店一行，覆盖上一次）。 */
  async upsertUpdateTime({ shopId, lastReportDate, raw }) {
    await this.pool.query(
      `INSERT INTO shopee_affiliate_update_time (shop_id, last_report_date, raw_json, fetched_at)
       VALUES ($1,$2,$3::jsonb,now())
       ON CONFLICT (shop_id) DO UPDATE SET
         last_report_date = EXCLUDED.last_report_date,
         raw_json = EXCLUDED.raw_json,
         fetched_at = now()`,
      [shopId, lastReportDate || null, JSON.stringify(raw || {})],
    );
  }

  /** 活动关键指标：一天一行 × 开放 / 定向两种类型。 */
  async upsertCampaignKeyMetrics({ shopId, eventDate, open, targeted, raw }) {
    for (const [campaignType, metrics] of [['open', open], ['targeted', targeted]]) {
      const row = metrics || {};
      await this.pool.query(
        `INSERT INTO shopee_affiliate_campaign_key_metrics_daily
           (shop_id, event_date, campaign_type, affiliates, items_sold, sales, est_commission, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,now())
         ON CONFLICT (shop_id, event_date, campaign_type) DO UPDATE SET
           affiliates = EXCLUDED.affiliates,
           items_sold = EXCLUDED.items_sold,
           sales = EXCLUDED.sales,
           est_commission = EXCLUDED.est_commission,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, eventDate, campaignType,
          num(row.affiliates), num(row.itemsSold), num(row.sales), num(row.commission),
          JSON.stringify({ ...row, date_range: raw && raw.fetchedDateRange ? raw.fetchedDateRange : null }),
        ],
      );
    }
  }

  /** 开放推广商品表现：整天替换（平台重算后旧行可能消失）。 */
  async replaceOpenPerformance({ shopId, eventDate, rows }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_open_campaign_performance_daily WHERE shop_id=$1 AND event_date=$2',
      [shopId, eventDate],
    );
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_open_campaign_performance_daily
           (shop_id, event_date, item_id, item_name, affiliates, item_sold, sales, est_commission, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now())
         ON CONFLICT (shop_id, event_date, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           affiliates = EXCLUDED.affiliates,
           item_sold = EXCLUDED.item_sold,
           sales = EXCLUDED.sales,
           est_commission = EXCLUDED.est_commission,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, eventDate, row.itemId, row.itemName || null,
          num(row.affiliates), num(row.itemSold), num(row.sales), num(row.commission),
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /** 定向推广活动表现：整天替换。 */
  async replaceTargetedPerformance({ shopId, eventDate, rows }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_targeted_campaign_performance_daily WHERE shop_id=$1 AND event_date=$2',
      [shopId, eventDate],
    );
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.campaignId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_targeted_campaign_performance_daily
           (shop_id, event_date, campaign_id, campaign_name, affiliates, item_sold, sales, est_commission, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now())
         ON CONFLICT (shop_id, event_date, campaign_id) DO UPDATE SET
           campaign_name = EXCLUDED.campaign_name,
           affiliates = EXCLUDED.affiliates,
           item_sold = EXCLUDED.item_sold,
           sales = EXCLUDED.sales,
           est_commission = EXCLUDED.est_commission,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, eventDate, row.campaignId, row.campaignName || null,
          num(row.affiliates), num(row.itemSold), num(row.sales), num(row.commission),
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /**
   * 已加入开放推广的商品（当前快照）：整店替换。
   * ★ 平台已移除的商品不能留在表里，所以先清空再写。
   */
  async replaceOpenCampaignProducts({ shopId, rows }) {
    await this.pool.query('DELETE FROM shopee_affiliate_open_campaign_product WHERE shop_id=$1', [shopId]);
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_open_campaign_product
           (shop_id, item_id, campaign_id, item_name, campaign_status, commission_rate,
            max_commission_rate_current_day, period_start_time, period_end_time,
            pending_terminated_time, commission_protection_list, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,now())
         ON CONFLICT (shop_id, item_id) DO UPDATE SET
           campaign_id = EXCLUDED.campaign_id,
           item_name = EXCLUDED.item_name,
           campaign_status = EXCLUDED.campaign_status,
           commission_rate = EXCLUDED.commission_rate,
           max_commission_rate_current_day = EXCLUDED.max_commission_rate_current_day,
           period_start_time = EXCLUDED.period_start_time,
           period_end_time = EXCLUDED.period_end_time,
           pending_terminated_time = EXCLUDED.pending_terminated_time,
           commission_protection_list = EXCLUDED.commission_protection_list,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, num(row.campaignId), row.itemName || null,
          row.campaignStatus || null, num(row.commissionRate),
          num(row.maxCommissionRateCurrentDay),
          epochOrIso(row.periodStartTime), epochOrIso(row.periodEndTime),
          epochOrIso(row.pendingTerminatedTime),
          JSON.stringify(Array.isArray(row.commissionProtectionList) ? row.commissionProtectionList : []),
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /**
   * 月度结算账单列表：有则更新金额，没则新增（新增默认 report_status='pending'）。
   * ★ 不回退已抓完的对账明细状态。
   */
  async upsertValidationBills({ shopId, bills }) {
    let written = 0;
    for (const bill of bills || []) {
      if (!bill || !bill.validationId) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_validation_bill
           (shop_id, validation_id, validation_month, payment_method, campaign_source,
            total_amount, deducted_amount, pending_amount, bill_status, ams_credit_deducted_amount,
            offline_bills, online_bill_raw, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13::jsonb,now())
         ON CONFLICT (shop_id, validation_id) DO UPDATE SET
           validation_month = EXCLUDED.validation_month,
           payment_method = EXCLUDED.payment_method,
           campaign_source = EXCLUDED.campaign_source,
           total_amount = EXCLUDED.total_amount,
           deducted_amount = EXCLUDED.deducted_amount,
           pending_amount = EXCLUDED.pending_amount,
           bill_status = EXCLUDED.bill_status,
           ams_credit_deducted_amount = EXCLUDED.ams_credit_deducted_amount,
           offline_bills = EXCLUDED.offline_bills,
           online_bill_raw = EXCLUDED.online_bill_raw,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, String(bill.validationId), num(bill.validationMonth),
          num(bill.paymentMethod), bill.campaignSource || null,
          num(bill.totalAmount), num(bill.deductedAmount), num(bill.pendingAmount),
          num(bill.billStatus), num(bill.amsCreditDeductedAmount),
          JSON.stringify(Array.isArray(bill.offlineBills) ? bill.offlineBills : []),
          JSON.stringify(bill.onlineBillRaw || {}),
          JSON.stringify(bill.raw || bill),
        ],
      );
      written += 1;
    }
    return written;
  }

  /** 需要抓对账明细的账单：最新月份在前；force=true 时连已抓完的也返回。 */
  async listValidationBillsForReport({ shopId, limit = 2, force = false } = {}) {
    const result = await this.pool.query(
      `SELECT validation_id, validation_month, campaign_source
         FROM shopee_affiliate_validation_bill
        WHERE shop_id = $1
          AND ($3::boolean OR report_status <> 'synced')
        ORDER BY validation_month DESC, validation_id DESC
        LIMIT $2`,
      [shopId, Math.max(1, Number(limit) || 2), force === true],
    );
    return result.rows.map(row => ({
      validationId: String(row.validation_id),
      validationMonth: Number(row.validation_month),
      campaignSource: row.campaign_source || 'Seller',
    }));
  }

  /** 记下对账明细抓取结果。 */
  async markValidationReport({ shopId, validationId, status, rowCount = null, error = null }) {
    await this.pool.query(
      `UPDATE shopee_affiliate_validation_bill
          SET report_status = $3,
              report_synced_at = CASE WHEN $3 = 'synced' THEN now() ELSE report_synced_at END,
              report_rows = $4,
              report_error = $5
        WHERE shop_id = $1 AND validation_id = $2`,
      [shopId, String(validationId), status, rowCount, error == null ? null : String(error).slice(0, 500)],
    );
  }

  /** 替换一张账单的对账明细（订单 × 商品行）。 */
  async replaceValidationReport({ shopId, validationId, validationMonth, lines }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_validation_report_item WHERE shop_id=$1 AND validation_id=$2',
      [shopId, String(validationId)],
    );
    let written = 0;
    for (const line of lines || []) {
      const item = line.item || {};
      await this.pool.query(
        `INSERT INTO shopee_affiliate_validation_report_item
           (shop_id, validation_id, validation_month, order_sn, line_no,
            order_status, verified_status, place_order_time, order_completed_time, conversion_completed_time,
            affiliate_id, affiliate_name, affiliate_username, linked_mcn, order_brand_commission,
            channel, order_type, buyer_status, campaign_partner,
            item_id, item_name, model_id, l1_category_id, l2_category_id, l3_category_id,
            promotion_id, price, qty, seller_campaign_type, attr_campaign_id,
            purchase_value, refund_amount, item_brand_commission,
            item_brand_commission_rate_to_affiliate, item_brand_commission_to_affiliate,
            item_brand_commission_rate_to_mcn, item_brand_commission_to_mcn,
            seller_service_fee_rate, seller_service_fee, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,
                 $20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,
                 $40::jsonb,now())
         ON CONFLICT (shop_id, validation_id, order_sn, line_no) DO UPDATE SET
           validation_month = EXCLUDED.validation_month,
           order_status = EXCLUDED.order_status,
           verified_status = EXCLUDED.verified_status,
           place_order_time = EXCLUDED.place_order_time,
           order_completed_time = EXCLUDED.order_completed_time,
           conversion_completed_time = EXCLUDED.conversion_completed_time,
           affiliate_id = EXCLUDED.affiliate_id,
           affiliate_name = EXCLUDED.affiliate_name,
           affiliate_username = EXCLUDED.affiliate_username,
           linked_mcn = EXCLUDED.linked_mcn,
           order_brand_commission = EXCLUDED.order_brand_commission,
           channel = EXCLUDED.channel,
           order_type = EXCLUDED.order_type,
           buyer_status = EXCLUDED.buyer_status,
           campaign_partner = EXCLUDED.campaign_partner,
           item_id = EXCLUDED.item_id,
           item_name = EXCLUDED.item_name,
           model_id = EXCLUDED.model_id,
           l1_category_id = EXCLUDED.l1_category_id,
           l2_category_id = EXCLUDED.l2_category_id,
           l3_category_id = EXCLUDED.l3_category_id,
           promotion_id = EXCLUDED.promotion_id,
           price = EXCLUDED.price,
           qty = EXCLUDED.qty,
           seller_campaign_type = EXCLUDED.seller_campaign_type,
           attr_campaign_id = EXCLUDED.attr_campaign_id,
           purchase_value = EXCLUDED.purchase_value,
           refund_amount = EXCLUDED.refund_amount,
           item_brand_commission = EXCLUDED.item_brand_commission,
           item_brand_commission_rate_to_affiliate = EXCLUDED.item_brand_commission_rate_to_affiliate,
           item_brand_commission_to_affiliate = EXCLUDED.item_brand_commission_to_affiliate,
           item_brand_commission_rate_to_mcn = EXCLUDED.item_brand_commission_rate_to_mcn,
           item_brand_commission_to_mcn = EXCLUDED.item_brand_commission_to_mcn,
           seller_service_fee_rate = EXCLUDED.seller_service_fee_rate,
           seller_service_fee = EXCLUDED.seller_service_fee,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, String(validationId), Number(validationMonth) || null,
          String(line.orderSn || ''), Number(line.lineNo) || 1,
          line.orderStatus || null, line.verifiedStatus || null,
          line.placeOrderTime || null, line.orderCompletedTime || null, line.conversionCompletedTime || null,
          num(line.affiliateId), line.affiliateName || null, line.affiliateUsername || null,
          line.linkedMcn || null, num(line.orderBrandCommission),
          line.channel || null, line.orderType || null, line.buyerStatus || null, line.campaignPartner || null,
          num(item.itemId), item.itemName || null, num(item.modelId),
          num(item.l1CategoryId), num(item.l2CategoryId), num(item.l3CategoryId),
          item.promotionId || null, num(item.price), num(item.qty),
          item.sellerCampaignType || null, num(item.attrCampaignId),
          num(item.purchaseValue), num(item.refundAmount), num(item.itemBrandCommission),
          item.commissionRateToAffiliate || null, num(item.commissionToAffiliate),
          item.commissionRateToMcn || null, num(item.commissionToMcn),
          item.sellerServiceFeeRate || null, num(item.sellerServiceFee),
          JSON.stringify(line.raw || line),
        ],
      );
      written += 1;
    }
    return written;
  }

  // ── 读取（页面用） ────────────────────────────────────────────

  async listUpdateTimes({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT shop_id, last_report_date, fetched_at
         FROM shopee_affiliate_update_time
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id`,
      [shopIds],
    );
    return result.rows.map(row => ({
      shopId: Number(row.shop_id),
      lastReportDate: row.last_report_date || null,
      fetchedAt: isoOrNull(row.fetched_at),
    }));
  }

  async listCampaignKeyMetrics({ shopIds = null, startDate = null, endDate = null, limit = 1000 } = {}) {
    const params = [shopIds];
    let dateSql = '';
    if (startDate) { params.push(startDate); dateSql += ` AND event_date >= $${params.length}::date`; }
    if (endDate) { params.push(endDate); dateSql += ` AND event_date <= $${params.length}::date`; }
    params.push(Math.max(1, Number(limit) || 1000));
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, campaign_type, affiliates, items_sold, sales, est_commission
         FROM shopee_affiliate_campaign_key_metrics_daily
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
        ORDER BY event_date DESC, shop_id, campaign_type
        LIMIT $${params.length}`,
      params,
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      campaignType: row.campaign_type || null,
      affiliates: num(row.affiliates),
      itemsSold: num(row.items_sold),
      sales: num(row.sales),
      commission: num(row.est_commission),
    })), result.rows);
  }

  async listOpenCampaignPerformance({ shopIds = null, startDate = null, endDate = null, limit = 2000 } = {}) {
    const params = [shopIds];
    let dateSql = '';
    if (startDate) { params.push(startDate); dateSql += ` AND event_date >= $${params.length}::date`; }
    if (endDate) { params.push(endDate); dateSql += ` AND event_date <= $${params.length}::date`; }
    params.push(Math.max(1, Number(limit) || 2000));
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, item_id, item_name, affiliates, item_sold, sales, est_commission
         FROM shopee_affiliate_open_campaign_performance_daily
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
        ORDER BY event_date DESC, sales DESC NULLS LAST, shop_id, item_id
        LIMIT $${params.length}`,
      params,
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      affiliates: num(row.affiliates),
      itemSold: num(row.item_sold),
      sales: num(row.sales),
      commission: num(row.est_commission),
    })), result.rows);
  }

  async listTargetedCampaignPerformance({ shopIds = null, startDate = null, endDate = null, limit = 1000 } = {}) {
    const params = [shopIds];
    let dateSql = '';
    if (startDate) { params.push(startDate); dateSql += ` AND event_date >= $${params.length}::date`; }
    if (endDate) { params.push(endDate); dateSql += ` AND event_date <= $${params.length}::date`; }
    params.push(Math.max(1, Number(limit) || 1000));
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, event_date, campaign_id, campaign_name, affiliates, item_sold, sales, est_commission
         FROM shopee_affiliate_targeted_campaign_performance_daily
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))${dateSql}
        ORDER BY event_date DESC, sales DESC NULLS LAST, shop_id, campaign_id
        LIMIT $${params.length}`,
      params,
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      eventDate: row.event_date ? String(row.event_date).slice(0, 10) : null,
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      campaignName: row.campaign_name || null,
      affiliates: num(row.affiliates),
      itemSold: num(row.item_sold),
      sales: num(row.sales),
      commission: num(row.est_commission),
    })), result.rows);
  }

  async listOpenCampaignProducts({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, item_id, campaign_id, item_name, campaign_status, commission_rate,
              max_commission_rate_current_day, period_start_time, period_end_time,
              pending_terminated_time, commission_protection_list, synced_at
         FROM shopee_affiliate_open_campaign_product
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, item_name NULLS LAST, item_id`,
      [shopIds],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemId: row.item_id == null ? null : Number(row.item_id),
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      itemName: row.item_name || null,
      campaignStatus: row.campaign_status || null,
      commissionRate: num(row.commission_rate),
      maxCommissionRateCurrentDay: num(row.max_commission_rate_current_day),
      periodStartTime: isoOrNull(row.period_start_time),
      periodEndTime: isoOrNull(row.period_end_time),
      pendingTerminatedTime: isoOrNull(row.pending_terminated_time),
      commissionProtectionList: Array.isArray(row.commission_protection_list) ? row.commission_protection_list : [],
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listValidationBills({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              shop_id, validation_id, validation_month, payment_method, campaign_source,
              total_amount, deducted_amount, pending_amount, bill_status, ams_credit_deducted_amount,
              offline_bills, report_status, report_synced_at, report_rows, report_error, synced_at
         FROM shopee_affiliate_validation_bill
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY validation_month DESC, shop_id, validation_id DESC`,
      [shopIds],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      validationId: String(row.validation_id),
      validationMonth: row.validation_month == null ? null : Number(row.validation_month),
      paymentMethod: num(row.payment_method),
      campaignSource: row.campaign_source || null,
      totalAmount: num(row.total_amount),
      deductedAmount: num(row.deducted_amount),
      pendingAmount: num(row.pending_amount),
      billStatus: num(row.bill_status),
      amsCreditDeductedAmount: num(row.ams_credit_deducted_amount),
      offlineBills: Array.isArray(row.offline_bills) ? row.offline_bills : [],
      reportStatus: row.report_status || null,
      reportSyncedAt: isoOrNull(row.report_synced_at),
      reportRows: num(row.report_rows),
      reportError: row.report_error || null,
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listValidationReport({ shopIds = null, shopId = null, validationId = null, search = null, limit = 50, offset = 0 } = {}) {
    const params = [shopIds];
    let where = 'WHERE ($1::bigint[] IS NULL OR r.shop_id = ANY($1::bigint[]))';
    if (shopId) {
      params.push(Number(shopId));
      where += ` AND r.shop_id = $${params.length}`;
    }
    if (validationId) {
      params.push(String(validationId));
      where += ` AND r.validation_id = $${params.length}`;
    }
    const keyword = search == null ? '' : String(search).trim().slice(0, 120);
    if (keyword) {
      params.push(`%${keyword}%`);
      const idx = params.length;
      where += ` AND (r.order_sn ILIKE $${idx}
        OR coalesce(r.affiliate_name, '') ILIKE $${idx}
        OR coalesce(r.affiliate_username, '') ILIKE $${idx}
        OR coalesce(r.item_name, '') ILIKE $${idx}
        OR coalesce(r.channel, '') ILIKE $${idx}
        OR coalesce(r.seller_campaign_type, '') ILIKE $${idx}
        OR coalesce(r.promotion_id, '') ILIKE $${idx})`;
    }
    params.push(Math.min(Math.max(Number(limit) || 50, 1), 200));
    const limitIdx = params.length;
    params.push(Math.max(Number(offset) || 0, 0));
    const offsetIdx = params.length;
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              r.*
         FROM shopee_affiliate_validation_report_item r
         ${where}
        ORDER BY r.place_order_time DESC NULLS LAST, r.order_sn DESC, r.line_no
        LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );
    const rows = result.rows.map(row => ({
      shopId: Number(row.shop_id),
      validationId: String(row.validation_id),
      validationMonth: row.validation_month == null ? null : Number(row.validation_month),
      orderSn: row.order_sn || null,
      lineNo: Number(row.line_no) || 1,
      orderStatus: row.order_status || null,
      verifiedStatus: row.verified_status || null,
      placeOrderTime: row.place_order_time || null,
      orderCompletedTime: row.order_completed_time || null,
      conversionCompletedTime: row.conversion_completed_time || null,
      affiliateId: row.affiliate_id == null ? null : String(row.affiliate_id),
      affiliateName: row.affiliate_name || null,
      affiliateUsername: row.affiliate_username || null,
      linkedMcn: row.linked_mcn || null,
      orderBrandCommission: num(row.order_brand_commission),
      channel: row.channel || null,
      orderType: row.order_type || null,
      buyerStatus: row.buyer_status || null,
      campaignPartner: row.campaign_partner || null,
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      modelId: row.model_id == null ? null : Number(row.model_id),
      l1CategoryId: row.l1_category_id == null ? null : Number(row.l1_category_id),
      l2CategoryId: row.l2_category_id == null ? null : Number(row.l2_category_id),
      l3CategoryId: row.l3_category_id == null ? null : Number(row.l3_category_id),
      promotionId: row.promotion_id || null,
      price: num(row.price),
      qty: num(row.qty),
      sellerCampaignType: row.seller_campaign_type || null,
      attrCampaignId: row.attr_campaign_id == null ? null : Number(row.attr_campaign_id),
      purchaseValue: num(row.purchase_value),
      refundAmount: num(row.refund_amount),
      itemBrandCommission: num(row.item_brand_commission),
      commissionRateToAffiliate: row.item_brand_commission_rate_to_affiliate || null,
      commissionToAffiliate: num(row.item_brand_commission_to_affiliate),
      commissionRateToMcn: row.item_brand_commission_rate_to_mcn || null,
      commissionToMcn: num(row.item_brand_commission_to_mcn),
      sellerServiceFeeRate: row.seller_service_fee_rate || null,
      sellerServiceFee: num(row.seller_service_fee),
    }));
    const total = result.rows.length ? (Number(result.rows[0].total_count) || rows.length) : 0;
    return { rows, total };
  }

  // ── 剩余只读接口：定向活动配置 / 店铺设置 / 商品池 / 达人 / 优化建议 ──

  /** 定向活动列表快照：按活动 upsert 列表字段，删掉平台已不存在的活动；设置字段保留。 */
  async replaceTargetedCampaigns({ shopId, campaigns }) {
    const valid = (campaigns || []).filter(row => row && row.campaignId != null);
    const ids = valid.map(row => row.campaignId);
    if (ids.length) {
      await this.pool.query(
        'DELETE FROM shopee_affiliate_targeted_campaign WHERE shop_id=$1 AND NOT (campaign_id = ANY($2::bigint[]))',
        [shopId, ids],
      );
    } else {
      await this.pool.query('DELETE FROM shopee_affiliate_targeted_campaign WHERE shop_id=$1', [shopId]);
      await this.pool.query('DELETE FROM shopee_affiliate_targeted_campaign_item WHERE shop_id=$1', [shopId]);
      await this.pool.query('DELETE FROM shopee_affiliate_targeted_campaign_affiliate WHERE shop_id=$1', [shopId]);
    }
    let written = 0;
    for (const row of valid) {
      await this.pool.query(
        `INSERT INTO shopee_affiliate_targeted_campaign
           (shop_id, campaign_id, campaign_name, campaign_status, campaign_source,
            period_start_time, period_end_time, last_editor, last_edit_time,
            affiliate_count, item_count, min_rate, max_rate, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,now())
         ON CONFLICT (shop_id, campaign_id) DO UPDATE SET
           campaign_name = EXCLUDED.campaign_name,
           campaign_status = EXCLUDED.campaign_status,
           campaign_source = EXCLUDED.campaign_source,
           period_start_time = EXCLUDED.period_start_time,
           period_end_time = EXCLUDED.period_end_time,
           last_editor = EXCLUDED.last_editor,
           last_edit_time = EXCLUDED.last_edit_time,
           affiliate_count = EXCLUDED.affiliate_count,
           item_count = EXCLUDED.item_count,
           min_rate = EXCLUDED.min_rate,
           max_rate = EXCLUDED.max_rate,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.campaignId, row.campaignName || null, row.campaignStatus || null,
          row.campaignSource || null, epochOrIso(row.periodStartTime), epochOrIso(row.periodEndTime),
          row.lastEditor || null, epochOrIso(row.lastEditTime),
          num(row.affiliateCount), num(row.itemCount), num(row.minRate), num(row.maxRate),
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /** 单个定向活动的设置：预算 / 留言 / 商品费率 / 达人名单。 */
  async saveTargetedCampaignSettings({ shopId, campaignId, settings, items, affiliates }) {
    const row = settings || {};
    await this.pool.query(
      `INSERT INTO shopee_affiliate_targeted_campaign
         (shop_id, campaign_id, campaign_name, campaign_status, period_start_time, period_end_time,
          is_set_budget, budget, budget_cost, seller_message, pending_terminated_time,
          settings_status, settings_error, settings_synced_at, settings_raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'synced',NULL,now(),$12::jsonb,now())
       ON CONFLICT (shop_id, campaign_id) DO UPDATE SET
         campaign_name = COALESCE(EXCLUDED.campaign_name, shopee_affiliate_targeted_campaign.campaign_name),
         campaign_status = COALESCE(EXCLUDED.campaign_status, shopee_affiliate_targeted_campaign.campaign_status),
         period_start_time = COALESCE(EXCLUDED.period_start_time, shopee_affiliate_targeted_campaign.period_start_time),
         period_end_time = COALESCE(EXCLUDED.period_end_time, shopee_affiliate_targeted_campaign.period_end_time),
         is_set_budget = EXCLUDED.is_set_budget,
         budget = EXCLUDED.budget,
         budget_cost = EXCLUDED.budget_cost,
         seller_message = EXCLUDED.seller_message,
         pending_terminated_time = EXCLUDED.pending_terminated_time,
         settings_status = 'synced',
         settings_error = NULL,
         settings_synced_at = now(),
         settings_raw_json = EXCLUDED.settings_raw_json,
         synced_at = now()`,
      [
        shopId, Number(campaignId), row.campaignName || null, row.campaignStatus || null,
        epochOrIso(row.periodStartTime), epochOrIso(row.periodEndTime),
        row.isSetBudget === true ? true : row.isSetBudget === false ? false : null,
        num(row.budget), num(row.budgetCost), row.sellerMessage || null,
        epochOrIso(row.pendingTerminatedTime),
        JSON.stringify(row.raw || {}),
      ],
    );
    await this.pool.query(
      'DELETE FROM shopee_affiliate_targeted_campaign_item WHERE shop_id=$1 AND campaign_id=$2',
      [shopId, Number(campaignId)],
    );
    let itemCount = 0;
    for (const item of items || []) {
      if (!item || item.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_targeted_campaign_item
           (shop_id, campaign_id, item_id, item_name, rate, max_commission_rate_current_day,
            commission_protection_list, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,now())
         ON CONFLICT (shop_id, campaign_id, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           rate = EXCLUDED.rate,
           max_commission_rate_current_day = EXCLUDED.max_commission_rate_current_day,
           commission_protection_list = EXCLUDED.commission_protection_list,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, Number(campaignId), item.itemId, item.itemName || null,
          num(item.rate), num(item.maxCommissionRateCurrentDay),
          JSON.stringify(Array.isArray(item.commissionProtectionList) ? item.commissionProtectionList : []),
          JSON.stringify(item.raw || item),
        ],
      );
      itemCount += 1;
    }
    await this.pool.query(
      'DELETE FROM shopee_affiliate_targeted_campaign_affiliate WHERE shop_id=$1 AND campaign_id=$2',
      [shopId, Number(campaignId)],
    );
    let affiliateCount = 0;
    for (const affiliate of affiliates || []) {
      if (!affiliate || affiliate.affiliateId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_targeted_campaign_affiliate
           (shop_id, campaign_id, affiliate_id, raw_json, synced_at)
         VALUES ($1,$2,$3,$4::jsonb,now())
         ON CONFLICT (shop_id, campaign_id, affiliate_id) DO UPDATE SET
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [shopId, Number(campaignId), affiliate.affiliateId, JSON.stringify(affiliate.raw || affiliate)],
      );
      affiliateCount += 1;
    }
    return { itemCount, affiliateCount };
  }

  async markTargetedCampaignSettings({ shopId, campaignId, status, error = null }) {
    await this.pool.query(
      `UPDATE shopee_affiliate_targeted_campaign
          SET settings_status = $3,
              settings_error = $4
        WHERE shop_id = $1 AND campaign_id = $2`,
      [shopId, Number(campaignId), status, error == null ? null : String(error).slice(0, 500)],
    );
  }

  async listTargetedCampaignsForSettings({ shopId, limit = 100, force = false } = {}) {
    const result = await this.pool.query(
      `SELECT campaign_id
         FROM shopee_affiliate_targeted_campaign
        WHERE shop_id = $1
          AND coalesce(campaign_source, '') <> 'ShopeeManaged'
          AND ($3::boolean OR settings_status <> 'synced')
        ORDER BY settings_status = 'synced', period_start_time DESC NULLS LAST, campaign_id
        LIMIT $2`,
      [shopId, Math.max(1, Number(limit) || 100), force === true],
    );
    return result.rows.map(row => ({ campaignId: Number(row.campaign_id) }));
  }

  /** 店铺开放推广设置（自动新增开关 / 默认佣金率 / 建议佣金率 / 已管理达人数）。 */
  async upsertShopSetting({ shopId, isOpen, commissionRate, minRate, maxRate, managedCount, raw }) {
    await this.pool.query(
      `INSERT INTO shopee_affiliate_shop_setting
         (shop_id, auto_add_is_open, auto_add_commission_rate, suggested_min_rate, suggested_max_rate,
          managed_affiliate_count, raw_json, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,now())
       ON CONFLICT (shop_id) DO UPDATE SET
         auto_add_is_open = COALESCE(EXCLUDED.auto_add_is_open, shopee_affiliate_shop_setting.auto_add_is_open),
         auto_add_commission_rate = COALESCE(EXCLUDED.auto_add_commission_rate, shopee_affiliate_shop_setting.auto_add_commission_rate),
         suggested_min_rate = COALESCE(EXCLUDED.suggested_min_rate, shopee_affiliate_shop_setting.suggested_min_rate),
         suggested_max_rate = COALESCE(EXCLUDED.suggested_max_rate, shopee_affiliate_shop_setting.suggested_max_rate),
         managed_affiliate_count = COALESCE(EXCLUDED.managed_affiliate_count, shopee_affiliate_shop_setting.managed_affiliate_count),
         raw_json = shopee_affiliate_shop_setting.raw_json || EXCLUDED.raw_json,
         synced_at = now()`,
      [
        shopId,
        isOpen === true ? true : isOpen === false ? false : null,
        num(commissionRate), num(minRate), num(maxRate), num(managedCount),
        JSON.stringify(raw || {}),
      ],
    );
  }

  async replaceOpenCampaignNotAddedProducts({ shopId, rows }) {
    await this.pool.query('DELETE FROM shopee_affiliate_open_campaign_not_added_product WHERE shop_id=$1', [shopId]);
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_open_campaign_not_added_product
           (shop_id, item_id, item_name, sales, display_price, display_price_num, stock,
            is_in_blacklist, with_open_campaign, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,now())
         ON CONFLICT (shop_id, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           sales = EXCLUDED.sales,
           display_price = EXCLUDED.display_price,
           display_price_num = EXCLUDED.display_price_num,
           stock = EXCLUDED.stock,
           is_in_blacklist = EXCLUDED.is_in_blacklist,
           with_open_campaign = EXCLUDED.with_open_campaign,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, row.itemName || null, num(row.sales),
          row.displayPrice == null ? null : String(row.displayPrice), num(row.displayPriceNum),
          num(row.stock),
          row.isInBlacklist === true ? true : row.isInBlacklist === false ? false : null,
          row.withOpenCampaign === true ? true : row.withOpenCampaign === false ? false : null,
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  async replaceTargetedCampaignAddableProducts({ shopId, rows }) {
    await this.pool.query('DELETE FROM shopee_affiliate_targeted_campaign_addable_product WHERE shop_id=$1', [shopId]);
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_targeted_campaign_addable_product
           (shop_id, item_id, item_name, sales, display_price, display_price_num, stock,
            is_in_blacklist, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,now())
         ON CONFLICT (shop_id, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           sales = EXCLUDED.sales,
           display_price = EXCLUDED.display_price,
           display_price_num = EXCLUDED.display_price_num,
           stock = EXCLUDED.stock,
           is_in_blacklist = EXCLUDED.is_in_blacklist,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, row.itemName || null, num(row.sales),
          row.displayPrice == null ? null : String(row.displayPrice), num(row.displayPriceNum),
          num(row.stock),
          row.isInBlacklist === true ? true : row.isInBlacklist === false ? false : null,
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  async resetAffiliateProfileFlag({ shopId, flag }) {
    if (!['is_recommended', 'is_managed'].includes(flag)) throw new Error('invalid affiliate profile flag');
    await this.pool.query(`UPDATE shopee_affiliate_profile SET ${flag} = false WHERE shop_id=$1`, [shopId]);
  }

  async upsertAffiliateProfiles({ shopId, rows, flag = null }) {
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.affiliateId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_profile
           (shop_id, affiliate_id, affiliate_name, user_name, portrait_url, popular_social_media,
            social_medias, total_click, order_range_min, order_range_max, gmv_range_min, gmv_range_max,
            is_orange_tick_kol, is_good_fulfillment, promote_category_ids, top_popular_contents,
            top_selling_products, is_recommended, is_managed, is_queried, profile_synced_at, raw_json)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,
                 $17::jsonb,$18,$19,$20,now(),$21::jsonb)
         ON CONFLICT (shop_id, affiliate_id) DO UPDATE SET
           affiliate_name = COALESCE(EXCLUDED.affiliate_name, shopee_affiliate_profile.affiliate_name),
           user_name = COALESCE(EXCLUDED.user_name, shopee_affiliate_profile.user_name),
           portrait_url = COALESCE(EXCLUDED.portrait_url, shopee_affiliate_profile.portrait_url),
           popular_social_media = CASE WHEN EXCLUDED.popular_social_media = '{}'::jsonb
             THEN shopee_affiliate_profile.popular_social_media ELSE EXCLUDED.popular_social_media END,
           social_medias = CASE WHEN jsonb_array_length(EXCLUDED.social_medias) = 0
             THEN shopee_affiliate_profile.social_medias ELSE EXCLUDED.social_medias END,
           total_click = COALESCE(EXCLUDED.total_click, shopee_affiliate_profile.total_click),
           order_range_min = COALESCE(EXCLUDED.order_range_min, shopee_affiliate_profile.order_range_min),
           order_range_max = COALESCE(EXCLUDED.order_range_max, shopee_affiliate_profile.order_range_max),
           gmv_range_min = COALESCE(EXCLUDED.gmv_range_min, shopee_affiliate_profile.gmv_range_min),
           gmv_range_max = COALESCE(EXCLUDED.gmv_range_max, shopee_affiliate_profile.gmv_range_max),
           is_orange_tick_kol = COALESCE(EXCLUDED.is_orange_tick_kol, shopee_affiliate_profile.is_orange_tick_kol),
           is_good_fulfillment = COALESCE(EXCLUDED.is_good_fulfillment, shopee_affiliate_profile.is_good_fulfillment),
           promote_category_ids = CASE WHEN jsonb_array_length(EXCLUDED.promote_category_ids) = 0
             THEN shopee_affiliate_profile.promote_category_ids ELSE EXCLUDED.promote_category_ids END,
           top_popular_contents = CASE WHEN jsonb_array_length(EXCLUDED.top_popular_contents) = 0
             THEN shopee_affiliate_profile.top_popular_contents ELSE EXCLUDED.top_popular_contents END,
           top_selling_products = CASE WHEN jsonb_array_length(EXCLUDED.top_selling_products) = 0
             THEN shopee_affiliate_profile.top_selling_products ELSE EXCLUDED.top_selling_products END,
           is_recommended = shopee_affiliate_profile.is_recommended OR EXCLUDED.is_recommended,
           is_managed = shopee_affiliate_profile.is_managed OR EXCLUDED.is_managed,
           is_queried = shopee_affiliate_profile.is_queried OR EXCLUDED.is_queried,
           profile_synced_at = now(),
           raw_json = EXCLUDED.raw_json`,
        [
          shopId, row.affiliateId, row.affiliateName || null, row.userName || null,
          row.portraitUrl || null,
          JSON.stringify(row.popularSocialMedia || {}),
          JSON.stringify(Array.isArray(row.socialMedias) ? row.socialMedias : []),
          num(row.totalClick), num(row.orderRangeMin), num(row.orderRangeMax),
          num(row.gmvRangeMin), num(row.gmvRangeMax),
          row.isOrangeTickKol === true ? true : row.isOrangeTickKol === false ? false : null,
          row.isGoodFulfillment === true ? true : row.isGoodFulfillment === false ? false : null,
          JSON.stringify(Array.isArray(row.promoteCategoryIds) ? row.promoteCategoryIds : []),
          JSON.stringify(Array.isArray(row.topPopularContents) ? row.topPopularContents : []),
          JSON.stringify(Array.isArray(row.topSellingProducts) ? row.topSellingProducts : []),
          flag === 'is_recommended', flag === 'is_managed', flag === 'is_queried',
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  async replaceOptimizationSuggestions({ shopId, filterKey, rows }) {
    await this.pool.query(
      'DELETE FROM shopee_affiliate_optimization_suggestion WHERE shop_id=$1 AND filter_key=$2',
      [shopId, String(filterKey)],
    );
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_optimization_suggestion
           (shop_id, filter_key, item_id, item_name, rcmd_reason, campaign_id, commission_rate,
            period_start_time, period_end_time, affiliate_count, item_sold, campaign_status,
            l2_category_order_count, suggest_min_rate, suggest_max_rate, prefill_rate,
            prefill_subsidy_rate, display_price, display_price_num, has_subsidy_data, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,now())
         ON CONFLICT (shop_id, filter_key, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           rcmd_reason = EXCLUDED.rcmd_reason,
           campaign_id = EXCLUDED.campaign_id,
           commission_rate = EXCLUDED.commission_rate,
           period_start_time = EXCLUDED.period_start_time,
           period_end_time = EXCLUDED.period_end_time,
           affiliate_count = EXCLUDED.affiliate_count,
           item_sold = EXCLUDED.item_sold,
           campaign_status = EXCLUDED.campaign_status,
           l2_category_order_count = EXCLUDED.l2_category_order_count,
           suggest_min_rate = EXCLUDED.suggest_min_rate,
           suggest_max_rate = EXCLUDED.suggest_max_rate,
           prefill_rate = EXCLUDED.prefill_rate,
           prefill_subsidy_rate = EXCLUDED.prefill_subsidy_rate,
           display_price = EXCLUDED.display_price,
           display_price_num = EXCLUDED.display_price_num,
           has_subsidy_data = EXCLUDED.has_subsidy_data,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, String(filterKey), row.itemId, row.itemName || null,
          JSON.stringify(Array.isArray(row.rcmdReason) ? row.rcmdReason : []),
          num(row.campaignId), num(row.commissionRate),
          epochOrIso(row.periodStartTime), epochOrIso(row.periodEndTime),
          num(row.affiliateCount), num(row.itemSold), row.campaignStatus || null,
          num(row.l2CategoryOrderCount), num(row.suggestMinRate), num(row.suggestMaxRate),
          num(row.prefillRate), num(row.prefillSubsidyRate),
          row.displayPrice == null ? null : String(row.displayPrice), num(row.displayPriceNum),
          row.hasSubsidyData === true ? true : row.hasSubsidyData === false ? false : null,
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  async replaceProductSuggestedRates({ shopId, rows }) {
    await this.pool.query('DELETE FROM shopee_affiliate_product_suggested_rate WHERE shop_id=$1', [shopId]);
    let written = 0;
    for (const row of rows || []) {
      if (!row || row.itemId == null) continue;
      await this.pool.query(
        `INSERT INTO shopee_affiliate_product_suggested_rate
           (shop_id, item_id, item_name, min_rate, max_rate, raw_json, synced_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,now())
         ON CONFLICT (shop_id, item_id) DO UPDATE SET
           item_name = EXCLUDED.item_name,
           min_rate = EXCLUDED.min_rate,
           max_rate = EXCLUDED.max_rate,
           raw_json = EXCLUDED.raw_json,
           synced_at = now()`,
        [
          shopId, row.itemId, row.itemName || null, num(row.minRate), num(row.maxRate),
          JSON.stringify(row.raw || row),
        ],
      );
      written += 1;
    }
    return written;
  }

  /** 定向活动达人里还没补档案的达人 ID（用于 query_affiliate_list 补齐名称 / 头像 / 社媒）。 */
  async listMissingTargetedAffiliateIds({ shopId, limit = 400 } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT a.affiliate_id
         FROM shopee_affiliate_targeted_campaign_affiliate a
         LEFT JOIN shopee_affiliate_profile p
           ON p.shop_id = a.shop_id AND p.affiliate_id = a.affiliate_id
        WHERE a.shop_id = $1 AND p.affiliate_id IS NULL
        ORDER BY a.affiliate_id
        LIMIT $2`,
      [shopId, Math.max(1, Number(limit) || 400)],
    );
    return result.rows.map(row => Number(row.affiliate_id));
  }

  /**
   * 达人明细里出现、但档案表还没有头像的达人 ID。
   *
   * ★ get_affiliate_performance 不返回头像，达人明细表的 avatar_url 恒为空；
   *   真实头像只在 query_affiliate_list（写进 shopee_affiliate_profile.portrait_url）。
   *   这里取近 N 天明细里出现的达人 ID，交给 fetchAmsQueryAffiliates 批量补头像。
   */
  async listPartnerAffiliateIdsMissingAvatar({ shopId, days = 30, limit = 1000 } = {}) {
    const result = await this.pool.query(
      `SELECT DISTINCT d.affiliate_id::bigint AS affiliate_id
         FROM shopee_affiliate_partner_daily d
         LEFT JOIN shopee_affiliate_profile p
           ON p.shop_id = d.shop_id AND p.affiliate_id::text = d.affiliate_id
        WHERE d.shop_id = $1
          AND d.affiliate_id ~ '^[0-9]+$'
          AND d.event_date >= (CURRENT_DATE - $2::int)
          AND NULLIF(p.portrait_url, '') IS NULL
        ORDER BY d.affiliate_id
        LIMIT $3`,
      [shopId, Math.max(1, Number(days) || 30), Math.max(1, Number(limit) || 1000)],
    );
    return result.rows
      .map(row => Number(row.affiliate_id))
      .filter(value => Number.isSafeInteger(value) && value > 0);
  }

  /** 需要批量查建议佣金率的商品 ID：已加入开放推广 + 未加入 + 可加入定向 + 定向活动商品。 */
  async listItemIdsForSuggestedRate({ shopId, limit = 5000 } = {}) {
    const result = await this.pool.query(
      `SELECT item_id FROM shopee_affiliate_open_campaign_product WHERE shop_id = $1
       UNION SELECT item_id FROM shopee_affiliate_open_campaign_not_added_product WHERE shop_id = $1
       UNION SELECT item_id FROM shopee_affiliate_targeted_campaign_addable_product WHERE shop_id = $1
       UNION SELECT item_id FROM shopee_affiliate_targeted_campaign_item WHERE shop_id = $1
       LIMIT $2`,
      [shopId, Math.max(1, Number(limit) || 5000)],
    );
    return result.rows.map(row => Number(row.item_id));
  }

  async listItemNames({ shopId, itemIds = [] }) {
    const ids = [...new Set((itemIds || []).map(Number).filter(value => Number.isSafeInteger(value) && value > 0))];
    if (!ids.length) return new Map();
    const result = await this.pool.query(
      `SELECT item_id, max(item_name) AS item_name FROM (
         SELECT item_id, item_name FROM shopee_affiliate_open_campaign_product WHERE shop_id=$1
         UNION ALL SELECT item_id, item_name FROM shopee_affiliate_open_campaign_not_added_product WHERE shop_id=$1
         UNION ALL SELECT item_id, item_name FROM shopee_affiliate_targeted_campaign_addable_product WHERE shop_id=$1
         UNION ALL SELECT item_id, item_name FROM shopee_affiliate_targeted_campaign_item WHERE shop_id=$1
       ) t WHERE item_id = ANY($2::bigint[]) AND item_name IS NOT NULL
       GROUP BY item_id`,
      [shopId, ids],
    );
    return new Map(result.rows.map(row => [Number(row.item_id), row.item_name]));
  }

  async listTargetedCampaigns({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_targeted_campaign
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, period_start_time DESC NULLS LAST, campaign_id`,
      [shopIds],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      campaignName: row.campaign_name || null,
      campaignStatus: row.campaign_status || null,
      campaignSource: row.campaign_source || null,
      periodStartTime: isoOrNull(row.period_start_time),
      periodEndTime: isoOrNull(row.period_end_time),
      lastEditor: row.last_editor || null,
      lastEditTime: isoOrNull(row.last_edit_time),
      affiliateCount: num(row.affiliate_count),
      itemCount: num(row.item_count),
      minRate: num(row.min_rate),
      maxRate: num(row.max_rate),
      isSetBudget: row.is_set_budget === true ? true : row.is_set_budget === false ? false : null,
      budget: num(row.budget),
      budgetCost: num(row.budget_cost),
      sellerMessage: row.seller_message || null,
      pendingTerminatedTime: isoOrNull(row.pending_terminated_time),
      settingsStatus: row.settings_status || null,
      settingsError: row.settings_error || null,
      settingsSyncedAt: isoOrNull(row.settings_synced_at),
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listTargetedCampaignItems({ shopIds = null, limit = 5000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              i.shop_id, i.campaign_id, c.campaign_name, c.campaign_status,
              i.item_id, i.item_name, i.rate, i.max_commission_rate_current_day,
              i.commission_protection_list, i.synced_at
         FROM shopee_affiliate_targeted_campaign_item i
         LEFT JOIN shopee_affiliate_targeted_campaign c
           ON c.shop_id = i.shop_id AND c.campaign_id = i.campaign_id
        WHERE ($1::bigint[] IS NULL OR i.shop_id = ANY($1::bigint[]))
        ORDER BY i.shop_id, i.campaign_id, i.item_name NULLS LAST, i.item_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 5000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      campaignName: row.campaign_name || null,
      campaignStatus: row.campaign_status || null,
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      rate: num(row.rate),
      maxCommissionRateCurrentDay: num(row.max_commission_rate_current_day),
      commissionProtectionList: Array.isArray(row.commission_protection_list) ? row.commission_protection_list : [],
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listTargetedCampaignAffiliates({ shopIds = null, limit = 2000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count,
              a.shop_id, a.campaign_id, c.campaign_name, c.campaign_status,
              a.affiliate_id, a.synced_at,
              p.affiliate_name, p.user_name, p.portrait_url, p.social_medias,
              p.is_recommended, p.is_managed, p.is_queried
         FROM shopee_affiliate_targeted_campaign_affiliate a
         LEFT JOIN shopee_affiliate_targeted_campaign c
           ON c.shop_id = a.shop_id AND c.campaign_id = a.campaign_id
         LEFT JOIN shopee_affiliate_profile p
           ON p.shop_id = a.shop_id AND p.affiliate_id = a.affiliate_id
        WHERE ($1::bigint[] IS NULL OR a.shop_id = ANY($1::bigint[]))
        ORDER BY a.shop_id, a.campaign_id, a.affiliate_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 2000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      campaignName: row.campaign_name || null,
      campaignStatus: row.campaign_status || null,
      affiliateId: row.affiliate_id == null ? null : Number(row.affiliate_id),
      affiliateName: row.affiliate_name || null,
      userName: row.user_name || null,
      portraitUrl: row.portrait_url || null,
      socialMedias: Array.isArray(row.social_medias) ? row.social_medias : [],
      isRecommended: row.is_recommended === true,
      isManaged: row.is_managed === true,
      isQueried: row.is_queried === true,
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listShopSettings({ shopIds = null } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_shop_setting
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id`,
      [shopIds],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      autoAddIsOpen: row.auto_add_is_open === true ? true : row.auto_add_is_open === false ? false : null,
      autoAddCommissionRate: num(row.auto_add_commission_rate),
      suggestedMinRate: num(row.suggested_min_rate),
      suggestedMaxRate: num(row.suggested_max_rate),
      managedAffiliateCount: num(row.managed_affiliate_count),
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listOpenCampaignNotAddedProducts({ shopIds = null, limit = 1000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_open_campaign_not_added_product
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, sales DESC NULLS LAST, item_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 1000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      sales: num(row.sales),
      displayPrice: row.display_price == null ? null : String(row.display_price),
      displayPriceNum: num(row.display_price_num),
      stock: num(row.stock),
      isInBlacklist: row.is_in_blacklist === true ? true : row.is_in_blacklist === false ? false : null,
      withOpenCampaign: row.with_open_campaign === true ? true : row.with_open_campaign === false ? false : null,
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listTargetedCampaignAddableProducts({ shopIds = null, limit = 5000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_targeted_campaign_addable_product
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, sales DESC NULLS LAST, item_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 5000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      sales: num(row.sales),
      displayPrice: row.display_price == null ? null : String(row.display_price),
      displayPriceNum: num(row.display_price_num),
      stock: num(row.stock),
      isInBlacklist: row.is_in_blacklist === true ? true : row.is_in_blacklist === false ? false : null,
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listAffiliateProfiles({ shopIds = null, limit = 2000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_profile
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY is_recommended DESC, is_managed DESC, gmv_range_max DESC NULLS LAST,
                 total_click DESC NULLS LAST, shop_id, affiliate_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 2000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      affiliateId: row.affiliate_id == null ? null : Number(row.affiliate_id),
      affiliateName: row.affiliate_name || null,
      userName: row.user_name || null,
      portraitUrl: row.portrait_url || null,
      popularSocialMedia: row.popular_social_media && typeof row.popular_social_media === 'object'
        ? row.popular_social_media : {},
      socialMedias: Array.isArray(row.social_medias) ? row.social_medias : [],
      totalClick: num(row.total_click),
      orderRangeMin: num(row.order_range_min),
      orderRangeMax: num(row.order_range_max),
      gmvRangeMin: num(row.gmv_range_min),
      gmvRangeMax: num(row.gmv_range_max),
      isOrangeTickKol: row.is_orange_tick_kol === true ? true : row.is_orange_tick_kol === false ? false : null,
      isGoodFulfillment: row.is_good_fulfillment === true ? true : row.is_good_fulfillment === false ? false : null,
      promoteCategoryIds: Array.isArray(row.promote_category_ids) ? row.promote_category_ids : [],
      topPopularContents: Array.isArray(row.top_popular_contents) ? row.top_popular_contents : [],
      topSellingProducts: Array.isArray(row.top_selling_products) ? row.top_selling_products : [],
      isRecommended: row.is_recommended === true,
      isManaged: row.is_managed === true,
      isQueried: row.is_queried === true,
      profileSyncedAt: isoOrNull(row.profile_synced_at),
    })), result.rows);
  }

  async listOptimizationSuggestions({ shopIds = null, limit = 2000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_optimization_suggestion
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, filter_key, item_sold DESC NULLS LAST, item_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 2000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      filterKey: row.filter_key || null,
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      rcmdReason: Array.isArray(row.rcmd_reason) ? row.rcmd_reason : [],
      campaignId: row.campaign_id == null ? null : Number(row.campaign_id),
      commissionRate: num(row.commission_rate),
      periodStartTime: isoOrNull(row.period_start_time),
      periodEndTime: isoOrNull(row.period_end_time),
      affiliateCount: num(row.affiliate_count),
      itemSold: num(row.item_sold),
      campaignStatus: row.campaign_status || null,
      l2CategoryOrderCount: num(row.l2_category_order_count),
      suggestMinRate: num(row.suggest_min_rate),
      suggestMaxRate: num(row.suggest_max_rate),
      prefillRate: num(row.prefill_rate),
      prefillSubsidyRate: num(row.prefill_subsidy_rate),
      displayPrice: row.display_price == null ? null : String(row.display_price),
      displayPriceNum: num(row.display_price_num),
      hasSubsidyData: row.has_subsidy_data === true ? true : row.has_subsidy_data === false ? false : null,
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }

  async listProductSuggestedRates({ shopIds = null, limit = 5000 } = {}) {
    const result = await this.pool.query(
      `SELECT COUNT(*) OVER() AS total_count, *
         FROM shopee_affiliate_product_suggested_rate
        WHERE ($1::bigint[] IS NULL OR shop_id = ANY($1::bigint[]))
        ORDER BY shop_id, item_id
        LIMIT $2`,
      [shopIds, Math.max(1, Number(limit) || 5000)],
    );
    return withTotal(result.rows.map(row => ({
      shopId: Number(row.shop_id),
      itemId: row.item_id == null ? null : Number(row.item_id),
      itemName: row.item_name || null,
      minRate: num(row.min_rate),
      maxRate: num(row.max_rate),
      syncedAt: isoOrNull(row.synced_at),
    })), result.rows);
  }
}

module.exports = { ShopeeAffiliateCampaignRepository };
