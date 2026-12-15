import { compactPesoFormatter, decimalFormatter, wholePesoFormatter } from "./formatters.js";
export const number = value => value == null || !Number.isFinite(Number(value)) ? 'N/A' : decimalFormatter.format(value);
export const metricValue = (value, target) => value == null || !Number.isFinite(Number(value)) ? 'N/A' : target === 'revenue'
    ? (Math.abs(Number(value)) >= 1_000_000 ? compactPesoFormatter : wholePesoFormatter).format(value)
    : number(value);

// Display wording only. Strategy keys are the backend decision identifiers.
export const STRATEGIES = [
    { key: 'EXPAND SELECTIVELY', title: 'Expand', description: 'Sales are relatively strong and show signs of growth.', action: 'Consider expanding gradually after checking profit margins, available stock and budget.', tone: 'promote' },
    { key: 'SUSTAIN CORE DEMAND', title: 'Maintain', description: 'Sales are relatively strong, with little overall change. This does not mean sales are the same every month.', action: 'Maintain product availability and continue monitoring sales.', tone: 'maintain' },
    { key: 'PILOT AND VALIDATE', title: 'Test', description: 'Sales are moderate compared with other groups but show signs of growth.', action: 'Try a small sales or promotional effort and review actual results before committing more resources.', tone: 'test' },
    { key: 'MONITOR / LOWER PRIORITY', title: 'Monitor', description: 'Sales performance does not yet meet the criteria for expansion or maintenance, or there are signs that need closer attention.', action: 'Review sales performance before increasing investment.', tone: 'monitor' }
];
export const INSUFFICIENT_STATUS = { key: 'INSUFFICIENT EVIDENCE', title: 'Insufficient Evidence', description: 'The available sales information does not meet the requirements for recommending an action.', action: 'Review existing records or collect more reliable sales information.', tone: 'insufficient' };
export const strategyMeta = value => STRATEGIES.find(item => item.key === value) || INSUFFICIENT_STATUS;

export const BASELINE_REFERENCE = 'The basic reference estimate uses the last month’s sales before the testing period as the estimate for every month being tested.';
export const RELIABILITY_GUIDANCE = 'Validated: past testing showed the forecast had a smaller average difference in revenue than the basic reference estimate, and met the system’s testing requirements. Exploratory: the forecast may offer useful insight, but did not meet those requirements; use it with caution. ' + BASELINE_REFERENCE;

export function forecastReliability(row) {
    if (!row.forecastAvailable) return 'No forecast is available for this selection.';
    const hasError = row.forecastMape != null && Number.isFinite(Number(row.forecastMape));
    const error = hasError ? `Past forecasts differed from actual sales by an average of ${number(row.forecastMape)}% in months with nonzero sales.` : 'The average percentage error is not available.';
    const comparison = row.forecastBeatsBenchmark === false
        ? 'The basic reference estimate had the same or a smaller average difference in revenue.'
        : row.forecastBeatsBenchmark === true
            ? 'The forecast had a smaller average difference in revenue than the basic reference estimate.'
            : 'There is not enough information to compare with the basic reference estimate.';
    return `${error} ${comparison} ${BASELINE_REFERENCE} ${row.forecastReliability === 'backtested' ? 'The forecast met the system’s testing requirements.' : 'Use this estimate with caution.'}`;
}

export function metricName(target) {
    return target === 'revenue' ? 'sales' : target === 'orders' ? 'orders' : 'units sold';
}

export function monthlyValue(value, target) {
    return target === 'revenue' ? metricValue(value, target) : number(value);
}

export function monthlyDescription(value, target) {
    if (target === 'revenue') return `${monthlyValue(value, target)} in sales per month`;
    if (target === 'orders') return `${monthlyValue(value, target)} orders per month`;
    return `${monthlyValue(value, target)} units sold per month`;
}

function changeInPlainWords(value) {
    return `${number(Math.abs(Number(value)))}% ${Number(value) >= 0 ? 'higher' : 'lower'}`;
}

export function plainInsufficientReasons(reasons = []) {
    return reasons.map(reason => {
        if (/Fewer than \d+ distinct orders/i.test(reason)) return 'Fewer than 20 orders were found in the records.';
        if (/Fewer than \d+ active months/i.test(reason)) return 'Sales were recorded in fewer than 6 different months.';
        if (/No valid year-over-year growth or usable forecast growth/i.test(reason)) return 'There is not enough information to compare how sales have changed.';
        if (/Recent demand is incomplete/i.test(reason)) return 'Recent monthly sales records are incomplete, so a fair comparison is not possible.';
        return 'Review the sales records before making a recommendation.';
    }).join(' ');
}

export function recommendationText(row) {
    if (!row) return '';
    if (row.historicalOnlyAssessment) return `Sales for ${row.category} in ${row.province} can be reviewed, but it is too early to recommend expansion.`;
    if (row.eligible && row.decisionEvidence?.declining) return `Sales for ${row.category} in ${row.province} have declined recently.`;
    if (row.eligible && row.decisionEvidence?.conflict) return `Past sales and expected sales point in different directions for ${row.category} in ${row.province}.`;
    const focus = {
        'EXPAND SELECTIVELY': `Sales for ${row.category} in ${row.province} are relatively strong, with signs of growth.`,
        'SUSTAIN CORE DEMAND': `Sales for ${row.category} in ${row.province} are relatively strong, with little overall change.`,
        'PILOT AND VALIDATE': `Sales for ${row.category} in ${row.province} are moderate compared with other groups, with signs of growth.`,
        'MONITOR / LOWER PRIORITY': `Sales evidence for ${row.category} in ${row.province} does not currently support expansion.`
    };
    return row.eligible ? focus[row.strategy] || focus['MONITOR / LOWER PRIORITY'] : `There is not enough reliable sales information for ${row.category} in ${row.province} to recommend an action.`;
}

export function nextStepText(row) {
    if (!row) return '';
    if (row.historicalOnlyAssessment) return 'Keep products available and review sales as more records become available.';
    if (!row.eligible) return 'Review existing records or collect more reliable sales information before deciding on an action.';
    if (row.decisionEvidence?.declining || row.decisionEvidence?.conflict) return 'Maintain product availability and investigate recent demand and promotions before expanding.';
    return ({'EXPAND SELECTIVELY':'Consider expanding gradually after checking profit margins, stock and budget.', 'SUSTAIN CORE DEMAND':'Maintain product availability and continue monitoring monthly sales.', 'PILOT AND VALIDATE':'Run a small market or promotional test and review actual results before increasing investment.', 'MONITOR / LOWER PRIORITY':'Review sales performance before committing more resources.'})[row.strategy] || 'Monitor actual sales before committing resources.';
}

export function evidenceSentence(row, target = 'revenue', horizon = 6) {
    if (!row) return '';
    if (!row.eligible) {
        if (row.historicalOnlyAssessment) return `Recent recorded average: ${monthlyDescription(row.demand, target)}. More sales history is needed to assess growth.`;
        return plainInsufficientReasons(row.insufficientReasons || []) || 'More complete sales records are needed.';
    }
    const measure = metricName(target);
    const sentences = [`Recent average: ${monthlyDescription(row.demand, target)}.`];
    if (row.yoyGrowth != null && Number.isFinite(Number(row.yoyGrowth))) {
        sentences.push(Number(row.yoyGrowth) === 0 ? `${measure[0].toUpperCase() + measure.slice(1)} were unchanged from the same period last year.` : `${measure[0].toUpperCase() + measure.slice(1)} were ${changeInPlainWords(row.yoyGrowth)} than the same period last year.`);
    }
    if (row.forecastAvailable && row.forecastGrowth != null && Number.isFinite(Number(row.forecastGrowth))) {
        const change = Number(row.forecastGrowth);
        sentences.push(change === 0 ? `The next ${horizon} months may see similar monthly demand.` : `Monthly ${measure} may be ${changeInPlainWords(change)} over the next ${horizon} months compared with the recent average.`);
        if (row.forecastReliability !== 'backtested') sentences.push('This estimate is uncertain.');
        else if (!row.forecastGrowthUsedForScoring) sentences.push('Treat this estimate with caution.');
    }
    return sentences.join(' ');
}

export function growthDescription(row) {
    if (!row.growthEvidenceAvailable) return 'Comparable growth evidence is not strong enough to score; any available estimate is shown separately.';
    const parts = [];
    if (row.yoyGrowth != null && Number.isFinite(Number(row.yoyGrowth))) parts.push(`${changeInPlainWords(row.yoyGrowth)} compared with the previous year`);
    if (row.forecastGrowthUsedForScoring && row.decisionEvidence?.seasonAdjustedGrowth != null) parts.push(`the validated estimate is ${changeInPlainWords(row.decisionEvidence.seasonAdjustedGrowth)} than the same months last year`);
    else if (row.forecastEvidenceNote) parts.push(row.forecastEvidenceNote);
    return parts.join('; ') || 'More sales records are needed to show a clear change.';
}

