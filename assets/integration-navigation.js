/* Lazy-loaded, feature-gated host integration. No credential data in session storage. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PsiIntegrationNavigation=factory(root)})(typeof globalThis!=='undefined'?globalThis:this,function(win){
 'use strict';
 const allowed=user=>!!user&&user.status==='active'&&user.role_id==='role_admin'&&Array.isArray(user.permissions)&&user.permissions.includes('system_config')&&user.integration_admin_enabled===true;
 const labels={zh:['系统集成','加载中…','加载失败，点击重试','请先完成或关闭当前操作。'],en:['Integrations','Loading…','Could not load. Retry','Finish or close the current operation first.'],id:['Integrasi','Memuat…','Gagal memuat. Coba lagi','Selesaikan atau tutup operasi saat ini.']};
 const words=lang=>labels[lang]||labels.zh;
 const doc=win?.document,version=doc?.currentScript?.src?new URL(doc.currentScript.src).search:'';
 let controller=null,loadPromise=null,generation=0;
 function resource(path,style=false){
  return new Promise((resolve,reject)=>{
   const node=doc.createElement(style?'link':'script');
   if(style){node.rel='stylesheet';node.href=path+version}else{node.src=path+version;node.async=true}
   node.onload=()=>resolve();node.onerror=()=>{node.remove();reject(Error('RESOURCE_LOAD_FAILED'))};doc.head.append(node);
  });
 }
 let cssReady=false;
 async function load(){
  if(!loadPromise){
   loadPromise=Promise.all([
    cssReady?Promise.resolve():resource('/assets/integration-settings.css',true).then(()=>{cssReady=true}),
    win.PsiIntegrationSettings?Promise.resolve():resource('/assets/integration-settings.js'),
    win.PsiIntegrationAdminAdapter?Promise.resolve():resource('/assets/integration-admin-adapter.js'),
    win.PsiIntegrationPageHost?Promise.resolve():resource('/assets/integration-page-host.js')
   ]).catch(e=>{loadPromise=null;throw e});
  }
  await loadPromise;
  if(!controller)controller=win.PsiIntegrationPageHost.createController({mount:win.PsiIntegrationSettings.mount,createAdapter:win.PsiIntegrationAdminAdapter.createAdapter,window:win});
 }
 function enter({host,user,language='zh',scrollContainer,isCurrent}={}){
  if(!allowed(user)||!host)return false;
  const seq=++generation,copy=words(language);
  host.replaceChildren();const status=doc.createElement('p');status.setAttribute('role','status');status.textContent=copy[1];host.append(status);
  const current=()=>seq===generation&&host.isConnected&&(!isCurrent||isCurrent());
  load().then(()=>{if(current())controller.enter({host,user,language,scrollContainer})}).catch(()=>{
   if(!current())return;
   const retry=doc.createElement('button');retry.type='button';retry.className='btn btn-secondary';retry.textContent=copy[2];retry.onclick=()=>enter({host,user,language,scrollContainer,isCurrent});host.replaceChildren(retry);
  });
  return true;
 }
 function release(reset=false){generation++;if(controller){if(reset)controller.reset();else controller.release()}}
 return {allowed,label:lang=>words(lang)[0],guardMessage:lang=>words(lang)[3],enter,canLeave:()=>!controller||controller.canLeave(),release};
});
