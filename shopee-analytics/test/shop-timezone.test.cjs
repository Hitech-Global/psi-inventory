'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  COUNTRY_TIMEZONES,
  describeShopTimezone,
  resolveShopTimezone,
  timezoneSourceOf,
  effectiveShopTimezone,
} = require('../src/shop-timezone');

test('a shop keeps the timezone it has', () => {
  assert.equal(resolveShopTimezone({ timezone: 'Asia/Jakarta', countryCode: 'MY' }), 'Asia/Jakarta');
  assert.equal(resolveShopTimezone({ timezone: 'GMT+7', countryCode: 'ID' }), 'GMT+7');
});

test('a shop without one gets the timezone its country fixes', () => {
  assert.equal(resolveShopTimezone({ countryCode: 'ID' }), 'Asia/Jakarta');
  assert.equal(resolveShopTimezone({ countryCode: 'MY' }), 'Asia/Kuala_Lumpur');
  assert.equal(resolveShopTimezone({ country_code: 'TH' }), 'Asia/Bangkok');
});

test('a shop whose country does not fix one has no timezone', () => {
  assert.equal(resolveShopTimezone({ countryCode: 'ZZ' }), null);
  assert.equal(resolveShopTimezone({}), null);
  assert.equal(resolveShopTimezone(null), null);
});

test('every market Shopee serves has a timezone', () => {
  for (const code of ['ID', 'MY', 'TH', 'VN', 'PH', 'SG', 'TW', 'BR']) {
    assert.ok(COUNTRY_TIMEZONES[code], `${code} must have a timezone`);
  }
});

test('an inferred timezone says where it came from and is not a stored value', () => {
  const described = describeShopTimezone({
    timezone: null, countryCode: 'ID', marketplaceRegion: 'GMT+7',
  });
  assert.equal(described.timezone, 'Asia/Jakarta');
  assert.equal(described.source, 'country_code');
  assert.equal(described.countryCode, 'ID');
  assert.equal(described.marketplaceRegion, 'GMT+7');
  assert.equal(effectiveShopTimezone(described), 'Asia/Jakarta');
});

test('a filled-in profile stays distinguishable from an inferred one', () => {
  const described = describeShopTimezone({ timezone: 'Asia/Kuala_Lumpur', country_code: 'MY' });
  assert.equal(described.source, 'profile');
  assert.equal(described.timezone, 'Asia/Kuala_Lumpur');
});

test('marketplace_region alone never invents a timezone (GMT+7 fits three markets)', () => {
  const described = describeShopTimezone({ marketplaceRegion: 'GMT+7' });
  assert.equal(described.timezone, null);
  assert.equal(described.source, 'unresolved');
  assert.equal(effectiveShopTimezone(described), 'UTC');
});

test('UTC is only the last resort, and its source stays visible', () => {
  assert.equal(effectiveShopTimezone({}), 'UTC');
  assert.equal(describeShopTimezone({ countryCode: 'ZZ' }).source, 'unresolved');
  assert.equal(describeShopTimezone(null).source, 'unresolved');
});

test('a declared source survives being passed around as a plain object', () => {
  assert.equal(timezoneSourceOf({ timezone: 'Asia/Jakarta', timezoneSource: 'country_code' }), 'country_code');
  assert.equal(timezoneSourceOf({ timezone: 'Asia/Jakarta' }), 'profile');
  assert.equal(timezoneSourceOf({ countryCode: 'ID' }), 'country_code');
  assert.equal(timezoneSourceOf({}), 'unresolved');
});
