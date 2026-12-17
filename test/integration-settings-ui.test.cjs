'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const {mount,buildPayload,filterRows,labels}=require('../assets/integration-settings');
const reference={brands:['Redragon','Netac'],locations:[{country:'Indonesia',warehouse:'Bekasi'},{country:'Thailand',warehouse:'Bangkok'}],countries:['Indonesia','Thailand']};
const sample={credential_id:'id1',client_id:'aftersales',active:true,expires_at_ms:2000,brands:['Redragon'],scopes:['sku:read'],locations:[],countries:[]};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t,adapter,language='en',clipboard){
 const dom=new JSDOM('<main id="host"></main>',{url:'https://psi.example.test'});
 const {window:w}=dom,d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};w.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')};
 const host=d.getElementById('host'),ui=mount(host,{adapter,reference,language,clipboard,now:()=>1000});
 t.after(()=>{ui.destroy();w.close()});
 const q=s=>host.querySelector(s),button=(text,where=host)=>Array.from(where.querySelectorAll('button')).find(b=>b.textContent===text);
 const click=(text,where=host)=>{const b=button(text,where);assert.ok(b,text);b.click();return b};
 const change=(node,value)=>{if(node.type==='checkbox')node.checked=value;else node.value=value;node.dispatchEvent(new w.Event(node.type==='text'||node.type==='search'?'input':'change',{bubbles:true}))};
 const fieldset=name=>Array.from(host.querySelectorAll('fieldset')).find(f=>f.querySelector('legend').textContent===name);
 return {ui,w,host,q,button,click,change,fieldset};
}
test('all translations present and permission payload strips irrelevant location access',()=>{
 assert.ok(Object.values(labels).every(a=>a.length===3&&a.every(s=>typeof s==='string'&&s)));
 const d={client_id:'aftersales',scopes:new Set(['sku:read']),brands:new Set(['Redragon']),locations:new Set(reference.locations),countries:new Set(reference.countries),days:30};
 assert.deepEqual(buildPayload(d).locations,[]);assert.deepEqual(buildPayload(d).countries,[]);
 d.scopes=new Set(['wac:read']);d.locations.clear();assert.equal(buildPayload(d),null);
 d.scopes=new Set(['sales:read']);d.countries.clear();assert.equal(buildPayload(d),null);
 assert.equal(filterRows([sample],'REDRAGON','active',1000).length,1);
 assert.equal(filterRows([sample],'','expired',2000).length,1);
});
test('refresh ignores stale replies, retains prior data on error, search is local',async t=>{
 const pending=[];
 const a=setup(t,{list:({signal})=>new Promise((resolve,reject)=>pending.push({resolve,reject,signal})),issue:async()=>{},revoke:async()=>{}});
 a.ui.refresh();assert.equal(pending[0].signal.aborted,true);pending[1].resolve([sample]);await tick();
 pending[0].resolve([{...sample,client_id:'old'}]);await tick();assert.match(a.host.textContent,/aftersales/);assert.doesNotMatch(a.host.textContent,/\bold\b/);
 a.change(a.q('input[type=search]'),'missing');assert.match(a.host.textContent,/No matching credentials/);assert.equal(pending.length,2);
 a.change(a.q('input[type=search]'),'');a.ui.refresh();pending[2].reject(Error('network'));await tick();
 assert.match(a.host.textContent,/aftersales/);assert.match(a.host.textContent,/Existing data is retained/);
});
test('creation defaults to no scopes, conditional access, blocks duplicates, clears one-time secret',async t=>{
 let resolveIssue,issued=0,copied;
 const a=setup(t,{list:async()=>[sample],issue:()=>{issued++;return new Promise(r=>{resolveIssue=r})},revoke:async()=>{}},'en',async v=>{copied=v});
 await tick();a.click('Create credential');const dialog=a.q('dialog');
 assert.ok(dialog.open);assert.equal(a.w.document.activeElement.id,'psi-int-client');
 assert.ok(a.button('Create',dialog).disabled);
 assert.ok(a.fieldset('Country & warehouse').hidden);assert.ok(a.fieldset('Sales country access').hidden);
 a.change(a.q('#psi-int-client'),'new-system');a.change(a.fieldset('Data permissions').querySelectorAll('input')[2],true);
 a.change(a.fieldset('Brands').querySelector('input[type=checkbox]'),true);
 assert.ok(!a.fieldset('Country & warehouse').hidden);assert.ok(a.button('Create',dialog).disabled);
 a.change(a.fieldset('Country & warehouse').querySelector('input'),true);assert.ok(!a.button('Create',dialog).disabled);
 const save=a.click('Create',dialog);save.click();assert.equal(issued,1);
 dialog.dispatchEvent(new a.w.Event('cancel',{cancelable:true}));assert.ok(dialog.open);
 resolveIssue({token:'test-secret-not-real',credential_id:'id2'});await tick();assert.equal(a.q('textarea').value,'test-secret-not-real');
 assert.equal(a.button('Done',dialog).disabled,true);assert.equal(dialog.getAttribute('aria-busy'),'false');
 a.click('Copy secret',dialog);await tick();assert.equal(copied,'test-secret-not-real');assert.match(dialog.textContent,/Copied/);
 dialog.dispatchEvent(new a.w.Event('cancel',{cancelable:true}));assert.ok(dialog.open);
 a.change(dialog.querySelector('input[type=checkbox]'),true);a.click('Done',dialog);assert.equal(dialog.open,false);
 assert.equal(a.q('textarea'),null);assert.doesNotMatch(a.host.textContent,/test-secret-not-real/);
});
test('unconfirmed create blocks repetition until refresh and preserves non-secret draft',async t=>{
 const a=setup(t,{list:async()=>[sample],issue:async()=>{throw Error('network')},revoke:async()=>{}});
 await tick();a.click('Create credential');a.change(a.q('#psi-int-client'),'draft-1');a.change(a.fieldset('Data permissions').querySelector('input'),true);a.change(a.fieldset('Brands').querySelector('input[type=checkbox]'),true);
 a.click('Create',a.q('dialog'));await tick();assert.ok(a.button('Create credential').disabled);assert.match(a.host.textContent,/Outcome unconfirmed/);
 a.click('Refresh');await tick();a.click('Create credential');assert.equal(a.q('#psi-int-client').value,'draft-1');assert.ok(a.fieldset('Data permissions').querySelector('input').checked);
});
test('revoke confirmation focuses cancel; no mutation until confirmation; language labels',async t=>{
 let revoked=0;
 const a=setup(t,{list:async()=>[sample],issue:async()=>{},revoke:async()=>{revoked++}},'id');
 await tick();assert.match(a.host.textContent,/Integrasi/);a.click('Cabut');assert.equal(a.w.document.activeElement.textContent,'Batal');assert.equal(revoked,0);
 a.click('Batal',a.q('dialog'));assert.equal(revoked,0);a.click('Cabut');a.click('Cabut',a.q('dialog'));await tick();assert.equal(revoked,1);
});

test('reference failure is independent of list and can be retried without losing visible data',async t=>{
 const dom=new JSDOM('<main id="host"></main>',{url:'https://psi.example.test'});
 const host=dom.window.document.getElementById('host');let calls=0;
 const ui=mount(host,{language:'en',adapter:{list:async()=>[sample],reference:async()=>{calls++;if(calls===1)throw Error('offline');return reference},issue:async()=>{},revoke:async()=>{}},now:()=>1000});
 t.after(()=>{ui.destroy();dom.window.close()});
 await tick();
 const create=Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Create credential');
 assert.ok(create.disabled);assert.match(host.textContent,/aftersales/);assert.match(host.textContent,/Access options could not load/);
 Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Retry').click();await tick();
 assert.equal(calls,2);assert.equal(create.disabled,false);assert.match(host.textContent,/aftersales/);
});

test('cancel retains incomplete draft, navigation guard and restored filters exclude secrets',async t=>{
 const a=setup(t,{list:async()=>[sample],issue:async()=>{},revoke:async()=>{}});
 await tick();a.change(a.q('input[type=search]'),'after');a.change(a.q('.psi-int-toolbar select'),'active');
 assert.deepEqual(a.ui.getViewState(),{query:'after',status:'active'});
 assert.equal(a.ui.canLeave(),true);a.click('Create credential');assert.equal(a.ui.canLeave(),false);
 a.change(a.q('#psi-int-client'),'unfinished');a.change(a.fieldset('Data permissions').querySelector('input'),true);
 a.click('Cancel',a.q('dialog'));assert.equal(a.ui.canLeave(),true);
 a.click('Create credential');assert.equal(a.q('#psi-int-client').value,'unfinished');assert.ok(a.fieldset('Data permissions').querySelector('input').checked);
});
test('uncertain issuance preserves the same request identity across retry and does not replay secret',async t=>{
 const ids=[];
 const a=setup(t,{list:async()=>[sample],issue:async data=>{ids.push(data.issue_request_id);if(ids.length===1)throw Error('timeout');throw Object.assign(Error('already processed'),{code:'ISSUE_ALREADY_PROCESSED'})},revoke:async()=>{}});
 await tick();a.click('Create credential');a.change(a.q('#psi-int-client'),'draft-1');a.change(a.fieldset('Data permissions').querySelector('input'),true);a.change(a.fieldset('Brands').querySelector('input[type=checkbox]'),true);
 a.click('Create',a.q('dialog'));await tick();a.click('Refresh');await tick();
 a.click('Create credential');a.click('Create',a.q('dialog'));await tick();
 assert.equal(ids.length,2);assert.match(ids[0],/^[a-f0-9]{32}$/);assert.equal(ids[0],ids[1]);assert.match(a.host.textContent,/This request was processed/);
 assert.equal(a.q('textarea'),null);
});

test('cost scope is not offered when the server withholds authorization',async t=>{
 const dom=new JSDOM('<main id="host"></main>',{url:'https://psi.example.test'}),host=dom.window.document.getElementById('host');
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open')};
 const ui=mount(host,{language:'en',reference:{...reference,available_scopes:['sku:read','inventory:read']},adapter:{list:async()=>[sample],issue:async()=>{},revoke:async()=>{}},now:()=>1000});
 t.after(()=>{ui.destroy();dom.window.close()});await tick();
 Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Create credential').click();
 assert.doesNotMatch(host.querySelector('dialog').textContent,/WAC cost/);assert.match(host.querySelector('dialog').textContent,/SKU master/);
});

test('MCP HTTP configuration is generated only from a valid one-time token and uses the fixed endpoint',async t=>{
 const {buildConnectionConfig,MCP_URL}=require('../assets/integration-settings');
 const fixture='psi_v1.'+'a'.repeat(24)+'.'+'b'.repeat(43);
 const config=JSON.parse(buildConnectionConfig(fixture));
 assert.deepEqual(config,{mcpServers:{psi:{type:'http',url:MCP_URL,headers:{Authorization:'Bearer '+fixture}}}});
 assert.throws(()=>buildConnectionConfig('invalid'),/INVALID_TOKEN/);
 let copied=[];
 const a=setup(t,{list:async()=>[sample],health:async()=>({status:'ok'}),issue:async()=>({token:fixture,credential_id:'id2'}),revoke:async()=>{}},'en',async value=>copied.push(value));
 await tick();assert.equal(a.q('.psi-int-service-state').dataset.state,'ok');a.click('Copy URL');await tick();assert.equal(copied[0],MCP_URL);
 a.click('Create credential');a.change(a.q('#psi-int-client'),'new-app');a.change(a.fieldset('Data permissions').querySelector('input'),true);a.change(a.fieldset('Brands').querySelector('input[type=checkbox]'),true);a.click('Create',a.q('dialog'));await tick();
 a.click('Copy connection config',a.q('dialog'));await tick();assert.deepEqual(JSON.parse(copied[1]),config);
 a.change(a.q('dialog input[type=checkbox]'),true);a.click('Done',a.q('dialog'));
 assert.equal(a.q('textarea'),null);assert.doesNotMatch(a.host.innerHTML,new RegExp(fixture));assert.doesNotMatch(JSON.stringify(a.ui.getWarmSnapshot()),new RegExp(fixture));
});
test('MCP service failure is independent of the credential list and missing cost grant hides WAC capability',async t=>{
 const dom=new JSDOM('<main id="host"></main>',{url:'https://psi.example.test'}),host=dom.window.document.getElementById('host');
 const ui=mount(host,{language:'en',reference:{...reference,available_scopes:['sku:read']},adapter:{list:async()=>[sample],health:async()=>{throw Error('offline')},issue:async()=>{},revoke:async()=>{}},now:()=>1000});
 t.after(()=>{ui.destroy();dom.window.close()});await tick();
 assert.match(host.textContent,/Status unavailable/);assert.match(host.textContent,/aftersales/);assert.doesNotMatch(host.querySelector('.psi-int-capabilities').textContent,/WAC cost/);
 assert.equal(host.querySelector('.psi-int-primary').disabled,false);
});

test('first connection workflow loads independently while gateway health is pending',async t=>{
 let resolveHealth;
 const a=setup(t,{list:async()=>[],health:()=>new Promise(r=>{resolveHealth=r}),issue:async()=>{},revoke:async()=>{}});
 await tick();
 assert.equal(a.q('.psi-int-service-state').dataset.state,'checking');
 assert.equal(a.button('Create credential').disabled,false);
 assert.equal(a.q('.psi-int-toolbar').hidden,true);
 assert.ok(a.q('.psi-int-list').compareDocumentPosition(a.q('.psi-int-capabilities'))&a.w.Node.DOCUMENT_POSITION_FOLLOWING);
 resolveHealth({status:'ok'});await tick();assert.equal(a.q('.psi-int-service-state').dataset.state,'ok');
});

test('app preset recommends only SKU; brand search retains selected brands and explicit authorization summary',async t=>{
 let issued;
 const a=setup(t,{list:async()=>[],issue:async data=>{issued=data;return {token:'fixture',credential_id:'new'}},revoke:async()=>{}});
 await tick();assert.match(a.host.textContent,/Create your first independent connection/);
 a.click('Create credential');
 const dlg=a.q('dialog');
 a.click('After-sales',dlg);
 assert.equal(a.q('#psi-int-client').value,'aftersales-catalog');
 const fields=a.fieldset('Data permissions');
 assert.equal(fields.querySelectorAll('input:checked').length,1);
 assert.equal(fields.querySelector('input:checked').dataset.scope,'sku:read');
 assert.equal(a.fieldset('Country & warehouse').hidden,true);
 assert.equal(a.button('Create',dlg).disabled,true);
 assert.match(dlg.textContent,/Select the authorized brands/);
 const brands=a.fieldset('Brands');
 const brandInputs=brands.querySelectorAll('input[type=checkbox]');
 a.change(brandInputs[0],true);
 const search=brands.querySelector('input[type=search]');
 a.change(search,'netac');
 assert.equal(brandInputs[0].closest('label').hidden,false);
 assert.equal(brandInputs[1].closest('label').hidden,false);
 assert.match(a.q('.psi-int-summary').textContent,/Redragon/);
 assert.match(a.q('.psi-int-summary').textContent,/Read-only/);
 assert.equal(a.button('Create',dlg).disabled,false);
 a.click('Create',dlg);await tick();
 assert.deepEqual(issued.scopes,['sku:read']);assert.deepEqual(issued.brands,['Redragon']);assert.deepEqual(issued.locations,[]);
});
