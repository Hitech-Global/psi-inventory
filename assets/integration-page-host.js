/* Page lifecycle bridge for PSI integration settings. Keep only non-secret view preferences in memory. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PsiIntegrationPageHost=factory()})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const allowed=user=>!!user&&user.status==='active'&&user.role_id==='role_admin'&&Array.isArray(user.permissions)&&user.permissions.includes('system_config')&&user.integration_admin_enabled===true;
 function createController({mount,createAdapter,window:win=globalThis}={}){
  if(typeof mount!=='function'||typeof createAdapter!=='function')throw new TypeError('integration page dependencies required');
  let page=null,owner=null,permissionKey=null,view=null,warm=null,scroll=0,scroller=null,observer=null,restoreFrame=null,restoreCleanup=null;
  function stopRestore(){
   observer?.disconnect();observer=null;
   if(restoreCleanup){restoreCleanup();restoreCleanup=null;}
   if(restoreFrame!==null&&typeof win.cancelAnimationFrame==='function')win.cancelAnimationFrame(restoreFrame);
   restoreFrame=null;
  }
  function release({reset=false}={}){
   stopRestore();
   if(page){
    if(!reset){view=page.getViewState();warm=page.getWarmSnapshot?.()||null;scroll=scroller?.scrollTop||0;}
    page.destroy();page=null;
   }
   scroller=null;
   if(reset){owner=null;permissionKey=null;view=null;warm=null;scroll=0;}
  }
  function restore(host){
   if(!scroller||scroll<=0)return;
   const wanted=scroll;
   // Wait for the async list, but never fight a user's own scroll.
   const done=()=>stopRestore();
   function attempt(){
    if(!page||!host.isConnected){done();return;}
    if(host.querySelector('.psi-int-list[aria-busy="true"]'))return;
    if(scroller)scroller.scrollTop=wanted;
    done();
   }
   const target=scroller;
   restoreCleanup=()=>{target.removeEventListener('wheel',done);target.removeEventListener('touchstart',done);target.removeEventListener('keydown',cancelOnKey);};
   const cancelOnKey=e=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key))done()};
   target.addEventListener('wheel',done,{once:true,passive:true});target.addEventListener('touchstart',done,{once:true,passive:true});target.addEventListener('keydown',cancelOnKey);
   if(typeof win.MutationObserver==='function'){
    observer=new win.MutationObserver(attempt);
    observer.observe(host,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-busy']});
   }
   if(typeof win.requestAnimationFrame==='function')restoreFrame=win.requestAnimationFrame(attempt);else attempt();
  }
  function enter({host,user,language='zh',scrollContainer}={}){
   if(!allowed(user)||!host)throw new Error('INTEGRATION_PAGE_FORBIDDEN');
   const key=JSON.stringify([...user.permissions].sort());
   if(owner!==user.id||permissionKey!==key)release({reset:true});
   else if(page){if(!page.canLeave())return false;release();}
   owner=user.id;permissionKey=key;scroller=scrollContainer||host;
   page=mount(host,{adapter:createAdapter(),language,viewState:view,warmSnapshot:warm});
   restore(host);
   return true;
  }
  return Object.freeze({enter,canLeave:()=>!page||page.canLeave(),release,reset:()=>release({reset:true})});
 }
 return {allowed,createController};
});
