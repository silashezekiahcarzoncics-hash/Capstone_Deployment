import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_METRICS, DEFAULT_REVIEW_SETTINGS, sortByReviewMetric, salesPatternCsv, reviewMetricValue } from './prescriptiveRanking.js';
const row=(key,more)=>({key,province:key,category:'C',region:'R',eligible:true,demand:100,forecastAvailable:true,forecastDemand:120,forecastGrowth:20,yoyChange:100,yoyGrowth:10,opportunityScore:70,calendarMonths:12,activeMonths:6,categoryShare:40,overallCategoryShare:45,forecastReliability:'backtested',forecastMape:10,...more});
const a=row('A',{opportunityScore:90,forecastDemand:150,forecastGrowth:50,yoyChange:50,yoyGrowth:100,demand:100,activeMonths:6,categoryShare:20,forecastMape:9});
const b=row('B',{opportunityScore:60,forecastDemand:1000,forecastGrowth:25,yoyChange:500,yoyGrowth:25,demand:800,activeMonths:3,calendarMonths:3,categoryShare:80,forecastMape:25});
const c=row('C',{forecastAvailable:true,forecastReliability:'exploratory',forecastDemand:10000,forecastGrowth:1000,forecastMape:1});
const unknown=row('U',{forecastAvailable:false,forecastDemand:null,forecastGrowth:null,yoyChange:null,yoyGrowth:null,opportunityScore:null,activeMonths:null,calendarMonths:null,categoryShare:null,demand:null,forecastMape:null});
const order=(key,settings,items=[a,b])=>sortByReviewMetric(items,key,settings).map(x=>x.key);
const asc={...DEFAULT_REVIEW_SETTINGS,direction:'asc'};
const pct={...DEFAULT_REVIEW_SETTINGS,monthlyFormat:'percent',yearlyFormat:'percent'};
test('eight ranking options support directions and nulls are always last',()=>{
    assert.equal(REVIEW_METRICS.length,8);assert.equal(REVIEW_METRICS[0].value,'salesScore');
    for(const {value} of REVIEW_METRICS){const desc=order(value,DEFAULT_REVIEW_SETTINGS,[unknown,a,b]);const up=order(value,asc,[unknown,a,b]);assert.equal(desc.at(-1),'U',value);assert.equal(up.at(-1),'U',value);assert.deepEqual(desc.slice(0,2),up.slice(0,2).reverse(),value);}
});
test('amount and percentage growth rankings switch independently',()=>{
    assert.deepEqual(order('forecastChange'),['B','A']);assert.deepEqual(order('forecastChange',pct),['A','B']);
    assert.deepEqual(order('yearOverYear'),['B','A']);assert.deepEqual(order('yearOverYear',pct),['A','B']);
    assert.deepEqual(order('yearOverYear',{...DEFAULT_REVIEW_SETTINGS,monthlyFormat:'percent'}),['B','A']);
    assert.deepEqual(order('forecastChange',{...DEFAULT_REVIEW_SETTINGS,yearlyFormat:'percent'}),['B','A']);
});
test('validated forecasts precede exploratory forecast rankings and unavailable values stay last',()=>{
    for(const key of ['forecastChange','forecastSales'])for(const settings of [DEFAULT_REVIEW_SETTINGS,asc])assert.deepEqual(order(key,settings,[c,unknown,b,a]).slice(2),['C','U']);
    assert.deepEqual(order('reliability',DEFAULT_REVIEW_SETTINGS,[c,unknown,b,a]),['A','B','C','U']);
    assert.deepEqual(order('reliability',asc,[c,unknown,b,a]),['C','B','A','U']);
});
test('consistency ranks fraction of months, share uses actual revenue share, sorting never mutates input',()=>{
    const list=[a,b];assert.deepEqual(order('consistency'),['B','A']);assert.deepEqual(order('localShare'),['B','A']);sortByReviewMetric(list,'localShare');assert.deepEqual(list,[a,b]);assert.equal(reviewMetricValue(a,'consistency'),50);
});
test('CSV exports every matching row in supplied order, raw values, both formats, evidence and formula-safe labels',()=>{
    const list=Array.from({length:61},(_,i)=>row('P'+i,{category:'=test',strategy:'PILOT AND VALIDATE'}));
    const csv=salesPatternCsv(list,'revenue',()=> 'Pilot',()=> 'Reason');const lines=csv.split('\r\n');assert.equal(lines.length,62);assert.match(lines[0],/Monthly change amount.*Monthly change \(%\).*Change vs last year amount.*Change vs last year \(%\)/);assert.match(lines[0],/Months reviewed.*Sales consistency.*Local category revenue share.*Overall category revenue share.*Forecast error/);assert.match(lines[61],/P60/);assert.match(lines[1],/'=test/);assert.match(lines[1],/"Pilot","Reason"/);
});
