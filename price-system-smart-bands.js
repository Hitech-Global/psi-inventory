(function(root){
'use strict';

// Read-only, deterministic SRP price-band recommendations.
// Does not alter price rows, formulas, costs, or persisted scheme settings.
function recommendPriceBands(rows, options = {}) {
  const maxBands = Math.max(2, Math.min(6, Math.floor(options.maxBands || 4)));
  const prices = (Array.isArray(rows) ? rows : [])
    .map(row => Number(typeof row === 'number' ? row : row && row.srp))
    .filter(value => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const unique = [...new Set(prices)];
  if (unique.length < 4) return { boundaries: [], count: prices.length, reason: 'insufficient-price-diversity' };
  const bands = Math.min(maxBands, Math.max(2, Math.floor(Math.sqrt(unique.length))));
  const candidates = [];
  for (let i = 1; i < bands; i++) {
    const index = Math.min(prices.length - 1, Math.floor(prices.length * i / bands));
    const left = prices[index - 1];
    const right = prices[index];
    if (!(right > left)) continue;
    const midpoint = (left + right) / 2;
    const magnitude = Math.pow(10, Math.max(0, Math.floor(Math.log10(midpoint)) - 1));
    const rounded = Math.round(midpoint / magnitude) * magnitude;
    const boundary = rounded > left && rounded <= right ? rounded : right;
    if (boundary > 0 && !candidates.includes(boundary)) candidates.push(boundary);
  }
  return { boundaries: candidates.sort((a, b) => a - b), count: prices.length, reason: 'srp-distribution' };
}
function classifyPriceBand(srp, boundaries) {
  const price = Number(srp);
  if (!Number.isFinite(price) || price <= 0) return -1; // Unpriced: never hide SKU
  const limits = Array.isArray(boundaries) ? boundaries : [];
  for (let i = 0; i < limits.length; i++) if (price < limits[i]) return i;
  return limits.length;
}
function validatePriceBands(boundaries) {
  return Array.isArray(boundaries) && boundaries.length <= 5 &&
    boundaries.every((value, index) => Number.isFinite(value) && value > 0 &&
      (index === 0 || value > boundaries[index - 1]));
}
// Group within a stable country/brand/category scope. The caller supplies the
// complete SKU dataset, not the currently filtered/visible table rows.
function recommendCategoryPriceBands(rows, category, options = {}) {
  const scope = String(category || '').trim();
  const matching = (Array.isArray(rows) ? rows : []).filter(row =>
    String(row && row.category || '').trim() === scope);
  return recommendPriceBands(matching, options);
}
// A price edit never reorders DOM rows. Consumers can apply this result only
// after an explicit user action, keeping existing editor focus and dirty state.
function buildPriceBandGroups(rows, boundaries) {
  if (!validatePriceBands(boundaries)) throw new TypeError('Invalid price-band boundaries');
  const groups = Array.from({ length: boundaries.length + 1 }, () => []);
  const unpriced = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const index = classifyPriceBand(row && row.srp, boundaries);
    (index < 0 ? unpriced : groups[index]).push(row);
  }
  return { groups, unpriced };
}
const api = { recommendPriceBands, recommendCategoryPriceBands, classifyPriceBand, validatePriceBands, buildPriceBandGroups };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (root) root.PSPriceBands = api;
})(typeof window !== 'undefined' ? window : null);
