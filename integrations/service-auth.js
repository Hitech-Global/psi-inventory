'use strict';
const {createHash, timingSafeEqual} = require('node:crypto');
const {IntegrationError} = require('./catalog-service');

// Independent read-only service authentication. Lookup must use a trusted
// server-side credential store and return fresh records (no browser identity).
const TOKEN = /^psi_v1\.([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})$/;
const DIGEST = /^[a-f0-9]{64}$/;
const {normalizeGrant} = require('./grants');
const hashToken = token => createHash('sha256').update(token, 'utf8').digest('hex');
const unauthorized = () => new IntegrationError('UNAUTHENTICATED', 401);
function createServiceAuthenticator({lookup, now = Date.now} = {}) {
  if (typeof lookup !== 'function' || typeof now !== 'function') throw new TypeError('credential lookup and clock required');
  return async function authenticate(header) {
    if (typeof header !== 'string' || header.length > 160 || !header.startsWith('Bearer ')) throw unauthorized();
    const token = header.slice(7);
    const match = TOKEN.exec(token);
    if (!match) throw unauthorized();
    const record = await lookup(match[1]);
    const digest = typeof record?.token_hash === 'string' && DIGEST.test(record.token_hash) ? record.token_hash : null;
    // Always compare fixed-size values, including for a nonexistent key.
    const matches = timingSafeEqual(Buffer.from(hashToken(token), 'hex'), Buffer.from(digest || '0'.repeat(64), 'hex'));
    const time = now();
    if (!digest || !matches || record.credential_id !== match[1] || record.active !== true ||
        record.revoked_at !== null || !Number.isFinite(time) || !Number.isSafeInteger(record.expires_at_ms) ||
        record.expires_at_ms <= time || typeof record.client_id !== 'string' ||
        !record.client_id.trim() || record.client_id.length > 100) throw unauthorized();
    const grant=normalizeGrant(record.scopes,record.brands,record.locations===undefined?[]:record.locations,record.countries===undefined?[]:record.countries);
    if(!grant) throw new IntegrationError('FORBIDDEN',403);
    return Object.freeze({
      client_id: record.client_id,
      credential_id: record.credential_id,
      scopes: Object.freeze(grant.scopes),
      brands: Object.freeze(grant.brands),
      ...(grant.countries.length?{countries:Object.freeze(grant.countries)}:{}),
      ...(grant.locations.length?{locations:Object.freeze(grant.locations.map(Object.freeze))}:{})
    });
  };
}
module.exports = {createServiceAuthenticator, hashToken};
