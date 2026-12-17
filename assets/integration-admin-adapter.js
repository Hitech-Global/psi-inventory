/* Same-origin administrative transport; credentials remain in the UI memory only. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PsiIntegrationAdminAdapter=factory()})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function createAdapter({fetch:fetcher=globalThis.fetch,timeoutMs=10000}={}){
  if(typeof fetcher!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)throw new TypeError('invalid adapter configuration');
  async function request(path,{method='GET',body,signal}={}){
   const abort=new AbortController(),cancel=()=>abort.abort();
   if(signal?.aborted)abort.abort();else signal?.addEventListener('abort',cancel,{once:true});
   const timer=setTimeout(cancel,path==='/health'?60000:timeoutMs);
   try{
    const response=await fetcher('/api/integrations/admin/v1'+path,{method,credentials:'same-origin',cache:'no-store',redirect:'error',signal:abort.signal,headers:{Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const data=await response.json();
    if(!response.ok||!data||!Object.hasOwn(data,'data'))throw Object.assign(new Error('INTEGRATION_REQUEST_FAILED'),{status:response.status,code:typeof data?.error?.code==='string'?data.error.code:'REQUEST_FAILED'});
    return data.data;
   }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
  }
  return Object.freeze({
   health:({signal}={})=>request('/health',{signal}),
   reference:({signal}={})=>request('/reference',{signal}),
   list:({limit=50,offset=0,signal}={})=>request('/credentials?limit='+encodeURIComponent(limit)+'&offset='+encodeURIComponent(offset),{signal}),
   issue:data=>request('/credentials',{method:'POST',body:{...data,issue_request_id:data.issue_request_id||globalThis.crypto.randomUUID()}}),
   revoke:id=>request('/credentials/'+encodeURIComponent(id)+'/revoke',{method:'POST',body:{}})
  });
 }
 return {createAdapter};
});
