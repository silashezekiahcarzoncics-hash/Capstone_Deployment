import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..');
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
const close=server=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));};
const row=(id,category)=>({id,etl_run_id:'run-1',source_file_name:'orders.xlsx',source_row_number:1,order_id:id,order_status:'Completed',return_refund_status:null,order_creation_date:'2025-01-10',year:2025,month:1,month_name:'January',month_number:1,year_month:'2025-01',quarter:'Q1',region:'NCR',province:'Manila',raw_province:'NCR',raw_city:'Manila',raw_product_name:`Product ${id}`,category,quantity:1,returned_quantity:0,net_quantity:1,line_revenue:100,is_included_in_analysis:true,is_exact_duplicate:false});

test('real HTTP sync and live refresh invalidate warm analytics; local review is isolated and no remote writes occur',async()=>{
 const temp=fs.mkdtempSync(path.join(root,'.test-published-refresh-'));
 let child, fake, socket;
 try {
  fs.mkdirSync(path.join(temp,'server','data','uploads'),{recursive:true});
  for(const name of fs.readdirSync(path.join(root,'server'))) if(name.endsWith('.js'))fs.copyFileSync(path.join(root,'server',name),path.join(temp,'server',name));
  fs.cpSync(path.join(root,'server','cache'),path.join(temp,'server','cache'),{recursive:true});
  fs.writeFileSync(path.join(temp,'server','data','database.json'),JSON.stringify({imports:[]}));
  const transactions=[row('1','Shrink Wrap / Cap Seal'),row('2','Bottle / Container')];
  let fail=false, masterReads=0;const remoteWrites=[];
  fake=http.createServer((req,res)=>{
   const url=new URL(req.url,'http://localhost'); const table=url.pathname.split('/').at(-1);
   if(req.method!=='GET'){remoteWrites.push(req.method+' '+table);res.writeHead(405);return res.end('{}');}
   if(table==='master_transactions'){masterReads++;if(fail){res.writeHead(403,{'content-type':'application/json'});return res.end(JSON.stringify({message:'permission denied'}));}}
   const tables={master_transactions:transactions,product_mapping:transactions.map(x=>({id:x.id,raw_product_name:x.raw_product_name,category:x.category,mapping_status:'Mapped'})),geographic_mapping:[{id:'g',raw_province:'NCR',raw_city:'Manila',region:'NCR',province:'Manila'}],etl_runs:[{run_id:'run-1',created_at:'2025-02-01',status:'completed'}],data_adjustments:[]};
   const rows=tables[table]||[]; const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000); const page=rows.slice(offset,offset+limit);
   res.writeHead(200,{'content-type':'application/json','content-range':rows.length?`${offset}-${offset+page.length-1}/${rows.length}`:'*/0'});res.end(JSON.stringify(page));
  });
  const remotePort=await listen(fake);socket=http.createServer();const port=await listen(socket);await close(socket);socket=null;
  child=spawn(process.execPath,['server/server.js'],{cwd:temp,env:{...process.env,PORT:String(port),SUPABASE_URL:`http://127.0.0.1:${remotePort}`,SUPABASE_SECRET_KEY:'sb_secret_local_test_not_real',NODE_ENV:'test'},stdio:['ignore','pipe','pipe']});
  let logs='';child.stdout.on('data',x=>logs+=x);child.stderr.on('data',x=>logs+=x);
  const api=async(endpoint,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${port}/api${endpoint}`,{method,...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};};
  let ready=false;for(let i=0;i<100;i++){try{ready=(await api('/health')).status===200;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,50));}assert.ok(ready,logs);
  const old=await api('/analytics');assert.equal(old.status,200,JSON.stringify(old.data));assert.ok(old.data.scope.categories.includes('Shrink Wrap / Cap Seal'));
  const originalReadCount=masterReads;
  transactions[0].category='Cap Seal – Food Jars';
  assert.ok((await api('/analytics')).data.scope.categories.includes('Shrink Wrap / Cap Seal'));assert.equal(masterReads,originalReadCount);
  const sync=await api('/preparation/sync-supabase','POST');assert.equal(sync.status,200,JSON.stringify(sync.data));assert.ok(sync.data.categories.includes('Cap Seal – Food Jars'));
  const fresh=await api('/analytics');assert.equal(fresh.status,200,JSON.stringify(fresh.data));assert.ok(fresh.data.scope.categories.includes('Cap Seal – Food Jars'));assert.ok(!fresh.data.scope.categories.includes('Shrink Wrap / Cap Seal'));
  const stage=await api('/preparation/products');assert.equal(stage.status,200);assert.equal(stage.data.records.find(x=>x.rawProductName==='Product 1').category,'Cap Seal – Food Jars');
  const live=await api('/preparation/live-report');assert.equal(live.status,200);assert.equal(live.data.products.find(x=>x.rawProductName==='Product 1').category,'Cap Seal – Food Jars');
  const local=await api('/preparation/products','PATCH',{rawProductName:'Product 1',category:'Bottle / Container'});assert.equal(local.status,200,JSON.stringify(local.data));assert.equal((await api('/preparation/products')).data.records.find(x=>x.rawProductName==='Product 1').category,'Bottle / Container');assert.ok((await api('/analytics')).data.scope.categories.includes('Cap Seal – Food Jars'));
  transactions[0].category='Cap Seal – Perfume & Cosmetics';const refresh=await api('/preparation/live-report?refresh=1');assert.equal(refresh.status,200);assert.ok(refresh.data.analyticsCategories.includes('Cap Seal – Perfume & Cosmetics'));
  assert.ok((await api('/analytics')).data.scope.categories.includes('Cap Seal – Perfume & Cosmetics'));
  assert.equal((await api('/preparation/products')).data.records.find(x=>x.rawProductName==='Product 1').category,'Bottle / Container');
  fail=true;const unsuccessful=await api('/preparation/sync-supabase','POST');assert.equal(unsuccessful.status,503);assert.ok((await api('/analytics')).data.scope.categories.includes('Cap Seal – Perfume & Cosmetics'));
  assert.equal((await api('/preparation/products')).data.records.find(x=>x.rawProductName==='Product 1').category,'Bottle / Container');
  assert.deepEqual(remoteWrites,[]);
 }finally{if(child&&child.exitCode===null){child.kill();await new Promise(r=>child.once('exit',r));}if(fake)await close(fake);if(socket)await close(socket);fs.rmSync(temp,{recursive:true,force:true});}
});
