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
}

module.exports = { ShopeeAffiliateCampaignRepository };
