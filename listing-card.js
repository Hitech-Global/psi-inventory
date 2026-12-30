'use strict';

// Explicit field allowlist for external and personal Feishu cards.
module.exports=function listingCard(batchNo,ctx,lang,mode,change,labels){
  const tr=(zh,en)=>lang==='zh'?zh:en;
  const safe=x=>String(x??'').replace(/[\r\n]+/g,' ').replace(/[<>]/g,'').replace(/([\\*_`[\]()])/g,'\\$1').slice(0,110);
  const elements=[];
  const line=content=>elements.push({tag:'markdown',content,text_size:'normal_v2'});
  const eta=ctx.plan_date||tr('待确认','TBD');
  const done=ctx.listing_status==='listed', ready=ctx.listing_status==='ready';
  const stage=ctx.stage,changed=change&&change.oldStatus!==change.newStatus;
  const moved=change&&change.previousEta!==undefined&&change.previousEta!==ctx.plan_date;
  const shipping=change?.statusType==='logistics';
  const status=shipping?labels.logistics:labels.listing;
  const title=changed?status(lang,change.newStatus):moved?tr('预计到港变更','Port ETA updated'):
    done?tr('已上架','Listed'):tr('上架准备','Listing preparation');
  if(changed)line(safe(status(lang,change.oldStatus))+' → **'+safe(title)+'**');
  if(moved){
    const days=(Date.parse(eta)-Date.parse(change.previousEta))/86400000;
    const delta=Number.isInteger(days)&&days!==0?' · '+(days>0?'+':'')+days+tr(' 天',' days'):'';
    line(tr('预计到港','Port ETA')+'  '+safe(change.previousEta||tr('待确认','TBD'))+' → **'+safe(eta)+'**'+delta);
  }else if(stage!=='warehouse_arrived'){
    line('**'+tr('预计到港','Port ETA')+'  '+safe(eta)+'**'+(changed?'':'  ·  '+safe(labels.logistics(lang,stage))));
  }else if(!changed)line('**'+safe(labels.logistics(lang,stage))+'**');
  const cargo=[safe(ctx.warehouse),ctx.batch_total_quantity!=null?Number(ctx.batch_total_quantity).toLocaleString('en-US')+' pcs':'',+ctx.total_cartons>0?Number(ctx.total_cartons)+tr(' 箱',' ctns'):''].filter(Boolean);
  line(cargo.join('  ·  ')||'—');
  const owners=(ctx.contacts||[]).map(u=>/^ou_[a-z0-9]+$/i.test(u.feishu_open_id||'')?'<at id='+u.feishu_open_id+'></at>':safe(u.name));
  line(tr('负责人','Owners')+'  '+(owners.join('  ')||safe(ctx.current_owners)||'—'));
  const products=ctx.products||[];
  if(!done&&!moved&&!changed&&products.length){
    const count=products.filter(p=>Number(p.fresh)===1).length;
    line('**'+products.length+' SKU'+(count?' · '+count+tr(' 款新品',' new'):'')+'**\n'+
      products.slice(0,5).map(p=>safe(p.sku)+'  ·  '+Number(p.qty).toLocaleString('en-US')+' pcs'+(+p.fresh===1?'  **'+tr('新品','NEW')+'**':'')).join('\n')+
      (products.length>5?'\n+'+(products.length-5)+tr(' 款，详见批次',' more in shipment'):''));
  }
  const action=done?tr('上架完成，无需跟进。','Listing complete. No further action needed.'):
    moved?tr('请按新到港时间调整上架安排。','Review the listing schedule against the new port ETA.'):
    stage==='warehouse_arrived'?tr('请核对入库数量和商品可售状态，再更新上架进度。','Check stock receipt and product availability, then update listing status.'):
    ready?tr('准备已完成，到仓后核对可售库存。','Ready for listing. Check available stock on receipt.'):
    stage==='awaiting_delivery'?tr('请确认商品页、价格和图片已准备好。','Confirm listings, prices and images are ready.'):
    stage==='customs_clearing'?tr('请在清关期间完成商品页检查。','Review product pages during customs clearance.'):
    tr('请准备商品图片、价格和上架资料。','Prepare images, prices and product listings.');
  line(action);
  line(safe(batchNo));
  const base=process.env.APP_BASE_URL||process.env.RENDER_EXTERNAL_URL;
  if(base&&ctx.id&&/^https?:\/\//i.test(base)){
    const url=base.replace(/\/+$/,'')+'/?listingBatch='+encodeURIComponent(ctx.id);
    elements.push({tag:'button',text:{tag:'plain_text',content:done?tr('查看批次','View shipment'):tr('查看商品与上架进度','View products & listing status')},type:'primary_filled',width:'fill',size:'medium',behaviors:[{type:'open_url',default_url:url}]});
  }
  return {schema:'2.0',config:{update_multi:true},header:{template:done?'green':moved?'orange':'blue',title:{tag:'plain_text',content:[ctx.brand,labels.country(lang,ctx.country),changed?tr('进度更新','Status update'):title].filter(Boolean).join(' · ')}},body:{direction:'vertical',padding:'12px 12px 12px 12px',vertical_spacing:'8px',elements}};
};
