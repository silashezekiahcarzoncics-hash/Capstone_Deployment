import test from 'node:test';
import assert from 'node:assert/strict';
import { createLivePreparationService } from './livePreparation.js';
const makeRows = n => Array.from({length:n},(_,i)=>({id:String(i).padStart(8,'0'),etl_run_id:'run-1',source_file_name:'Orders.xlsx',source_row_number:i,order_id:'O'+Math.floor(i/2),order_status:i%17===0?'Cancelled':'Completed',return_refund_status:i%19===0?'Approved':'',order_creation_date:'2025-01-31',year_month:'2025-01',region:'R'+i%5,province:'P'+i%81,raw_province:'P'+i%81,raw_city:'City'+i%81,raw_product_name:'Item'+i%641,category:'C'+i%9,quantity:2,returned_quantity:i%19===0?1:0,net_quantity:i%19===0?1:2,line_revenue:100,is_exact_duplicate:false,is_included_in_analysis:i%17!==0,exclusion_reason:i%17===0?'Cancelled':null}));
function mock(records,{cap=1000,delay=0,failures=new Map(),wrongCountOffset=null,duplicateOffset=null}={}) {
    const state={calls:0,active:0,max:0,metadata:0,offsets:[]};
    return {state,from(table){
        if(table==='etl_runs')return {select:()=>({eq:()=>({order:()=>({limit:async()=>{state.metadata++;return {data:[{run_id:'run-1',created_at:'2025-02-01'}],error:null};}})})})};
        assert.equal(table,'master_transactions');return {select:()=>({order:()=>({range:async(start,end)=>{
            state.calls++;state.offsets.push(start);state.active++;state.max=Math.max(state.max,state.active);
            try {if(delay)await new Promise(resolve=>setTimeout(resolve,delay));const errors=failures.get(start)||[];if(errors.length)return {error:errors.shift()};const data=records.slice(start,Math.min(end+1,start+cap));if(start===duplicateOffset&&data.length)data[0]=records[0];return {data,count:records.length+(start===wrongCountOffset?1:0),error:null};}finally{state.active--;}
        }})})};
    }};
}
const fast={loadOptions:{retryDelayMs:0,pageTimeoutMs:100,maxAttempts:3}};
test('bounded concurrent reads preserve exact report, row ordering, capped pages and count',async()=>{
    const records=makeRows(6021);const a=mock(records,{cap:500,delay:2});const b=mock(records,{cap:500,delay:2});
    const sequential=await createLivePreparationService(a,{concurrency:1,...fast}).load();
    const parallel=await createLivePreparationService(b,{concurrency:4,...fast}).load();
    assert.deepEqual(parallel,sequential);assert.equal(parallel.records,6021);assert.equal(parallel.profile.uniqueOrders,3011);assert.equal(a.state.max,1);assert.equal(b.state.max,4);assert.deepEqual(b.state.offsets,Array.from({length:13},(_,i)=>500*i));
});
test('parallel calls share one report; warm cache returns without database reads and TTL/force refresh works',async()=>{
    let time=1000;const db=mock(makeRows(4001),{delay:2});const svc=createLivePreparationService(db,{now:()=>time,ttl:100,...fast});
    const results=await Promise.all(Array.from({length:20},()=>svc.load()));assert.ok(results.every(r=>r===results[0]));assert.equal(db.state.calls,5);
    await svc.load();assert.equal(db.state.calls,5);time+=101;await svc.load();assert.equal(db.state.calls,10);await svc.load(true);assert.equal(db.state.calls,15);
});
test('temporary error retries, permission failure does not retry, partial result is never cached',async()=>{
    const db=mock(makeRows(3001),{failures:new Map([[1000,[{message:'gateway timeout'}]],[2000,[{message:'permission denied'}]]])});const svc=createLivePreparationService(db,fast);
    await assert.rejects(svc.load(),/permission denied/);assert.equal(db.state.offsets.filter(x=>x===2000).length,1);const value=await svc.load();assert.equal(value.records,3001);assert.ok(db.state.offsets.filter(x=>x===1000).length>=2);
});
test('concurrent page count changes and duplicated IDs are rejected',async()=>{
    for(const config of [{wrongCountOffset:1000},{duplicateOffset:1000}])await assert.rejects(createLivePreparationService(mock(makeRows(2500),config),fast).load(),/changed/);
});
test('invalidation during parallel page download cannot restore pre-reset data',async()=>{
    const records=makeRows(4500);const db=mock(records,{delay:8});const svc=createLivePreparationService(db,fast);const old=svc.load();const rejected=assert.rejects(old,/changed|incomplete/);await new Promise(r=>setTimeout(r,11));svc.invalidate();records.length=0;const fresh=await svc.load();await rejected;assert.equal(fresh.records,0);assert.strictEqual(await svc.load(),fresh);
});
