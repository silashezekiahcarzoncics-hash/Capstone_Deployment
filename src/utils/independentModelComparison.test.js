import test from 'node:test';
import assert from 'node:assert/strict';
import { predictiveAnalytics } from '../../server/forecasting.js';
import { fixture } from '../../server/cache/optimizationFixture.js';
import { prepareAnalyticsSnapshot } from '../../server/analytics.js';
import { PRIMARY_MODELS, requestedPrimaryModel, independentComparisonRows, sameForecastHistory, sameTest, evaluationTimeline } from './independentModelComparison.js';

const build = (rows, model, target='revenue', mode='strict', horizon=6, filters={}) => predictiveAnalytics(rows, filters, horizon, target, '', '', model, mode, true);
const wrap = (rows, target, mode, horizon, filters) => Object.fromEntries(PRIMARY_MODELS.map(model => [model, {data:build(rows,model,target,mode,horizon,filters)}]));

test('each selected primary model exactly matches its detail validation across metrics and horizons', () => {
    const rows = prepareAnalyticsSnapshot(fixture({months:58,startYear:2021}));
    for (const target of ['revenue','orders','quantity']) for (const horizon of [3,6,9,12]) {
        const results = wrap(rows,target,'strict',horizon);
        for (const model of PRIMARY_MODELS) {
            const reference = results[model].data;
            const comparison = independentComparisonRows(reference,results);
            const selected = comparison.find(row => row.current);
            assert.equal(selected.model,model);
            assert.strictEqual(selected.validation,reference.chart.validation);
            for (const row of comparison) {
                assert.deepEqual(row.validation, results[row.model].data.chart.validation);
                assert.ok(sameTest(reference.chart.validation,row.validation));
            }
        }
        const auto=build(rows,'auto',target,'strict',horizon);
        const selected=independentComparisonRows(auto,results).find(row=>row.current);
        assert.equal(selected.model,auto.modelAssignment.assignedModel);
        assert.strictEqual(selected.validation,auto.chart.validation);
        assert.deepEqual(auto.chart,results[selected.model].data.chart);
    }
});

test('timeline uses calendar dates for current scope, including shorter windows', () => {
    const rows = prepareAnalyticsSnapshot(fixture({months:58,startYear:2021}));
    const auto=build(rows,'auto');
    assert.deepEqual(evaluationTimeline(auto.chart,auto.modelAssignment).map(s=>s.months),[40,6,12]);
    const short=build(rows,'auto','revenue','strict',6,{period:'Last 24 Months'});
    const timeline=evaluationTimeline(short.chart,short.modelAssignment);
    assert.equal(timeline.reduce((sum,s)=>sum+s.months,0),24);
    assert.equal(timeline.at(-1).start,short.chart.validation.start);
    const tiny=build(prepareAnalyticsSnapshot(fixture({months:3})),'auto');
    assert.equal(evaluationTimeline(tiny.chart,tiny.modelAssignment),null);
});

test('stale history and request failures do not show misleading metrics', () => {
    const rows=prepareAnalyticsSnapshot(fixture({months:36}));
    const data=build(rows,'arima');
    const different=build(prepareAnalyticsSnapshot(fixture({months:35})),'prophet');
    const results=independentComparisonRows(data,{prophet:{data:different},random_forest:{error:'Offline'}});
    assert.equal(sameForecastHistory(data,different),false);
    assert.match(results[1].error,/History changed/);
    assert.equal(results[2].error,'Offline');
    assert.equal(independentComparisonRows(data,{}).filter(r=>r.pending).length,2);
    assert.equal(sameTest(data.chart.validation,{...data.chart.validation,points:data.chart.validation.points.slice(1)}),false);
});

test('short histories and confirmed-zero comparisons remain honest', () => {
    const small=prepareAnalyticsSnapshot(fixture({months:5}));
    const result=build(small,'arima');
    const comparison=independentComparisonRows(result,wrap(small));
    assert.ok(comparison.every(r=>r.validation===null));
    const rows=prepareAnalyticsSnapshot(fixture({months:36}).map(r=>({...r,line_revenue:Number(r.year_month.slice(5))%2===0?0:r.line_revenue})));
    const results=wrap(rows,'revenue','confirmed_zero',6);
    const data=results.arima.data;
    const compared=independentComparisonRows(data,results);
    assert.equal(requestedPrimaryModel(data),'arima');
    assert.strictEqual(compared[0].validation,data.chart.validation);
    assert.ok(compared.every(r=>!r.substituted));
    assert.ok(evaluationTimeline(data.chart,build(rows,'auto','revenue','confirmed_zero').modelAssignment));
});
