'use strict';
const assert = require('node:assert/strict');
const {test}=require('node:test');
const {TikTokMarketingOAuthService,MARKETING_TOKEN_URL,MARKETING_REFRESH_URL}=require('../src/tiktok-marketing-oauth-service');
const env={TIKTOK_MARKETING_APP_ID:'test-app',TIKTOK_MARKETING_APP_SECRET:'test-only',TIKTOK_MARKETING_REDIRECT_URL:'https://example.com/api/shopee-analytics/tiktok/marketing/oauth/callback'};
function reply(data){return {ok:true,status:200,text:async()=>JSON.stringify({code:0,data})};}
test('v2 exchange explicitly requests short-term tokens and advertiser ids',async()=>{
 const calls=[],saved=[];
 const s=new TikTokMarketingOAuthService({env,tokenRepository:{save:async x=>saved.push(x)},fetchImpl:async(url,opt)=>{calls.push({url,opt});return reply({access_token:'mock-access',refresh_token:'mock-refresh',advertiser_ids:['100','200'],expires_in:86400});}});
 const result=await s.completeAuthorization({state:'valid-state',expectedState:'valid-state',authCode:'mock-code'});
 assert.equal(calls[0].url,'https://business-api.tiktok.com/open_api/v2.0/oauth2/access_token/');
 assert.deepEqual(JSON.parse(calls[0].opt.body),{app_id:'test-app',secret:'test-only',auth_code:'mock-code',is_long_term:false,return_advertiser_ids:true});
 assert.equal(result.advertiserCount,2);assert.equal(saved.length,2);
});
test('v2 refresh includes the current Access-Token header',async()=>{
 let call;const saved=[];
 const s=new TikTokMarketingOAuthService({env,tokenRepository:{load:async()=>({accessToken:'old-access',refreshToken:'old-refresh'}),save:async x=>saved.push(x)},fetchImpl:async(url,opt)=>{call={url,opt};return reply({access_token:'new-access',refresh_token:'new-refresh',expires_in:86399});}});
 await s.refresh({advertiserId:'100'});
 assert.equal(call.url,'https://business-api.tiktok.com/open_api/v2.0/oauth2/refresh_token/');
 assert.equal(call.opt.headers['Access-Token'],'old-access');
 assert.equal(JSON.parse(call.opt.body).refresh_token,'old-refresh');assert.equal(saved[0].accessToken,'new-access');
});
test('mismatched state prevents network call and persistence',async()=>{
 const s=new TikTokMarketingOAuthService({env,tokenRepository:{save:async()=>assert.fail('unexpected save')},fetchImpl:async()=>assert.fail('unexpected request')});
 await assert.rejects(s.completeAuthorization({state:'wrong',expectedState:'right',authCode:'mock-code'}),{code:'TIKTOK_MARKETING_STATE_MISMATCH'});
});
test('default long-term response must not be accepted as a short-term credential',async()=>{
 const s=new TikTokMarketingOAuthService({env,tokenRepository:{save:async()=>assert.fail('unexpected save')},fetchImpl:async()=>reply({access_token:'mock-access',advertiser_ids:['100']})});
 await assert.rejects(s.completeAuthorization({state:'valid',expectedState:'valid',authCode:'mock-code'}),{code:'TIKTOK_MARKETING_REFRESH_TOKEN_MISSING'});
});