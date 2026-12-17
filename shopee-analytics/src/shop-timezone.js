'use strict';

/**
 * The timezone a shop's days are counted in.
 *
 * Every daily figure in this system belongs to a day in the shop's own
 * time, not in the server's. A shop whose timezone is not on file cannot
 * be given a day at all, and that used to stop the whole batch rather
 * than just that shop — one shop without a timezone meant no shop's
 * figures were fetched.
 *
 * The country a shop trades in determines its timezone in every market
 * Shopee serves, so the country is enough to carry on. A shop that has a
 * timezone of its own keeps it.
 *
 * ★ An inferred timezone is NOT a stored value. Nothing here writes back
 *   to shopee_shop_profiles, and an inferred value must never be shown as
 *   if the profile had been filled in. `describeShopTimezone` says which
 *   of the two it is, so the UI can label it honestly.
 *
 * ★ `marketplace_region` (e.g. "GMT+7") is deliberately NOT used to infer
 *   a timezone: GMT+7 covers ID (Asia/Jakarta), TH (Asia/Bangkok) and VN
 *   (Asia/Ho_Chi_Minh), which are different IANA zones. Guessing one of
 *   them from an offset would be inventing data. It is carried along only
 *   as supporting context for the reader.
 */

const COUNTRY_TIMEZONES = Object.freeze({
  BR: 'America/Sao_Paulo',
  ID: 'Asia/Jakarta',
  MX: 'America/Mexico_City',
  MY: 'Asia/Kuala_Lumpur',
  PH: 'Asia/Manila',
  SG: 'Asia/Singapore',
  TH: 'Asia/Bangkok',
  TW: 'Asia/Taipei',
  VN: 'Asia/Ho_Chi_Minh',
});

function countryCodeOf(shop) {
  return String(shop?.countryCode ?? shop?.country_code ?? '').trim().toUpperCase() || null;
}

/**
 * Resolve the timezone *and where it came from*.
 *
 * source is one of:
 *   'profile'      — really stored in shopee_shop_profiles.timezone
 *   'country_code' — inferred from the market's country code, not stored
 *   'unresolved'   — neither is available; the caller must flag the gap
 *                    instead of quietly pretending the shop runs on UTC
 */
function describeShopTimezone(shop) {
  if (!shop) {
    return { timezone: null, source: 'unresolved', countryCode: null, marketplaceRegion: null };
  }
  const countryCode = countryCodeOf(shop);
  const marketplaceRegion = String(shop.marketplaceRegion ?? shop.marketplace_region ?? '').trim() || null;
  const explicit = String(shop.timezone || '').trim();
  if (explicit) {
    return { timezone: explicit, source: 'profile', countryCode, marketplaceRegion };
  }
  const inferred = COUNTRY_TIMEZONES[countryCode] || null;
  if (inferred) {
    return { timezone: inferred, source: 'country_code', countryCode, marketplaceRegion };
  }
  return { timezone: null, source: 'unresolved', countryCode, marketplaceRegion };
}

/**
 * The timezone to count a shop's days in, or null when it cannot be known.
 * Kept for callers that must refuse to proceed with an unknown timezone.
 */
function resolveShopTimezone(shop) {
  return describeShopTimezone(shop).timezone;
}

/**
 * Source as declared by a repository that already resolved the row, or
 * worked out from the raw row. Repositories attach `timezoneSource` once
 * so it survives being passed around as a plain object.
 */
function timezoneSourceOf(shop) {
  const declared = String(shop?.timezoneSource ?? '').trim();
  if (declared === 'profile' || declared === 'country_code' || declared === 'unresolved') return declared;
  return describeShopTimezone(shop).source;
}

/**
 * A usable string for SQL / date maths where a null timezone is not an
 * option. This is a LAST RESORT: the UTC fallback must be surfaced as a
 * gap (SHOP_TIMEZONE_UNKNOWN), never presented as the shop's real zone.
 */
function effectiveShopTimezone(shop) {
  return describeShopTimezone(shop).timezone || 'UTC';
}

module.exports = {
  COUNTRY_TIMEZONES,
  countryCodeOf,
  describeShopTimezone,
  resolveShopTimezone,
  timezoneSourceOf,
  effectiveShopTimezone,
};
