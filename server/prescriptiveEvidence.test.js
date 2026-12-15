import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDecisionEvidence, decisionOverride } from './prescriptiveEvidence.js';
import { shiftMonth, prepareAnalyticsSnapshot } from './analytics.js';
import { prescriptiveAnalytics, predictiveAnalytics, PRESCRIPTIVE_WEIGHTS } from './forecasting.js';
const anchor='2025-12';
function assessment(values, forecast, yoyGrowth=0, excluded=[]) {
    const map=new Map(values.map((v,i)=>[shiftMonth('2024-01',i),v]));
    return assessDecisionEvidence({anchor,monthlyValue:m=>map.get(m)??null,excludedMonth:m=>excluded.includes(m),shiftMonth,forecast,yoyGrowth});
}
const forecast=(values,rmse=1,reliability='backtested')=>({status:'available',reliability,validation:{rmse},forecast:values.map((value,i)=>({month:shiftMonth(anchor,i+1),value}))});
const season=[200,200,200,100,100,100,100,100,100,100,100,100];
const steady=Array(24).fill(100);
test('annual growth does not override unexpected sustained recent decline',()=>{
    const v=[...Array(12).fill(100),...Array(6).fill(200),200,180,160,140,120,100];
    const d=assessment(v,forecast([150,150,150],1,'exploratory'),50);
    assert.equal(d.recentComparableGrowth,20);assert.equal(d.declining,true);assert.equal(decisionOverride('EXPAND SELECTIVELY',d),'MONITOR / LOWER PRIORITY');
});
test('a repeating seasonal peak is not structural growth',()=>{
    const d=assessment([...season,...season],forecast([200,200,200]),0);
    assert.equal(d.seasonAdjustedGrowth,0);assert.equal(d.usableForecastGrowth,null);assert.equal(d.declining,false);
});
test('expected growth below historical error magnitude is not independent evidence',()=>{
    const d=assessment(steady,forecast([106,106,106],10),8);
    assert.equal(d.seasonAdjustedGrowth,6);assert.equal(d.withinError,true);assert.equal(d.usableForecastGrowth,null);
});
test('meaningful validated season-adjusted growth is used',()=>{
    const d=assessment(steady,forecast([120,120,120],5),8);
    assert.equal(d.usableForecastGrowth,20);assert.equal(decisionOverride('EXPAND SELECTIVELY',d),'EXPAND SELECTIVELY');
});
test('conflicting historical and validated growth is monitored rather than expanded',()=>{
    const d=assessment(steady,forecast([75,75,75],5),30);
    assert.equal(d.conflict,true);assert.equal(decisionOverride('EXPAND SELECTIVELY',d),'MONITOR / LOWER PRIORITY');
});
test('unknown or explicitly excluded prior months cannot become a seasonal baseline',()=>{
    const d=assessment(steady,forecast([125,125,125]),10,['2025-02']);
    assert.equal(d.seasonAdjustedGrowth,null);assert.equal(d.usableForecastGrowth,null);
});
test('exploratory forecasts never contribute to growth scoring',()=>{
    const d=assessment(steady,forecast([150,150,150],1,'exploratory'),10);
    assert.equal(d.usableForecastGrowth,null);assert.match(d.notes.join(' '),/exploratory/);
});
test('normal seasonal decline is not mistaken for unexpected deterioration',()=>{
    const seasonal=[100,100,100,100,100,100,300,250,200,150,120,100];
    assert.equal(assessment([...seasonal,...seasonal],forecast([100,100,100]),0).declining,false);
});
let id=0;
function rows(values,province='P',region='R',category='A') {
    return values.flatMap((value,i)=>{const month=shiftMonth('2023-01',i); const last=new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0)).toISOString().slice(0,10);return [month+'-01',last].map(day=>({id:String(++id),order_id:`O${id}`,order_creation_date:day,year_month:month,province,region,category,line_revenue:value/2,quantity:value/2,net_quantity:value/2,returned_quantity:0,is_included_in_analysis:true,is_exact_duplicate:false}));});
}
test('actual prescriptive engine guards strong demand with recent declines; predictive values still match',()=>{
    const v=[...Array(12).fill(100),...Array(6).fill(250),240,220,200,140,120,100];
    const data=prepareAnalyticsSnapshot([...rows(v,'P'),...rows(Array(24).fill(10),'Q')]);
    const p=prescriptiveAnalytics(data,{},3,'revenue','prophet').pairs.find(x=>x.province==='P');
    assert.ok(p.yoyGrowth>5);assert.equal(p.decisionEvidence.declining,true);assert.equal(p.strategy,'MONITOR / LOWER PRIORITY');
    const chart=predictiveAnalytics(data,{},3,'revenue','A',JSON.stringify(['R','P']),'prophet').chart;
    assert.equal(p.forecastDemand,chart.forecastDemand);assert.deepEqual(PRESCRIPTIVE_WEIGHTS,{demandStrength:.35,growthMomentum:.30,demandConsistency:.20,categoryAffinity:.15});
});
test('last twelve months gives cautious historical assessment without ranking unknown growth',()=>{
    const p=prescriptiveAnalytics(rows(steady),{period:'Last 12 Months'},3,'revenue','arima').pairs[0];
    assert.equal(p.eligible,false);assert.equal(p.opportunityScore,null);assert.ok(p.historicalOnlyAssessment);assert.equal(p.decisionEvidence.seasonAdjustedGrowth,0);assert.equal(p.forecastGrowthUsedForScoring,false);
});
test('actual seasonal demand does not become an expansion signal from the seasonal forecast alone',()=>{
    const data=prepareAnalyticsSnapshot([...rows([...season,...season,...season],'P'),...rows(Array(36).fill(5),'Q')]);
    const p=prescriptiveAnalytics(data,{},3,'revenue','prophet').pairs.find(x=>x.province==='P');
    assert.equal(p.yoyGrowth,0);assert.ok(p.forecastGrowth>20);assert.ok(p.decisionEvidence.seasonAdjustedGrowth<5);assert.notEqual(p.strategy,'EXPAND SELECTIVELY');
});
test('actual steadily growing higher-demand market remains an expansion candidate',()=>{
    const data=prepareAnalyticsSnapshot([...rows(Array.from({length:36},(_,i)=>100+i*10),'P'),...rows(Array(36).fill(10),'Q')]);
    const p=prescriptiveAnalytics(data,{},3,'revenue','arima').pairs.find(x=>x.province==='P');
    assert.ok(p.yoyGrowth>=5);assert.equal(p.decisionEvidence.declining,false);assert.equal(p.strategy,'EXPAND SELECTIVELY');
});
