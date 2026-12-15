import test from 'node:test';
import assert from 'node:assert/strict';
import { demandRangeOffsets } from './demandRangeOffsets.js';
import { FORECAST_STATUS_GUIDE, forecastAccuracyVerdict } from './forecastAccuracy.js';

test('zero-clipped demand range describes actual asymmetric offsets', () => {
    assert.deepEqual(demandRangeOffsets({value:9673,lower:0,upper:22191}), {below:9673,above:12518,symmetric:false,clipped:true,belowPct:100});
    assert.deepEqual(demandRangeOffsets({value:0,lower:0,upper:100}), {below:0,above:100,symmetric:false,clipped:true,belowPct:null});
});
test('symmetric bounds keep correct percentage, including floating point rounding', () => {
    assert.deepEqual(demandRangeOffsets({value:100,lower:75,upper:125}), {below:25,above:25,symmetric:true,clipped:false,belowPct:25});
    assert.equal(demandRangeOffsets({value:0.3,lower:0.2,upper:0.4}).symmetric,true);
    assert.equal(demandRangeOffsets({value:100,lower:0,upper:200}).clipped,false);
});
test('invalid or unavailable bounds do not produce misleading range text', () => {
    for (const point of [null,{}, {value:10,lower:null,upper:20},{value:10,lower:11,upper:20},{value:10,lower:0,upper:Infinity}]) assert.equal(demandRangeOffsets(point),null);
});
test('shared forecast status and verdict describe a fixed training-month baseline', () => {
    assert.match(FORECAST_STATUS_GUIDE,/last training month’s sales throughout the test/);
    for(const beatsBaseline of [true,false]) {
        const v=forecastAccuracyVerdict({validation:{mape:18,beatsBaseline,improvementVsBaseline:beatsBaseline?10:-10},forecastStatus:beatsBaseline?'Available — Validated':'Available — Exploratory'});
        assert.match(v.sentence,/last training month’s sales throughout the test/);
    }
});
