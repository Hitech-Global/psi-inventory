'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TikTokQueryRepository } = require('../src/tiktok-query-repository');
const { attachTikTokOrderDetailCny } = require('../src/exchange-rate-service');

const raw = {
  create_time: '1767000000', update_time: '1767000100', paid_time: '1767000200',
  payment_method_name: 'Credit Card', is_cod: false, user_id: 'buyer-1',
  buyer_email: 'buyer@example.com', buyer_message: 'Leave at door',
  recipient_address: {
    name: 'Test Buyer', phone_number: '60123456789', address_line1: 'No. 1, Test Road',
    postal_code: '50000', region_code: 'MY', district_info: [{ address_level: 'L0', iso_code: 'MY', address_name: 'Malaysia' }],
  },
  payment: { currency: 'MYR', total_amount: '100', sub_total: '90', shipping_fee: '10', platform_discount: '5', seller_discount: '20' },
  shipping_provider: 'J&T', tracking_number: 'JT123', shipping_due_time: '1767000300',
  packages: [{ id: 'PKG-1' }],
};

function createPool() {
  return {
    async query(sql) {
      if (sql.includes('raw_json AS "rawJson"') && sql.includes('FROM tiktok_orders')) {
        return { rows: [{ orderId: 'O-1', shopId: 'S-1', orderStatus: 'AWAITING_SHIPPING',
          attributionBasis: 'order_level', channel: 'SHOP', currency: 'MYR', orderDate: '2026-12-29',
          units: '1', gmvOrderTotal: '100', gmvSubtotal: '90', gmvSettled: null, shippingFee: '10',
          cancellations: '0', rawJson: raw, syncedAt: '2026-12-29', shopCountryCode: 'MY' }] };
      }
      if (sql.includes('FROM tiktok_order_items')) {
        return { rows: [{ productId: 'P-1', skuId: 'SKU-1', productName: 'Keyboard', skuName: 'Black',
          rawJson: { seller_sku: 'SELLER-1', sku_image: 'https://example.com/a.jpg', sale_price: '100', platform_discount: '5' },
          quantity: '1', unitPrice: '100', discountAmount: '5' }] };
      }
      if (sql.includes("dataset = 'returnSearch'")) {
        return { rows: [{ raw_json: { return_id: 'R-1', order_id: 'O-1', return_reason_text: 'Changed mind',
          refund_amount: { currency: 'MYR', refund_total: '20' } } }] };
      }
      if (sql.includes("dataset = 'statementTransactions'")) {
        return { rows: [{ raw_json: { order_id: 'O-1', currency: 'MYR', revenue_amount: '100',
          fee_and_tax_amount: '-10', settlement_amount: '90', sku_transactions: [] } }] };
      }
      if (sql.includes("dataset = 'orderTracking'")) {
        return { rows: [{ raw_json: { order_id: 'O-1', tracking: [
          { description: 'Delivered', action_code: 50101, update_time_millis: 1767000000000 },
        ] } }] };
      }
      if (sql.includes("dataset = 'affiliateOrders'")) {
        return { rows: [{ raw_json: { id: 'O-1', order_id: 'O-1', product_id: 'P-1',
          settlement_status: 'SETTLED', commission_rate: '1550',
          estimated_paid_commission: { amount: '15.5', currency: 'MYR' } } }] };
      }
      if (sql.includes("dataset = 'productDetail'")) {
        return { rows: [{ raw_json: { id: 'P-1', title: 'Keyboard', brand: 'Brand', package_weight: { value: 1, unit: 'kg' } } }] };
      }
      return { rows: [] };
    },
  };
}

test('订单详情返回买家、支付、物流、商品费用、退货与结算', async () => {
  const repo = new TikTokQueryRepository({ pool: createPool() });
  const row = await repo.getOrderDetail({ regionGroup: 'ROW', orderId: 'O-1' });
  assert.equal(row.recipient.name, 'Test Buyer');
  assert.equal(row.recipient.phone, '60123456789');
  assert.equal(row.paidTime, new Date(1767000200 * 1000).toISOString());
  assert.equal(row.paymentMethodName, 'Credit Card');
  assert.equal(row.logistics.trackingNumber, 'JT123');
  assert.equal(row.items[0].sellerSku, 'SELLER-1');
  assert.equal(row.items[0].platformDiscount, 5);
  assert.equal(row.returns[0].return_id, 'R-1');
  assert.equal(row.settlement.settlement_amount, '90');
  assert.equal(row.tracking[0].description, 'Delivered');
  assert.equal(row.tracking[0].occurredAt, new Date(1767000000000).toISOString());
  assert.equal(row.affiliateOrders[0].commissionRate, 15.5);
  assert.equal(row.affiliateOrders[0].estimatedPaidCommission.amount, 15.5);
  assert.equal(row.productDetails[0].brand, 'Brand');
});

test('订单详情人民币换算覆盖主订单、商品、退款与结算', async () => {
  const repo = new TikTokQueryRepository({ pool: createPool() });
  const row = await repo.getOrderDetail({ regionGroup: 'ROW', orderId: 'O-1' });
  const result = attachTikTokOrderDetailCny(row, { MYR: 0.5 });
  assert.equal(result.gmvOrderTotalCny, 200);
  assert.equal(result.items[0].platformDiscountCny, 10);
  assert.equal(result.payment.fees.find(x => x.key === 'platform_discount').valueCny, 10);
  assert.equal(result.returns[0].refundTotalCny, 40);
  assert.equal(result.settlement.settlement_amountCny, 180);
  assert.equal(result.affiliateOrders[0].estimatedPaidCommission.amountCny, 31);
});

test('订单不存在时返回 null', async () => {
  const repo = new TikTokQueryRepository({ pool: { query: async () => ({ rows: [] }) } });
  assert.equal(await repo.getOrderDetail({ regionGroup: 'ROW', orderId: 'missing' }), null);
});
