import test from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGIES, INSUFFICIENT_STATUS, strategyMeta, forecastReliability, nextStepText, plainInsufficientReasons } from './prescriptivePresentation.js';
import { salesPatternCsv } from './prescriptiveRanking.js';

test('all strategy labels retain the original keys and match CSV output', () => {
    const entries = [...STRATEGIES, INSUFFICIENT_STATUS];
    assert.deepEqual(entries.map(x=>[x.key,x.title]), [
        ['EXPAND SELECTIVELY','Expand'], ['SUSTAIN CORE DEMAND','Maintain'],
        ['PILOT AND VALIDATE','Test'], ['MONITOR / LOWER PRIORITY','Monitor'],
        ['INSUFFICIENT EVIDENCE','Insufficient Evidence']
    ]);
    for (const entry of entries) {
        assert.equal(strategyMeta(entry.key),entry);
        const csv = salesPatternCsv([{strategy:entry.key}], 'revenue', ()=>'', ()=>'');
        assert.match(csv, /"Recommended Action"/);
        assert.ok(csv.includes(`"${entry.title}"`));
    }
});

test('baseline explanation uses one fixed reference and separates percentage error from the benchmark comparison', () => {
    const base = {forecastAvailable:true,forecastMape:18.3,forecastReliability:'backtested_weak',forecastBeatsBenchmark:false};
    const weak = forecastReliability(base);
    assert.match(weak,/18\.3%/);
    assert.match(weak,/same or a smaller average difference/);
    assert.match(weak,/last month’s sales before the testing period.*every month being tested/);
    assert.match(weak,/caution/);
    assert.match(forecastReliability({...base,forecastMape:null,forecastBeatsBenchmark:true,forecastReliability:'backtested'}),/percentage error is not available.*forecast had a smaller average difference.*met the system’s testing requirements/);
    assert.match(forecastReliability({...base,forecastBeatsBenchmark:null}),/not enough information to compare/);
    assert.match(forecastReliability({...base,forecastAvailable:false}),/^No forecast/);
});

test('maintain does not imply seasonal peaks and insufficient evidence covers incomplete or incomparable records', () => {
    assert.doesNotMatch(nextStepText({eligible:true,strategy:'SUSTAIN CORE DEMAND'}),/seasonal/i);
    assert.match(strategyMeta('SUSTAIN CORE DEMAND').description,/does not mean sales are the same every month/);
    assert.match(plainInsufficientReasons(['Recent demand is incomplete']),/fair comparison is not possible/);
    assert.match(plainInsufficientReasons(['No valid year-over-year growth or usable forecast growth is available.']),/not enough information to compare/);
});
