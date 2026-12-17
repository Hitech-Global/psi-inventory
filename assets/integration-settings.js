/* Isolated integration settings component. Host supplies authenticated admin adapter and reference options. */
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PsiIntegrationSettings=factory()})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const labels={
 title:['MCP 连接中心','MCP connections','MCP · Integrasi'],subtitle:['将 PSI 数据安全连接到业务系统与 AI 工具','Securely connect PSI data to your apps and AI tools','Hubungkan data PSI ke aplikasi dan alat AI dengan aman'],
 capabilities:['数据能力','Data capabilities','Kapabilitas data'],connections:['应用访问凭证','App credentials','Kredensial aplikasi'],endpoint:['服务地址','Server endpoint','Alamat server'],copyEndpoint:['复制地址','Copy URL','Salin URL'],
 serviceChecking:['正在检查服务，休眠时可能需要唤醒…','Checking service; waking it if asleep…','Memeriksa layanan; mengaktifkan jika tertidur…'],serviceReady:['网关在线','Gateway online','Gateway online'],serviceStandby:['网关待命','Gateway on standby','Gateway siaga'],serviceUnknown:['状态暂未确认，点击刷新重试','Status unavailable','Status tidak tersedia'],
 copyConfig:['复制接入配置','Copy connection config','Salin konfigurasi'],configHint:['适用于支持 HTTP MCP 和自定义请求头的客户端。配置含访问密钥，请仅粘贴到受信任的客户端安全设置，不要发送到聊天中。','For clients supporting HTTP MCP with custom headers. Includes your secret; paste only into trusted client settings, never into chat.','Untuk klien HTTP MCP dengan header khusus. Berisi rahasia; tempel hanya di pengaturan klien tepercaya, jangan kirim ke chat.'],
 catalogDetail:['SKU · EAN · 品牌 · 类目','SKU · EAN · brand · category','SKU · EAN · merek · kategori'],inventoryDetail:['可用库存 · 在途库存','Available · in transit','Tersedia · dalam perjalanan'],wacDetail:['有效期间 · 历史成本 · 币种','Effective period · history · currency','Periode efektif · riwayat · mata uang'],salesDetail:['按国家汇总 · 平台 · 店铺','Country totals · platform · store','Total negara · platform · toko'],procurementDetail:['PO · PI · 批次 · ETA','PO · PI · batches · ETA','PO · PI · batch · ETA'],

 create:['新建连接','Create credential','Buat kredensial'],refresh:['刷新','Refresh','Muat ulang'],search:['搜索已加载的凭证','Search loaded credentials','Cari kredensial yang dimuat'],
 all:['全部状态','All statuses','Semua status'],active:['有效','Active','Aktif'],expired:['已过期','Expired','Kedaluwarsa'],revoked:['已撤销','Revoked','Dicabut'],
 loading:['加载中…','Loading…','Memuat…'],empty:['暂无凭证','No credentials yet','Belum ada kredensial'],noMatch:['没有匹配的凭证','No matching credentials','Tidak ada kredensial yang cocok'],
 retry:['重试','Retry','Coba lagi'],readFailed:['加载失败，已有数据保留。','Could not load. Existing data is retained.','Gagal memuat. Data sebelumnya tetap tersedia.'],
 loadMore:['加载更多','Load more','Muat lagi'],client:['系统标识','System identifier','ID sistem'],scopes:['数据权限','Data permissions','Izin data'],
 brands:['品牌','Brands','Merek'],locations:['国家与仓库','Country & warehouse','Negara & gudang'],countries:['销售数据国家权限','Sales country access','Akses negara penjualan'],
 ttl:['有效期','Expires in','Masa berlaku'],days:['天','days','hari'],cancel:['取消','Cancel','Batal'],issue:['创建连接','Create','Buat'],
 revoke:['撤销','Revoke','Cabut'],revokeTitle:['撤销凭证？','Revoke credential?','Cabut kredensial?'],revokeNote:['撤销后该凭证将立即失效，此操作不可恢复。','Access ends immediately. This cannot be undone.','Akses segera berakhir. Tindakan ini tidak dapat dibatalkan.'],
 secretTitle:['凭证已创建','Credential created','Kredensial dibuat'],secretNote:['密钥仅显示一次。请保存到接入系统的安全配置中，不要发给其他人。','Shown once. Store it in the connected system’s secure configuration. Do not share it.','Ditampilkan sekali. Simpan di konfigurasi aman sistem terhubung. Jangan bagikan.'],
 copy:['复制密钥','Copy secret','Salin rahasia'],copied:['已复制','Copied','Disalin'],copyFailed:['复制失败，请手动选中复制。','Copy failed. Select and copy manually.','Gagal menyalin. Pilih dan salin manual.'],
 done:['完成','Done','Selesai'],busy:['处理中…','Working…','Memproses…'],invalid:['请填写系统标识并选择所需的数据、品牌及范围。','Enter a system ID and select the required scopes, brands and access boundaries.','Isi ID sistem dan pilih izin, merek, serta batas akses.'],
 uncertain:['操作结果未确认。请先刷新并检查记录，不要重复创建。','Outcome unconfirmed. Refresh and check the list before repeating.','Hasil belum dikonfirmasi. Muat ulang dan periksa daftar sebelum mengulangi.'],
 revokeUncertain:['撤销结果未确认，请刷新核对。','Revocation unconfirmed. Refresh to verify.','Pencabutan belum dikonfirmasi. Muat ulang untuk memeriksa.'],
 costHint:['敏感成本数据，独立授权。','Sensitive cost data; separate permission.','Data biaya sensitif; izin terpisah.'],
 salesHint:['销售数据按国家授权，仓库权限不等于销售权限。','Sales access is country-level, independent of warehouse access.','Akses penjualan berdasarkan negara, terpisah dari akses gudang.'],
 locationHint:['按国家与仓库组合授权。','Grant access by exact country and warehouse pair.','Berikan akses berdasarkan pasangan negara dan gudang.'],
 sku:['SKU 主数据','SKU master','Master SKU'],inventory:['库存','Inventory','Stok'],wac:['WAC 成本','WAC cost','Biaya WAC'],sales:['销售数量','Sales quantity','Jumlah penjualan'],procurement:['采购及物流','Procurement & logistics','Pembelian & logistik'],
 readonly:['只读','Read-only','Hanya-baca'],expires:['到期时间','Expiry','Kedaluwarsa'],none:['无','None','Tidak ada'],referenceEmpty:['没有可授权选项','No available options','Tidak ada opsi yang tersedia'],
 draftRetained:['草稿已保留，下次创建可继续编辑。','Draft retained. Continue editing when you reopen.','Draf disimpan. Lanjutkan saat dibuka kembali.'],issueProcessed:['此请求已处理，密钥无法再次显示。请核对凭证，必要时撤销后重新创建。','This request was processed. The secret cannot be displayed again. Check the credential; revoke and recreate if needed.','Permintaan telah diproses. Rahasia tidak dapat ditampilkan lagi. Periksa kredensial; cabut dan buat ulang jika perlu.'],
 checking:['正在核对最新状态…','Checking latest status…','Memeriksa status terbaru…'],accessLost:['权限或会话已失效，请重新登录或联系管理员。','Access or session expired. Sign in again or contact an administrator.','Akses atau sesi berakhir. Masuk kembali atau hubungi administrator.'],
 referenceLoading:['正在加载授权选项…','Loading access options…','Memuat opsi akses…'],referenceFailed:['授权选项加载失败，请重试。','Access options could not load. Retry.','Opsi akses gagal dimuat. Coba lagi.'],
 leaveSecret:['请先确认已安全保存密钥。','Confirm that you saved the secret securely.','Pastikan rahasia sudah disimpan dengan aman.'],saved:['我已安全保存密钥','I have stored the secret securely','Saya telah menyimpan rahasia dengan aman'],
 loaded:['已加载凭证','Credentials loaded','Kredensial dimuat'],filtered:['匹配结果','Matches','Hasil cocok'],scopeCount:['项权限','scopes','izin'],noAccess:['暂无可用权限','No available access','Tidak ada akses tersedia']
 };
 const extraLabels={
 newConnection:['新建 MCP 连接','New MCP connection','Koneksi MCP baru'],
 formIntro:['为应用分配独立的只读数据访问权限。','Grant an app its own read-only access.','Berikan akses hanya-baca tersendiri untuk aplikasi.'],
 appChoice:['接入应用','Connect an app','Hubungkan aplikasi'],
 aftersales:['售后系统','After-sales','Purnajual'],ecommerce:['电商系统','E-commerce','E-commerce'],aiTool:['AI 工具','AI tool','Alat AI'],customApp:['自定义','Custom','Kustom'],
 brandSearch:['搜索品牌','Search brands','Cari merek'],selected:['已选','Selected','Dipilih'],
 summary:['授权摘要','Access summary','Ringkasan akses'],chooseId:['请填写系统标识（英文字母、数字、下划线或连字符）。','Enter a system ID using letters, numbers, underscores or hyphens.','Isi ID sistem dengan huruf, angka, garis bawah atau tanda hubung.'],
 chooseScope:['至少选择一项数据权限。','Select at least one data permission.','Pilih minimal satu izin data.'],
 chooseBrand:['请选择授权品牌。','Select the authorized brands.','Pilih merek yang diizinkan.'],
 chooseLocation:['请选择授权国家及仓库。','Select the authorized country and warehouse pairs.','Pilih pasangan negara dan gudang.'],
 chooseCountry:['请选择销售数据国家。','Select the countries for sales data.','Pilih negara untuk data penjualan.'],
 emptyGuide:['为售后、电商或 AI 工具创建第一个独立连接。','Create your first independent connection for an app or AI tool.','Buat koneksi mandiri pertama untuk aplikasi atau alat AI.']
 };
 Object.assign(labels,extraLabels);
 const scopeKeys={'sku:read':'sku','inventory:read':'inventory','wac:read':'wac','sales:read':'sales','procurement:read':'procurement'};
 const MCP_URL='https://psi-mcp-gateway.onrender.com/mcp';
 function buildConnectionConfig(token){
  if(typeof token!=='string'||!/^psi_v1\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(token))throw Error('INVALID_TOKEN');
  return JSON.stringify({mcpServers:{psi:{type:'http',url:MCP_URL,headers:{Authorization:'Bearer '+token}}}},null,2);
 }
 const locScopes=new Set(['inventory:read','wac:read','procurement:read']);
 function credentialStatus(r,now){return r.active!==true?'revoked':Number(r.expires_at_ms)<=now?'expired':'active'}
 function filterRows(rows,search,status,now){
  const q=search.trim().toLowerCase();
  return rows.filter(r=>(status==='all'||credentialStatus(r,now)===status)&&(!q||[r.client_id,r.credential_id,...(r.brands||[]),...(r.scopes||[])].join(' ').toLowerCase().includes(q)));
 }
 function buildPayload(draft){
  const scopes=[...draft.scopes],brands=[...draft.brands],locations=scopes.some(s=>locScopes.has(s))?[...draft.locations]:[],countries=scopes.includes('sales:read')?[...draft.countries]:[];
  if(!/^[A-Za-z0-9_-]{1,100}$/.test(draft.client_id.trim())||!scopes.length||scopes.some(s=>!Object.hasOwn(scopeKeys,s))||!brands.length||(scopes.some(s=>locScopes.has(s))&&!locations.length)||(scopes.includes('sales:read')&&!countries.length)||![7,30,90].includes(draft.days))return null;
  return {client_id:draft.client_id.trim(),scopes,brands,locations,countries,ttl_ms:draft.days*86400000};
 }
 // Explicit metadata projection: never retain tokens, hashes, drafts or arbitrary response fields.
 function safeRows(input){
  if(!Array.isArray(input)||input.length>50)throw Error('INVALID_LIST');
  const string=v=>typeof v==='string'&&v.length>0&&v.length<=150;
  const strings=v=>Array.isArray(v)&&v.length<=100&&v.every(string);
  return input.map(r=>{
   if(!r||!string(r.credential_id)||!string(r.client_id)||typeof r.active!=='boolean'||!Number.isFinite(Number(r.expires_at_ms))||!strings(r.brands)||!strings(r.scopes)||!strings(r.countries||[])||!Array.isArray(r.locations||[])||(r.locations||[]).length>100||(r.locations||[]).some(l=>!l||!string(l.country)||!string(l.warehouse)))throw Error('INVALID_LIST');
   return {credential_id:r.credential_id,client_id:r.client_id,active:r.active,expires_at_ms:Number(r.expires_at_ms),brands:[...r.brands],scopes:[...r.scopes],countries:[...(r.countries||[])],locations:(r.locations||[]).map(l=>({country:l.country,warehouse:l.warehouse}))};
  });
 }
 function mount(host,{adapter,reference,language='zh',now=Date.now,clipboard,viewState,warmSnapshot}={}){
  if(!host||!adapter||['list','issue','revoke'].some(k=>typeof adapter[k]!=='function'))throw new TypeError('integration settings requires an admin adapter');
  const doc=host.ownerDocument,win=doc.defaultView;
  let lang=['en','id'].includes(language)?language:'zh',rows=[],offset=0,hasMore=false,query=typeof viewState?.query==='string'?viewState.query.slice(0,150):'',status=['all','active','expired','revoked'].includes(viewState?.status)?viewState.status:'all',loading=false,writing=false,blocked=false,destroyed=false,request=0,controller=null,lastError=false,dialogKind='',secret=null,returnFocus=null,pendingDraft=null,captureDraft=null,issueRequestId=null,uncertainDraft=false;
  let refReady=reference!==undefined,refRequest=0,refController=null;reference=reference||{};
  let verified=false,accessLost=false,updatedAt=0,lastSignature=null,healthController=null,healthSeq=0;
  const rowNodes=new Map();
  if(warmSnapshot&&Number.isFinite(warmSnapshot.updatedAt)&&now()>=warmSnapshot.updatedAt&&now()-warmSnapshot.updatedAt<=30000){try{rows=safeRows(warmSnapshot.rows);offset=rows.length;hasMore=rows.length===50;updatedAt=warmSnapshot.updatedAt}catch(_){rows=[];}}
  function loseAccess(){accessLost=true;writing=false;verified=false;refReady=false;rows=[];offset=0;hasMore=false;updatedAt=0;pendingDraft=null;captureDraft=null;issueRequestId=null;uncertainDraft=false;controller?.abort();refController?.abort();healthController?.abort();healthSeq++;request++;refRequest++;loading=false;lastError=true;refNotice.hidden=true;reference={};renderCapabilities();serviceLabel.textContent=t('serviceUnknown');serviceLabel.dataset.state='unknown';endpointCopy.disabled=true;dialogKind='';secret=null;if(dialog.open)dialog.close();dialog.replaceChildren();renderList();setLive(t('accessLost'),true);}
  const t=k=>labels[k]?.[lang==='en'?1:lang==='id'?2:0]||k;
  const el=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
  const button=(key,fn,cls='psi-int-btn')=>{const b=el('button',cls,t(key));b.type='button';b.addEventListener('click',fn);return b};
  const root=el('section','psi-int');root.setAttribute('aria-label',t('title'));host.replaceChildren(root);
  const header=el('header','psi-int-header'),heading=el('div');heading.append(el('h1','',t('title')),el('p','psi-int-muted',t('subtitle')));header.append(heading);
  const actions=el('div','psi-int-actions'),refresh=button('refresh',()=>load(false)),create=button('create',openCreate,'psi-int-btn psi-int-primary');actions.append(refresh);header.append(actions);root.append(header);
  const service=el('div','psi-int-service'),serviceInfo=el('div','psi-int-service-info'),serviceLabel=el('span','psi-int-service-state',t('serviceChecking'));
  serviceLabel.setAttribute('role','status');serviceLabel.dataset.state='checking';serviceInfo.append(serviceLabel,el('span','psi-int-muted',t('endpoint')),el('code','psi-int-endpoint',MCP_URL));
  const endpointCopy=button('copyEndpoint',async()=>{try{await (clipboard||(v=>win.navigator.clipboard.writeText(v)))(MCP_URL);if(!destroyed&&!accessLost)endpointCopy.textContent=t('copied')}catch(_){if(!destroyed&&!accessLost)endpointCopy.textContent=t('copyFailed')}});
  service.append(serviceInfo,endpointCopy);root.append(service);
  const caps=el('section','psi-int-capabilities');caps.append(el('h3','psi-int-section-title',t('capabilities')));
  const capabilityList=el('div','psi-int-capability-list');caps.append(capabilityList);
  const detailKeys={sku:'catalogDetail',inventory:'inventoryDetail',wac:'wacDetail',sales:'salesDetail',procurement:'procurementDetail'};
  function renderCapabilities(){
   capabilityList.replaceChildren();
   const allowed=Array.isArray(reference.available_scopes)?reference.available_scopes:refReady?Object.keys(scopeKeys):[];
   for(const [scope,key] of Object.entries(scopeKeys)){if(!allowed.includes(scope))continue;const line=el('div','psi-int-capability'),info=el('div');info.append(el('strong','',t(key)),el('p','psi-int-muted',t(detailKeys[key])));line.append(info,el('span','psi-int-meta',t('readonly')));capabilityList.append(line);}
   caps.hidden=!capabilityList.childElementCount;
  }
  renderCapabilities();
  const connectionHeader=el('div','psi-int-connection-header');connectionHeader.append(el('h3','psi-int-section-title',t('connections')),create);root.append(connectionHeader);
  async function checkHealth(){
   if(destroyed||accessLost)return;
   healthController?.abort();healthController=new win.AbortController();const seq=++healthSeq;
   serviceLabel.textContent=t('serviceChecking');serviceLabel.dataset.state='checking';
   try{const result=typeof adapter.health==='function'?await adapter.health({signal:healthController.signal}):null;
    if(destroyed||accessLost||seq!==healthSeq)return;
    const state=['ok','standby'].includes(result?.status)?result.status:'unknown';serviceLabel.dataset.state=state;serviceLabel.textContent=t(state==='ok'?'serviceReady':state==='standby'?'serviceStandby':'serviceUnknown');
   }catch(_){if(!destroyed&&!accessLost&&seq===healthSeq){serviceLabel.dataset.state='unknown';serviceLabel.textContent=t('serviceUnknown')}}
  }
  refresh.addEventListener('click',checkHealth);
  const tools=el('div','psi-int-toolbar'),search=el('input','psi-int-search');search.type='search';search.value=query;search.maxLength=150;search.placeholder=t('search');search.setAttribute('aria-label',t('search'));
  const filter=el('select','psi-int-select');filter.setAttribute('aria-label',t('all'));for(const k of ['all','active','expired','revoked']){const o=el('option','',t(k));o.value=k;filter.append(o)}filter.value=status;tools.append(search,filter);root.append(tools);
  const live=el('div','psi-int-live');live.setAttribute('role','status');live.setAttribute('aria-live','polite');root.append(live);
  const refNotice=el('div','psi-int-live');refNotice.setAttribute('role','status');refNotice.hidden=true;const refMessage=el('span');const retryRef=button('retry',()=>loadReference());retryRef.hidden=true;refNotice.append(refMessage,retryRef);root.append(refNotice);
  const list=el('div','psi-int-list');list.setAttribute('aria-busy','false');root.append(list);
  const more=button('loadMore',()=>load(true));more.hidden=true;root.append(more,caps);
  const dialog=el('dialog','psi-int-dialog');dialog.setAttribute('aria-labelledby','psi-int-dialog-title');root.append(dialog);
  const setLive=(message,error=false)=>{live.hidden=!message;live.textContent=message;live.classList.toggle('psi-int-error',error)};
  function controls(){refresh.disabled=writing||accessLost;create.disabled=writing||blocked||!refReady||!verified||accessLost||loading&&rows.length===0;more.disabled=loading||writing||!verified||accessLost;for(const b of list.querySelectorAll('[data-credential-id]'))b.disabled=writing||blocked||!verified||accessLost||b.dataset.revoked==='true';more.hidden=!hasMore;list.setAttribute('aria-busy',String(loading));}
  async function loadReference(){
   if(destroyed||accessLost||typeof adapter.reference!=='function')return;
   refController?.abort();refController=new win.AbortController();const seq=++refRequest;
   refReady=false;refNotice.hidden=false;refMessage.textContent=t('referenceLoading');retryRef.hidden=true;controls();
   try{
    const r=await adapter.reference({signal:refController.signal});
    if(destroyed||seq!==refRequest)return;
    if(!r||!Array.isArray(r.brands)||!Array.isArray(r.locations)||!Array.isArray(r.countries))throw Error('INVALID_REFERENCE');
    reference=r;refReady=true;refNotice.hidden=true;renderCapabilities();
   }catch(e){if(destroyed||seq!==refRequest)return;if(e?.status===401||e?.status===403){loseAccess();return}refMessage.textContent=t('referenceFailed');retryRef.hidden=false;}
   finally{if(!destroyed&&seq===refRequest)controls();}
  }
  function renderList(){
   const matches=filterRows(rows,query,status,now());const signature=JSON.stringify([matches,matches.map(r=>credentialStatus(r,now())),matches.length?null:[loading,lastError,rows.length]]);
   const focused=list.contains(doc.activeElement)?doc.activeElement.dataset.credentialId:null;
   if(signature!==lastSignature){lastSignature=signature;
   const wanted=new Set(matches.map(r=>r.credential_id));
   for(const [id,entry] of rowNodes){if(!wanted.has(id)){entry.node.remove();rowNodes.delete(id)}}
   const empty=list.querySelector('.psi-int-empty');
   if(!matches.length){
    const message=t(loading?'loading':lastError?'readFailed':rows.length?'noMatch':'empty');
    if(empty)empty.textContent=message;else list.append(el('p','psi-int-empty',message));
    if(verified&&!rows.length&&!lastError&&!loading){const target=list.querySelector('.psi-int-empty');target.replaceChildren(el('span','',message),el('small','psi-int-empty-guide',t('emptyGuide')))}
   }else if(empty)empty.remove();
   let cursor=list.firstElementChild;
   for(const r of matches){
    const state=credentialStatus(r,now()),key=JSON.stringify([r,state]);
    const previous=rowNodes.get(r.credential_id);
    if(previous&&previous.key===key){
     if(previous.node!==cursor)list.insertBefore(previous.node,cursor);
     cursor=previous.node.nextElementSibling;continue;
    }
    const card=el('article','psi-int-row'),info=el('div','psi-int-info'),top=el('div','psi-int-row-title');
    top.append(el('strong','',r.client_id),el('span','psi-int-status psi-int-status-'+state,t(state)));info.append(top);
    const scopeText=(r.scopes||[]).map(s=>t(scopeKeys[s]||s)).join(' · ');
    info.append(el('p','psi-int-muted',scopeText||t('noAccess')),el('p','psi-int-meta',(r.brands||[]).join(' · ')));
    const locations=(r.locations||[]).map(l=>l.country+' / '+l.warehouse),countries=r.countries||[];
    if(locations.length)info.append(el('p','psi-int-meta',t('locations')+': '+locations.join(' · ')));
    if(countries.length)info.append(el('p','psi-int-meta',t('countries')+': '+countries.join(' · ')));
    const expiry=new Date(r.expires_at_ms);info.append(el('p','psi-int-meta',t('expires')+': '+(Number.isFinite(expiry.getTime())?expiry.toLocaleString(lang==='zh'?'zh-CN':lang==='id'?'id-ID':'en-GB'):'—')));
    const revoke=button('revoke',()=>openRevoke(r),'psi-int-btn psi-int-quiet');revoke.disabled=writing||blocked||state==='revoked';revoke.setAttribute('aria-label',t('revoke')+' '+r.client_id);revoke.dataset.credentialId=r.credential_id;revoke.dataset.revoked=String(state==='revoked');
    card.append(info,revoke);
    if(previous){if(previous.node===cursor)cursor=cursor.nextElementSibling;previous.node.remove()}
    list.insertBefore(card,cursor);rowNodes.set(r.credential_id,{key,node:card});
    cursor=card.nextElementSibling;
   }
   }
   tools.hidden=verified&&!rows.length&&!lastError;controls();
   if(focused){const target=Array.from(list.querySelectorAll('button')).find(b=>b.dataset.credentialId===focused&&!b.disabled);(target||search).focus();}
   if(!loading&&!lastError&&!blocked){setLive(rows.length?(query||status!=='all'?t('filtered')+' '+matches.length+' / '+rows.length:t('loaded')+' '+rows.length):'');live.hidden=!live.textContent;}
  }
  async function load(append=false){
   if(destroyed||accessLost||writing||(append&&(loading||!hasMore||!verified)))return;
   controller?.abort();controller=new win.AbortController();const seq=++request,start=append?offset:0;
   loading=true;lastError=false;verified=false;live.hidden=false;setLive(t(rows.length?'checking':'loading'));renderList();
   try{
    const result=await adapter.list({limit:50,offset:start,signal:controller.signal});
    if(destroyed||seq!==request)return;
    const clean=safeRows(result);
    const next=append?[...rows,...clean]:clean;
    rows=[...new Map(next.map(r=>[r.credential_id,r])).values()];offset=start+result.length;hasMore=result.length===50;blocked=false;verified=true;updatedAt=now();
   }catch(e){if(destroyed||seq!==request)return;if(e?.status===401||e?.status===403){loseAccess();return}lastError=true;setLive(t('readFailed'),true);}
   finally{if(!destroyed&&seq===request){loading=false;renderList();}}
  }
  function closeDialog(){if(writing)return;if(dialogKind==='create'&&captureDraft){pendingDraft=captureDraft();}captureDraft=null;secret=null;dialogKind='';dialog.close();dialog.replaceChildren();if(returnFocus?.isConnected)returnFocus.focus();else create.focus();}
  dialog.addEventListener('cancel',e=>{e.preventDefault();if(!writing&&dialogKind!=='secret')closeDialog();});
  function show(title,body,footer,focus){if(!dialog.open)returnFocus=doc.activeElement;dialog.replaceChildren();dialog.setAttribute('aria-busy','false');const h=el('h2','',''+title);h.id='psi-int-dialog-title';dialog.append(h,body,footer);if(!dialog.open)dialog.showModal();focus?.focus();}
  function setDialogBusy(v){writing=v;controls();for(const n of dialog.querySelectorAll('button,input,select'))n.disabled=v;dialog.setAttribute('aria-busy',String(v));}
  function beginWrite(){controller?.abort();request++;loading=false;verified=false;updatedAt=0;setDialogBusy(true)}
  function writeFailed(message){writing=false;blocked=true;dialogKind='';secret=null;dialog.close();dialog.replaceChildren();renderList();setLive(t(message),true);refresh.focus();}
  function openCreate(){
   if(writing||blocked||destroyed||!refReady||!verified||accessLost)return;
   dialogKind='create';
   dialog.classList.add('psi-int-create-dialog');
   const form=el('form','psi-int-form'),footer=el('div','psi-int-dialog-actions');form.id='psi-int-create-form';form.classList.add('psi-int-create-form');
   form.addEventListener('submit',e=>{e.preventDefault();submit()});
   const input=el('input','psi-int-input');input.maxLength=100;input.autocomplete='off';input.spellcheck=false;input.required=true;input.id='psi-int-client';
   const label=el('label','psi-int-label',t('client'));label.htmlFor=input.id;
   form.append(el('p','psi-int-muted psi-int-intro',t('formIntro')));
   const presetSection=el('div','psi-int-presets-section'),presetLabel=el('div','psi-int-label',t('appChoice')),presets=el('div','psi-int-presets');
   presetSection.append(presetLabel,presets);form.append(presetSection);
   const identity=el('div','psi-int-identity');identity.append(label,input);form.append(identity);input.placeholder='aftersales-catalog';
   const saved=pendingDraft;pendingDraft=null;
   if(saved&&uncertainDraft)form.append(el('p','psi-int-error',t('uncertain')));
   const draft={client_id:saved?.client_id||'',scopes:new Set(saved?.scopes||[]),brands:new Set(saved?.brands||[]),locations:new Set(),countries:new Set(saved?.countries||[]),days:saved?.ttl_ms? saved.ttl_ms/86400000:30};
   input.value=draft.client_id;
   for(const l of reference.locations||[])if(saved?.locations.some(s=>s.country===l.country&&s.warehouse===l.warehouse))draft.locations.add(l);
   const group=(name,options,selection,describe)=>{
    const f=el('fieldset','psi-int-fieldset psi-int-fieldset-'+name);f.append(el('legend','',t(name)));
    const grid=el('div','psi-int-options psi-int-options-'+name),entries=[];
    if(name==='brands'){
     const search=el('input','psi-int-input psi-int-brand-search');search.type='search';search.placeholder=t('brandSearch');search.setAttribute('aria-label',t('brandSearch'));
     const filter=()=>{const q=search.value.trim().toLowerCase();let visible=0;for(const entry of entries){entry.node.hidden=!!q&&!entry.text.includes(q)&&!entry.box.checked;if(!entry.node.hidden)visible++}emptySearch.hidden=visible!==0;};
     const emptySearch=el('p','psi-int-muted psi-int-search-empty',t('noMatch'));emptySearch.hidden=true;
     search.addEventListener('input',filter);f.append(search,emptySearch);
    }
    f.append(grid);
    if(!options.length)f.append(el('p','psi-int-muted',t('referenceEmpty')));
    for(const option of options){
     const lab=el('label','psi-int-check'),box=el('input');box.type='checkbox';box.checked=selection.has(option.value);const desc=el('span');desc.append(el('span','',option.label));if(describe&&option.hint)desc.append(el('small','psi-int-muted',option.hint));
     lab.append(box,desc);grid.append(lab);entries.push({node:lab,text:option.label.toLowerCase(),box});box.addEventListener('change',()=>{if(box.checked)selection.add(option.value);else selection.delete(option.value);validate()});
    }return f;
   };
   const allowedScopes=Array.isArray(reference.available_scopes)?new Set(reference.available_scopes):new Set(Object.keys(scopeKeys));
   for(const s of draft.scopes)if(!allowedScopes.has(s))draft.scopes.delete(s);
   for(const b of draft.brands)if(!(reference.brands||[]).includes(b))draft.brands.delete(b);
   for(const country of draft.countries)if(!(reference.countries||[]).includes(country))draft.countries.delete(country);
   const presetDefs=[['aftersales','aftersales-catalog'],['ecommerce','ecommerce'],['aiTool','ai-tool'],['customApp','']];
   let chosen=presetDefs.find(([k,id])=>id&&id===input.value)?.[0]||'';
   const presetButtons=new Map();
   function syncPreset(){for(const [key,b] of presetButtons)b.setAttribute('aria-pressed',String(key===chosen))}
   for(const [key,id] of presetDefs){
    const b=button(key,()=>{
     chosen=key;if(id)input.value=id;
     // Suggest only a nonfinancial SKU grant, and only if no grants have been selected.
     if(id&&!draft.scopes.size&&allowedScopes.has('sku:read')){draft.scopes.add('sku:read');const first=scopes.querySelector('[data-scope="sku:read"]');if(first)first.checked=true;}
     if(!id)input.focus();syncPreset();validate();
    },'psi-int-preset');presetButtons.set(key,b);presets.append(b);
   }
   syncPreset();
   const hints={sku:'catalogDetail',inventory:'inventoryDetail',wac:'costHint',sales:'salesDetail',procurement:'procurementDetail'};
   const scopeOptions=Object.entries(scopeKeys).filter(([value])=>allowedScopes.has(value)).map(([value,k])=>({value,label:t(k),hint:t(hints[k])}));
   const scopes=group('scopes',scopeOptions,draft.scopes,true);
   Array.from(scopes.querySelectorAll('input[type=checkbox]')).forEach((box,i)=>box.dataset.scope=scopeOptions[i].value);
   form.append(scopes);
   const brands=group('brands',(reference.brands||[]).map(v=>({value:v,label:v})),draft.brands);form.append(brands);
   const locations=group('locations',(reference.locations||[]).map(v=>({value:v,label:v.country+' / '+v.warehouse})),draft.locations);locations.append(el('p','psi-int-muted',t('locationHint')));form.append(locations);
   const countries=group('countries',(reference.countries||[]).map(v=>({value:v,label:v})),draft.countries);countries.append(el('p','psi-int-muted',t('salesHint')));form.append(countries);
   const ttl=el('select','psi-int-select');ttl.id='psi-int-ttl';for(const d of [7,30,90]){const o=el('option','',d+' '+t('days'));o.value=String(d);ttl.append(o)}ttl.value=String(draft.days);const ttlLabel=el('label','psi-int-label',t('ttl'));ttlLabel.htmlFor=ttl.id;const validity=el('div','psi-int-validity');validity.append(ttlLabel,ttl);form.append(validity);
   const summary=el('div','psi-int-summary'),summaryTitle=el('strong','',t('summary')),summaryText=el('p','psi-int-muted');summary.append(summaryTitle,summaryText);summary.setAttribute('aria-live','polite');form.append(summary);const error=el('p','psi-int-muted psi-int-validation');error.setAttribute('aria-live','polite');form.append(error);
   const cancel=button('cancel',closeDialog),save=button('issue',()=>{},'psi-int-btn psi-int-primary');save.type='submit';save.setAttribute('form',form.id);footer.append(cancel,save);
   input.addEventListener('input',()=>{chosen=presetDefs.find(([k,id])=>id&&id===input.value)?.[0]||'customApp';syncPreset();validate()});ttl.addEventListener('change',validate);
   function snapshot(){return {client_id:input.value,scopes:[...draft.scopes],brands:[...draft.brands],locations:[...draft.locations],countries:[...draft.countries],ttl_ms:Number(ttl.value)*86400000}}
   captureDraft=snapshot;
   function payload(){draft.client_id=input.value;draft.days=Number(ttl.value);return buildPayload(draft)}
   function validate(){
    locations.hidden=!Array.from(draft.scopes).some(s=>locScopes.has(s));countries.hidden=!draft.scopes.has('sales:read');
    const data=payload();save.disabled=writing||!data;
    const parts=[input.value.trim()||t('none'),[...draft.scopes].map(s=>t(scopeKeys[s])).join('、')||t('none'),t('brands')+': '+([...draft.brands].join(', ')||t('none'))];
    if(!locations.hidden)parts.push(t('locations')+': '+([...draft.locations].map(l=>l.country+' / '+l.warehouse).join(', ')||t('none')));
    if(!countries.hidden)parts.push(t('countries')+': '+([...draft.countries].join(', ')||t('none')));
    parts.push(ttl.value+' '+t('days'),t('readonly'));summaryText.textContent=parts.join(' · ');
    const reason=!/^[A-Za-z0-9_-]{1,100}$/.test(input.value.trim())?'chooseId':!draft.scopes.size?'chooseScope':!draft.brands.size?'chooseBrand':!locations.hidden&&!draft.locations.size?'chooseLocation':!countries.hidden&&!draft.countries.size?'chooseCountry':!data?'invalid':'';
    error.textContent=reason&&!writing&&(input.value||draft.scopes.size||draft.brands.size)?t(reason):'';error.hidden=!error.textContent;
   }
   async function submit(){
    if(writing||destroyed||!verified||accessLost)return;const data=payload();if(!data){validate();return}
    if(!issueRequestId){issueRequestId=Array.from(win.crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');}
    pendingDraft=data;captureDraft=null;beginWrite();save.textContent=t('busy');
    try{
     const result=await adapter.issue({...data,issue_request_id:issueRequestId});
     if(destroyed||accessLost)return;
     if(!result||typeof result.token!=='string'||!result.token||typeof result.credential_id!=='string')throw Error('INVALID_ISSUE_RESULT');
     pendingDraft=null;issueRequestId=null;uncertainDraft=false;writing=false;controls();openSecret(result.token);
     await load(false);
    }catch(e){if(!destroyed&&!accessLost){if(e?.status===401||e?.status===403){loseAccess();return}uncertainDraft=true;if(e?.code==='ISSUE_ALREADY_PROCESSED'){pendingDraft=null;issueRequestId=null;uncertainDraft=false;writeFailed('issueProcessed')}else writeFailed('uncertain')}}
   }
   show(t('newConnection'),form,footer,input);validate();
  }
  function openSecret(token){
   dialog.classList.remove('psi-int-create-dialog');dialogKind='secret';secret=token;const body=el('div','psi-int-form');body.append(el('p','psi-int-muted',t('secretNote')));
   const field=el('textarea','psi-int-secret');field.readOnly=true;field.rows=3;field.value=secret;field.setAttribute('aria-label',t('secretTitle'));field.autocomplete='off';field.spellcheck=false;body.append(field);
   const feedback=el('p','psi-int-muted');feedback.setAttribute('role','status');body.append(el('p','psi-int-muted',t('configHint')),feedback);
   const label=el('label','psi-int-check'),check=el('input');check.type='checkbox';label.append(check,el('span','',t('saved')));body.append(label);
   const footer=el('div','psi-int-dialog-actions'),copy=button('copy',async()=>{try{const fn=clipboard||(v=>win.navigator.clipboard.writeText(v));await fn(secret);if(!destroyed&&dialogKind==='secret')feedback.textContent=t('copied')}catch(e){if(!destroyed&&dialogKind==='secret'){feedback.textContent=t('copyFailed');field.focus();field.select()}}});
   const done=button('done',()=>{if(check.checked){field.value='';closeDialog()}},'psi-int-btn psi-int-primary');done.disabled=true;check.addEventListener('change',()=>{done.disabled=!check.checked});const copyConfig=button('copyConfig',async()=>{try{const config=buildConnectionConfig(secret);await (clipboard||(v=>win.navigator.clipboard.writeText(v)))(config);if(!destroyed&&dialogKind==='secret')feedback.textContent=t('copied')}catch(_){if(!destroyed&&dialogKind==='secret'){feedback.textContent=t('copyFailed');try{field.value=buildConnectionConfig(secret)}catch(_){field.value=secret}field.focus();field.select()}}});
   footer.append(copy,copyConfig,done);show(t('secretTitle'),body,footer,copyConfig);
  }
  function openRevoke(r){
   if(writing||blocked||destroyed||!verified||accessLost)return;
   dialog.classList.remove('psi-int-create-dialog');dialogKind='revoke';const body=el('div','psi-int-form');body.append(el('strong','',r.client_id),el('p','psi-int-muted',t('revokeNote')));
   const footer=el('div','psi-int-dialog-actions'),cancel=button('cancel',closeDialog),confirm=button('revoke',async()=>{
    if(writing||destroyed||!verified||accessLost)return;beginWrite();confirm.textContent=t('busy');
    try{await adapter.revoke(r.credential_id);if(destroyed||accessLost)return;writing=false;closeDialog();await load(false)}
    catch(e){if(!destroyed&&!accessLost){if(e?.status===401||e?.status===403)loseAccess();else writeFailed('revokeUncertain')}}
   },'psi-int-btn psi-int-danger');footer.append(cancel,confirm);show(t('revokeTitle'),body,footer,cancel);
  }
  search.addEventListener('input',()=>{query=search.value;renderList()});
  filter.addEventListener('change',()=>{status=filter.value;renderList()});
  root.addEventListener('keydown',e=>{if(e.key==='/'&&!dialog.open&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){e.preventDefault();search.focus()}});
  load(false);if(!refReady)loadReference();checkHealth();
  return Object.freeze({refresh:()=>load(false),getViewState:()=>({query,status}),getWarmSnapshot:()=>!accessLost&&verified&&!blocked&&!writing&&!loading&&updatedAt>0&&rows.length<=50?{rows:safeRows(rows),updatedAt}:null,canLeave:()=>!writing&&dialogKind!=='secret'&&dialogKind!=='create',destroy(){destroyed=true;controller?.abort();refController?.abort();healthController?.abort();healthSeq++;request++;refRequest++;secret=null;pendingDraft=null;captureDraft=null;issueRequestId=null;if(dialog.open)dialog.close();rowNodes.clear();host.replaceChildren();}});
 }
 return {mount,buildPayload,filterRows,credentialStatus,labels,safeRows,buildConnectionConfig,MCP_URL};
});
