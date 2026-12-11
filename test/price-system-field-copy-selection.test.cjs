'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','assets','price-system.js'),'utf8');
test('copy selection identifies fields already configured in the target scheme, including scheme-level SRP',()=>{
 const start=source.indexOf('const PS_FORMULA_RULES_CACHE_LIMIT=128;');
 const end=source.indexOf('function psFieldCopySelectableCount',start);
 assert.ok(start>=0&&end>start);
 const context={state:{fields:[{field_key:'commission'}],scheme:{srp_formula:'SRP - LC'},fieldCopyFields:[]}};
 vm.runInNewContext(source.slice(start,end),context);
 assert.equal(context.psFieldCopyExistsInTarget({field_key:'commission'}),true);
 assert.equal(context.psFieldCopyExistsInTarget({field_key:'platform_fee'}),false);
 assert.equal(context.psFieldCopyExistsInTarget({field_key:'srp',is_builtin_srp:true}),true);
 context.state.scheme.srp_formula='';
 assert.equal(context.psFieldCopyExistsInTarget({field_key:'srp',is_builtin_srp:true}),false);
});
test('copy dialog preselects only new fields and disables existing target fields',()=>{
 assert.ok(source.includes('state.fieldCopyFields.filter(field=>!psFieldCopyExistsInTarget(field)).map(field=>String(field.field_key||\'\'))'));
 assert.ok(source.includes('(state.fieldCopyBusy||exists)?\'disabled\':\'\''));
 assert.ok(source.includes('class="ps-field-copy-row\'+(exists?\' is-existing\':\'\')+\'"'));
});
test('select all toggles only copyable fields and disables itself when every field already exists',()=>{
 assert.ok(source.includes('const all=state.fieldCopyFields.filter(field=>!psFieldCopyExistsInTarget(field))'));
 assert.ok(source.includes('function psFieldCopySelectableCount()'));
 assert.ok(source.includes('allButton.disabled=!selectableCount||state.fieldCopyLoading||state.fieldCopyBusy'));
 assert.ok(source.includes('selected.size===selectableCount?tr(\'copyFieldsDeselectAll\')'));
});

[executed on device: 192.168.1.44 (f352262c-52f5-430e-ad4c-451d6bb5fe3a)]