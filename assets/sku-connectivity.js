(function(root,factory){
  if(typeof module==='object'&&module.exports) module.exports=factory();
  else root.SkuConnectivity=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const modes=['usb','aux','wired','rf24','bt','wireless'];
  const wired=['usb','aux','wired'], wireless=['rf24','bt','wireless'];
  function normalize(value){
    const input=String(value==null?'':value).trim().toLowerCase();
    if(!input||input==='unverified') return 'unverified';
    if(input==='na') return 'na';
    const parts=input.split(',').map(v=>v.trim());
    if(parts.some(v=>!modes.includes(v))||new Set(parts).size!==parts.length) throw new Error('Invalid connectivity modes');
    if((parts.includes('wired')&&parts.some(v=>v==='usb'||v==='aux'))||(parts.includes('wireless')&&parts.some(v=>v==='rf24'||v==='bt'))) throw new Error('Invalid redundant connectivity modes');
    return modes.filter(v=>parts.includes(v)).join(',');
  }
  const options=['unverified','na'];
  for(let mask=1;mask<(1<<modes.length);mask++){
    try{options.push(normalize(modes.filter((_,i)=>mask&(1<<i)).join(',')));}catch(e){}
  }
  function info(value){
    let normalized; try{normalized=normalize(value);}catch(e){normalized='unverified';}
    const list=normalized==='unverified'||normalized==='na'?[]:normalized.split(',');
    const hasWired=list.some(v=>wired.includes(v)),hasWireless=list.some(v=>wireless.includes(v));
    return {value:normalized,modes:list,hasWired,hasWireless,kind:!list.length?normalized:list.length===1?(hasWireless?'wireless':'wired'):list.length===2?'dual':list.length===3?'tri':'multi'};
  }
  function filterValues(filter){
    if(!filter) return null;
    if(!['wired_only','supports_wireless','wireless_only','dual','tri','multi','unverified','na'].includes(filter)) throw new Error('Invalid connectivity filter');
    return options.filter(v=>{
      const x=info(v);
      if(filter==='wired_only')return x.hasWired&&!x.hasWireless;
      if(filter==='wireless_only')return x.hasWireless&&!x.hasWired;
      if(filter==='supports_wireless')return x.hasWireless;
      return x.kind===filter;
    });
  }
  function manualFields(value,existing){
    const normalized=normalize(value);
    if(existing&&normalize(existing.connectivity_modes)===normalized) return {};
    return {connectivity_modes:normalized,connectivity_source:normalized==='unverified'?'':'manual',connectivity_checked_at:normalized==='unverified'?'':new Date().toISOString().slice(0,10)};
  }
  return {normalize,info,filterValues,manualFields,options};
});
