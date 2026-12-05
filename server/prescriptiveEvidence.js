// Decision evidence only: does not modify forecasting models or chart values.
export const RECENT_DECLINE_PERCENT = -10; // provisional business rule, not a statistically calibrated cutoff
const finite = Number.isFinite;
const average = values => values.reduce((s,v)=>s+v,0)/values.length;
const change = (current, prior) => finite(current) && finite(prior) && prior > 0 ? (current-prior)/prior*100 : null;
export function assessDecisionEvidence({ anchor, monthlyValue, excludedMonth, shiftMonth, forecast, yoyGrowth }) {
    const months = anchor ? Array.from({length: 6}, (_,i)=>shiftMonth(anchor,i-5)) : [];
    const read = m => excludedMonth(m) ? null : monthlyValue(m);
    const recent = months.slice(-3).map(read);
    const previous = months.slice(0,3).map(read);
    const comparable = months.slice(-3).map(m=>read(shiftMonth(m,-12)));
    const priorComparable = months.slice(0,3).map(m=>read(shiftMonth(m,-12)));
    const complete = values => values.length === 3 && values.every(finite);
    const recentComparableGrowth = complete(recent)&&complete(comparable) ? change(average(recent),average(comparable)) : null;
    const recentSequentialGrowth = complete(recent)&&complete(previous) ? change(average(recent),average(previous)) : null;
    // Prefer the seasonally aligned comparison. If unavailable, only flag a sustained
    // sequential fall (all latest three observations declining), not a single dip.
    const historicalSequentialGrowth = complete(comparable)&&complete(priorComparable) ? change(average(comparable),average(priorComparable)) : null;
    const sustainedFall = recentSequentialGrowth !== null && recentSequentialGrowth <= RECENT_DECLINE_PERCENT && recent[0]>recent[1] && recent[1]>recent[2];
    const unexpectedFall = sustainedFall && (historicalSequentialGrowth === null ? recentComparableGrowth === null : recentSequentialGrowth - historicalSequentialGrowth <= RECENT_DECLINE_PERCENT);
    const declining = (recentComparableGrowth !== null && recentComparableGrowth <= RECENT_DECLINE_PERCENT) || unexpectedFall;
    const future = forecast?.forecast || [];
    const prior = future.map(p=>read(shiftMonth(p.month,-12)));
    const baseline = future.length && prior.every(finite) ? average(prior) : null;
    const seasonAdjustedGrowth = baseline !== null && future.every(p=>finite(p.value)) ? change(average(future.map(p=>p.value)),baseline) : null;
    const rmse = forecast?.validation?.rmse;
    const withinError = seasonAdjustedGrowth !== null && finite(rmse) && Math.abs(average(future.map(p=>p.value))-baseline) <= rmse;
    const validated = forecast?.status === 'available' && forecast.reliability === 'backtested';
    const usableForecastGrowth = validated && seasonAdjustedGrowth !== null && finite(rmse) && !withinError ? seasonAdjustedGrowth : null;
    const conflict = finite(yoyGrowth) && finite(usableForecastGrowth) && ((yoyGrowth>=5&&usableForecastGrowth<=-5)||(yoyGrowth<=-5&&usableForecastGrowth>=5));
    const notes = [];
    if (declining) notes.push('Recent sales have declined; investigate demand before expanding.');
    if (conflict) notes.push('Historical sales and the reliable forecast point in opposite directions.');
    if (forecast?.status === 'available') {
        if (!validated) notes.push('The forecast is exploratory; it is not used as growth evidence.');
        else if (seasonAdjustedGrowth === null) notes.push('Comparable historical calendar months are unavailable; the forecast is not used as growth evidence.');
        else if (!finite(rmse)) notes.push('A historical forecast error estimate is unavailable; the forecast is not used as growth evidence.');
        else if (withinError) notes.push('The forecast change is within the historical error magnitude; it is not used as strong growth evidence.');
        else notes.push('Expected growth is compared with the same calendar months last year.');
    }
    return { recentComparableGrowth, recentSequentialGrowth, seasonAdjustedGrowth, withinError, declining, conflict, usableForecastGrowth, notes };
}
export function decisionOverride(strategy,evidence) {
    if (evidence.declining || evidence.conflict) return 'MONITOR / LOWER PRIORITY';
    return strategy;
}
