(function(){
'use strict';
const labels={
 zh:{button:'价位段',all:'全部价位',recommend:'智能推荐',apply:'应用',cancel:'取消',category:'品类',unpriced:'未定价',hint:'按常规 SRP 分组；不修改售价或利润公式。',invalid:'分界线必须是递增的正数',count:'个 SKU'},
 en:{button:'Price bands',all:'All prices',recommend:'Suggest bands',apply:'Apply',cancel:'Cancel',category:'Category',unpriced:'Unpriced',hint:'Groups by regular SRP; prices and profit formulas stay unchanged.',invalid:'Boundaries must be increasing positive numbers',count:'SKUs'},
 id:{button:'Rentang harga',all:'Semua harga',recommend:'Rekomendasi',apply:'Terapkan',cancel:'Batal',category:'Kategori',unpriced:'Belum ada harga',hint:'Kelompok berdasarkan SRP normal; rumus harga dan laba tetap.',invalid:'Batas harus positif dan berurutan',count:'SKU'}
};
let selectedCategory='',selectedBand='all',editorOpen=false,observer,scheduled=false;
const api=()=>window.PSPriceBands;
const snapshot=()=>typeof window.psSmartBandSnapshot==='function'?window.psSmartBandSnapshot():null;
const lang=()=>labels[(typeof window.getLang==='function'&&window.getLang())||'zh']||labels.zh;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key=(s,c)=>'ps-price-bands-v1:'+encodeURIComponent([s.country,s.brand,c].join('|'));
function getBounds(s,c){
 try {const saved=JSON.parse(localStorage.getItem(key(s,c)));if(api().validatePriceBands(saved))return saved;}catch(e){}
 return api().recommendCategoryPriceBands(s.rows,c).boundaries;
}
function bandText(bounds,i,currency){
 const format=n=>Number(n).toLocaleString('en-US');
 const prefix=currency?currency+' ':'';
 if(i===-1)return lang().unpriced;
 if(!bounds.length)return lang().all;
 if(i===0)return '< '+prefix+format(bounds[0]);
 if(i===bounds.length)return '≥ '+prefix+format(bounds[i-1]);
 return prefix+format(bounds[i-1])+' – '+format(bounds[i]);
}
function applyFilter(s){
 const table=document.querySelector('#ps-main .ps-table-wrap tbody');
 if(!table)return;
 const map=new Map(s.rows.map(row=>[String(row.sku_code),row]));
 const bounds=getBounds(s,selectedCategory);
 for(const tr of table.querySelectorAll('tr[data-sku]')){
  const row=map.get(tr.getAttribute('data-sku'));
  const matchCategory=!selectedCategory||String(row&&row.category||'').trim()===selectedCategory;
  const matchBand=selectedBand==='all'||(row&&api().classifyPriceBand(row.srp,bounds)===Number(selectedBand));
  tr.hidden=!(matchCategory&&matchBand);
 }
}
function mount(){
 const s=snapshot(),host=document.querySelector('#ps-main .ps-toolbar-primary');
 if(!s||!host||!api()||!Array.isArray(s.rows))return;
 const categories=[...new Set(s.rows.map(r=>String(r.category||'').trim()).filter(Boolean))].sort();
 if(selectedCategory&&!categories.includes(selectedCategory)){selectedCategory='';selectedBand='all';}
 let control=document.getElementById('ps-smart-band-controls');
 if(!control){
  control=document.createElement('div');control.id='ps-smart-band-controls';control.style.cssText='display:flex;align-items:center;gap:6px;flex-wrap:wrap;position:relative';
  host.insertBefore(control,host.querySelector('.ps-actions')||null);
 }
 const t=lang(),bounds=getBounds(s,selectedCategory);
 const categoryOptions='<option value="">'+esc(t.category)+' · '+esc(t.all)+'</option>'+categories.map(c=>'<option value="'+esc(c)+'" '+(c===selectedCategory?'selected':'')+'>'+esc(c)+'</option>').join('');
 const bandOptions='<option value="all">'+esc(t.all)+'</option>'+bounds.map((_,i)=>'<option value="'+i+'" '+(selectedBand===String(i)?'selected':'')+'>'+esc(bandText(bounds,i,s.scheme.currency))+'</option>').join('')+
 (bounds.length?'<option value="'+bounds.length+'" '+(selectedBand===String(bounds.length)?'selected':'')+'>'+esc(bandText(bounds,bounds.length,s.scheme.currency))+'</option>':'')+
 '<option value="-1" '+(selectedBand==='-1'?'selected':'')+'>'+esc(t.unpriced)+'</option>';
 if(!control.querySelector('select')){
  control.innerHTML='<select class="ps-select" data-band-category aria-label="'+esc(t.category)+'"></select><select class="ps-select" data-band-choice aria-label="'+esc(t.button)+'"></select><button type="button" class="ps-btn" data-band-settings aria-expanded="false">'+esc(t.button)+' ···</button><div data-band-panel hidden style="position:absolute;z-index:40;top:calc(100% + 6px);right:0;min-width:280px;max-width:min(90vw,360px);background:white;color:#1d1d1f;border:1px solid #e5e5ea;border-radius:12px;box-shadow:0 12px 30px #0002;padding:14px"></div>';
  control.querySelector('[data-band-category]').addEventListener('change',e=>{selectedCategory=e.target.value;selectedBand='all';mount();});
  control.querySelector('[data-band-choice]').addEventListener('change',e=>{selectedBand=e.target.value;applyFilter(snapshot());});
  control.querySelector('[data-band-settings]').addEventListener('click',()=>{editorOpen=!editorOpen;mount();});
 }
 const cat=control.querySelector('[data-band-category]'),choice=control.querySelector('[data-band-choice]');
 if(cat.innerHTML!==categoryOptions)cat.innerHTML=categoryOptions;
 if(choice.innerHTML!==bandOptions)choice.innerHTML=bandOptions;
 const panel=control.querySelector('[data-band-panel]');
 panel.hidden=!editorOpen;
 control.querySelector('[data-band-settings]').setAttribute('aria-expanded',String(editorOpen));
 if(editorOpen&&!panel.querySelector('[data-band-apply]')){
  panel.innerHTML='<div style="font-weight:600;margin-bottom:8px">'+esc(t.button)+'</div><div style="font-size:12px;color:#86868b;margin-bottom:10px">'+esc(t.hint)+'</div><div data-band-inputs style="display:grid;gap:7px"></div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="ps-btn" data-band-recommend>'+esc(t.recommend)+'</button><button class="ps-btn" data-band-cancel>'+esc(t.cancel)+'</button><button class="ps-btn primary" data-band-apply>'+esc(t.apply)+'</button></div><div data-band-error style="font-size:12px;color:#c43;margin-top:6px"></div>';
  const renderInputs=values=>{panel.querySelector('[data-band-inputs]').innerHTML=values.map((v,i)=>'<input class="ps-input" type="number" min="1" step="1" aria-label="Boundary '+(i+1)+'" value="'+v+'">').join('');};
  renderInputs(bounds);
  panel.querySelector('[data-band-recommend]').onclick=()=>renderInputs(api().recommendCategoryPriceBands(s.rows,selectedCategory).boundaries);
  panel.querySelector('[data-band-cancel]').onclick=()=>{editorOpen=false;panel.innerHTML='';mount();};
  panel.querySelector('[data-band-apply]').onclick=()=>{
   const values=[...panel.querySelectorAll('input')].map(el=>Number(el.value));
   if(!api().validatePriceBands(values)){panel.querySelector('[data-band-error]').textContent=t.invalid;return;}
   try{localStorage.setItem(key(s.scheme,selectedCategory),JSON.stringify(values));}catch(e){panel.querySelector('[data-band-error]').textContent=e.message;return;}
   selectedBand='all';editorOpen=false;panel.innerHTML='';mount();
  };
 }
 applyFilter(s);
}
function schedule(){if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;mount();});}
function init(){if(observer)return;observer=new MutationObserver(schedule);const root=document.getElementById('ps-main');if(root)observer.observe(root,{childList:true,subtree:true});schedule();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
window.addEventListener('ps-price-system-rendered',schedule);
})();