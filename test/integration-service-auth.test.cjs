'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createServiceAuthenticator, hashToken} = require('../integrations/service-auth');
const id = 'credential_12345678';
const token = 'psi_v1.' + id + '.' + 'a'.repeat(43);
const good = {credential_id:id,client_id:'aftersales',token_hash:hashToken(token),active:true,revoked_at:null,expires_at_ms:2000,scopes:['sku:read'],brands:[' Redragon ','REDRAGON']};
const auth = record => createServiceAuthenticator({lookup:async key => {assert.equal(key,id);return record;},now:()=>1000});
test('valid token returns immutable scoped grant without credential material',async()=>{
  const grant = await auth(good)('Bearer '+token);
  assert.deepEqual(grant,{client_id:'aftersales',credential_id:id,scopes:['sku:read'],brands:['redragon']});
  assert.ok(Object.isFrozen(grant) && Object.isFrozen(grant.scopes) && Object.isFrozen(grant.brands));
});
test('malformed authorization never queries credential store',async()=>{
  const check = createServiceAuthenticator({lookup:async()=>assert.fail('unexpected lookup')});
  for(const h of [undefined,null,[], 'Bearer short','Basic '+token,'Bearer '+token+' extra','Bearer '+ 'x'.repeat(200)]) {
    await assert.rejects(check(h),{code:'UNAUTHENTICATED',status:401});
  }
});
test('unknown, wrong, expired, disabled, revoked and malformed records fail closed',async()=>{
  for(const record of [null,{...good,token_hash:'b'.repeat(64)},{...good,token_hash:'bad'},{...good,credential_id:'wrong'},{...good,active:false},{...good,revoked_at:999},{...good,revoked_at:undefined},{...good,expires_at_ms:1000},{...good,expires_at_ms:'2000'},{...good,client_id:''}]) {
    await assert.rejects(auth(record)('Bearer '+token),{code:'UNAUTHENTICATED',status:401});
  }
});
test('no implicit grants, unknown scope or wildcard permission',async()=>{
  for(const record of [{...good,scopes:[]},{...good,scopes:['sku:write']},{...good,scopes:['*']},{...good,brands:[]},{...good,brands:[' ']}]) {
    await assert.rejects(auth(record)('Bearer '+token),{code:'FORBIDDEN',status:403});
  }
});
test('each authentication rechecks revocation',async()=>{
  let record=good;
  const check=createServiceAuthenticator({lookup:async()=>record,now:()=>1000});
  await check('Bearer '+token);
  record={...good,revoked_at:1000};
  await assert.rejects(check('Bearer '+token),{status:401});
});
