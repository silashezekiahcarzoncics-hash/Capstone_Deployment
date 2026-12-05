import { normalizeForecastSettings } from "../data/forecastSettings.js";
import { defaultCategoryValues } from './checklistSelection.js';
import { scopeCategoryOptions, forecastCategoryOptions, scopedGeography, provinceOptions } from './geographicScope.js';

// Options come from the GLOBAL scope response, not the currently narrowed chart.
export function comparisonOptions(data, scope, forecast = false) {
    const categories = defaultCategoryValues(forecast ? forecastCategoryOptions(data, scope) : scopeCategoryOptions(data, scope), scope);
    const provinces = provinceOptions(scopedGeography(data?.scope?.geography || [], scope));
    const eligible = forecast && Array.isArray(data?.forecastScopeOptions?.provinces)
        ? new Set(data.forecastScopeOptions.provinces.map(item => item.key)) : null;
    return { categories, provinces: eligible ? provinces.filter(p => eligible.has(p.value)) : provinces };
}

// [] is aggregated all-in-scope; null is a cleared draft.
export function explicitComparisonSelection(values, options, legacyKey = '') {
    const allowed = options.map(item => typeof item === 'string' ? item : item.value || item.key);
    if (!legacyKey && values === null) return null;
    const requested = legacyKey ? [legacyKey] : Array.isArray(values) ? values : allowed;
    const valid = [...new Set(requested)].filter(value => allowed.includes(value));
    return requested.length && !valid.length && allowed.length ? null : valid;
}
export function switchComparison(mode, options, selection = {}) {
    return { compareBy: mode, categories: explicitComparisonSelection(selection.defaultCategories ? undefined : selection.categories, options.categories, selection.category || ''), province: '', provinceKey: '',
        provinces: explicitComparisonSelection(selection.provinces !== undefined ? selection.provinces : selection.provinceKeys, options.provinces, selection.provinceKey || (selection.province ? options.provinces.find(p => p.name === selection.province)?.value : '')) };
}
export function descriptiveRequestFilters(selection) {
    const provinceKeys = selection.provinces?.length ? selection.provinces : selection.provinceKey ? [selection.provinceKey] : [];
    return { categories: selection.categories || [], province: provinceKeys.length ? '' : selection.province || '', provinceKeys };
}
export function forecastSelectionFromDraft(draft) {
    if (!Array.isArray(draft.categories) || (!draft.provinceKey && !Array.isArray(draft.provinceKeys))) throw new Error("Select categories and provinces, or use All, before applying settings.");
    const categories = [...draft.categories];
    const provinceKeys = draft.provinceKey ? [draft.provinceKey] : [...(draft.provinceKeys || [])];
    return { compareBy: draft.compareBy, categories, category: draft.compareBy === 'category' && categories.length === 1 ? categories[0] : '',
        provinceKey: draft.compareBy === 'category' && provinceKeys.length === 1 ? provinceKeys[0] : '', provinceKeys };
}
export function forecastDraft(selection, settings) {
    const normalized = normalizeForecastSettings(settings);
    return { compareBy: selection.compareBy || 'category', categories: [...(selection.categories || (selection.category ? [selection.category] : []))],
        provinceKey: selection.provinceKey || '', provinceKeys: [...(selection.provinceKeys?.length ? selection.provinceKeys : selection.provinceKey ? [selection.provinceKey] : [])],
        horizon: settings.horizon, model: normalized.model, missingMonthMode: normalized.missingMonthMode, target: settings.target };
}

export function resolveTrendYears(years, previous, current) {
    if (years.includes(previous) && years.includes(current) && previous < current) return { previousYear: previous, currentYear: current };
    if (years.includes(previous) && years.some(year => year > previous)) return { previousYear: previous, currentYear: years.at(-1) };
    if (years.includes(current) && years.some(year => year < current)) return { previousYear: years.filter(year => year < current).at(-1), currentYear: current };
    return { previousYear: years.at(-2) || '', currentYear: years.at(-1) || '' };
}

// Same month selection and denominator as the original Sales Overview KPI.
export function averageMonthlySales(trend, comparisonSeries, metricKey, scope) {
    const completeMonths = trend.filter(row => !row.partial
        && !(row.adjustmentKinds || []).includes('data_gap')
        && (Number(row.rows) > 0 || (Number(row.rows) === 0 && (row.adjustmentKinds || []).some(kind => kind === 'closure' || kind === 'no_sales')))
        && isCompleteMonthInScope(row.name, scope));
    const average = rows => completeMonths.length
        ? completeMonths.reduce((total, month) => total + (Number(rows.get(month.name)) || 0), 0) / completeMonths.length
        : null;
    const averageValue = average(new Map(trend.map(row => [row.name, Number(row[metricKey]) || 0])));
    const breakdown = comparisonSeries.map(series => ({ name: series.name, color: series.color,
        value: average(new Map((series.rows || []).map(row => [row.name, Number(row[metricKey]) || 0]))) }));
    return { completeMonths, averageValue, breakdown };
}

function isCompleteMonthInScope(month, scope) {
    if (scope?.period !== "Custom Range") return true;
    if (scope.start?.slice(0, 7) === month && scope.start.slice(8, 10) !== "01") return false;
    if (scope.end?.slice(0, 7) === month) {
        const [year, monthNumber] = month.split("-").map(Number);
        const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
        if (Number(scope.end.slice(8, 10)) !== lastDay) return false;
    }
    return true;
}

