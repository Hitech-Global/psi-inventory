'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {SCHEMA,createCredentialStore}=require('../integrations/credential-store');
const {createServiceAuthenticator,hashToken}=require('../integrations/service-auth');
function setup(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(SCHEMA);
 let now=1000;
 const store=createCredentialStore({read:async(sql,p)=>db.prepare(sql).all(...p),write:async(sql,p)=>db.prepare(sql).run(...p),authorizeAdmin:async a=>a==='trusted-admin',now:()=>now});
 return {db,store,auth:createServiceAuthenticator({lookup:store.lookup,now:()=>now}),setTime:v=>{now=v}};
}
const args={client_id:'aftersales',scopes:['sku:read'],brands:[' Redragon ','REDRAGON'],ttl_ms:60000};
test('credential issue stores hash only and authenticates with normalized scope',async t=>{
 const {db,store,auth}=setup(t);
 const result=await store.issue('trusted-admin',args);
 const row=db.prepare('SELECT * FROM integration_credentials').get();
 assert.equal(row.token_hash,hashToken(result.token));assert.ok(!JSON.stringify(row).includes(result.token));
 const grant=await auth('Bearer '+result.token);assert.deepEqual(grant.brands,['redragon']);
 const list=await store.list('trusted-admin');assert.equal(list.length,1);
 assert.ok(!('token_hash' in list[0]));assert.ok(!('token' in list[0]));
 const other=await store.issue('trusted-admin',args);assert.notEqual(other.token,result.token);
});
test('revocation, expiration and independent clients',async t=>{
 const {store,auth,setTime}=setup(t);
 const a=await store.issue('trusted-admin',args), b=await store.issue('trusted-admin',args);
 setTime(2000);await store.revoke('trusted-admin',a.credential_id);await store.revoke('trusted-admin',a.credential_id);
 await assert.rejects(auth('Bearer '+a.token),{code:'UNAUTHENTICATED'});
 await auth('Bearer '+b.token);setTime(61000);
 await assert.rejects(auth('Bearer '+b.token),{code:'UNAUTHENTICATED'});
 assert.equal((await store.lookup(a.credential_id)).revoked_at,2000);
});
test('admin check precedes database mutation or listing',async t=>{
 const {db,store}=setup(t);
 await assert.rejects(store.issue('ordinary-user',args),{code:'FORBIDDEN'});
 await assert.rejects(store.list('ordinary-user'),{code:'FORBIDDEN'});
 await assert.rejects(store.revoke(null,'id'),{code:'FORBIDDEN'});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM integration_credentials').get().n,0);
});
test('invalid requests cannot grant wildcard, write or cost scopes',async t=>{
 const {store,db}=setup(t);
 for(const patch of [{brands:['*']},{brands:[]},{scopes:['sku:write']},{scopes:['wac:read']},{ttl_ms:0},{ttl_ms:1e12},{client_id:'bad id'}]){
  await assert.rejects(store.issue('trusted-admin',{...args,...patch}),{code:'INVALID_INPUT'});
 }
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM integration_credentials').get().n,0);
});
