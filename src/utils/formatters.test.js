import test from 'node:test';
import assert from 'node:assert/strict';
import { pesoFormatter, wholeFormatter, decimalFormatter, twoDecimalFormatter, compactPesoFormatter, wholePesoFormatter, longMonthFormatter, shortMonthYearFormatter } from './formatters.js';
test('cached formatters preserve previous currency and number output exactly', () => {
    const cases = [[pesoFormatter,{style:'currency',currency:'PHP',maximumFractionDigits:2}], [wholeFormatter,{maximumFractionDigits:0}], [decimalFormatter,{maximumFractionDigits:1}], [twoDecimalFormatter,{maximumFractionDigits:2}], [compactPesoFormatter,{style:'currency',currency:'PHP',notation:'compact',maximumFractionDigits:2}], [wholePesoFormatter,{style:'currency',currency:'PHP',notation:'standard',maximumFractionDigits:0}]];
    for (const [formatter,options] of cases) for (const value of [0,-0,1,-1,0.001,1.235,-4.567,999.99,1000,12345.678,1000000,-1000000,23456789.123,'45.67',NaN,Infinity]) assert.equal(formatter.format(value), new Intl.NumberFormat('en-PH',options).format(value));
});
test('cached month labels preserve all five years and both locales', () => {
    for (let year=2021;year<=2026;year++) for(let month=0;month<12;month++) {
        const date=new Date(Date.UTC(year,month,1));
        assert.equal(longMonthFormatter.format(date),new Intl.DateTimeFormat('en-PH',{month:'long',year:'numeric',timeZone:'UTC'}).format(date));
        assert.equal(shortMonthYearFormatter.format(date),date.toLocaleDateString('en',{month:'short',year:'numeric',timeZone:'UTC'}));
    }
});
