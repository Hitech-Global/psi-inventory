(function(){
'use strict';

let BRAND_OPTIONS=[];
let brandOptionsLoadSeq=0;
const SUMMARY_CACHE_MAX=12;
const DETAIL_CACHE_MAX=24;
const summaryCache=new Map();
const detailCache=new Map();
let loadSeq=0;
let detailSeq=0;
let S={brand:'Netac',type:'',keyword:'',from:'',to:'',sort:'',data:null,detail:null,detailKey:''};

const $=(s,r=document)=>r.querySelector(s);
const E=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const money=(v,c)=>{if(v==null)return '—';const code=String(c||'').toUpperCase();const symbols=(S.data&&S.data.currency_symbols)||{};const symbol=symbols[code]||code;const digits=code==='IDR'?0:2;return (symbol?symbol+' ':'')+Number(v).toLocaleString(undefined,{minimumFractionDigits:digits,maximumFractionDigits:digits});};
const quoteMoney=(v,c,status)=>status==='no_quote'||v==null?'<span class="qm-noquote">未报价</span>':money(v,c);
const change=v=>v==null?'—':`<span class="qm-change ${v>0?'up':v<0?'down':''}">${v>0?'↑ +':v<0?'↓ ':''}${Number(v).toFixed(2)}%</span>`;
const call=(u,m='GET',b)=>window.api(u,m,b);
const canView=()=>typeof window.hasPermission==='function'&&window.hasPermission('quotation_view');
const qmLabel=text=>window.QuotationLocale?window.QuotationLocale.label(text):text;
function localizeQuotation(root){
  if(window.QuotationLocale)window.QuotationLocale.apply(root||$('#qm'));
}

function lruSet(map,key,value,max){if(map.has(key))map.delete(key);map.set(key,value);while(map.size>max)map.delete(map.keys().next().value);}
function summaryKey(){return [S.brand||'',S.type||'',S.keyword||'',S.from||'',S.to||''].join('|');}
function detailKey(s,b){return (b||'')+'|'+(s||'');}
function summaryUrl(){const q=new URLSearchParams();[["brand",S.brand],["product_type",S.type],["keyword",S.keyword],["date_from",S.from],["date_to",S.to]].forEach(([k,v])=>v&&q.set(k,v));return '/api/quotation-management/summary?'+q;}

function css(){
  if($('#qm-css'))return;
  const x=document.createElement('style');x.id='qm-css';
  x.textContent=`#qm{color:#1d1d1f}.qm-head,.qm-filter,.qm-card{background:#fff;border:1px solid #ececef;border-radius:16px;box-shadow:0 2px 12px rgba(0,0,0,.045)}.qm-head{padding:18px 20px;display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.qm-title{font-size:24px;font-weight:750}.qm-sub{font-size:12px;color:#86868b}.qm-actions{display:flex;gap:8px}.qm-btn{border:1px solid #d8dadd;background:#fff;border-radius:9px;padding:8px 13px;cursor:pointer;font-size:13px}.qm-btn.primary{background:#238636;color:#fff;border-color:#238636}.qm-filter{padding:12px;display:grid;grid-template-columns:170px 170px minmax(220px,1fr) 145px 145px;gap:10px;margin-bottom:12px}.qm-field label{display:block;font-size:11px;color:#666;margin:0 0 4px 2px}.qm-field input,.qm-field select{width:100%;height:36px;border:1px solid #dfe1e5;border-radius:9px;padding:0 10px;background:#fff}.qm-note{font-size:12px;color:#446;background:#eef6ff;border-radius:10px;padding:8px 12px;margin-bottom:12px}.qm-grid{display:grid;grid-template-columns:minmax(650px,1.15fr) minmax(470px,.85fr);gap:12px;align-items:start}.qm-card{overflow:hidden}.qm-card-h{padding:14px 16px;border-bottom:1px solid #eee;display:flex;justify-content:space-between}.qm-table-wrap{overflow:auto;max-height:650px}.qm-table{width:100%;border-collapse:collapse;font-size:12px}.qm-table th{position:sticky;top:0;background:#f7f8fa;color:#666;text-align:left;padding:9px 10px;border-bottom:1px solid #e5e7eb;z-index:1}.qm-table td{padding:9px 10px;border-bottom:1px solid #f0f1f2;white-space:nowrap}.qm-table tr:hover{background:#f8fbf8}.qm-table tr.sel{background:#ecf8ef}.qm-link{color:#1677ff;cursor:pointer}.qm-change.up{color:#e53935}.qm-change.down{color:#188b45}.qm-noquote{display:inline-block;color:#86868b;background:#f2f2f4;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600}.qm-report{padding:16px}.qm-report-title{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}.qm-brand{font-size:21px;font-weight:750}.qm-badge{font-size:11px;background:#e8f5e9;color:#238636;padding:3px 7px;border-radius:999px}.qm-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}.qm-kpi{background:#f7f8fa;border-radius:12px;padding:12px}.qm-kpi span{font-size:11px;color:#888}.qm-kpi b{display:block;font-size:20px;margin-top:4px}.qm-section{margin-top:16px}.qm-section h4{font-size:14px;margin-bottom:8px}.qm-two{display:grid;grid-template-columns:1fr 1fr;gap:10px}.qm-mini{background:#fafafa;border:1px solid #eee;border-radius:12px;padding:10px}.qm-chart{width:100%;height:180px;background:#fcfcfd;border:1px solid #eee;border-radius:12px}.qm-empty{padding:55px 15px;text-align:center;color:#999}.qm-modal{position:fixed;inset:0;background:rgba(0,0,0,.28);z-index:9999;display:flex;align-items:center;justify-content:center}.qm-dialog{width:min(650px,92vw);background:#fff;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,.25);padding:20px}.qm-drop{border:1.5px dashed #cfd3d8;border-radius:12px;padding:24px;text-align:center;background:#fafafa}.qm-dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.qm-skeleton{position:relative;overflow:hidden;background:#f2f3f5;border-radius:7px;color:transparent!important;user-select:none}.qm-skeleton:after{content:"";position:absolute;inset:0;transform:translateX(-100%);background:linear-gradient(90deg,transparent,rgba(255,255,255,.75),transparent);animation:qmShimmer 1.15s infinite}.qm-sk-line{height:12px;min-width:55px}.qm-sk-card{height:54px;border-radius:12px}.qm-loading-tag{font-size:11px;color:#86868b}@keyframes qmShimmer{100%{transform:translateX(100%)}}@media(max-width:1200px){.qm-grid{grid-template-columns:1fr}.qm-filter{grid-template-columns:repeat(2,1fr)}}`;
  x.textContent+='.qm-list-tools{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.qm-sort-buttons{display:flex;align-items:center;gap:6px}.qm-sort{font-size:12px;padding:6px 9px;border:1px solid #e1e4e7;border-radius:8px;background:#fff;color:#444;cursor:pointer}.qm-sort:hover{background:#f5f7f8}.qm-sort.active.up{background:#fff0ee;border-color:#efc3bf;color:#b42318}.qm-sort.active.down{background:#ecf8f0;border-color:#bfe4c8;color:#19713a}.qm-card-h{align-items:center;gap:10px;flex-wrap:wrap}.qm-table td:first-child{font-weight:600}.qm-table .qm-price{font-weight:650;white-space:nowrap}.qm-grid{grid-template-columns:minmax(0,1.3fr) minmax(360px,.7fr)}@media(max-width:1320px){.qm-grid{grid-template-columns:1fr}}';
  document.head.appendChild(x);
}

function nav(){
  const n=$('#sidebar-nav');if(!n)return;
  if(!canView())return;
  // The procurement sidebar is rebuilt on language changes. Match stable
  // navigation keys and values instead of only Chinese labels.
  const labels=[
    typeof window.t==='function'?window.t('nav.po','PO管理'):'PO管理',
    typeof window.t==='function'?window.t('nav.pi','PI管理'):'PI管理',
    typeof window.t==='function'?window.t('nav.ci','CI/PL管理'):'CI/PL管理'
  ];
  const isProcurement=[...n.querySelectorAll('.sidebar-item')].some(el=>{
    const name=String(el.textContent||'').trim();
    return labels.some(label=>name===label||name.endsWith(label))||
      /^(?:PO管理|PI管理|CI\/PL管理|Purchase Orders|Proforma Invoices|Commercial Invoices \/ PL|PO|PI|CI \/ PL)$/i.test(name);
  });
  const existing=$('#qm-nav');
  if(!isProcurement){if(existing)existing.remove();return;}
  if(existing){
    const title=existing.querySelector('[data-quotation-nav-label]');
    if(title&&title.textContent!==qmLabel('报价管理'))title.textContent=qmLabel('报价管理');
    existing.classList.toggle('active',!!$('#qm'));
    return;
  }
  const e=document.createElement('div');e.id='qm-nav';
  e.className='sidebar-item'+($('#qm')?' active':'');
  e.setAttribute('data-page','quotation-management');
  e.innerHTML='<span class="icon">🏷️</span><span data-quotation-nav-label>'+E(qmLabel('报价管理'))+'</span>';
  e.onclick=show;const priceSystemItem=n.querySelector('[data-page="price-system"]');if(priceSystemItem)n.insertBefore(e,priceSystemItem);else n.appendChild(e);
}

let ledgerKeys;
function openLedger(root,data){
 const t=(zh,en,id)=>({en,id}[window.getLang?.()]||zh), L=qmLabel;
 const all=L('全部'), buy=t('采购','Purchases','Pembelian'), quote=t('供应商报价','Quotes','Penawaran'), country=t('全部国家','All markets','Semua negara');
 const region=x=>({'印度尼西亚':'ID','印尼':'ID','Indonesia':'ID','马来西亚':'MY','Malaysia':'MY','泰国':'TH','Thailand':'TH'}[x]||x||'?');
 const label=x=>({ID:t('印尼','Indonesia','Indonesia'),TH:t('泰国','Thailand','Thailand'),MY:t('马来西亚','Malaysia','Malaysia')}[x]||x);
 const price=(e,n=e?.p)=>e&&n!=null&&n!==''&&Number.isFinite(+n)?E(({RMB:'¥',CNY:'¥',USD:'$',IDR:'Rp ',MYR:'RM ',THB:'฿'}[e.cur]||e.cur+' ')+Number(n).toLocaleString('en-US',{minimumFractionDigits:e.cur==='IDR'?0:2,maximumFractionDigits:4})):'—';
 const uniq=a=>[...new Set(a.filter(Boolean))],norm=x=>String(x||'').toUpperCase().replace(/[\s_-]/g,'');
 const groups=new Map(), records=[...data.lines,...data.quotes];
 for(const e of records){
   e.d=String(e.d||'').slice(0,10);e.cur=String(e.cur||'').trim().toUpperCase();e.c=e.doc?region(e.region):'';
   if(!e.brand||!e.sku)continue;
   const key=e.brand.trim().toLowerCase()+'|'+e.sku.trim().toUpperCase();
   if(!groups.has(key))groups.set(key,{key,sku:e.sku,brand:e.brand,cat:e.category||L('未分类'),events:[]});
   groups.get(key).events.push(e);
 }
 const catalog=[...groups.values()];
 for(const g of catalog){
   g.events.sort((a,b)=>b.d.localeCompare(a.d));
   g.search=norm([g.sku,g.cat,g.brand,...g.events.flatMap(e=>[e.part,e.model,e.num,e.pi])].join('|'));
   const last=new Map();
   for(const e of [...g.events].reverse()){
     const k=JSON.stringify([e.c,e.cur,e.doc?'CI':e.vendor||'']);
     if(!(e.p>0&&e.cur&&e.d)||e.c==='?')continue;
     const prev=last.get(k);
     if(prev?.d===e.d){
       if(+prev.p!==+e.p||prev.conflict){e.conflict=prev.conflict=true;e.delta=prev.delta=null}
       else e.delta=prev.delta;
     }else if(prev&&!prev.conflict)e.delta=(e.p/prev.p-1)*100;
     last.set(k,e);
   }
 }
 const saveKey='psi.quotation.filters.v2';
 let pref={};try{pref=JSON.parse(localStorage.getItem(saveKey)||'{}')}catch{}
 const brands=uniq(catalog.map(g=>g.brand)).sort();
 let selected='',rows=[],active='',sort='',direction=1;
 const opts=(arr,v,fn=x=>x)=>arr.map(x=>'<option value="'+E(x)+'" '+(x===v?'selected':'')+'>'+E(fn(x))+'</option>').join('');
 const btn=(id,s)=>'<button id="'+id+'">'+E(s)+'</button>';
 const table=(titles,body)=>'<div class="ql-scroll"><table><thead><tr>'+titles.map(x=>'<th>'+E(x)+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>';
 const cells=a=>a.map(x=>'<td>'+x+'</td>').join('');
 const empty='<p>'+L('暂无可比数据')+'</p>';
 root.innerHTML=`<style>
 #ql{font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#202328;--line:#e8eaed;--blue:#0769ce;font-variant-numeric:tabular-nums}
 #ql *{box-sizing:border-box}#ql .bar{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
 #ql :is(button,input,select){font:inherit;color:inherit;border:1px solid #dadfe5;background:white;border-radius:8px;padding:6px 10px;min-width:0;max-width:100%}
 #ql button,#ql select,#ql tr[data-key],#ql th[data-sort]{cursor:pointer}
 #ql button:hover,#ql tr[data-key]:hover{background:#f0f5fa}
 #ql button.on,#ql #qm-import{background:var(--blue);color:white;border-color:transparent}
 #ql .panel{background:white;border:1px solid var(--line);border-radius:14px;min-width:0;overflow:hidden}
 #ql .pair{display:grid;grid-template-columns:minmax(0,3fr) minmax(390px,2fr);gap:12px;margin-top:12px}
 #ql .pair.wide{grid-template-columns:1fr}#ql .wide .master{display:none}
 #ql .pad{padding:14px}#ql h2,#ql h3{margin:0;font-weight:620}#ql h2{font-size:19px}#ql h3{font-size:14px;margin:17px 0 7px}
 #ql .side{max-height:calc(100vh - 190px);overflow:auto}
 #ql .ql-scroll{overflow:auto}#ql .master .ql-scroll{max-height:calc(100vh - 260px)}
 #ql table{width:100%;border-collapse:separate;border-spacing:0;font-size:12px}
 #ql :is(td,th){white-space:nowrap;text-align:right;padding:10px 9px;border:0;border-bottom:1px solid var(--line)}
 #ql :is(td,th):first-child{text-align:left;padding-left:14px}
 #ql th{background:#f6f7f9;color:#626873;position:sticky;top:0;z-index:1;font-weight:500}
 #ql tr.chosen td{background:#e6f1ff;color:#084784}
 #ql small,#ql p{color:#657080;font-size:12px}#ql small{display:block}
 #ql .metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(127px,1fr));gap:12px;padding:16px 0}
 #ql .metrics b{font-size:17px;white-space:nowrap}#ql .link{border:0;color:var(--blue);padding:2px;background:transparent}
 #ql details{margin:10px 0}#ql summary{color:var(--blue);cursor:pointer}
 #ql dialog{width:min(880px,94vw);border:none;border-radius:16px;box-shadow:0 12px 50px #0002}#ql dialog::backdrop{background:#17233355}
 #ql input[type=search]{flex:1;min-width:185px}#ql #tabs button{border:0;font-size:12px}
 @media(max-width:1080px){#ql .pair{display:block}#ql .side{margin-top:10px}#ql .master .ql-scroll{max-height:36vh}}
 </style><div id="ql">
 <div class="panel pad"><div class="bar"><h2>${L('报价管理')}</h2>
 <input type="search" id="qfind" placeholder="${t('搜索 SKU、型号、CI / PI · ⌘ K','Search SKU, model, CI / PI · ⌘ K','Cari SKU, model, CI / PI · ⌘ K')}">
 ${btn('qm-template',L('下载模板'))+btn('exportQ',L('导出品牌报告'))+btn('qm-import',L('导入报价'))}</div>
 <div class="bar" style="margin-top:10px">
 <select id="qm-brand"><option value="">${t('全部品牌','All brands','Semua merek')}</option>${opts(brands,pref.brand??'Redragon')}</select>
 <select id="market"><option value="">${country}</option>${opts(uniq(data.lines.map(e=>e.c)),pref.market,label)}</select>
 <select id="category"></select><select id="source">${opts(['','ci','quote'],'',x=>x==='ci'?buy:x?quote:t('全部来源','All sources','Semua sumber'))}</select>
 <input type="date" id="start" aria-label="${L('开始日期')}">–<input type="date" id="end" aria-label="${L('结束日期')}">
 ${btn('resetQ',t('重置','Reset','Atur ulang'))}</div></div>
 <div class="pair"><div class="panel master"><div class="bar pad" id="tabs"></div><div id="grid"></div></div>
 <div class="panel pad side"></div></div><dialog></dialog></div>`;
 const find=$('#qfind'),brand=$('#qm-brand'),market=$('#market'),cat=$('#category'),source=$('#source'),start=$('#start'),end=$('#end'),side=$('#ql .side'),pair=$('#ql .pair'),grid=$('#grid');
 function categories(v){cat.innerHTML='<option value="">'+L('一级类目')+' · '+all+'</option>'+opts(uniq(catalog.filter(g=>!brand.value||g.brand===brand.value).map(g=>g.cat)).sort(),v)}
 categories(pref.cat);
 // Keep the pre-existing Redragon last-price refresh independent from history.
 let refreshed=false;
 function refreshProjection(){
   if(!refreshed&&(!brand.value||brand.value.toLowerCase()==='redragon')){
     refreshed=true;
     call('/api/quotation-management/summary?brand=Redragon').catch(()=>{refreshed=false});
   }
 }
 const titles=[ 'SKU',quote,t('最近采购','Last purchase','Terakhir dibeli'),t('变动','Change','Perubahan'),t('日期','Date','Tanggal')];
 const metrics=a=>'<div class="metrics">'+a.map(([s,v])=>'<div><small>'+E(s)+'</small><b>'+v+'</b></div>').join('')+'</div>';
 const status=e=>!e?.p||+e.p<=0?'none':e.delta==null?'na':e.delta>0?'up':e.delta<0?'down':'flat';
 function render(){
   const kw=norm(find.value), list=[];
   S.brand=brand.value;refreshProjection();
   try{localStorage.setItem(saveKey,JSON.stringify({brand:brand.value,market:market.value,cat:cat.value}))}catch{}
   for(const g of catalog){
     if((kw?!g.search.includes(kw):((brand.value&&g.brand!==brand.value)||(cat.value&&cat.value!==g.cat))))continue;
     const events=g.events.filter(e=>(!start.value||e.d>=start.value)&&(!end.value||e.d<=end.value)&&(!e.doc||!market.value||market.value===e.c));
     const ci=events.find(e=>e.doc),q=events.find(e=>!e.doc),last=source.value==='ci'?ci:source.value==='quote'?q:events[0];
     if(!last||(market.value&&!ci))continue;
     list.push({...g,ci,q,last,events,delta:last.delta,d:last.d,kind:status(last)});
   }
   const tabs=[['',all],['up',L('涨价')],['down',L('降价')],['flat',t('持平','Flat','Tetap')],['na',t('不可比','No prior','Tanpa acuan')],['none',L('未报价')]];
   $('#tabs').innerHTML=tabs.map(([k,s])=>'<button data-tab="'+k+'" class="'+(active===k?'on':'')+'">'+s+' '+list.filter(r=>!k||r.kind===k).length+'</button>').join('')+(kw?'<small>'+t('跨品牌、品类搜索','Across brands and categories','Lintas merek dan kategori')+'</small>':'');
   rows=list.filter(r=>!active||r.kind===active);
   const value=r=>sort==='ci'||sort==='q'?Number(r[sort]?.p??-1):r[sort]??'';
   rows.sort((a,b)=>sort?direction*(['delta','ci','q'].includes(sort)?Number(value(a))-Number(value(b)):String(value(a)).localeCompare(String(value(b)),undefined,{numeric:true})):active==='up'||active==='down'?Math.abs(b.delta)-Math.abs(a.delta):a.sku.localeCompare(b.sku));
   grid.innerHTML=table(titles,rows.map(r=>'<tr data-key="'+E(r.key)+'">'+cells([
     '<b>'+E(r.sku)+'</b><small>'+E(r.brand+' · '+r.cat)+'</small>',r.q?.p>0?price(r.q):'—',price(r.ci)+(r.ci?'<small>'+E(label(r.ci.c))+'</small>':''),change(r.delta)+'<small>'+(r.last.doc?'CI':quote)+'</small>',E(r.d)])+'</tr>').join(''))+(rows.length?'':empty);
   grid.querySelectorAll('th').forEach((h,i)=>{const k=['sku','q','ci','delta','d'][i];h.dataset.sort=k;if(sort===k)h.textContent+=direction===1?' ↑':' ↓'});
   if(!rows.some(r=>r.key===selected))selected='';
   choose(selected);
 }
 const note=t('采购按同国家、同币种比较，报价按同供应商、同币种比较。供应商报价不分国家。','Purchases compare within market and currency. Quotes compare within supplier and currency, across markets.','Pembelian per negara dan mata uang. Penawaran per pemasok dan mata uang, lintas negara.');
 let mode='',current,shown=[];
 function choose(k){
   selected=k;current=rows.find(r=>r.key===k);
   for(const tr of grid.querySelectorAll('tr[data-key]'))tr.classList.toggle('chosen',tr.dataset.key===k);
   side.scrollTop=0;
   if(!current){
     pair.classList.remove('wide');
     const comp=rows.filter(r=>r.delta!=null);
     const averages=[buy,quote].map((name,i)=>{const a=comp.filter(r=>!!r.last.doc===!i);return [name+' · Δ',change(a.length?a.reduce((s,r)=>s+r.delta,0)/a.length:null)]});
     side.innerHTML='<h2>'+L('品牌报告')+'</h2>'+metrics([['SKU',rows.length],[t('可比较','Comparable','Sebanding'),comp.length],...averages])+'<p>'+note+'</p><h3>'+L('价格波动较大的 SKU')+'</h3>'+
       (comp.filter(r=>r.delta).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,8).map(r=>'<div class="bar" style="padding:7px 0;border-bottom:1px solid var(--line)"><button class="link" data-go="'+E(r.key)+'">'+E(r.sku)+'</button><small style="flex:1">'+E(r.last.doc?label(r.last.c):quote)+'</small>'+change(r.delta)+'</div>').join('')||empty);
     return;
   }
   mode=source.value;detail();
 }
 function spark(events){
   const sets=new Map();
   events.forEach((e,i)=>{
     if(!(e.p>0&&e.cur))return;
     const key=JSON.stringify([e.c,e.cur,e.vendor]);
     if(!sets.has(key))sets.set(key,[]);
     sets.get(key).push({...e,i});
   });
   return [...sets.values()].filter(a=>a.length>1).map(a=>{
     a.reverse();const values=a.map(e=>+e.p),min=Math.min(...values),max=Math.max(...values);
     const xy=a.map((e,i)=>[8+344*i/(a.length-1),max===min?32:56-48*(e.p-min)/(max-min)]);
     return '<small>'+E(a[0].c?label(a[0].c):quote)+' · '+price(a[0],min)+' – '+price(a[0],max)+'</small><svg viewBox="0 0 360 66" style="display:block;width:100%;max-height:110px"><polyline fill="none" stroke="#1476da" stroke-width="2" points="'+xy.join(' ')+'"/>'+a.map((e,i)=>'<circle style="cursor:pointer" data-point="'+e.i+'" cx="'+xy[i][0]+'" cy="'+xy[i][1]+'" r="4" fill="#1476da"><title>'+E(e.d)+' · '+price(e)+'</title></circle>').join('')+'</svg>';
   }).join('');
 }
 function detail(){
   const {sku,brand:b,events,ci,q}=current, bills=events.filter(e=>e.doc), prices=bills.filter(e=>e.p>0&&e.cur===ci.cur);
   const low=prices.length?Math.min(...prices.map(e=>+e.p)):null;
   const diff=q?.p>0&&ci?.p>0&&q.cur&&q.cur===ci.cur&&!ci.conflict&&!q.conflict?ci.p-q.p:null;
   shown=events.filter(e=>!mode||(mode==='ci'?e.doc:!e.doc));
   const wide=pair.classList.contains('wide'),counts=uniq(bills.map(e=>e.hist+':'+e.doc)).length;
   side.innerHTML='<div class="bar"><h2 style="flex:1;overflow-wrap:anywhere">'+E(sku)+'</h2>'+btn('expandQ',wide?'↙':'⤢')+btn('backQ','×')+'</div><small>'+E(b+' · '+current.cat)+'</small>'+
   metrics([[quote,q?.p>0?price(q):'—'],[titles[2]+(ci?' · '+label(ci.c):''),price(ci)],[t('最低采购价','Lowest CI','Harga terendah'),price(ci,low)],['CI · pcs',counts+' / '+bills.reduce((s,e)=>s+Number(e.qty),0).toLocaleString()]])+
   (diff!=null?'<div class="bar">'+t('报价较最近采购','Quote vs last CI','Penawaran vs CI terakhir')+' '+change(-diff/ci.p*100)+'<input id="plan" style="width:100px" type="number" min="0" placeholder="pcs"><b id="saving"></b></div>':'')+
   (ci?.conflict||q?.conflict?'<p>'+t('同日价格冲突，请核对单据','Conflicting prices on the same day','Periksa perbedaan harga di tanggal yang sama')+'</p>':'')+
   '<div class="bar">'+uniq(bills.map(e=>e.c)).map(c=>{const e=bills.find(x=>x.c===c);return '<small>'+E(label(c))+' '+price(e)+' · '+E(e.d)+'</small>'}).join('')+'</div>'+
   (window.hasPermission('replenishment_view')&&window.hasPermission('inventory_view')?'<details id="stockQ"><summary>'+t('库存、月销与周转','Inventory, sales & coverage','Stok, penjualan dan perputaran')+'</summary><div></div></details>':'')+
   '<h3>'+t('采购与报价记录','Purchase & quote history','Riwayat pembelian dan penawaran')+'</h3><div class="bar">'+[['',all],['ci',buy],['quote',quote]].map(([k,v])=>'<button data-mode="'+k+'" class="'+(k===mode?'on':'')+'">'+v+'</button>').join('')+'</div><p>'+note+'</p>'+spark(shown)+
   (shown.length?table([titles[4],t('来源','Source','Sumber'),'pcs','FOB',titles[3],...(wide?[t('折后','Net','Neto'),'PI',t('到货','Arrival','Tiba')]:[]),'CI / '+L('备注')],shown.map((e,i)=>'<tr id="event'+i+'">'+cells([E(e.d)+(e.doc&&!wide?'<small><button class="link" data-doc="'+i+'">CI ↗</button></small>':''),E(e.doc?label(e.c):quote),E(e.qty??'—'),e.p>0?price(e):L('未报价'),change(e.delta),...(wide?[price(e,e.net),E(e.pi),E(e.arrival)]:[]),e.doc?'<button class="link" data-doc="'+i+'">'+E(e.num)+'</button>':E(e.note||e.part)])+'</tr>').join('')):empty);
   $('#expandQ').title=t('切换宽度','Toggle width','Ubah lebar');$('#backQ').title=L('返回品牌报告');
   if($('#plan'))$('#plan').oninput=e=>$('#saving').innerHTML=e.target.value>0?(diff>=0?t('节省 ','Save ','Hemat '):t('多付 ','Extra ','Tambahan '))+price(ci,Math.abs(diff)*e.target.value):'';
   const stock=$('#stockQ');
   if(stock)stock.ontoggle=async()=>{
     if(!stock.open||stock.dataset.loaded)return;
     stock.dataset.loaded='1';const box=$('div',stock);box.textContent=L('加载中');
     try{
       const items=await call('/api/replenishment-suggestions?'+new URLSearchParams({keyword:sku,brand:b}));
       const lines=items.filter(x=>x.sku_code===sku&&(!market.value||region(x.country)===market.value));
       box.innerHTML=lines.length?table([t('仓库','Warehouse','Gudang'),t('可用','Available','Tersedia'),t('在途','Transit','Transit'),t('月均销量','Monthly avg','Rerata bulanan'),t('周转(月)','Months','Bulan')],lines.map(x=>'<tr>'+cells([label(region(x.country))+' · '+x.target_warehouse,x.inv_available_qty??x.available_qty,x.inv_in_transit_qty??x.in_transit_qty,x.avg_sales_period,x.current_turnover_months].map(v=>E(v??'—')))+'</tr>').join('')):empty;
     }catch{box.textContent=L('加载失败');delete stock.dataset.loaded}
   };
 }
 async function invoice(e){
   const dialog=$('#ql dialog');dialog.innerHTML='<div class="bar"><h2 style="flex:1">'+E(e.num)+' · '+E(e.d)+' · '+E(e.cur)+'</h2>'+btn('closeQ','×')+'</div><section></section>';
   $('#closeQ').onclick=()=>dialog.close();dialog.showModal();
   const box=$('section',dialog);box.textContent=L('加载中');
   try{
     const doc=await call('/api/'+(e.hist==1?'historical-':'')+'commercial-invoices/'+encodeURIComponent(e.doc));
     box.innerHTML='<p>'+E(doc.supplier_name)+' · '+E(label(e.c))+'</p>'+table(['SKU','pcs','FOB',t('折后','Net','Neto'),t('金额','Amount','Total')],doc.items.map(x=>'<tr class="'+(x.sku_code===e.sku?'chosen':'')+'">'+cells([E(x.sku_code),E(x.shipped_qty),price(e,x.unit_price),price(e,x.net_unit_price),price(e,x.ci_amount)])+'</tr>').join(''));
   }catch{box.textContent=L('加载失败')}
 }
 $('#qm-import').onclick=importModal;$('#qm-template').onclick=template;
 $('#exportQ').onclick=()=>{
   const sheet=XLSX.utils.aoa_to_sheet([[...titles,'Brand','Market','CI','Quote currency','CI currency','Source'],...rows.map(r=>[r.sku,r.q?.p>0?+r.q.p:null,r.ci?+r.ci.p:null,r.delta==null?null:+r.delta.toFixed(4)+'%',r.d,r.brand,r.ci?.c,r.ci?.num,r.q?.cur,r.ci?.cur,r.last.doc?'CI':quote])]);
   const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,sheet,'FOB');XLSX.writeFile(wb,'FOB.xlsx');
 };
 function resetSelection(){active='';selected='';render()}
 find.oninput=resetSelection;
 for(const el of [brand,market,cat,source,start,end])el.onchange=()=>{if(el===brand){find.value='';categories('')}if(el===cat)find.value='';resetSelection()};
 $('#resetQ').onclick=()=>{for(const el of [brand,market,source,start,end,find])el.value='';categories('');sort='';resetSelection()};
 $('#ql').onclick=ev=>{
   const el=ev.target.closest('button,[data-key],[data-sort],[data-point]');if(!el)return;
   const d=el.dataset;
   if(d.key||d.go)choose(d.key||d.go);
   if(d.tab!=null){active=active===d.tab?'':d.tab;sort='';selected='';render()}
   if(d.sort){direction=sort===d.sort?-direction:1;sort=d.sort;render()}
   if(d.mode!=null){mode=d.mode;detail()}
   if(d.doc!=null)invoice(shown[d.doc]);
   if(d.point!=null){const tr=$('#event'+d.point);tr.scrollIntoView({block:'nearest'});tr.animate([{background:'#b6dbff'},{background:'transparent'}],900)}
   if(el.id==='expandQ'){pair.classList.toggle('wide');detail()}
   if(el.id==='backQ')choose('');
 };
 if(ledgerKeys)document.removeEventListener('keydown',ledgerKeys);
 ledgerKeys=ev=>{
   if(!root.isConnected){document.removeEventListener('keydown',ledgerKeys);return}
   if($('.qm-modal')||$('dialog[open]'))return;
   if((ev.ctrlKey||ev.metaKey)&&['k','f'].includes(ev.key.toLowerCase())){ev.preventDefault();find.focus();find.select();return}
   if(ev.key==='Escape'){if(pair.classList.contains('wide')){pair.classList.remove('wide');detail()}else if(selected)choose('');else{find.value='';resetSelection()}ev.preventDefault();return}
   if(ev.target!==find&&ev.target.matches('input,select,textarea,button'))return;
   if(rows.length&&(['ArrowDown','ArrowUp'].includes(ev.key)||ev.key==='Enter'&&ev.target===find)){
     ev.preventDefault();const i=Math.min(rows.length-1,Math.max(0,rows.indexOf(current)+(ev.key==='ArrowUp'?-1:1)));choose(rows[i].key);$('.chosen',grid)?.scrollIntoView({block:'nearest'});
   }
 };
 document.addEventListener('keydown',ledgerKeys);render();
}

window.refreshQuotationManagement=()=>{if($('#qm'))show()};
async function show(){
  if(!canView())return;
  css();
  document.querySelectorAll('.sidebar-item.active').forEach(x=>x.classList.remove('active'));
  $('#qm-nav')?.classList.add('active');
  const c=$('#content-inner');if(!c)return;
  c.innerHTML='<div id="qm"></div>';
  S.detail=null;S.detailKey='';
  const root=$('#qm');
  root.textContent=qmLabel('加载中');
  try{
    const data=await call('/api/quotation-management/ledger');
    if(!root.isConnected)return;
    if(data&&!data.legacy&&Array.isArray(data.lines)){openLedger(root,data);return}
  }catch(err){
    if(!root.isConnected)return;
    root.innerHTML='<button class="qm-btn">'+E(qmLabel('加载失败'))+' ↻</button>';
    root.firstChild.onclick=show;console.error(err);return;
  }
  renderBase();
  loadBrandOptions();
  const cached=summaryCache.get(summaryKey());
  if(cached){S.data=cached;renderSummary();load({useCache:false,background:true});}
  else{S.data=null;renderSkeleton();load({useCache:false,background:false});}
}

function loadBrandOptions(){
  const seq=++brandOptionsLoadSeq;
  call('/api/brands/all').then(rows=>{
    if(seq!==brandOptionsLoadSeq)return;
    BRAND_OPTIONS=Array.isArray(rows)?rows.filter(Boolean):[];
    const select=$('#qm-brand');if(!select)return;
    const prior=S.brand;
    if(!BRAND_OPTIONS.includes(S.brand))S.brand=BRAND_OPTIONS[0]||'';
    select.innerHTML=BRAND_OPTIONS.map(b=>`<option value="${E(b)}">${E(b)}</option>`).join('');
    select.value=S.brand;
    if(S.brand&&S.brand!==prior)switchView();
  }).catch(()=>{});
}

function renderBase(){
  const initialBrands=BRAND_OPTIONS.length?BRAND_OPTIONS:(S.brand?[S.brand]:[]);
  const brands=initialBrands.map(b=>`<option value="${E(b)}" ${b===S.brand?'selected':''}>${E(b)}</option>`).join('');
  $('#qm').innerHTML=`<div class="qm-head"><div><div class="qm-title">🏷️ 报价管理</div><div class="qm-sub">FOB 报价、历史价格趋势与品牌报告</div></div><div class="qm-actions"><button class="qm-btn" id="qm-template">⇩ 下载模板</button><button class="qm-btn primary" id="qm-import">⇧ 导入报价</button></div></div><div class="qm-filter"><div class="qm-field"><label>品牌</label><select id="qm-brand">${brands}</select></div><div class="qm-field"><label>一级类目</label><select id="qm-type"><option value="">全部</option></select></div><div class="qm-field"><label>SKU / 关键词</label><input id="qm-key" value="${E(S.keyword)}" placeholder="搜索 SKU 或一级类目"></div><div class="qm-field"><label>开始日期</label><input type="date" id="qm-from" value="${E(S.from)}"></div><div class="qm-field"><label>结束日期</label><input type="date" id="qm-to" value="${E(S.to)}"></div></div><div class="qm-note">仅展示 SKU 主数据中已建档且未停产的商品；报价历史继续保留。FOB=0 表示未报价，不参与价格涨跌比较。</div><div class="qm-grid"><section class="qm-card"><div class="qm-card-h"><b>SKU 列表</b><div class="qm-list-tools"><span id="qm-count" class="qm-sub"></span><div class="qm-sort-buttons"><button type="button" class="qm-sort" id="qm-sort-up" aria-pressed="false">↑ 涨价 SKU</button><button type="button" class="qm-sort" id="qm-sort-down" aria-pressed="false">↓ 降价 SKU</button></div></div></div><div class="qm-table-wrap"><table class="qm-table"><thead><tr><th>SKU</th><th>一级类目</th><th>最新FOB</th><th>较上次报价</th><th>报价日期</th><th></th></tr></thead><tbody id="qm-body"></tbody></table></div></section><section class="qm-card" id="qm-right"></section></div>`;
  bind();
  localizeQuotation($('#qm'));
}

function bind(){
  [['qm-brand','brand'],['qm-type','type'],['qm-from','from'],['qm-to','to']].forEach(([id,k])=>$('#'+id).onchange=e=>{S[k]=e.target.value;if(k==='brand')S.type='';S.detail=null;S.detailKey='';switchView();});
  let t;$('#qm-key').oninput=e=>{clearTimeout(t);t=setTimeout(()=>{S.keyword=e.target.value.trim();S.detail=null;S.detailKey='';switchView();},220)};
  $('#qm-template').onclick=template;$('#qm-import').onclick=importModal;
  $('#qm-sort-up').onclick=()=>{S.sort=S.sort==='up'?'':'up';list();};
  $('#qm-sort-down').onclick=()=>{S.sort=S.sort==='down'?'':'down';list();};
}

function switchView(){
  const cached=summaryCache.get(summaryKey());
  if(cached){S.data=cached;renderSummary();load({useCache:false,background:true});}
  else{S.data=null;renderSkeleton();load({useCache:false,background:false});}
}

function renderSkeleton(){
  const body=$('#qm-body'),right=$('#qm-right'),count=$('#qm-count');if(!body||!right)return;
  count.innerHTML='<span class="qm-loading-tag">加载中…</span>';
  body.innerHTML=Array.from({length:7},()=>'<tr>'+Array.from({length:6},(_,i)=>`<td><div class="qm-skeleton qm-sk-line" style="width:${i===0?86:i===5?42:64}px">.</div></td>`).join('')+'</tr>').join('');
  right.innerHTML=`<div class="qm-report"><div class="qm-report-title"><div><div class="qm-skeleton qm-sk-line" style="width:120px;height:22px">.</div><div class="qm-skeleton qm-sk-line" style="width:150px;margin-top:9px">.</div></div></div><div class="qm-kpis">${Array.from({length:4},()=>'<div class="qm-skeleton qm-sk-card">.</div>').join('')}</div><div class="qm-skeleton" style="height:180px;border-radius:12px;margin-top:16px">.</div><div class="qm-two qm-section"><div class="qm-skeleton" style="height:120px;border-radius:12px">.</div><div class="qm-skeleton" style="height:120px;border-radius:12px">.</div></div></div>`;
  localizeQuotation($('#qm'));
}

async function load({useCache=false,background=false}={}){
  const key=summaryKey();
  if(useCache&&summaryCache.has(key)){S.data=summaryCache.get(key);renderSummary();return;}
  const seq=++loadSeq;
  try{
    const d=await call(summaryUrl());
    lruSet(summaryCache,key,d,SUMMARY_CACHE_MAX);
    if(seq!==loadSeq||key!==summaryKey()||!$('#qm'))return;
    S.data=d;renderSummary();
  }catch(e){
    if(seq!==loadSeq||key!==summaryKey()||!$('#qm'))return;
    if(!background&&!S.data){$('#qm-body').innerHTML='<tr><td colspan="6" class="qm-empty">加载失败：'+E(e.message)+'</td></tr>';$('#qm-right').innerHTML='<div class="qm-empty">加载失败：'+E(e.message)+'</div>';$('#qm-count').textContent='';localizeQuotation($('#qm'));}
  }
}

function renderSummary(){filters();list();report();localizeQuotation($('#qm'));}
function filters(){
  const d=S.data||{};
  const brands=BRAND_OPTIONS.length?BRAND_OPTIONS:(d.brands||[]);
  const currencyMap=d.brand_currencies||{};
  $('#qm-brand').innerHTML=brands.map(b=>`<option value="${E(b)}" ${b===S.brand?'selected':''}>${E(b)}${currencyMap[b]?' · '+E(currencyMap[b]):''}</option>`).join('');
  $('#qm-type').innerHTML='<option value="">全部</option>'+(d.product_types||[]).map(t=>`<option value="${E(t)}" ${t===S.type?'selected':''}>${E(t)}</option>`).join('');
}
function list(){
  const rows=(S.data&&S.data.rows)||[];
  const up=rows.filter(x=>typeof x.vs_previous_pct==='number'&&x.vs_previous_pct>0).length;
  const down=rows.filter(x=>typeof x.vs_previous_pct==='number'&&x.vs_previous_pct<0).length;
  $('#qm-count').textContent=qmLabel('共 ')+rows.length+qmLabel(' 个有效 SKU');
  for(const [mode,count,label] of [['up',up,'↑ '],['down',down,'↓ ']]){
    const button=$('#qm-sort-'+mode);
    if(!button)continue;
    button.textContent=label+qmLabel(mode==='up'?'涨价':'降价')+' '+count;
    button.classList.toggle('active',S.sort===mode);
    button.classList.toggle(mode,true);
    button.setAttribute('aria-pressed',String(S.sort===mode));
  }
  const sorted=[...rows].sort((a,b)=>{
    if(S.sort==='up'||S.sort==='down'){
      const qualifies=x=>typeof x.vs_previous_pct==='number'&&(S.sort==='up'?x.vs_previous_pct>0:x.vs_previous_pct<0);
      const aMatch=qualifies(a),bMatch=qualifies(b);
      if(aMatch!==bMatch)return aMatch?-1:1;
      if(aMatch&&bMatch){
        const difference=S.sort==='up'?b.vs_previous_pct-a.vs_previous_pct:a.vs_previous_pct-b.vs_previous_pct;
        if(difference)return difference;
      }
    }
    return String(a.psi_sku_code||a.sku_code).localeCompare(String(b.psi_sku_code||b.sku_code));
  });
  $('#qm-body').innerHTML=sorted.length?sorted.map(x=>`<tr data-s="${E(x.sku_code)}" data-b="${E(x.brand)}"><td>${E(x.psi_sku_code||x.sku_code)}</td><td>${E(x.product_type||'未分类')}</td><td class="qm-price">${quoteMoney(x.latest_price,x.currency,x.quote_status)}</td><td>${change(x.vs_previous_pct)}</td><td>${E(x.latest_date)}</td><td><span class="qm-link">查看</span></td></tr>`).join(''):'<tr><td colspan="6" class="qm-empty">暂无符合条件的有效 SKU 报价</td></tr>';
  $('#qm-body').querySelectorAll('tr[data-s]').forEach(tr=>tr.onclick=()=>sku(tr.dataset.s,tr.dataset.b));
}
function chart(points,ccy,field='avg_price'){
  if(!points||points.length<2)return '<div class="qm-empty">历史数据不足，暂无趋势图</div>';
  const v=points.map(p=>Number(p[field])).filter(Number.isFinite);if(v.length<2)return '<div class="qm-empty">历史数据不足，暂无趋势图</div>';
  const min=Math.min(...v),max=Math.max(...v),w=520,h=180,p=22,span=max-min||1,xy=v.map((n,i)=>[p+(w-p*2)*(i/(v.length-1)),h-p-(h-p*2)*((n-min)/span)]),path=xy.map((q,i)=>(i?'L':'M')+q[0].toFixed(1)+' '+q[1].toFixed(1)).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" class="qm-chart"><path d="${path}" fill="none" stroke="#238636" stroke-width="2.5"/>${xy.map(q=>`<circle cx="${q[0]}" cy="${q[1]}" r="3.5" fill="#238636"/>`).join('')}<text x="22" y="16" font-size="11" fill="#888">${E(ccy||'')}</text></svg>`;
}
function brief(r){
  if(typeof window.getLang==='function'&&window.getLang()==='en'){
    if(!r||!r.sku_count)return 'No quote data for this brand.';
    const trend=r.avg_change_pct==null?'not enough historical data to assess price direction':
      'the latest valid quote average '+(r.avg_change_pct>=0?'increased':'decreased')+' '+Math.abs(r.avg_change_pct).toFixed(2)+'% vs. the previous quote';
    const unquoted=r.no_quote_count?', including '+r.no_quote_count+' currently unquoted entries':'';
    const unlinked=r.unlinked_count?'; '+r.unlinked_count+' supplier part numbers are not linked to PSI SKUs':'';
    return (r.brand||S.brand)+' has '+r.sku_count+' quote entries and '+r.history_count+
      ' historical quote records'+unquoted+unlinked+'. Latest quote trend: '+trend+'.';
  }
  if(!r||!r.sku_count)return '当前品牌暂无报价数据。';
  const a=r.avg_change_pct==null?'暂无足够历史数据':`最新有效报价平均较上次${r.avg_change_pct>=0?'上涨':'下降'} ${Math.abs(r.avg_change_pct).toFixed(2)}%`;
  const n=r.no_quote_count?`，其中 ${r.no_quote_count} 个条目最新记录为未报价`:'';
  const u=r.unlinked_count?`，另有 ${r.unlinked_count} 条供应商料号尚未关联 PSI SKU`:'';
  return `${r.brand||S.brand} 当前覆盖 ${r.sku_count} 个报价条目，共 ${r.history_count} 条历史报价记录${n}${u}；${a}。`;
}
function mini(a,k){return(a||[]).length?a.map(x=>`<div style="display:flex;justify-content:space-between;font-size:12px;margin:8px 0"><span>${E(x.sku_code)}</span>${change(x[k])}</div>`).join(''):'<div class="qm-sub">暂无可比数据</div>';}
function report(){
  const d=S.data||{},r=d.report||{};
  $('#qm-right').innerHTML=`<div class="qm-report"><div class="qm-report-title"><div><div class="qm-brand">${E(r.brand||S.brand)} <span class="qm-badge">品牌报告</span></div><div class="qm-sub">自动生成 · 当前筛选口径</div></div><button class="qm-btn" id="qm-export">⇩ 导出品牌报告</button></div><div class="qm-kpis"><div class="qm-kpi"><span>报价条目</span><b>${r.sku_count||0}</b></div><div class="qm-kpi"><span>历史记录</span><b>${r.history_count||0}</b></div><div class="qm-kpi"><span>本月更新</span><b>${r.updated_this_month||0}</b></div><div class="qm-kpi"><span>当前未报价</span><b>${r.no_quote_count||0}</b></div></div><div class="qm-section"><h4>品牌报价趋势</h4>${chart(r.trend,r.currency)}</div><div class="qm-section"><div class="qm-mini"><h4>价格波动较大的 SKU</h4>${mini(r.top_movers,'vs_previous_pct')}</div></div><div class="qm-section"><h4>一级类目分布</h4>${Object.entries(r.product_types||{}).map(([k,v])=>`<div style="display:flex;justify-content:space-between;font-size:12px;margin:7px 0"><span>${E(k)}</span><b>${v}</b></div>`).join('')||'—'}</div><div class="qm-section qm-mini" data-qm-brief="1"><h4>品牌简报</h4><div style="font-size:13px;line-height:1.8;color:#555">${E(brief(r))}</div></div></div>`;
  $('#qm-export').onclick=exportReport;
  localizeQuotation($('#qm'));
}

async function sku(s,b){
  const key=detailKey(s,b);S.detailKey=key;
  const cached=detailCache.get(key);
  if(cached){S.detail=cached;renderSku();}
  else{$('#qm-right').innerHTML='<div class="qm-report"><div class="qm-skeleton qm-sk-line" style="width:150px;height:22px">.</div><div class="qm-kpis" style="margin-top:16px">'+Array.from({length:4},()=>'<div class="qm-skeleton qm-sk-card">.</div>').join('')+'</div><div class="qm-skeleton" style="height:180px;border-radius:12px;margin-top:16px">.</div></div>';}
  const seq=++detailSeq;
  try{
    const d=await call('/api/quotation-management/sku/'+encodeURIComponent(s)+'?brand='+encodeURIComponent(b));
    lruSet(detailCache,key,d,DETAIL_CACHE_MAX);
    if(seq!==detailSeq||S.detailKey!==key||!$('#qm'))return;
    S.detail=d;renderSku();
  }catch(e){if(seq===detailSeq&&S.detailKey===key&&!cached)$('#qm-right').innerHTML='<div class="qm-empty">加载失败：'+E(e.message)+'</div>';}
}
function renderSku(){
  const d=S.detail,h=d.history||[],l=h[0]||{},quotedHistory=h.filter(x=>x.quote_status!=='no_quote'&&x.quote_price!=null);
  $('#qm-right').innerHTML=`<div class="qm-report"><div class="qm-report-title"><div><div class="qm-brand">${E(d.sku_code)} <span class="qm-badge">${E(d.brand)}</span></div><div class="qm-sub">${d.match_status==='unlinked'?'供应商料号：'+E(d.supplier_part_no||d.sku_code)+' · 未关联 PSI SKU':'PSI SKU：'+E(d.psi_sku_code||d.sku_code)+' · 供应商料号：'+E(d.supplier_part_no||d.sku_code)} · ${E(l.product_type||'')} · ${E([l.model,l.spec].filter(Boolean).join(' / '))}</div></div><button class="qm-btn" id="qm-back">← 返回品牌报告</button></div><div class="qm-kpis"><div class="qm-kpi"><span>最新 FOB</span><b>${quoteMoney(l.quote_price,l.currency,l.quote_status)}</b></div><div class="qm-kpi"><span>记录日期</span><b style="font-size:15px">${E(l.quote_date||'—')}</b></div><div class="qm-kpi"><span>较上次报价</span><b style="font-size:16px">${l.vs_previous_pct==null?'—':l.vs_previous_pct.toFixed(2)+'%'}</b></div><div class="qm-kpi"><span>历史有效报价</span><b style="font-size:16px">${quotedHistory.length}</b></div></div><div class="qm-section"><h4>FOB 价格趋势</h4>${chart([...quotedHistory].reverse(),l.currency,'quote_price')}</div><div class="qm-section"><h4>历史报价记录</h4><div class="qm-table-wrap" style="max-height:280px"><table class="qm-table"><thead><tr><th>报价日期</th><th>FOB</th><th>币种</th><th>较上一有效报价</th><th>备注</th></tr></thead><tbody>${h.map(x=>`<tr><td>${E(x.quote_date)}</td><td>${quoteMoney(x.quote_price,x.currency,x.quote_status)}</td><td>${E(x.currency)}</td><td>${change(x.vs_previous_pct)}</td><td>${E(x.remark||'—')}</td></tr>`).join('')}</tbody></table></div></div></div>`;
  $('#qm-back').onclick=()=>{S.detail=null;S.detailKey='';report();};
  localizeQuotation($('#qm'));
}

function template(){
  const rows=[
    {[qmLabel('SKU')]:'M724',[qmLabel('品牌') ]:'Redragon',[qmLabel('产品类型') ]:qmLabel('鼠标'),[qmLabel('FOB价格') ]:58,[qmLabel('币种') ]:'RMB',[qmLabel('报价日期') ]:new Date().toISOString().slice(0,10),[qmLabel('备注') ]:''},
    {[qmLabel('SKU')]:'U905-128G',[qmLabel('品牌') ]:'Netac',[qmLabel('产品类型') ]:qmLabel('U盘'),[qmLabel('FOB价格') ]:10.5,[qmLabel('币种') ]:'USD',[qmLabel('报价日期') ]:new Date().toISOString().slice(0,10),[qmLabel('备注') ]:''}
  ];
  const ws=XLSX.utils.json_to_sheet(rows),wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,qmLabel('报价导入模板'));
  const suffix=typeof window.getLang==='function'&&window.getLang()==='en'?'Quote_Import_Template':typeof window.getLang==='function'&&window.getLang()==='id'?'Templat_Impor_Penawaran':'报价管理_导入模板';
  XLSX.writeFile(wb,suffix+'.xlsx');
}
function importModal(){
  const m=document.createElement('div');m.className='qm-modal';m.innerHTML=`<div class="qm-dialog"><h3>导入报价</h3><div class="qm-drop"><input type="file" id="qm-file" accept=".xlsx,.xls,.csv"><div class="qm-sub" style="margin-top:8px">字段：SKU、品牌、产品类型、FOB价格、币种、报价日期、备注（可选）</div><div class="qm-sub" style="margin-top:5px">FOB 填 0 = 当日未报价；会保留记录，但不会作为价格参与趋势或环比。</div></div><div style="margin-top:12px;font-size:13px">重复 SKU + 品牌 + 报价日期： <select id="qm-mode"><option value="skip">跳过已有记录</option><option value="overwrite">覆盖已有记录</option></select></div><div id="qm-preview" class="qm-sub" style="margin-top:8px"></div><div class="qm-dialog-actions"><button class="qm-btn" id="qm-cancel">取消</button><button class="qm-btn primary" id="qm-submit">开始导入</button></div></div>`;document.body.appendChild(m);let rows=[];
  localizeQuotation(m);
  $('#qm-cancel',m).onclick=()=>m.remove();
  $('#qm-file',m).onchange=async e=>{const f=e.target.files[0];if(!f)return;const wb=XLSX.read(await f.arrayBuffer(),{type:'array'});rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''});$('#qm-preview',m).textContent='已读取 '+rows.length+' 行，提交时整批校验。';};
  $('#qm-submit',m).onclick=async()=>{if(!rows.length)return alert('请先选择文件');try{const r=await call('/api/quotation-management/import','POST',{rows,duplicate_mode:$('#qm-mode',m).value});m.remove();alert(`导入完成：新增 ${r.inserted}，更新 ${r.updated}，跳过 ${r.skipped}，未报价 ${r.no_quote||0}`);summaryCache.clear();detailCache.clear();S.data=null;renderSkeleton();load({useCache:false,background:false});}catch(e){alert(e.message||'导入失败')}};
}
function exportReport(){
  const d=S.data||{},r=d.report||{},wb=XLSX.utils.book_new();
  const overview=[{
    [qmLabel('品牌')]:r.brand||S.brand,[qmLabel('币种')]:r.currency,[qmLabel('有效SKU数')]:r.sku_count,
    [qmLabel('未关联料号数')]:r.unlinked_count||0,[qmLabel('历史报价记录数')]:r.history_count,
    [qmLabel('有效报价记录')]:r.quoted_history_count,[qmLabel('当前未报价SKU')]:r.no_quote_count,
    [qmLabel('本月更新')]:r.updated_this_month,[qmLabel('较上次报价平均变化')]:r.avg_change_pct,[qmLabel('品牌简报')]:brief(r)
  }];
  const latest=(d.rows||[]).map(x=>({
    [qmLabel('供应商料号')]:x.supplier_part_no||x.sku_code,[qmLabel('PSI SKU')]:x.psi_sku_code||'',
    [qmLabel('关联状态')]:x.match_status==='unlinked'?qmLabel('未关联'):qmLabel('已关联'),[qmLabel('品牌')]:x.brand,
    [qmLabel('产品类型')]:x.product_type,[qmLabel('型号')]:x.model||'',[qmLabel('规格')]:x.spec||'',
    [qmLabel('最新FOB')]:x.quote_status==='no_quote'?qmLabel('未报价'):x.latest_price,
    [qmLabel('币种')]:x.currency,[qmLabel('报价日期')]:x.latest_date,[qmLabel('较上次报价')]:x.vs_previous_pct
  }));
  const changes=(r.top_movers||[]).map(x=>({
    [qmLabel('SKU')]:x.sku_code,[qmLabel('产品类型')]:x.product_type,[qmLabel('最新FOB')]:x.latest_price,[qmLabel('较上次报价')]:x.vs_previous_pct
  }));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(overview),qmLabel('品牌概览'));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(latest),qmLabel('最新报价'));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(changes),qmLabel('价格异动'));
  const prefix=typeof window.getLang==='function'&&window.getLang()==='en'?'Quote_Report_':typeof window.getLang==='function'&&window.getLang()==='id'?'Laporan_Penawaran_':'报价报告_';
  XLSX.writeFile(wb,`${prefix}${r.brand||S.brand}_${new Date().toISOString().slice(0,10)}.xlsx`);
}
async function prefetchDefault(){
  if(!canView())return;
  const key='Netac||||';if(summaryCache.has(key)||typeof window.api!=='function')return;
  try{const d=await call('/api/quotation-management/summary?brand=Netac');lruSet(summaryCache,key,d,SUMMARY_CACHE_MAX);}catch(_e){}
}

window.getQuotationManagementBrand=()=>S.brand||'Netac';
window.showQuotationManagement=show;
function boot(){
  css();nav();
  const n=$('#sidebar-nav');if(n)new MutationObserver(nav).observe(n,{childList:true,subtree:true});
  document.addEventListener('change',event=>{
    if(!event.target||event.target.id!=='lang-switcher'||!$('#qm'))return;
    const activeModal=!!document.querySelector('.qm-modal');
    // Run after the shell's own setLang handler. Keep the current quotation view
    // rather than following the previous main-app currentPage by mistake.
    queueMicrotask(()=>{
      if(activeModal){nav();return;}
      nav();
      show();
    });
  },true);
  const warm=()=>prefetchDefault();
  if('requestIdleCallback'in window)window.requestIdleCallback(warm,{timeout:1800});else setTimeout(warm,900);
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();

