import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonOptions, switchComparison, descriptiveRequestFilters, forecastDraft, forecastSelectionFromDraft, resolveTrendYears } from './executiveSync.js';
import { prepareAnalyticsSnapshot, analyzeRows } from '../../server/analytics.js';
import { fixture } from '../../server/cache/optimizationFixture.js';
import { forecastScopeOptions } from '../../server/forecasting.js';
const rows=prepareAnalyticsSnapshot(fixture({months:36,categories:3,provinces:3}));
const scope={period:'All Available Data',region:'All Regions',province:'All Provinces'};
const data=analyzeRows(rows,scope);
const options=comparisonOptions(data,scope);
test('executive and sales overview comparison modes select every available scoped line',()=>{
  assert.equal(options.categories.length,3); assert.equal(options.provinces.length,3);
  const province=switchComparison('province',options); assert.deepEqual(province.provinces,options.provinces.map(p=>p.value));
  assert.deepEqual(province.categories,options.categories);
  assert.deepEqual(switchComparison('category',options).provinces,options.provinces.map(p=>p.value));
});
test('local selection cannot extend global geography or product scope',()=>{
 const restricted={...scope,region:'R0',categories:['C1']}; const d=analyzeRows(rows,restricted);
 const opts=comparisonOptions(d,restricted); assert.deepEqual(opts.categories,['C1']); assert.equal(opts.provinces.length,2); assert.ok(opts.provinces.every(p=>p.region==='R0'));
});
test('both sales views receive identical filtered KPI data for category and province comparison',()=>{
 for(const mode of ['category','province']){
  const draft=switchComparison(mode,options);draft.categories=['C1']; draft.provinces=draft.provinces.slice(0,1);
  const f=descriptiveRequestFilters(draft);const a=analyzeRows(rows,scope,{descriptiveFilters:f});const b=analyzeRows(rows,scope,{descriptiveFilters:descriptiveRequestFilters(structuredClone(draft))});
  assert.deepEqual(a.summary,b.summary);assert.deepEqual(a.trend,b.trend);assert.deepEqual(a.categories,b.categories);assert.deepEqual(a.regions,b.regions);assert.ok(a.summary.revenue<data.summary.revenue);
 }
});
test('forecast draft round trip preserves all applied model settings and comparison selection',()=>{
 const settings={target:'orders',horizon:9,model:'random_forest',missingMonthMode:'confirmed_zero'};
 const opts=comparisonOptions({...data,forecastScopeOptions:forecastScopeOptions(rows,scope,data)},scope,true);
 const chosen=switchComparison('province',opts);const selection={compareBy:'province',category:'',categories:chosen.categories,provinceKey:'',provinceKeys:chosen.provinces};
 const draft=forecastDraft(selection,settings);assert.deepEqual(forecastSelectionFromDraft(draft),selection);for(const [k,v] of Object.entries(settings))assert.equal(draft[k],v);
 draft.categories.pop();draft.provinceKeys.pop();assert.equal(selection.categories.length,3);assert.equal(selection.provinceKeys.length,3);
});
test('forecast category mode retains selected province and handles single category',()=>{
 const d=forecastSelectionFromDraft({compareBy:'category',categories:['C1'],provinceKey:options.provinces[0].value,provinceKeys:options.provinces.map(p=>p.value)});assert.equal(d.category,'C1');assert.deepEqual(d.provinceKeys,[options.provinces[0].value]);assert.equal(d.provinceKey,options.provinces[0].value);
});
test('both year-over-year views resolve the same valid years after changing scope',()=>{
 assert.deepEqual(resolveTrendYears(['2023','2024','2025'],'',''),{previousYear:'2024',currentYear:'2025'});assert.deepEqual(resolveTrendYears(['2023','2024','2025'],'2023',''),{previousYear:'2023',currentYear:'2025'});assert.deepEqual(resolveTrendYears(['2024','2025'],'2023','2025'),{previousYear:'2024',currentYear:'2025'});
});

test('monthly average and breakdown retain the original complete-month denominator', async()=>{
 const {averageMonthlySales}=await import('./executiveSync.js');
 const trend=[{name:'2024-01',rows:1,revenue:100,orders:2,quantity:3},{name:'2024-02',rows:1,revenue:200,orders:4,quantity:9},{name:'2024-03',rows:1,revenue:5000,partial:true},{name:'2024-04',rows:1,revenue:9999,adjustmentKinds:['data_gap']},{name:'2024-05',rows:0,revenue:0,adjustmentKinds:['closure']},{name:'2024-06',rows:0,revenue:0}];
 const series=[{name:'A',rows:[{name:'2024-01',revenue:30},{name:'2024-02',revenue:60}]},{name:'B',rows:[{name:'2024-01',revenue:70},{name:'2024-02',revenue:140}]}];
 const result=averageMonthlySales(trend,series,'revenue',scope);
 assert.deepEqual(result.completeMonths.map(m=>m.name),['2024-01','2024-02','2024-05']);assert.equal(result.averageValue,100);assert.deepEqual(result.breakdown.map(b=>b.value),[30,70]);
 const custom=averageMonthlySales(trend,series,'revenue',{period:'Custom Range',start:'2024-01-15',end:'2024-05-15'});assert.equal(custom.completeMonths.length,1);assert.equal(custom.averageValue,200);
 assert.equal(averageMonthlySales(trend.filter(r=>r.partial),series,'revenue',scope).averageValue,null);
});

test('both dimensions preserve the same multi-province and category subset when grouping changes',()=>{
 const subset={categories:['C0','C2'],provinces:options.provinces.slice(0,2).map(p=>p.value)};
 const category=switchComparison('category',options,subset); const province=switchComparison('province',options,category);
 assert.deepEqual(category.categories,subset.categories);assert.deepEqual(category.provinces,subset.provinces);
 assert.deepEqual(descriptiveRequestFilters(category),descriptiveRequestFilters(province));
 const expected=analyzeRows(rows,scope,{descriptiveFilters:{categories:subset.categories,provinceKeys:subset.provinces}});
 for(const selection of [category,province]) {
  const actual=analyzeRows(rows,scope,{descriptiveFilters:descriptiveRequestFilters(selection)});
  assert.deepEqual(actual.summary,expected.summary);assert.deepEqual(actual.trend,expected.trend);
  assert.equal(actual.regions.flatMap(r=>r.provinces).length,2);
 }
 assert.ok(expected.summary.revenue<data.summary.revenue);
});

test('forecast category comparison round trips multiple provinces without dropping their filters',async()=>{
 const {narrowScope}=await import('./analyticsFilterScope.js');
 const {predictiveAnalytics}=await import('../../server/forecasting.js');
 const keys=options.provinces.slice(0,2).map(p=>p.value);
 const selected=forecastSelectionFromDraft({compareBy:'category',categories:['C0','C1'],provinceKey:'',provinceKeys:keys});
 assert.deepEqual(selected.provinceKeys,keys);assert.equal(selected.provinceKey,'');
 const settings={target:'revenue',horizon:6,model:'auto',missingMonthMode:'strict'};
 assert.deepEqual(forecastSelectionFromDraft(forecastDraft(selected,settings)),selected);
 const scoped=narrowScope(scope,selected);
 for(const cat of selected.categories){
   const a=predictiveAnalytics(rows,scoped,6,'revenue',cat,'','auto','strict',true);
   const b=predictiveAnalytics(rows,{...scope,categories:selected.categories,provinceKeys:keys},6,'revenue',cat,'','auto','strict',true);
   assert.deepEqual(a.chart,b.chart);
 }
 const other=forecastSelectionFromDraft({...forecastDraft(selected,settings),compareBy:'province'});
 assert.deepEqual(other.provinceKeys,keys);assert.deepEqual(other.categories,selected.categories);
});

test('aggregate All selection survives shared settings reopening and grouping changes', () => {
 const all = {compareBy:'category',categories:[],provinces:[]};
 const a=switchComparison('category',options,all);
 assert.deepEqual(a.categories,[]); assert.deepEqual(a.provinces,[]);
 const b=switchComparison('province',options,a);
 assert.deepEqual(b.categories,[]); assert.deepEqual(b.provinces,[]);
 assert.deepEqual(descriptiveRequestFilters(b),{categories:[],province:'',provinceKeys:[]});
 const aggregate=analyzeRows(rows,scope,{descriptiveFilters:descriptiveRequestFilters(b)});
 assert.deepEqual(aggregate.summary,data.summary); assert.deepEqual(aggregate.trend,data.trend);
});
test('aggregate selection keeps the other dimension restricted and does not expand global scope', () => {
 const province=options.provinces[0].value;
 const category=switchComparison('category',options,{categories:[],provinces:[province]});
 const actual=analyzeRows(rows,scope,{descriptiveFilters:descriptiveRequestFilters(category)});
 const expected=analyzeRows(rows,scope,{descriptiveFilters:{categories:[],provinceKeys:[province]}});
 assert.deepEqual(actual.summary,expected.summary);assert.deepEqual(actual.trend,expected.trend);
 const provinceMode=switchComparison('province',options,{categories:['C0'],provinces:[]});
 assert.deepEqual(descriptiveRequestFilters(provinceMode),{categories:['C0'],province:'',provinceKeys:[]});
});
test('forecast aggregate round trip retains empty arrays and never picks first province when reopening', async () => {
 const settings={target:'orders',horizon:6,model:'auto',missingMonthMode:'strict'};
 const opts={categories:options.categories,provinces:options.provinces.map(p=>({value:p.value}))};
 for(const compareBy of ['category','province']) {
  const applied=forecastSelectionFromDraft({compareBy,categories:[],provinceKeys:[],provinceKey:''});
  const d=forecastDraft(applied,settings);const reopened=switchComparison(compareBy,opts,d);
  assert.deepEqual(reopened.categories,[]); assert.deepEqual(reopened.provinces,[]);
  assert.deepEqual(forecastSelectionFromDraft({...d,categories:reopened.categories,provinceKeys:reopened.provinces}),applied);
  const {narrowScope}=await import('./analyticsFilterScope.js');
  const {predictiveAnalytics}=await import('../../server/forecasting.js');
  const limited={...scope,categories:['C0','C1'],provinceKeys:options.provinces.slice(0,2).map(p=>p.value)};
  const direct=predictiveAnalytics(rows,limited,6,'orders','','','auto','strict',true);
  const selected=predictiveAnalytics(rows,narrowScope(limited,applied),6,'orders',applied.category,applied.provinceKey,'auto','strict',true);
  assert.deepEqual(selected.chart,direct.chart);
 }
});
test('cleared drafts remain distinct from aggregate All, including stale scoped selections', async()=>{
 const {checklistDraftReady,checklistSelectionKey,clearChecklist,toggleChecklistValue}=await import('./checklistSelection.js');
 assert.equal(clearChecklist(true),null); assert.deepEqual(clearChecklist(false),[]);
 assert.equal(toggleChecklistValue(['C0'],'C0',true),null);
 assert.deepEqual(toggleChecklistValue(null,'C0',true),['C0']);
 assert.deepEqual(toggleChecklistValue([],'C0',true),['C0']);
 assert.equal(checklistDraftReady([],[]),true);assert.equal(checklistDraftReady(null,[]),false);
 assert.notEqual(checklistSelectionKey(null),checklistSelectionKey([]));
 assert.equal(switchComparison('category',options,{categories:null,provinces:[]}).categories,null);
 assert.equal(switchComparison('category',options,{categories:['stale category'],provinces:[]}).categories,null);
 assert.throws(()=>forecastSelectionFromDraft({compareBy:'category',categories:null,provinceKeys:[]}));
 assert.throws(()=>forecastSelectionFromDraft({compareBy:'province',categories:[],provinceKeys:null}));
});
