import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecommendationView, shortlistCountLabel } from './prescriptiveView.js';
import { recommendationFilters, matchesRecommendation } from './checklistSelection.js';
import { REVIEW_METRICS, sortByReviewMetric, salesPatternCsv } from './prescriptiveRanking.js';
import { recommendationText, evidenceSentence, nextStepText, growthDescription } from './prescriptivePresentation.js';
const rows = Array.from({length:20},(_,i)=>({key:`pair-${i}`,province:['Metro Manila','Same','Same','Cavite','Laguna'][i%5],region:['NCR','North','South','South','South'][i%5],category:['A','B'][i%2],eligible:i%4!==0,demand:100+i*17,forecastAvailable:i%3!==0,forecastDemand:120+i*10,forecastGrowth:20-i,yoyChange:20*i,yoyGrowth:i-4,activeMonths:i+1,calendarMonths:24,categoryShare:i*4,forecastMape:i+1,forecastReliability:i%2?'backtested':'exploratory',opportunityScore:i%4===0?null:99-i,strategy:i%4===0?'INSUFFICIENT EVIDENCE':'EXPAND SELECTIVELY'}));
const data={categories:['A','B'],pairs:rows};
const selections=[{}, {defaultCategories:true}, {categories:['A']}, {categories:['B'],provinceKeys:[JSON.stringify(['North','Same']),JSON.stringify(['South','Same'])]}, {provinceKeys:[JSON.stringify(['South','Same'])]}, {categories:['Missing']}, {pairKey:'pair-0'}, {pairKey:'pair-4',categories:['B']}, {pairKey:'pair-12'}];
for (const {value:metric} of REVIEW_METRICS) test(`shared view preserves prior shortlist, selection and global rank: ${metric}`,()=>{
    for(const selection of selections) for(const direction of ['asc','desc']) for(const monthlyFormat of ['amount','percent']) for(const yearlyFormat of ['amount','percent']) {
        const settings={direction,monthlyFormat,yearlyFormat};
        const f=recommendationFilters(selection,data.categories), visible=r=>matchesRecommendation(r,f);
        const eligible=rows.filter(r=>r.eligible), sorted=sortByReviewMetric(rows.filter(visible),metric,settings);
        const legacyShortlist=[...sortByReviewMetric(eligible,metric,settings),...sortByReviewMetric(rows.filter(r=>!r.eligible),metric,settings)].filter(visible).slice(0,5);
        const selected=sorted.find(r=>r.key===selection.pairKey)||sorted.find(r=>r.eligible)||sorted[0];
        const result=buildRecommendationView(data,selection,metric,settings);
        assert.deepEqual(result.rows,sorted);assert.deepEqual(result.shortlist,legacyShortlist);assert.equal(result.selected,selected);
        assert.equal(result.selectedRank,selected?.eligible?sortByReviewMetric(eligible,'salesScore').findIndex(r=>r.key===selected.key)+1:null);
        assert.deepEqual(result.eligibleRows,sorted.filter(r=>r.eligible));
    }
});
test('shortlist counts clearly identify rows requiring more evidence',()=>{
    assert.equal(shortlistCountLabel([],0),'No matching areas');assert.match(shortlistCountLabel([rows[0]],0),/1 area needs more records/);
    assert.match(shortlistCountLabel([rows[1],rows[0]],1),/1 of 1.*1 need more records/);
});
const sample={...rows[1],province:'Metro Manila',category:'Shrink Wrap / Cap Seal',demand:110026,yoyGrowth:37.1,yoyMonthsCompared:12,forecastAvailable:true,forecastGrowth:-4.8,forecastReliability:'exploratory',activeMonths:58,calendarMonths:58,decisionEvidence:{notes:['The forecast is exploratory; it is not used as growth evidence.']},growthEvidenceAvailable:true,forecastEvidenceNote:'The forecast is exploratory; it is not used as growth evidence.'};
test('summary retains direction and uncertainty without technical detail or repeated months',()=>{
    const text=evidenceSentence(sample,'revenue',6);
    assert.match(text,/110,026/);assert.match(text,/37\.1% higher than the same period last year/);assert.match(text,/4\.8% lower/);assert.match(text,/estimate is uncertain/);
    assert.doesNotMatch(text,/matching months|58 months|exploratory|growth evidence/);
    assert.match(growthDescription(sample),/not used as growth evidence/);
});
test('validated but unused forecast still receives caution; zero and missing values are distinct',()=>{
    const validated={...sample,forecastReliability:'backtested',forecastGrowthUsedForScoring:false,yoyGrowth:0,forecastGrowth:0};
    assert.match(evidenceSentence(validated,'orders'),/Orders were unchanged/);assert.match(evidenceSentence(validated,'orders'),/similar monthly demand/);assert.match(evidenceSentence(validated,'orders'),/caution/);
    assert.doesNotMatch(evidenceSentence({...sample,forecastAvailable:false,yoyGrowth:null}),/last year|estimate/);
    assert.match(evidenceSentence({...sample,forecastReliability:'backtested',forecastGrowthUsedForScoring:true},'units'),/units sold/);
});
test('decline, conflict and insufficient recommendations stay cautious',()=>{
    assert.match(recommendationText({...sample,decisionEvidence:{declining:true}}),/declined/);
    assert.match(recommendationText({...sample,decisionEvidence:{conflict:true}}),/different directions/);
    assert.match(nextStepText({...sample,decisionEvidence:{declining:true}}),/before expanding/);
    const historical={...sample,eligible:false,historicalOnlyAssessment:'old technical wording'};
    assert.match(recommendationText(historical),/too early/);assert.doesNotMatch(evidenceSentence(historical),/old technical wording/);
    assert.match(recommendationText({...sample,eligible:false}),/not enough/);
});
test('CSV retains raw evidence and shares the same concise action and summary text',()=>{
    const csv=salesPatternCsv([sample],'revenue',nextStepText,r=>`${recommendationText(r)} ${evidenceSentence(r)}`);
    assert.match(csv,/Months reviewed/);assert.match(csv,/"58"/);assert.match(csv,/"Exploratory"/);assert.match(csv,/This estimate is uncertain/);
});
