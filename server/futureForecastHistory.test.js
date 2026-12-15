import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './cache/optimizationFixture.js';
import { prepareAnalyticsSnapshot, datasetBounds, historicalForecastRows, attachAdjustments, analyzeRows, shiftMonth } from './analytics.js';
import { predictiveAnalytics, prescriptiveAnalytics, forecastScopeOptions } from './forecasting.js';
const futureMonth=shiftMonth(new Date().toISOString().slice(0,7),2);
const futureRow=(source)=>({...source,id:'future-record',order_id:'future-order',order_creation_date:`${futureMonth}-01`,year_month:futureMonth,category:'Future only',line_revenue:1e9});
test('future dated rows do not change forecast history, selection, prescriptive scores or eligible forecast options',()=>{
 const source=fixture({months:36,startYear:2021});
 // Include a genuine incomplete final historical month; adding a bad future row
 // must not create artificial coverage or disable independent validation.
 source.push({...source[0],id:'partial',order_id:'partial',order_creation_date:'2024-01-15',year_month:'2024-01'});
 const future=futureRow(source[0]);
 const base=prepareAnalyticsSnapshot(source); const mixed=prepareAnalyticsSnapshot([...source,future]);
 const adjustments=[{id:1,start_date:'2022-01-01',end_date:'2022-01-31',kind:'anomaly',exclude_from_training:true}];
 attachAdjustments(base,adjustments);attachAdjustments(mixed,adjustments);
 assert.equal(datasetBounds(mixed).coverageEnd,datasetBounds(base).coverageEnd);
 assert.equal(historicalForecastRows(mixed).length,base.length);
 assert.equal(mixed.length,base.length+1);
 for(const scope of [{},{period:'Last 24 Months'},{period:'Custom Range',start:'2021-01-01',end:'2024-01-31'}]){
   for(const target of ['revenue','orders','quantity']){
     const a=predictiveAnalytics(base,scope,6,target,'','','auto','strict',true);
     const b=predictiveAnalytics(mixed,scope,6,target,'','','auto','strict',true);
     assert.deepEqual(b,a);
   }
   assert.deepEqual(prescriptiveAnalytics(mixed,scope,6,'revenue','auto'),prescriptiveAnalytics(base,scope,6,'revenue','auto'));
   assert.deepEqual(forecastScopeOptions(mixed,scope,analyzeRows(mixed,scope)),forecastScopeOptions(base,scope,analyzeRows(base,scope)));
 }
});
test('future-only records yield no historical forecast or prescriptive opportunities',()=>{
 const rows=prepareAnalyticsSnapshot([futureRow(fixture()[0])]);
 const chart=predictiveAnalytics(rows,{},6,'revenue','','','auto','strict',true).chart;
 assert.equal(chart.status,'insufficient');assert.equal(chart.history.length,0);assert.equal(chart.forecast.length,0);
 assert.deepEqual(prescriptiveAnalytics(rows,{},6,'revenue','auto').pairs,[]);
 assert.deepEqual(forecastScopeOptions(rows,{}),{categories:[],provinces:[]});
});
