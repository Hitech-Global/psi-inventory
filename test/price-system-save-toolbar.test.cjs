'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../assets/price-system.js'), 'utf8');
const renderLine = source.split('\n').find(line => line.includes('const acts='));
assert.ok(renderLine, 'price system toolbar exists');
assert.equal((source.match(/id="ps-save-btn"/g) || []).length, 1);
assert.ok(renderLine.indexOf('id="ps-save-btn"') < renderLine.indexOf('id="ps-actions-menu"'), 'save must be directly accessible outside the overflow menu');
assert.ok(renderLine.includes('onclick="psSaveChanges()" disabled'), 'existing save handler is reused');
const update = source.match(/^function updateSave\(\)\{.*\}$/m);
assert.ok(update);
const state = {saveSaving: false};
let count = 0;
const button = {disabled: false, textContent: '', attrs: {}, setAttribute(key, value) {this.attrs[key] = value;}};
const updateSave = new Function('document', 'state', 'psDirtyCount', 'tr', update[0] + ';return updateSave;')(
  {getElementById: () => button}, state, () => count, key => ({save:'Save changes',saving:'Saving…'}[key])
);
for (const [saving, dirty, disabled, label] of [
  [false,0,true,'Save changes'], [false,2,false,'Save changes (2)'],
  [true,2,true,'Saving…'], [true,3,true,'Saving…'],
  [false,1,false,'Save changes (1)'], [false,0,true,'Save changes']
]) {
  state.saveSaving = saving;
  count = dirty;
  updateSave();
  assert.equal(button.disabled, disabled);
  assert.equal(button.textContent, label);
  assert.equal(button.attrs['aria-busy'], String(saving));
}
console.log('price system save toolbar: placement and 6 state transitions passed');
