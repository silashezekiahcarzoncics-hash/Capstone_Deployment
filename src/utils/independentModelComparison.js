import { forecastAccuracyVerdict } from './forecastAccuracy.js';

export const PRIMARY_MODELS = ['arima', 'prophet', 'random_forest'];

// The top-level response names the requested primary model, while chart.model
// names the actually fitted primary model.
export function requestedPrimaryModel(data) {
    if (PRIMARY_MODELS.includes(data?.modelAssignment?.assignedModel)) return data.modelAssignment.assignedModel;
    const name = String(data?.model || '').toLowerCase();
    if (name.startsWith('arima')) return 'arima';
    if (name.startsWith('prophet')) return 'prophet';
    if (name.startsWith('random forest') || name === 'random_forest') return 'random_forest';
    return null;
}

// Data may refresh between lazy requests. Never compare different historical
// inputs, even when the UI's filters have the same labels.
export function sameForecastHistory(reference, candidate) {
    if (!reference?.chart || !candidate?.chart) return false;
    return reference.target === candidate.target && reference.horizon === candidate.horizon
        && reference.missingMonthMode === candidate.missingMonthMode
        && Array.isArray(reference.chart.history) && Array.isArray(candidate.chart.history)
        && JSON.stringify(reference.chart.history) === JSON.stringify(candidate.chart.history)
        && JSON.stringify(reference.chart.coverage) === JSON.stringify(candidate.chart.coverage);
}

export function sameTest(reference, candidate) {
    if (!reference || !candidate || !reference.independent || !candidate.independent) return false;
    const observations = validation => validation.points?.map(({ month, actual }) => [month, actual]);
    return reference.start === candidate.start && reference.end === candidate.end
        && reference.trainingMonths === candidate.trainingMonths
        && reference.scoredMonths === candidate.scoredMonths
        && reference.baselineMae === candidate.baselineMae && reference.baselineRmse === candidate.baselineRmse
        && reference.baselineMape === candidate.baselineMape
        && Array.isArray(reference.points) && Array.isArray(candidate.points)
        && JSON.stringify(observations(reference)) === JSON.stringify(observations(candidate));
}

export function independentComparisonRows(data, results) {
    const current = requestedPrimaryModel(data);
    return PRIMARY_MODELS.map(model => {
        // Reuse the exact response rendered in the detail card; never recalculate
        // that row from another request or rounded display values.
        const result = model === current ? { data } : results?.[model];
        if (result?.error) return { model, error: result.error, current: model === current };
        if (!result?.data) return { model, current: model === current, pending: true };
        if (!sameForecastHistory(data, result.data)) return { model, error: 'History changed. Refresh the forecast and reopen this dialog.', current: model === current };
        const chart = result.data.chart;
        return { model, current: model === current, actualModel: chart.model,
            validation: chart.validation?.independent ? chart.validation : null,
            reliability: forecastAccuracyVerdict(chart).evidenceLabel, reason: chart.reason };
    });
}

function previousMonth(month) {
    const [year, m] = month.split('-').map(Number);
    return new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 7);
}
function monthsBetween(start, end) {
    if (!start || !end) return 0;
    const index = month => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
    return Math.max(0, index(end) - index(start) + 1);
}

export function evaluationTimeline(chart, assignment) {
    const start = chart?.coverage?.start;
    const selection = assignment?.selectionWindow;
    const final = chart?.validation?.independent ? chart.validation : assignment?.finalHoldout;
    if (!start || !selection?.start || !selection?.end || !final?.start || !final?.end) return null;
    // Draw a contiguous timeline only when the actual evaluation windows align.
    if (selection.end !== previousMonth(final.start)) return null;
    const initialEnd = previousMonth(selection.start);
    const segments = [
        { label: 'Initial training history', start, end: initialEnd, months: monthsBetween(start, initialEnd), tone: 'training' },
        { label: 'Model selection', start: selection.start, end: selection.end, months: monthsBetween(selection.start, selection.end), tone: 'selection' },
        { label: chart.validation?.independent ? 'Independent test' : 'Reserved final test window', start: final.start, end: final.end, months: monthsBetween(final.start, final.end), tone: 'test' }
    ];
    return segments.every(segment => segment.months > 0) ? segments : null;
}
