import { checklistDraftReady, checklistSelectionKey } from "../utils/checklistSelection";
import { forecastSelectionFromDraft, switchComparison } from "../utils/executiveSync";
import { decimalFormatter, longMonthFormatter, pesoFormatter, twoDecimalFormatter } from "../utils/formatters.js";
import { geographicScopeLabel, scopedGeography, forecastCategoryOptions } from "../utils/geographicScope";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useId } from 'react';
import { FaLightbulb, FaChartLine, FaInfoCircle, FaSlidersH, FaChevronDown } from 'react-icons/fa';
import CategoryMultiSelect from '../components/CategoryMultiSelect';
import { categorySeriesColor } from '../utils/categorySeriesColor';
import { narrowScope } from '../utils/analyticsFilterScope';
import { provinceComparisonKey } from '../utils/provinceComparison';
import { fetchPredictive, getCachedPredictive, fetchForecastComparisons, getCachedForecastComparisons } from '../data/analyticsApi';
import { prepareForecastMetric } from '../data/forecastMetricPreload';
import DemandSignalsSection from '../components/DemandSignalsSection';
import ForecastScatterChart from '../components/ForecastScatterChart';
import GrowthDisplayToggle from '../components/GrowthDisplayToggle';
import { demandRangeOffsets } from '../utils/demandRangeOffsets';
import { DEFAULT_FORECAST_SETTINGS, normalizeMissingMonthMode } from '../data/forecastSettings';
import { describeAdjustment } from '../data/adjustmentText';
import { FORECAST_ACCURACY_GUIDE, FORECAST_STATUS_GUIDE, forecastAccuracyLabel, forecastAccuracyVerdict, formatErrorPercent } from '../utils/forecastAccuracy';
import { PRIMARY_MODELS, requestedPrimaryModel, sameForecastHistory, sameTest, independentComparisonRows, evaluationTimeline } from '../utils/independentModelComparison';
import { DEFAULT_SCOPE, monthLabel, useAnalytics } from '../hooks/useAnalytics';
import '../styles/analytics-redesign.css';
import '../styles/predictive.css';

const formatAxisValue = (value, target) => {
    if (value == null || !Number.isFinite(Number(value))) return 'N/A';
    return (target === 'revenue' ? pesoFormatter : twoDecimalFormatter).format(value);
};
const formatValue = (value, target) => {
    const formatted = formatAxisValue(value, target);
    if (formatted === 'N/A' || target === 'revenue') return formatted;
    return `${formatted} ${target === 'orders' ? 'orders' : 'units'}`;
};

const formatPercent = value => value == null ? 'N/A' : `${value > 0 ? '+' : ''}${decimalFormatter.format(value)}%`;
const formatChange = (current, forecast, target) => current == null || forecast == null ? 'N/A' : `${forecast - current > 0 ? '+' : ''}${formatValue(forecast - current, target)}`;
const HISTORICAL_BASELINE_EXPLANATION = 'Historical monthly baseline calculated from up to the latest 12 eligible model-series observations.';
const FORECAST_AGGREGATION_EXPLANATION = 'Forecasts are independently calculated at each geographic and product level. Aggregated forecasts may differ from the sum of individual forecasts.';
const forecastModelLabel = value => ({ arima: 'ARIMA (Historical Patterns)', prophet: 'Prophet (Seasonal Trends)', 'Prophet-style': 'Prophet (Seasonal Trends)', 'Prophet-style trend and yearly seasonality': 'Prophet (Seasonal Trends)', random_forest: 'Random Forest (Complex Patterns)', auto: 'Auto (Lowest Error)' }[value] || value);
const missingMonthModeLabel = value => ({
    strict: 'Complete Sales History',
    confirmed_zero: 'Count Confirmed No-Sales Months'
}[value] || value);
const MISSING_MONTH_MODE_COPY = {
    strict: 'Use complete historical records. Unconfirmed missing months make the forecast unavailable.',
    confirmed_zero: 'Count a missing month as zero only when a full no-sales period is confirmed. Unknown gaps remain unavailable.'
};
const emptyForecastMessage = mode => mode === 'strict'
    ? 'No province-category pairs meet strict history checks. Unknown missing months and incomplete records remain unavailable; review each pair’s eligibility reason below.'
    : 'No province-category pairs meet the selected forecasting requirements. Some categories may have unresolved missing months. Review the eligibility details or select another handling mode.';
const reliabilityLabel = value => ({ very_low: 'Early projection', low: 'Moderate history', backtested: 'Backtested · beats baseline reference', backtested_weak: 'Backtested · no better than baseline reference', exploratory: 'Exploratory · limited validation' }[value] || 'Needs more history');
const reliabilityHistoryLabel = value => value === 'backtested' || value === 'backtested_weak'
    ? 'Backtested'
    : value === 'exploratory' ? 'Exploratory' : reliabilityLabel(value);
const reliabilityValidationNote = value => value === 'backtested'
    ? 'Beats baseline reference'
    : value === 'backtested_weak'
        ? 'Does not beat baseline'
        : 'Validation unavailable or not established';
const provinceSelectionLabel = key => {
    if (!key) return 'All Provinces';
    try {
        const [region, province] = JSON.parse(key);
        return province ? `${province} · ${region}` : 'Selected province';
    } catch {
        return 'Selected province';
    }
};
const ROWS_PER_PAGE = 30;
const EMPTY_FORECAST_SELECTION = Object.freeze({ category: '', categories: [], provinceKey: '' });
const adjustmentInfo = (completeness, month) => {
    const rows = (completeness?.adjustments || []).filter(item => item.start?.slice(0, 7) <= month && item.end?.slice(0, 7) >= month && item.exclude_from_training);
    return { kinds: [...new Set(rows.map(item => item.kind))], reason: rows.find(item => item.reason)?.reason || '' };
};

export default function PredictiveAnalytics({ scope = DEFAULT_SCOPE, active = true, forecastSettings = DEFAULT_FORECAST_SETTINGS, onForecastSettingsChange = () => {}, forecastSelection = EMPTY_FORECAST_SELECTION, awaitingDefaultCategories = false, onForecastSelectionChange = () => {}, onViewPrescriptive = () => {}, onReturnToStrategy = () => {}, onExitPairForecast = () => {}, selectionRequest = null, prescriptiveReturn = null }) {
    const { data: scopeAnalytics } = useAnalytics(scope, active);
    const [target, setTarget] = useState(forecastSettings.target);
    const [horizon, setHorizon] = useState(forecastSettings.horizon);
    const [forecastModel, setForecastModel] = useState(forecastSettings.model);
    const [missingMonthMode, setMissingMonthMode] = useState(normalizeMissingMonthMode(forecastSettings.missingMonthMode));
    const [selectedChartPointKey, setSelectedChartPointKey] = useState('');
    const selectChartPoint = useCallback(({ point, kind }) => setSelectedChartPointKey(current => current === `${kind}:${point.month}` ? '' : `${kind}:${point.month}`), []);
    const [category, setCategory] = useState(forecastSelection.category || '');
    const [chartCategories, setChartCategories] = useState(forecastSelection.categories || (forecastSelection.category ? [forecastSelection.category] : []));
    const [provinceKey, setProvinceKey] = useState(forecastSelection.provinceKey || '');
    const [compareBy, setCompareBy] = useState(forecastSelection.compareBy || 'category');
    const [comparisonProvinceKeys, setComparisonProvinceKeys] = useState(forecastSelection.provinceKeys || []);
    const [draftHorizon, setDraftHorizon] = useState(forecastSettings.horizon);
    const [draftForecastModel, setDraftForecastModel] = useState(forecastSettings.model);
    const [draftMissingMonthMode, setDraftMissingMonthMode] = useState(normalizeMissingMonthMode(forecastSettings.missingMonthMode));
    const [draftCategories, setDraftCategories] = useState(forecastSelection.categories || (forecastSelection.category ? [forecastSelection.category] : []));
    const [draftProvinceKey, setDraftProvinceKey] = useState('');
    const [draftCompareBy, setDraftCompareBy] = useState(forecastSelection.compareBy || 'category');
    const [draftComparisonProvinceKeys, setDraftComparisonProvinceKeys] = useState(forecastSelection.provinceKeys || []);
    const [revision, setRevision] = useState(0);
    const [provincePage, setProvincePage] = useState(1);
    const [overviewPage, setOverviewPage] = useState(1);
    const [overviewView, setOverviewView] = useState('chart');
    const [overviewChartStyle, setOverviewChartStyle] = useState('bars');
    const [overviewGrowthDisplay, setOverviewGrowthDisplay] = useState('value');
    const [highlightedOverviewKey, setHighlightedOverviewKey] = useState('');
    const [overviewNavigationRequest, setOverviewNavigationRequest] = useState(null);
    const [selectedScatterPair, setSelectedScatterPair] = useState(null);
    const [insufficientPage, setInsufficientPage] = useState(1);
    const [showReliabilityModal, setShowReliabilityModal] = useState(false);
    const [showForecastControlsModal, setShowForecastControlsModal] = useState(false);
    const [showCategoryForecast, setShowCategoryForecast] = useState(false);
    const [showProvinceForecast, setShowProvinceForecast] = useState(false);
    const forceRefresh = useRef(false);
    const resolvedRequestKey = useRef(null);
    const overviewItemRefs = useRef(new Map());
    const scopeKey = JSON.stringify(scope);
    // Shared selection is applied by an effect; do not request the old aggregate
    // forecast during the render before that effect synchronizes local controls.
    const syncingCategories = JSON.stringify(chartCategories) !== JSON.stringify(forecastSelection.categories || (forecastSelection.category ? [forecastSelection.category] : []));
    const syncingGeography = compareBy !== (forecastSelection.compareBy || 'category') || provinceKey !== (forecastSelection.provinceKey || '') || JSON.stringify(comparisonProvinceKeys) !== JSON.stringify(forecastSelection.provinceKeys || []);
    const waitingForCategorySelection = awaitingDefaultCategories || syncingCategories || syncingGeography;
    const comparisonScope = useMemo(() => narrowScope(scope, {
        categories: chartCategories,
        provinceKeys: provinceKey ? [provinceKey] : comparisonProvinceKeys
    }), [scope, compareBy, chartCategories, comparisonProvinceKeys, provinceKey]);
    const comparisonProvinceMode = compareBy === 'province' && comparisonProvinceKeys.length > 0;
    const categoryComparisonMode = compareBy === 'category' && chartCategories.length > 1;
    const showForecastComparison = categoryComparisonMode || comparisonProvinceMode;
    const requestKey = JSON.stringify({ scopeKey, target, horizon, forecastModel, missingMonthMode, category, provinceKey, compareBy, categories: chartCategories, provinceKeys: comparisonProvinceKeys, revision });
    useEffect(() => {
        setSelectedChartPointKey('');
    }, [requestKey]);
    const [state, setState] = useState(() => {
        const data = getCachedPredictive({ scope: comparisonScope, target, horizon, model: forecastModel, missingMonthMode, category: compareBy === 'province' ? '' : category, provinceKey: compareBy === 'province' ? '' : provinceKey });
        return { key: data ? requestKey : '', loading: !data, data };
    });
    const categoryForecastModel = forecastModel;
    const comparisonRequestKey = JSON.stringify({ scopeKey, target, horizon, model: categoryForecastModel, missingMonthMode, compareBy, provinceKey, provinceKeys: comparisonProvinceKeys, categories: chartCategories, revision });
    const [comparisonState, setComparisonState] = useState({ key: '', loading: false, series: [] });
    const [metricPreload, setMetricPreload] = useState({ key: '', loading: false });
    const [metricSwitching, setMetricSwitching] = useState('');
    const [metricSwitchError, setMetricSwitchError] = useState('');
    const metricSwitchAbort = useRef(null);

    useEffect(() => () => metricSwitchAbort.current?.abort(), []);

    useEffect(() => {
        if (!highlightedOverviewKey) return undefined;
        const timeout = window.setTimeout(() => setHighlightedOverviewKey(''), 2400);
        return () => window.clearTimeout(timeout);
    }, [highlightedOverviewKey, overviewNavigationRequest]);

    useEffect(() => {
        const request = overviewNavigationRequest;
        if (!request || (request.view === 'chart' && request.chartStyle === 'scatter')) return undefined;
        const frame = window.requestAnimationFrame(() => {
            overviewItemRefs.current.get(request.key)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        });
        return () => window.cancelAnimationFrame(frame);
    }, [overviewNavigationRequest]);

    useEffect(() => {
        setTarget(forecastSettings.target);
        setHorizon(forecastSettings.horizon);
        setForecastModel(forecastSettings.model);
        setMissingMonthMode(normalizeMissingMonthMode(forecastSettings.missingMonthMode));
        setDraftHorizon(forecastSettings.horizon);
        setDraftForecastModel(forecastSettings.model);
        setDraftMissingMonthMode(normalizeMissingMonthMode(forecastSettings.missingMonthMode));
    }, [forecastSettings.target, forecastSettings.horizon, forecastSettings.model, forecastSettings.missingMonthMode]);

    useEffect(() => {
        setCategory('');
        setChartCategories([]);
        setProvinceKey('');
        setCompareBy('category');
        setComparisonProvinceKeys([]);
        setDraftCategories([]);
        setDraftProvinceKey('');
        setDraftCompareBy('category');
        setDraftComparisonProvinceKeys([]);
    }, [scopeKey]);

    useEffect(() => {
        const nextCategory = forecastSelection.category || '';
        const nextProvinceKey = forecastSelection.provinceKey || '';
        const nextCategories = Array.isArray(forecastSelection.categories)
            ? forecastSelection.categories
            : (nextCategory ? [nextCategory] : []);
        setCategory(nextCategory);
        setChartCategories(nextCategories);
        setProvinceKey(nextProvinceKey);
        setDraftCategories(nextCategories);
        setDraftProvinceKey(nextProvinceKey);
        const nextCompareBy = forecastSelection.compareBy || 'category';
        const nextProvinceKeys = forecastSelection.provinceKeys || [];
        setCompareBy(nextCompareBy);
        setDraftCompareBy(nextCompareBy);
        setComparisonProvinceKeys(nextProvinceKeys);
        setDraftComparisonProvinceKeys(nextProvinceKeys);
    }, [scopeKey, forecastSelection.category, forecastSelection.provinceKey, JSON.stringify(forecastSelection.categories || []), forecastSelection.compareBy, JSON.stringify(forecastSelection.provinceKeys || [])]);

    useEffect(() => {
        if (!selectionRequest) return;
        setCompareBy('category');
        setDraftCompareBy('category');
        setComparisonProvinceKeys([]);
        setDraftComparisonProvinceKeys([]);
        setCategory(selectionRequest.category);
        setChartCategories(selectionRequest.category ? [selectionRequest.category] : []);
        setDraftCategories(selectionRequest.category ? [selectionRequest.category] : []);
        setProvinceKey(selectionRequest.provinceKey);
        setDraftProvinceKey(selectionRequest.provinceKey);
    }, [selectionRequest?.requestId]);

    useEffect(() => {
        setProvincePage(1);
        setOverviewPage(1);
        setInsufficientPage(1);
    }, [scopeKey, target, horizon, forecastModel, missingMonthMode, category, provinceKey, revision]);

    useEffect(() => {
        if (!active || waitingForCategorySelection) return undefined;
        if (resolvedRequestKey.current === requestKey && !forceRefresh.current) return undefined;
        resolvedRequestKey.current = null;
        const controller = new AbortController();
        const requestParams = {
            scope: comparisonScope,
            target,
            horizon,
            model: forecastModel,
            missingMonthMode,
            category: compareBy === 'province' ? '' : category,
            provinceKey: compareBy === 'province' ? '' : provinceKey
        };
        const cached = forceRefresh.current ? null : getCachedPredictive(requestParams);
        if (cached) {
            // The winner belongs to this response, not to the user's preference.
            resolvedRequestKey.current = requestKey;
            setState({ key: requestKey, loading: false, data: cached });
            return () => controller.abort();
        }
        setState({ key: requestKey, loading: true });

        async function load() {
            try {
                const refresh = forceRefresh.current;
                forceRefresh.current = false;
                const result = await fetchPredictive({
                    ...requestParams,
                    refresh
                }, controller.signal);
                if (controller.signal.aborted) return;
                resolvedRequestKey.current = requestKey;
                setState({ key: requestKey, loading: false, data: result });
            } catch (error) {
                if (!controller.signal.aborted && error.name !== 'AbortError') setState({ key: requestKey, loading: false, error: error.message });
            }
        }

        load();
        return () => controller.abort();
    }, [scopeKey, target, horizon, forecastModel, missingMonthMode, category, provinceKey, compareBy, chartCategories, revision, requestKey, active, waitingForCategorySelection, comparisonScope, onForecastSettingsChange]);

    const current = state.key === requestKey ? state : (() => {
        const data = getCachedPredictive({ scope: comparisonScope, target, horizon, model: forecastModel, missingMonthMode, category: compareBy === 'province' ? '' : category, provinceKey: compareBy === 'province' ? '' : provinceKey });
        return data ? { key: requestKey, loading: false, data } : { loading: true };
    })();
    const data = current.data;
    const modelAssignment = forecastModel === 'auto' ? data?.modelAssignment : null;
    const overviewGrowthRows = useMemo(() => overviewGrowthDisplay === 'value' && data?.overview
        ? data.overview.map(row => ({ ...row, growth: overviewGrowthValue(row) }))
        : data?.overview || [], [data?.overview, overviewGrowthDisplay]);
    const loading = current.loading;
    const controlCategories = (scopeAnalytics ? forecastCategoryOptions(scopeAnalytics, scope) : data?.options.categories || [])
        .filter(name => !Array.isArray(scope.categories) || scope.categories.includes(name));
    const controlProvinces = scopeAnalytics?.forecastScopeOptions?.provinces.map(item => ({ ...item, label: `${item.name} · ${item.region}` }))
        || (scopeAnalytics ? scopedGeography(scopeAnalytics.scope?.geography || [], scope) : null)?.flatMap(region => region.provinces.map(name => ({ key: provinceComparisonKey(region.region, name), name, region: region.region, label: `${name} · ${region.region}` })))
        || data?.options.provinces?.map(item => ({ ...item, label: `${item.name} · ${item.region}` })) || [];
    const selectedProvince = controlProvinces.find(item => item.key === provinceKey);
    const selectedProvinceLabel = !provinceKey && comparisonProvinceKeys.length > 1 ? `${comparisonProvinceKeys.length} selected provinces` : selectedProvince
        ? `${selectedProvince.name} · ${selectedProvince.region}`
        : provinceSelectionLabel(provinceKey);
    const selectedCategoriesLabel = chartCategories.length ? chartCategories.join(', ') : 'All Categories';
    const selectedCategoriesSummaryLabel = chartCategories.length > 1 ? `${chartCategories.length} categories picked` : selectedCategoriesLabel;
    const comparisonProvinceLabels = comparisonProvinceKeys.map(key => controlProvinces.find(item => item.key === key)?.label || provinceSelectionLabel(key));
    const comparisonProvinceSummaryLabel = comparisonProvinceKeys.length > 1
        ? `${comparisonProvinceKeys.length} provinces picked`
        : comparisonProvinceLabels.length ? comparisonProvinceLabels.join(', ') : 'All Provinces';
    const selectionLabel = comparisonProvinceKeys.length
        ? `${comparisonProvinceKeys.length} selected provinces × ${selectedCategoriesLabel}`
        : `${selectedProvince?.name || 'All Provinces'} × ${selectedCategoriesLabel}`;
    const metricPreloadModel = forecastModel;
    const metricPreloadKey = JSON.stringify({ scope: comparisonScope, horizon, model: metricPreloadModel, missingMonthMode,
        category: compareBy === 'province' ? '' : category, provinceKey: compareBy === 'province' ? '' : provinceKey,
        compareBy, categories: chartCategories, provinceKeys: comparisonProvinceKeys, revision });
    const globalCategoriesLabel = scope.categories == null
        ? 'All Categories'
        : scope.categories.length ? scope.categories.join(', ') : 'No Categories';
    const globalPeriodLabel = scope.period === 'Custom Range'
        ? `${scope.start || 'Start date'} – ${scope.end || 'End date'}`
        : scope.period || 'All Available Data';
    const hasPendingChanges = draftHorizon !== horizon || draftForecastModel !== forecastModel || draftMissingMonthMode !== missingMonthMode
        || checklistSelectionKey(draftCategories) !== checklistSelectionKey(chartCategories)
        || draftProvinceKey !== provinceKey || draftCompareBy !== compareBy
        || checklistSelectionKey(draftComparisonProvinceKeys) !== checklistSelectionKey(comparisonProvinceKeys);

    function forecastOptions(metric, model = metricPreloadModel) {
        return { scope: comparisonScope, horizon, target: metric, model, missingMonthMode,
            category: compareBy === 'province' ? '' : category,
            provinceKey: compareBy === 'province' ? '' : provinceKey };
    }
    function comparisonOptions(metric, model = metricPreloadModel) {
        return { scope: comparisonScope, horizon, target: metric, model, missingMonthMode,
            comparisons: comparisonProvinceMode
                ? comparisonProvinceKeys.map(key => ({ category: '', provinceKey: key }))
                : categoryComparisonMode ? chartCategories.map(name => ({ category: name, provinceKey })) : [] };
    }
    function comparisonSeries(group) {
        const names = comparisonProvinceMode
            ? comparisonProvinceKeys.map(key => controlProvinces.find(item => item.key === key)?.label || provinceSelectionLabel(key))
            : chartCategories;
        const colors = comparisonProvinceMode ? controlProvinces.map(item => item.label) : controlCategories;
        return group.series.map((result, index) => ({ ...result, name: names[index], color: categorySeriesColor(names[index], colors) }));
    }
    function prepareMetric(metric, signal) {
        return prepareForecastMetric({ options: forecastOptions(metric), comparisonOptions: comparisonOptions(metric),
            getMain: getCachedPredictive, getComparisons: getCachedForecastComparisons,
            fetchMain: fetchPredictive, fetchComparisons: fetchForecastComparisons, signal });
    }

    // Wait for the main request (including an explicit refresh) before retrieving
    // comparisons. This avoids competing refreshes and stale chart snapshots.
    const mainReady = state.key === requestKey && !state.loading && Boolean(state.data);
    useEffect(() => {
        if (!active || waitingForCategorySelection || !showForecastComparison || !mainReady) return undefined;
        const controller = new AbortController();
        const options = comparisonOptions(target, categoryForecastModel);
        const cached = getCachedForecastComparisons(options);
        if (cached) {
            if (comparisonState.key !== comparisonRequestKey || comparisonState.loading || comparisonState.series.some(item => item.error)) {
                setComparisonState({ key: comparisonRequestKey, loading: false, series: comparisonSeries(cached) });
            }
            return () => controller.abort();
        }
        setComparisonState({ key: comparisonRequestKey, loading: true, series: [] });
        fetchForecastComparisons(options, controller.signal).then(group => {
            if (!controller.signal.aborted) setComparisonState({ key: comparisonRequestKey, loading: false, series: comparisonSeries(group) });
        }).catch(error => {
            if (controller.signal.aborted) return;
            const failed = { series: options.comparisons.map(() => ({ chart: null, error: error.message })) };
            setComparisonState({ key: comparisonRequestKey, loading: false, series: comparisonSeries(failed) });
        });
        return () => controller.abort();
    }, [active, waitingForCategorySelection, showForecastComparison, mainReady, comparisonRequestKey, comparisonScope]);

    // Cancel a metric switch if the scope/model/selection changes or the page is left.
    useEffect(() => {
        setMetricSwitching('');
        setMetricSwitchError('');
        return () => metricSwitchAbort.current?.abort();
    }, [active, waitingForCategorySelection, metricPreloadKey]);

    async function selectMetric(nextTarget) {
        if (nextTarget === target || metricSwitching || !active || waitingForCategorySelection || !mainReady) return;
        const nextModel = metricPreloadModel;
        const controller = new AbortController();
        metricSwitchAbort.current?.abort();
        metricSwitchAbort.current = controller;
        setMetricSwitching(nextTarget);
        setMetricSwitchError('');
        try {
            const { data: result, group } = await prepareMetric(nextTarget, controller.signal);
            if (controller.signal.aborted || metricSwitchAbort.current !== controller) return;
            const nextKey = JSON.stringify({ scopeKey, target: nextTarget, horizon, forecastModel: nextModel,
                missingMonthMode, category, provinceKey, compareBy, categories: chartCategories, provinceKeys: comparisonProvinceKeys, revision });
            const nextComparisonKey = JSON.stringify({ scopeKey, target: nextTarget, horizon, model: nextModel,
                missingMonthMode, compareBy, provinceKey, provinceKeys: comparisonProvinceKeys, categories: chartCategories, revision });
            // Commit the main result and every chart together. No loading/reset frame
            // for a warm metric, and no second request when the effects run.
            resolvedRequestKey.current = nextKey;
            setState({ key: nextKey, loading: false, data: result });
            setComparisonState({ key: nextComparisonKey, loading: false, series: comparisonSeries(group) });
            setTarget(nextTarget);
            onForecastSettingsChange({ target: nextTarget, horizon, model: nextModel, missingMonthMode });
        } catch (error) {
            if (error.name !== 'AbortError' && !controller.signal.aborted) setMetricSwitchError(error.message);
        } finally {
            if (!controller.signal.aborted && metricSwitchAbort.current === controller) setMetricSwitching('');
        }
    }

    const metricSelector = <ForecastMetricSelector value={target} onChange={selectMetric}
        disabled={Boolean(metricSwitching) || waitingForCategorySelection || !mainReady} loading={metricPreload.loading && metricPreload.key === metricPreloadKey} />;

    const activeComparisonReady = !showForecastComparison
        || (comparisonState.key === comparisonRequestKey && !comparisonState.loading);
    useEffect(() => {
        if (!active || waitingForCategorySelection || !mainReady || !activeComparisonReady || showReliabilityModal || showForecastControlsModal || metricSwitching) {
            setMetricPreload(previous => previous.loading ? { ...previous, loading: false } : previous);
            return undefined;
        }
        const controller = new AbortController();
        let current = true;
        setMetricPreload({ key: metricPreloadKey, loading: true });
        // Prioritize the other two metrics, then verify the active one is cached.
        // Keep the queue bounded; a click can join an in-flight request instead of
        // waiting for the entire preload to finish.
        const metrics = ['revenue', 'orders', 'quantity'].filter(metric => metric !== target).concat(target);
        async function preloadMetrics() {
            let failed = false;
            for (const metric of metrics) {
                if (controller.signal.aborted) return;
                try { await prepareMetric(metric, controller.signal); }
                catch (error) { if (controller.signal.aborted) return; failed = true; }
            }
            if (current) setMetricPreload({ key: metricPreloadKey, loading: false, error: failed ? 'Some forecasts could not be preloaded.' : '' });
        }
        const timer = setTimeout(preloadMetrics, 250);
        return () => { current = false; clearTimeout(timer); controller.abort(); };
    }, [active, waitingForCategorySelection, mainReady, activeComparisonReady, metricPreloadKey, showReliabilityModal, showForecastControlsModal, metricSwitching]);

    function generateForecast() {
        if (!checklistDraftReady(draftCategories, draftProvinceKey ? [draftProvinceKey] : draftComparisonProvinceKeys)) return;
        setHorizon(draftHorizon);
        setForecastModel(draftForecastModel);
        setMissingMonthMode(draftMissingMonthMode);
        setCompareBy(draftCompareBy);
        setComparisonProvinceKeys([...(draftComparisonProvinceKeys || [])]);
        onForecastSettingsChange({ target, horizon: draftHorizon, model: draftForecastModel, missingMonthMode: draftMissingMonthMode });
        const next = forecastSelectionFromDraft({ compareBy: draftCompareBy, categories: draftCategories, provinceKey: draftProvinceKey, provinceKeys: draftComparisonProvinceKeys });
        setCategory(next.category);
        setChartCategories(next.categories);
        setProvinceKey(next.provinceKey);
        setComparisonProvinceKeys(next.provinceKeys);
        onForecastSelectionChange(next);
    }

    function openForecastControls() {
        setDraftHorizon(horizon);
        setDraftForecastModel(forecastModel);
        setDraftMissingMonthMode(missingMonthMode);
        const next = switchComparison(compareBy, { categories: controlCategories, provinces: controlProvinces.map(p => ({value:p.key})) }, {categories:chartCategories, provinceKey, provinceKeys:comparisonProvinceKeys});
        setDraftCategories(next.categories);
        setDraftProvinceKey("");
        setDraftCompareBy(compareBy);
        setDraftComparisonProvinceKeys(next.provinces);
        setShowForecastControlsModal(true);
    }

    function closeForecastControls() {
        setDraftHorizon(horizon);
        setDraftForecastModel(forecastModel);
        setDraftMissingMonthMode(missingMonthMode);
        setDraftCategories([...chartCategories]);
        setDraftProvinceKey(provinceKey);
        setDraftCompareBy(compareBy);
        setDraftComparisonProvinceKeys([...comparisonProvinceKeys]);
        setShowForecastControlsModal(false);
    }

    function applyForecastControls() {
        generateForecast();
        setShowForecastControlsModal(false);
    }

    function selectOverviewProvince(row) {
        setDraftProvinceKey(JSON.stringify([row.region, row.province]));
        document.getElementById('pa-chart')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function selectOverviewCategory(row) {
        setDraftCategories([row.category]);
        document.getElementById('pa-chart')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function selectOverviewPair(row) {
        setDraftProvinceKey(JSON.stringify([row.region, row.province]));
        setDraftCategories([row.category]);
        document.getElementById('pa-chart')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function selectScatterPair(row) {
        setDraftProvinceKey(JSON.stringify([row.region, row.province]));
        setDraftCategories([row.category]);
        setSelectedScatterPair(row);
    }

    function toggleOverviewGrowthDisplay(nextValue) {
        setOverviewGrowthDisplay(nextValue);
    }

    function openSelectedScatterForecast() {
        document.getElementById('pa-chart')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function navigateToOverview(row) {
        const target = row.source === 'category'
            ? data?.overview?.find(item => item.category === row.category)
            : data?.overview?.find(item => item.key === row.key)
                || data?.overview?.find(item => item.region === row.region && item.province === row.province && item.category === row.category);
        if (!target) return;

        const targetIndex = data.overview.indexOf(target);
        setHighlightedOverviewKey(target.key);
        if (overviewView === 'table') setOverviewPage(Math.floor(targetIndex / ROWS_PER_PAGE) + 1);
        setOverviewNavigationRequest(previous => ({
            key: target.key,
            view: overviewView,
            chartStyle: overviewChartStyle,
            requestId: (previous?.requestId || 0) + 1
        }));
    }

    useEffect(() => {
        if (!showForecastControlsModal) return undefined;
        const handleKeyDown = event => {
            if (event.key === 'Escape') closeForecastControls();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [showForecastControlsModal, target, horizon, forecastModel, category, provinceKey]);

    function exitPairForecast() {
        setCategory('');
        setChartCategories([]);
        setProvinceKey('');
        setDraftCategories([]);
        setDraftProvinceKey('');
        onExitPairForecast();
    }

    function regenerate() {
        forceRefresh.current = true;
        setRevision(value => value + 1);
    }

    const unitWord = target === 'revenue' ? 'revenue' : target === 'orders' ? 'orders' : 'units';
    const selectedChartPoint = (() => {
        if (showForecastComparison || !selectedChartPointKey) return null;
        const [kind, month] = selectedChartPointKey.split(':');
        const rows = kind === 'actual' ? data?.chart.history : data?.chart.forecast;
        const point = rows?.find(row => row.month === month);
        return point ? { ...point, kind } : null;
    })();
    const selectedValidatedPairs = data?.overview.filter(row => row.forecastStatus === 'Available — Validated' || (!row.forecastStatus && row.reliability === 'backtested')).length || 0;
    const selectedExploratoryPairs = (data?.overview.length || 0) - selectedValidatedPairs;
    const unavailablePairCount = data?.insufficient.length || 0;
    return <div className="rd-page predictive-page">
        <header className="rd-header" id="pa-parameters">
            <div>
                <span className="rd-eyebrow">PREDICTIVE ANALYTICS</span>
                <div className="predictive-page-title">
                    <h1>Sales Forecast</h1>
                    <AggregationHelp id="demand-forecast" />
                </div>
                <p>Compare expected demand across product categories and provinces, then inspect any province × category forecast.</p>
            </div>
            <div className="rd-header-note predictive-header-note" aria-label="Active forecast settings">
                <div className="predictive-header-note-title">
                    <span>Forecast settings</span>
                    <button type="button" className="predictive-edit-settings" onClick={openForecastControls}>
                        <FaSlidersH aria-hidden="true" /> Edit settings
                    </button>
                </div>
                <div className="predictive-header-settings-scroll">
                    <div className="predictive-header-settings-grid">
                        <div><small>Compare by</small><strong>{compareBy === 'province' ? 'Province' : 'Category'}</strong></div>
                        <div><small>Product category</small><strong>{selectedCategoriesSummaryLabel}</strong></div>
                        <div><small>{compareBy === 'province' ? 'Compared provinces' : 'Province'}</small><strong>{compareBy === 'province' ? comparisonProvinceSummaryLabel : selectedProvinceLabel}</strong></div>
                        <div><small>Forecast duration</small><strong>{horizon} months</strong></div>
                        <div><small>Model preference</small><strong>{forecastModelLabel(forecastModel)}</strong>{modelAssignment?.requested === 'auto' && <em className="predictive-auto-assigned-label">Auto result: {comparisonModelLabel(modelAssignment.assignedModel)} · {modelAssignment.fallback ? 'fallback (no eligible comparison)' : 'earlier-window RMSE'}</em>}</div>
                        <div><small>Missing-month handling</small><strong>{missingMonthModeLabel(missingMonthMode)}</strong></div>
                    </div>
                </div>
                {data?.dataCompleteness?.partialMonths?.length > 0 && <p className="predictive-inline-warning" role="status">Forecasts use complete months only. {data.dataCompleteness.partialMonths.map(monthLabel).join(', ')} {data.dataCompleteness.partialMonths.length === 1 ? 'is' : 'are'} excluded because the data runs only through {data.dataCompleteness.dataThrough}.</p>}
                {data?.qualityWarnings?.map(note => <p key={note} className="predictive-inline-warning" role="status">{note}</p>)}
                {data?.notes?.map(note => <p key={note} className="predictive-method-note">{note}</p>)}
                <p className="predictive-header-global-scope">
                    Analysis scope: {geographicScopeLabel(scope)} · {globalCategoriesLabel} · {globalPeriodLabel} · {scope.returns || 'Include All'}
                </p>
            </div>
        </header>

        {loading && <p className="predictive-status" role="status">Loading scoped history and calculating forecasts…</p>}
        {current.error && <section className="rd-card predictive-error" role="alert"><h2>Forecast unavailable</h2><p>{current.error}</p><button type="button" className="rd-link-button" onClick={regenerate}>Retry</button></section>}
        {data && metricPreload.loading && metricPreload.key === metricPreloadKey && <p className="predictive-metric-preload-status" role="status">Preparing other sales metrics in the background…</p>}
        {data && metricPreload.error && metricPreload.key === metricPreloadKey && <p className="predictive-metric-preload-status warning" role="status">Some metrics could not be preloaded. Switching to them may take longer.</p>}
        {data && metricSwitching && <p className="predictive-metric-preload-status" role="status">Preparing {metricSwitching === 'quantity' ? 'Units' : metricSwitching} forecasts. Current results will stay visible until they are ready.</p>}
        {data && metricSwitchError && <p className="predictive-metric-preload-status warning" role="alert">{metricSwitchError}</p>}

        {data && <>
            <section className="rd-card predictive-chart-card" id="pa-chart">
                <div className="rd-card-head between">
                    <div>
                        <h2>Historical Sales vs Projected Demand</h2>
                    </div>
                <div className="predictive-chart-head-actions">
                        {metricSelector}
                        <span className={`predictive-status-pill ${showForecastComparison || data.chart.status === 'available' ? 'available' : data.chart.status}`}>{showForecastComparison ? (compareBy === 'province' ? 'Province comparison' : 'Category comparison') : data.chart.forecastStatus || (data.chart.status === 'available' ? 'Forecast ready' : 'Insufficient sales history')}</span>
                        {!showForecastComparison && <ForecastAccuracyPill chart={data.chart} />}
                    </div>
                </div>
                {showForecastComparison
                    ? comparisonState.key !== comparisonRequestKey || comparisonState.loading
                        ? <p className="predictive-status" role="status">Calculating a separate forecast for each selected {compareBy}…</p>
                        : <ForecastComparisonChart series={comparisonState.series} target={target} seriesLabel={compareBy === 'province' ? 'Province' : 'Product Category'} />
                    : data.chart.history.length ? <ForecastChart
                        result={data.chart}
                        target={target}
                        dataCompleteness={data.dataCompleteness}
                        selectedPointKey={selectedChartPoint ? `${selectedChartPoint.kind}:${selectedChartPoint.month}` : ''}
                        onSelectPoint={selectChartPoint}
                    /> : <EmptyState message="No matching transactions are available for this scope." />}
                {!showForecastComparison && data.chart.status !== 'available' && data.chart.history.length > 0 && <p className="predictive-inline-warning">{data.chart.reason}</p>}
                {!showForecastComparison && data.chart.forecastStatus === 'Available — Exploratory' && <p className="predictive-inline-warning" role="status">Exploratory forecast: the history or final holdout did not meet the validation rule. Treat this as an initial estimate, not a validated forecast. Its displayed holdout-error range is not a confidence interval.</p>}
            </section>

            <DemandSignalsSection
                id="pa-signals"
                data={data}
                target={target}
                horizon={horizon}
                metricSelector={metricSelector}
                onSelect={navigateToOverview}
            />

        {data && <div className="predictive-summary-shell">
          <section className="rd-card predictive-summary-card">
            <div className="predictive-summary-heading">
                <div>
                    <h2>Forecast Summary</h2>
                    {selectedChartPoint && <p className="predictive-summary-selection">Selected {selectedChartPoint.kind === 'actual' ? 'historical month' : 'forecast month'}: {monthLabel(selectedChartPoint.month)}</p>}
                </div>
                {metricSelector}
                {selectedChartPoint && <button type="button" className="predictive-clear-selection" onClick={() => setSelectedChartPointKey('')}>Clear selection</button>}
                <button type="button" className="predictive-kpi-inspect-btn" onClick={() => setShowReliabilityModal(true)}>Forecast Explanation ⓘ</button>
            </div>
            <ForecastSummaryKpis
                data={data}
                target={target}
                forecastModel={forecastModel}
                missingMonthMode={missingMonthMode}
                selectionLabel={selectionLabel}
                selectedChartPoint={selectedChartPoint}
                comparisonForecasts={showForecastComparison
                    && comparisonState.key === comparisonRequestKey && !comparisonState.loading
                    ? comparisonState.series : []}
                comparisonBreakdownLoading={showForecastComparison
                    && (comparisonState.key !== comparisonRequestKey || comparisonState.loading)}
                comparisonBreakdownDimension={compareBy === 'province' ? 'province' : 'category'}
            />
          </section>
        </div>}

            <section className={`rd-card predictive-fit-card predictive-overview-card${highlightedOverviewKey ? ' overview-highlighted' : ''}`} id="pa-overview">
                <div className="rd-card-head between predictive-overview-head">
                    <div><div className="predictive-aggregation-section-title"><h2>Forecast Overview</h2><AggregationHelp id="forecast-overview" /></div><p>Ranked by average monthly forecast demand over the selected horizon. Use a row to open its category and province.</p><p className="predictive-mode-summary"><strong>Forecast Mode: {missingMonthModeLabel(missingMonthMode)}</strong> · {selectedValidatedPairs} validated · {selectedExploratoryPairs} exploratory · {unavailablePairCount} unavailable</p></div>
                    <div className="predictive-overview-actions">
                        {prescriptiveReturn && <div className="predictive-detail-actions predictive-overview-return-actions">
                            <button type="button" className="predictive-return-strategy" onClick={onReturnToStrategy}>← Return to this strategy</button>
                            <button type="button" className="predictive-return-overview" onClick={exitPairForecast}>Back to Predictive overview</button>
                        </div>}
                        {metricSelector}
                        <div className="rd-segmented predictive-overview-toggle" role="group" aria-label="Forecast Overview display mode">
                            <button type="button" className={overviewView === 'chart' ? 'active' : ''} aria-pressed={overviewView === 'chart'} onClick={() => setOverviewView('chart')}>Chart View</button>
                            <button type="button" className={overviewView === 'table' ? 'active' : ''} aria-pressed={overviewView === 'table'} onClick={() => setOverviewView('table')}>Table View</button>
                        </div>
                        <span className="rd-tag">{data.overview.length} forecastable pairs</span>
                    </div>
                </div>
                {overviewView === 'table' ? <>
                    <div className="forecast-panel-scroll">
                        {data.overview.length ? <div className="rd-table-wrap predictive-ranked-wrap"><table className="rd-table predictive-table"><thead><tr><th>Rank</th><th>Province</th><th>Region</th><th>Category</th><th>Current / month</th><th>Forecast / month</th><th className="predictive-overview-growth-heading"><span>Monthly<br />change</span><GrowthDisplayToggle value={overviewGrowthDisplay} onChange={toggleOverviewGrowthDisplay} /></th><th>Trend</th><th>Forecast<br />accuracy <button type="button" className="prescriptive-table-help" aria-label="Forecast accuracy guide" title={FORECAST_ACCURACY_GUIDE}>?</button></th><th>Sales History</th><th>Forecast Status <button type="button" className="prescriptive-table-help" aria-label="Forecast status guide" title={FORECAST_STATUS_GUIDE}>?</button></th></tr></thead><tbody>
                            {rowsForPage(data.overview, overviewPage).map((row, index) => {
                                const fcastStr = formatValue(row.forecastDemand, target);
                                const currentStr = formatValue(row.currentDemand, target);
                                const gStr = formatOverviewGrowth(row, overviewGrowthDisplay, target);
                                const growthValue = overviewGrowthDisplay === 'value' ? overviewGrowthValue(row) : row.growth;
                                const growthDescription = overviewGrowthDisplay === 'value'
                                    ? `Monthly change from current demand to forecast: ${gStr}.`
                                    : `Projected percentage growth: ${gStr} relative to the historical monthly baseline.`;
                                const accuracy = forecastAccuracyVerdict({ validation: row.validation, forecastStatus: row.forecastStatus, reliability: row.reliability, status: row.status });
                                const historyTone = row.reliability === 'backtested'
                                    ? 'beats'
                                    : row.reliability === 'backtested_weak'
                                        ? 'weak'
                                        : 'unknown';
                                return <tr key={row.key} ref={node => {
                                    if (node) overviewItemRefs.current.set(row.key, node);
                                    else overviewItemRefs.current.delete(row.key);
                                }} className={highlightedOverviewKey === row.key ? 'predictive-overview-row-highlighted' : ''}>
                                    <td>{(overviewPage - 1) * ROWS_PER_PAGE + index + 1}</td>
                                    <td><button type="button" className="predictive-select-link" onClick={() => selectOverviewProvince(row)} title={`Select ${row.province}`}>{row.province}</button></td>
                                    <td>{row.region}</td>
                                    <td><button type="button" className="predictive-select-link" onClick={() => selectOverviewCategory(row)} title={`Select ${row.category}`}>{row.category}</button></td>
                                    <td title={`Current average monthly demand: ${currentStr} for ${row.category} in ${row.province}. ${HISTORICAL_BASELINE_EXPLANATION}`}>{currentStr}</td>
                                    <td title={`Specific projected monthly demand: ${fcastStr} for ${row.category} in ${row.province}.`}>{fcastStr}</td>
                                    <td title={`${growthDescription} ${HISTORICAL_BASELINE_EXPLANATION}`}><span className={`predictive-overview-growth ${growthTone(growthValue)}`}>{gStr}</span></td>
                                    <td title={`Trend: ${trendLabel(row.trend)}`}><span className={`predictive-overview-trend ${trendTone(row.trend)}`}>{trendLabel(row.trend)}</span></td>
                                    <td className="predictive-accuracy-cell" title={accuracy.mape == null ? accuracy.sentence : `${forecastAccuracyLabel(accuracy.mape)} ${accuracy.sentence}`}>
                                        <strong className={`predictive-accuracy-value ${accuracy.tone}`}>{formatErrorPercent(accuracy.mape)}</strong>
                                        <small className="predictive-accuracy-note">{accuracy.mape == null ? 'Not enough history' : accuracy.tierName}</small>
                                    </td>
                                    <td title={`History coverage: ${row.coverage.calendarMonths} calendar months of data with ${reliabilityLabel(row.reliability)} reliability.`}>
                                        <span className={`predictive-overview-history ${historyTone}`}>
                                            <i aria-hidden="true" />
                                            <span className="predictive-overview-history-copy">
                                                <span>{row.coverage.calendarMonths} mo · {reliabilityHistoryLabel(row.reliability)}</span>
                                                <small>{reliabilityValidationNote(row.reliability)}</small>
                                            </span>
                                        </span>
                                    </td>
                                    <td title={FORECAST_STATUS_GUIDE}>
                                        <span className="predictive-overview-status-label">{row.forecastStatus || (row.reliability === 'backtested' ? 'Available — Validated' : 'Available — Exploratory')}</span>
                                        <strong className="predictive-status-text">{forecastModelLabel(row.model)}</strong>
                                    </td>
                                </tr>;
                            })}
                        </tbody></table></div> : <EmptyState message={emptyForecastMessage(missingMonthMode)} />}
                    </div>
                    <SectionPagination total={data.overview.length} page={overviewPage} setPage={setOverviewPage} label="Forecast overview" />
                </> : data.overview.length ? <>
                    <div className="predictive-overview-chart-style" role="group" aria-label="Forecast Overview chart style">
                        <button type="button" className={overviewChartStyle === 'bars' ? 'active' : ''} aria-pressed={overviewChartStyle === 'bars'} onClick={() => setOverviewChartStyle('bars')}>Ranked bars</button>
                        <button type="button" className={overviewChartStyle === 'scatter' ? 'active' : ''} aria-pressed={overviewChartStyle === 'scatter'} onClick={() => setOverviewChartStyle('scatter')}>Scatter plot</button>
                    </div>
                    {overviewChartStyle === 'bars'
                        ? <ForecastOverviewChart rows={data.overview} target={target} growthDisplay={overviewGrowthDisplay} onToggleGrowthDisplay={toggleOverviewGrowthDisplay} onSelect={selectOverviewPair} highlightedKey={highlightedOverviewKey} itemRefs={overviewItemRefs} />
                        : <>
                            <ForecastScatterChart rows={overviewGrowthRows} target={target} growthDisplay={overviewGrowthDisplay} onToggleGrowthDisplay={toggleOverviewGrowthDisplay} onSelect={selectScatterPair} highlightedKey={highlightedOverviewKey || selectedScatterPair?.key} scrollToKey={overviewNavigationRequest?.view === 'chart' && overviewNavigationRequest.chartStyle === 'scatter' ? overviewNavigationRequest.key : ''} highlightRequestId={overviewNavigationRequest?.requestId || 0} formatValue={formatValue} formatPercent={formatPercent} />
                            {selectedScatterPair && <div className="predictive-scatter-selection" role="status">
                                <span>Selected: <strong>{selectedScatterPair.province} × {selectedScatterPair.category}</strong></span>
                                <button type="button" onClick={openSelectedScatterForecast}>Go to forecast controls</button>
                            </div>}
                        </>}
                </> : <EmptyState message={emptyForecastMessage(missingMonthMode)} />}
                {data.insufficient.length > 0 && <details className="predictive-insufficient">
                    <summary>Unavailable forecast pairs ({data.insufficient.length} pairs)</summary>
                    <p>Each pair includes an eligibility reason. Unknown gaps, incomplete periods, inactive demand, and insufficient verified history remain unavailable.</p>
                    <div className="rd-table-wrap"><table className="rd-table predictive-table"><thead><tr><th>Province</th><th>Region</th><th>Category</th><th>Orders</th><th>Available months</th><th>Requirement status</th></tr></thead><tbody>
                        {rowsForPage(data.insufficient, insufficientPage).map(row => <tr key={row.key}><td>{row.province}</td><td>{row.region}</td><td>{row.category}</td><td>{row.coverage.orders.toLocaleString()}</td><td>{row.coverage.activeMonths} / {row.coverage.calendarMonths}</td><td>{row.reason}</td></tr>)}
                    </tbody></table></div>
                    <SectionPagination total={data.insufficient.length} page={insufficientPage} setPage={setInsufficientPage} label="Insufficient history" />
                </details>}
            </section>

            {data.detail && !prescriptiveReturn && (() => {
                const curDetailVal = formatValue(data.detail.currentDemand, target);
                const fcastDetailVal = formatValue(data.detail.forecastDemand, target);
                const chgDetailVal = formatChange(data.detail.currentDemand, data.detail.forecastDemand, target);
                const growthDetailVal = formatPercent(data.detail.growth);
                const endDetailVal = formatValue(data.detail.endDemand, target);
                const diffVal = data.detail.forecastDemand != null && data.detail.currentDemand != null ? data.detail.forecastDemand - data.detail.currentDemand : null;
                const diffStr = diffVal == null ? 'N/A' : `${diffVal > 0 ? '+' : ''}${formatValue(diffVal, target)}`;
                const isDetailPos = diffVal != null && diffVal > 0;
                const isDetailNeg = diffVal != null && diffVal < 0;

                return <section className="rd-card predictive-detail-card">
                    <div className="rd-card-head between"><div><h2>{data.detail.province} × {data.detail.category}</h2><p>{data.detail.region} · selected province and product category</p></div><div className="predictive-detail-actions"><span className={`predictive-status-pill ${data.detail.status}`}>{data.detail.forecastStatus || (data.detail.status === 'available' ? 'Available' : 'Insufficient history')}</span></div></div>
                    {data.detail.status === 'available' ? <>
                        <div className="predictive-detail-grid">
                            <Metric
                                label="Current monthly average"
                                value={curDetailVal}
                                meaning={`Historical monthly baseline: ${curDetailVal} for ${data.detail.category} in ${data.detail.province}. ${HISTORICAL_BASELINE_EXPLANATION}`}
                            />
                            <Metric
                                label="Forecast monthly average"
                                value={fcastDetailVal}
                                meaning={`Projected average monthly ${unitWord}: ${fcastDetailVal} for ${data.detail.category} in ${data.detail.province} over the upcoming ${horizon}-month period (${draftForecastModel.toUpperCase()} projection). Use this figure to budget monthly stock.`}
                            />
                            <Metric
                                label="Change / month"
                                value={chgDetailVal}
                                meaning={isDetailPos
                                    ? `A projected net gain of ${diffStr} each month compared to historical baseline. Plan to increase supplier orders by ~${formatValue(diffVal, target)}/mo to meet demand without stockouts.`
                                    : isDetailNeg
                                    ? `A projected net drop of ${diffStr} per month compared to baseline. Trim monthly replenishment by ~${formatValue(Math.abs(diffVal), target)}/mo to prevent excess holding costs.`
                                    : `A 0 net difference: Monthly demand is projected to match the historical baseline exactly.`
                                }
                            />
                            <Metric
                                label="Forecast growth"
                                value={growthDetailVal}
                                meaning={data.detail.growth > 0
                                    ? `An expansion of ${growthDetailVal} over baseline demand for ${data.detail.category} in ${data.detail.province}. Indicates healthy market traction and growing buyer demand.`
                                    : data.detail.growth < 0
                                    ? `A contraction of ${growthDetailVal} below baseline demand, indicating softer purchasing activity in this province.`
                                    : `A flat 0.0% growth: Demand trajectory is stable with no change from baseline sales.`
                                }
                            />
                            <Metric
                                label="Expected demand at horizon end"
                                value={endDetailVal}
                                meaning={`By Month ${horizon} (the final month of the ${horizon}-month forecast), monthly demand is predicted to reach ${endDetailVal}. Use this target to plan required end-of-period inventory capacity.`}
                            />
                        </div>
                        <p className="predictive-interpretation">{data.detail.category} in {data.detail.province} is projected to show {data.detail.trend.toLowerCase()} demand over the selected {horizon}-month horizon. This is forecast evidence, not a business recommendation.</p>
                    </> : <p className="predictive-inline-warning">{data.detail.reason || 'There is no transaction history for this province and category.'} {data.detail.coverage.orders ? `${data.detail.coverage.orders} orders across ${data.detail.coverage.activeMonths} months with recorded sales.` : ''}</p>}
                </section>;
            })()}

            <div className="predictive-breakdown-stack" id="pa-breakdown">
                <section className={`rd-card predictive-fit-card predictive-category-card ${showCategoryForecast ? '' : 'forecast-collapsed'}`}>
                    <div className="rd-card-head between">
                        <div>
                            <div className="predictive-aggregation-section-title"><h2>Product Category Forecast</h2><AggregationHelp id="category-forecast" /></div>
                            <p>{selectedProvince ? `Categories within ${selectedProvince.name}` : 'Compare categories across the current analysis scope.'}</p>
                        </div>
                        <div className="predictive-section-actions">
                            {metricSelector}
                            <span className="rd-tag">{data.categoryRows.length} {data.categoryRows.length === 1 ? 'product category' : 'product categories'}</span>
                            <button type="button" className="predictive-collapse-toggle" aria-expanded={showCategoryForecast} aria-controls="product-category-forecast-table" onClick={() => setShowCategoryForecast(value => !value)}>
                                {showCategoryForecast ? 'Hide Product Category Forecast' : 'Show Product Category Forecast'}
                            </button>
                        </div>
                    </div>
                    <div className="rd-table-wrap" id="product-category-forecast-table" hidden={!showCategoryForecast}><table className="rd-table predictive-table"><thead><tr><th>Category</th><th>Current / month</th><th>Forecast / month</th><th>Change / month</th><th className="predictive-overview-growth-heading"><span>Growth</span><GrowthDisplayToggle value={overviewGrowthDisplay} onChange={toggleOverviewGrowthDisplay} /></th><th>Trend</th><th>Status</th></tr></thead><tbody>
                        {showCategoryForecast && data.categoryRows.map(row => {
                            const curStr = formatValue(row.currentDemand, target);
                            const fcastStr = formatValue(row.forecastDemand, target);
                            const chgStr = formatChange(row.currentDemand, row.forecastDemand, target);
                            const gStr = formatOverviewGrowth(row, overviewGrowthDisplay, target);
                            const growthValue = overviewGrowthDisplay === 'value' ? overviewGrowthValue(row) : row.growth;
                            const growthTitle = overviewGrowthDisplay === 'value'
                                ? `Monthly change from current demand to forecast: ${gStr}.`
                                : `Percentage growth relative to the historical monthly baseline: ${gStr}.`;
                            return <tr key={row.category} className={(draftCategories?.includes(row.category) || false) ? 'predictive-selected-row' : ''}>
                                    <td><button type="button" className="predictive-select-link" aria-pressed={(draftCategories?.includes(row.category) || false)} onClick={() => setDraftCategories([row.category])} title={`Click to filter forecast chart to ${row.category}`}>{row.category}</button></td>
                                <td title={`Specific baseline: ${curStr}. ${HISTORICAL_BASELINE_EXPLANATION}`}>{curStr}</td>
                                <td title={`Specific forecast: ${fcastStr} average monthly sales projected over the next ${horizon} months.`}>{fcastStr}</td>
                                <td title={`Specific change: ${chgStr} net shift per month compared to historical baseline.`}>{chgStr}</td>
                                <td title={`${growthTitle} ${HISTORICAL_BASELINE_EXPLANATION}`}><span className={`predictive-overview-growth ${growthTone(growthValue)}`}>{gStr}</span></td>
                                <td title={`Trend classification: ${trendLabel(row.trend)} based on forecast regression.`}><span className={`predictive-overview-trend ${trendTone(row.trend)}`}>{trendLabel(row.trend)}</span></td>
                                <td><Status status={row.status} forecastStatus={row.forecastStatus} /></td>
                            </tr>;
                        })}
                        {!data.categoryRows.length && <tr><td colSpan="7">No categories are available in this scope.</td></tr>}
                    </tbody></table></div>
                </section>

                <section className={`rd-card predictive-fit-card predictive-province-card forecast-fixed-card ${showProvinceForecast ? '' : 'forecast-collapsed'}`}>
                    <div className="rd-card-head between">
                        <div>
                            <div className="predictive-aggregation-section-title"><h2>Province Forecast</h2><AggregationHelp id="province-forecast" /></div>
                            <p>{category ? `Where ${category} is forecast to perform.` : 'Compare provinces across the current analysis scope.'}</p>
                        </div>
                        <div className="predictive-section-actions">
                            {metricSelector}
                            <span className="rd-tag">{data.provinceRows.length} provinces</span>
                            <button type="button" className="predictive-collapse-toggle" aria-expanded={showProvinceForecast} aria-controls="province-forecast-table" onClick={() => setShowProvinceForecast(value => !value)}>
                                {showProvinceForecast ? 'Hide Province Forecast' : 'Show all Province Forecast'}
                            </button>
                        </div>
                    </div>
                    <div className="forecast-panel-scroll" id="province-forecast-table" hidden={!showProvinceForecast}><div className="rd-table-wrap"><table className="rd-table predictive-table"><thead><tr><th>Province</th><th>Region</th><th>Current / month</th><th>Forecast / month</th><th>Change / month</th><th className="predictive-overview-growth-heading"><span>Growth</span><GrowthDisplayToggle value={overviewGrowthDisplay} onChange={toggleOverviewGrowthDisplay} /></th><th>Trend</th><th>Status</th></tr></thead><tbody>
                        {showProvinceForecast && rowsForPage(data.provinceRows, provincePage).map(row => {
                            const curStr = formatValue(row.currentDemand, target);
                            const fcastStr = formatValue(row.forecastDemand, target);
                            const chgStr = formatChange(row.currentDemand, row.forecastDemand, target);
                            const gStr = formatOverviewGrowth(row, overviewGrowthDisplay, target);
                            const growthValue = overviewGrowthDisplay === 'value' ? overviewGrowthValue(row) : row.growth;
                            const growthTitle = overviewGrowthDisplay === 'value'
                                ? `Monthly change from current demand to forecast: ${gStr}.`
                                : `Percentage growth relative to the historical monthly baseline: ${gStr}.`;
                            return <tr key={row.key} className={draftProvinceKey === row.key ? 'predictive-selected-row' : ''}>
                                <td><button type="button" className="predictive-select-link" aria-pressed={draftProvinceKey === row.key} onClick={() => setDraftProvinceKey(row.key)} title={`Click to filter forecast chart to ${row.name}`}>{row.name}</button></td>
                                <td>{row.region}</td>
                                <td title={`Specific baseline: ${curStr} average monthly sales in ${row.name}. ${HISTORICAL_BASELINE_EXPLANATION}`}>{curStr}</td>
                                <td title={`Specific forecast: ${fcastStr} average monthly sales projected in ${row.name}.`}>{fcastStr}</td>
                                <td title={`Specific change: ${chgStr} net shift per month in ${row.name}.`}>{chgStr}</td>
                                <td title={`${growthTitle} ${HISTORICAL_BASELINE_EXPLANATION}`}><span className={`predictive-overview-growth ${growthTone(growthValue)}`}>{gStr}</span></td>
                                <td title={`Trend classification: ${trendLabel(row.trend)} in ${row.name}.`}><span className={`predictive-overview-trend ${trendTone(row.trend)}`}>{trendLabel(row.trend)}</span></td>
                                <td><Status status={row.status} forecastStatus={row.forecastStatus} /></td>
                            </tr>;
                        })}
                        {!data.provinceRows.length && <tr><td colSpan="8">No provinces are available in this scope.</td></tr>}
                    </tbody></table></div></div>
                    {showProvinceForecast && <SectionPagination total={data.provinceRows.length} page={provincePage} setPage={setProvincePage} label="Province forecast" />}
                </section>
            </div>

            <section className="predictive-handoff">
                <div><strong>Continue to Strategic Recommendations (Prescriptive Analytics)</strong><small>Explore automated action plans, target priorities, and resource allocation based on these forecasts.</small></div>
                <button type="button" onClick={onViewPrescriptive}>View Prescriptive Analytics <span aria-hidden="true">→</span></button>
            </section>

            {showForecastControlsModal && (
                <div className="prescriptive-lightbox-backdrop predictive-controls-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeForecastControls(); }}>
                    <section
                        className="prescriptive-lightbox predictive-controls-lightbox"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="predictive-controls-dialog-title"
                        onKeyDown={event => { if (event.key === 'Escape') closeForecastControls(); }}
                    >
                        <div className="prescriptive-lightbox-head">
                            <div>
                                <span>FORECAST CONTROLS</span>
                                <h2 id="predictive-controls-dialog-title">Edit Forecast Settings</h2>
                                <p>Choose product, province, forecast duration, and model. Change the sales metric from any forecast section.</p>
                            </div>
                            <button type="button" aria-label="Close forecast settings" onClick={closeForecastControls}>×</button>
                        </div>
                        <ForecastSettingsFields {...{ draftCompareBy, draftCategories, draftProvinceKey, draftComparisonProvinceKeys, draftHorizon, draftForecastModel, draftMissingMonthMode, controlCategories, controlProvinces, setDraftCategories, setDraftProvinceKey, setDraftComparisonProvinceKeys, setDraftHorizon, setDraftForecastModel, setDraftMissingMonthMode }} setDraftCompareBy={setDraftCompareBy} />
                        {hasPendingChanges && <p className="predictive-pending-note" role="status">Parameters changed. Select Generate Forecast to update the results.</p>}
                        <details className="predictive-history-requirements">
                            <summary>Forecast History Requirements</summary>
                            <div>
                                <p>ARIMA requires at least 3 eligible monthly observations, Random Forest requires 18, and Prophet requires 24.</p>
                                <p>Forecast reliability depends on historical data quality, observation coverage, model suitability, and backtesting performance. Having more historical data supports stronger evaluation but does not guarantee accurate predictions.</p>
                            </div>
                        </details>
                        <p className="predictive-modal-scope">Analysis scope: {geographicScopeLabel(scope)} · {globalCategoriesLabel} · {globalPeriodLabel} · {scope.returns || 'Include All'} · Missing-Month Handling: {missingMonthModeLabel(draftMissingMonthMode)}</p>
                        <div className="predictive-modal-actions">
                            <button type="button" className="predictive-modal-cancel" onClick={closeForecastControls}>Cancel</button>
                            <button type="button" className="predictive-refresh" onClick={regenerate} disabled={loading || hasPendingChanges}>{loading ? 'Updating…' : 'Refresh data'}</button>
                            <button type="button" className="predictive-generate" onClick={applyForecastControls} disabled={(loading && !hasPendingChanges) || !checklistDraftReady(draftCategories, draftProvinceKey ? [draftProvinceKey] : draftComparisonProvinceKeys)}>{loading && !hasPendingChanges ? 'Generating…' : 'Generate Forecast'}</button>
                        </div>
                    </section>
                </div>
            )}

            {showReliabilityModal && <ForecastAccuracyModal
                data={data}
                target={target}
                horizon={horizon}
                selectionLabel={selectionLabel}
                forecastModel={forecastModel}
                comparisonOptions={forecastOptions(target, 'auto')}
                comparisonLabel={showForecastComparison ? (compareBy === 'province' ? 'provinces' : 'product categories') : ''}
                onClose={() => setShowReliabilityModal(false)}
            />}
        </>}
        <button type="button" className="predictive-page-refresh" onClick={regenerate} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh data'}
        </button>
    </div>;
}

export function ForecastSettingsFields({ draftCompareBy, draftCategories, draftProvinceKey, draftComparisonProvinceKeys, draftHorizon, draftForecastModel, draftMissingMonthMode, controlCategories, controlProvinces, setDraftCompareBy, setDraftCategories, setDraftProvinceKey, setDraftComparisonProvinceKeys, setDraftHorizon, setDraftForecastModel, setDraftMissingMonthMode }) {
    const missingMonthId = useId();
    return <>
                        <div className="predictive-modal-control-scroll">
                            <div className="predictive-control-grid predictive-modal-control-grid">
                                <label className="rd-field"><span>Compare By</span><select value={draftCompareBy} onChange={event => setDraftCompareBy(event.target.value)}><option value="category">Product Category</option><option value="province">Province</option></select></label>
                                <CategoryMultiSelect
                                    categories={controlCategories}
                                    selected={draftCategories}
                                    onChange={setDraftCategories}
                                    label="Product Category" aggregateDraft combinedLabel={draftCompareBy === "category"} searchable
                                    portalMenu
                                />
                                <CategoryMultiSelect categories={controlProvinces.map(item => ({ value: item.key, label: item.label }))}
                                    selected={draftProvinceKey ? [draftProvinceKey] : draftComparisonProvinceKeys}
                                    onChange={keys => { setDraftProvinceKey(""); setDraftComparisonProvinceKeys(keys); }}
                                    label="Province" allLabel="All Provinces" aggregateDraft combinedLabel={draftCompareBy === "province"} searchable portalMenu />
                                <label className="rd-field"><span>Forecast duration</span><select value={draftHorizon} onChange={event => setDraftHorizon(Number(event.target.value))}><option value={3}>3 Months Ahead</option><option value={6}>6 Months Ahead</option><option value={9}>9 Months Ahead</option><option value={12}>12 Months Ahead</option></select></label>
                                <label className="rd-field predictive-model-field">
                                    <span>Forecasting model</span>
                                    <select value={draftForecastModel} onChange={event => setDraftForecastModel(event.target.value)}>
                                        <option value="auto">{forecastModelLabel('auto')}</option>
                                        <option value="arima">{forecastModelLabel('arima')}</option>
                                        <option value="prophet">{forecastModelLabel('prophet')}</option>
                                        <option value="random_forest">{forecastModelLabel('random_forest')}</option>
                                    </select>
                                    {draftForecastModel === 'auto' && <small className="predictive-auto-model-note">Compares all models using validation RMSE and assigns the lowest-error model.</small>}
                                </label>
                            </div>
                        </div>
                        <fieldset className="predictive-missing-month-modes">
                            <legend>Missing-Month Handling</legend>
                            {[
                                ['strict', 'Complete Sales History (Default choice)'],
                                ['confirmed_zero', 'Count Confirmed No-Sales Months']
                            ].map(([value, label]) => <label key={value}>
                                <input type="radio" name={missingMonthId} value={value} checked={normalizeMissingMonthMode(draftMissingMonthMode) === value} onChange={() => setDraftMissingMonthMode(value)} />
                                <span>{label}</span>
                            </label>)}
                            <p>{MISSING_MONTH_MODE_COPY[normalizeMissingMonthMode(draftMissingMonthMode)]}</p>
                        </fieldset>
    </>;
}

function AggregationHelp({ id }) {
    const [open, setOpen] = useState(false);
    const helpRef = useRef(null);
    const tooltipId = `predictive-aggregation-help-${id}`;

    useEffect(() => {
        if (!open) return undefined;
        const closeOnOutsidePointer = event => {
            if (!helpRef.current?.contains(event.target)) setOpen(false);
        };
        const closeOnEscape = event => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('pointerdown', closeOnOutsidePointer);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('pointerdown', closeOnOutsidePointer);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [open]);

    return (
        <span className="predictive-aggregation-help-wrap" ref={helpRef}>
            <button
                type="button"
                className="predictive-aggregation-help"
                aria-label="Explain forecast aggregation"
                aria-expanded={open}
                aria-controls={open ? tooltipId : undefined}
                aria-describedby={open ? tooltipId : undefined}
                onClick={() => setOpen(value => !value)}
            >
                <FaInfoCircle aria-hidden="true" />
            </button>
            {open && <span id={tooltipId} className="predictive-aggregation-popover" role="tooltip">{FORECAST_AGGREGATION_EXPLANATION}</span>}
        </span>
    );
}

export function ForecastMetricSelector({ value, onChange, disabled = false, loading = false }) {
    const options = [['revenue', 'Revenue'], ['orders', 'Orders'], ['quantity', 'Units']];
    return <div className="predictive-metric-selector" role="group" aria-label="Forecast sales metric"
        title={loading ? 'Preparing revenue, orders, and units forecasts…' : 'Change the sales metric for all forecast sections'}>
        {options.map(([metric, label]) => <button key={metric} type="button" disabled={disabled}
            className={value === metric ? 'active' : ''} aria-pressed={value === metric}
            onClick={() => onChange(metric)}>{label}</button>)}
    </div>;
}

function Kpi({ label, value, detail, meaning, tone, breakdown = null, breakdownLoading = false, breakdownDimension = 'category', breakdownLabel = label.toLowerCase(), breakdownNote = null }) {
    const [breakdownOpen, setBreakdownOpen] = useState(false);
    const breakdownId = useId();
    const hasBreakdownToggle = breakdownLoading || breakdown?.length > 1;
    return (
        <div className="rd-kpi predictive-kpi-card" tabIndex="0">
            <div>
                <div className={`predictive-kpi-header${hasBreakdownToggle ? ' has-breakdown' : ''}`}>
                    <small>{label}</small>
                    <span className="predictive-kpi-header-actions">
                        {hasBreakdownToggle && <button
                            type="button"
                            className={`predictive-kpi-breakdown-toggle${breakdownOpen ? ' expanded' : ''}`}
                            aria-label={`${breakdownOpen ? 'Hide' : 'Show'} ${breakdownLabel} by selected ${breakdownDimension}`}
                            aria-expanded={breakdownOpen}
                            aria-controls={breakdownId}
                            title={`${breakdownOpen ? 'Hide' : 'Show'} ${breakdownLabel} by ${breakdownDimension}`}
                            onClick={() => setBreakdownOpen(open => !open)}
                        ><FaChevronDown aria-hidden="true" /></button>}
                        {meaning && (
                            <span className="predictive-kpi-info-icon" title={`More about ${label}`}>
                                <FaInfoCircle />
                            </span>
                        )}
                    </span>
                </div>
                <strong className={tone ? `predictive-kpi-tone ${tone}` : undefined}>{value}</strong>
                <span>{detail}</span>
                {hasBreakdownToggle && <div id={breakdownId} className="predictive-kpi-breakdown" hidden={!breakdownOpen}>
                    {breakdownLoading
                        ? <span role="status">Calculating {breakdownDimension} metrics…</span>
                        : <>
                            <ul>
                                {breakdown.map(item => <li key={item.name}>
                                    <i style={{ backgroundColor: item.color || '#718097' }} aria-hidden="true" />
                                    <span className="predictive-kpi-breakdown-label">
                                        <span className="predictive-kpi-breakdown-name">{item.name}</span>
                                        {item.meta && <small className="predictive-kpi-breakdown-meta">{item.meta}</small>}
                                    </span>
                                    <b className={item.tone ? `predictive-kpi-tone ${item.tone}` : undefined}>{item.value == null ? 'Unavailable' : item.value}</b>
                                </li>)}
                            </ul>
                            {breakdownNote?.text && <small>{breakdownNote.text}</small>}
                        </>}
                </div>}
            </div>
            {meaning && (
                <div className="predictive-card-hover-popover" role="tooltip">
                    <div className="predictive-popover-title"><strong>{label}</strong></div>
                    <p className="predictive-popover-meaning">{meaning}</p>
                </div>
            )}
        </div>
    );
}

function rowsForPage(rows, page) {
    const start = (page - 1) * ROWS_PER_PAGE;
    return rows.slice(start, start + ROWS_PER_PAGE);
}

function ForecastOverviewChart({ rows, target, growthDisplay, onToggleGrowthDisplay, onSelect, highlightedKey, itemRefs }) {
    const [showBenchmarkHelp, setShowBenchmarkHelp] = useState(false);
    const numericValues = rows.map(row => row.forecastDemand == null ? null : Number(row.forecastDemand))
        .filter(value => value !== null && Number.isFinite(value));
    const maximum = Math.max(0, ...numericValues.filter(value => value >= 0));
    const hasNegativeForecasts = numericValues.some(value => value < 0);

    useEffect(() => {
        if (!showBenchmarkHelp) return undefined;
        const closeOnEscape = event => {
            if (event.key === 'Escape') setShowBenchmarkHelp(false);
        };
        window.addEventListener('keydown', closeOnEscape);
        return () => window.removeEventListener('keydown', closeOnEscape);
    }, [showBenchmarkHelp]);

    return (
        <div className="predictive-overview-chart">
            <div className="predictive-overview-chart-legend" aria-label="Forecast validation legend">
                <button
                    type="button"
                    className="predictive-benchmark-help-button"
                    aria-label="What does the baseline reference mean?"
                    onClick={() => setShowBenchmarkHelp(true)}
                >?</button>
                <span><i className="beats" />Beats baseline reference</span>
                <span><i className="weak" />Does not beat baseline</span>
                <span><i className="unknown" />Validation unavailable or not established</span>
            </div>
            <div className="predictive-overview-chart-scroll" role="region" aria-label="Ranked monthly forecast comparisons">
                <div className="predictive-overview-chart-list" role="list">
                    <div className="predictive-overview-chart-columns">
                        <span>Rank</span><span>Province / region / category</span><span>Forecast scale</span><span>Current / month</span><span>Forecast / month</span>
                        <span className="predictive-overview-chart-growth-heading"><span>Monthly change</span><GrowthDisplayToggle value={growthDisplay} onChange={onToggleGrowthDisplay} /></span><span>Trend</span><span>Validation / history</span><span>Details</span>
                    </div>
                    {rows.map((row, index) => {
                        const numericForecast = row.forecastDemand == null ? null : Number(row.forecastDemand);
                        const hasForecast = numericForecast !== null && Number.isFinite(numericForecast);
                        const barWidth = hasForecast && numericForecast >= 0 && maximum > 0
                            ? numericForecast / maximum * 100
                            : 0;
                        const validationClass = row.reliability === 'backtested'
                            ? 'beats'
                            : row.reliability === 'backtested_weak'
                                ? 'weak'
                                : 'unknown';
                        const rank = index + 1;
                        const coverageMonths = Number(row.coverage?.calendarMonths) || 0;
                        const salesHistory = `${coverageMonths} calendar months · ${reliabilityLabel(row.reliability)}`;
                        const growth = formatOverviewGrowth(row, growthDisplay, target);
                        const growthValue = growthDisplay === 'value' ? overviewGrowthValue(row) : row.growth;
                        const currentDemand = formatValue(row.currentDemand, target);
                        const tooltip = `Rank: ${rank}. Province: ${row.province}. Region: ${row.region}. Category: ${row.category}. Current / Month: ${currentDemand}. Forecast / Month: ${formatValue(row.forecastDemand, target)}. ${growthDisplay === 'value' ? 'Monthly change' : 'Growth'}: ${growth}. Trend: ${trendLabel(row.trend)}. Sales History: ${salesHistory}.`;

                        return (
                            <article ref={node => {
                                if (node) itemRefs.current.set(row.key, node);
                                else itemRefs.current.delete(row.key);
                            }} className={`predictive-overview-chart-row${highlightedKey === row.key ? ' predictive-overview-row-highlighted' : ''}`} role="listitem" key={row.key}>
                                <span className="predictive-overview-rank">{rank}</span>
                                <div className="predictive-overview-identity">
                                    <button type="button" className="predictive-select-link" onClick={() => onSelect(row)} title={`Select ${row.province} and ${row.category}`}>{row.province}</button>
                                    <small>Region: {row.region}</small>
                                    <span>{row.category}</span>
                                </div>
                                <button
                                    type="button"
                                    className="predictive-overview-bar-button"
                                    onClick={() => onSelect(row)}
                                    aria-label={`${tooltip} Select this province and category forecast.`}
                                >
                                    <span className="predictive-overview-bar-track" aria-hidden="true">
                                        <span style={{ width: `${barWidth}%` }} />
                                    </span>
                                </button>
                                <strong className="predictive-overview-current">{currentDemand}</strong>
                                <strong className="predictive-overview-value">{formatValue(row.forecastDemand, target)}</strong>
                                <span className={`predictive-overview-growth ${growthTone(growthValue)}`}>{growth}</span>
                                <span className={`predictive-overview-trend ${trendTone(row.trend)}`}>{trendLabel(row.trend)}</span>
                                <span
                                    className={`predictive-overview-validation ${validationClass}`}
                                    title={`${reliabilityLabel(row.reliability)} · ${coverageMonths} mo history`}
                                    aria-label={`${reliabilityLabel(row.reliability)} · ${coverageMonths} mo history`}
                                >
                                    <i aria-hidden="true" />
                                </span>
                                <details className="predictive-overview-row-details">
                                    <summary>Details</summary>
                                    <dl>
                                        <div><dt>Rank</dt><dd>{rank}</dd></div>
                                        <div><dt>Province</dt><dd>{row.province}</dd></div>
                                        <div><dt>Region</dt><dd>{row.region}</dd></div>
                                        <div><dt>Category</dt><dd>{row.category}</dd></div>
                                        <div><dt>Current / Month</dt><dd>{currentDemand}</dd></div>
                                        <div><dt>Forecast / Month</dt><dd>{formatValue(row.forecastDemand, target)}</dd></div>
                                        <div><dt>{growthDisplay === 'value' ? 'Monthly change' : 'Growth'}</dt><dd>{growth}</dd></div>
                                        <div><dt>Trend</dt><dd>{trendLabel(row.trend)}</dd></div>
                                        {row.model && <div><dt>Forecasting Model</dt><dd>{forecastModelLabel(row.model)}</dd></div>}
                                    <div><dt>Sales History</dt><dd>{salesHistory}</dd></div>
                                    <div><dt>Forecast Status</dt><dd>{row.forecastStatus || (row.reliability === 'backtested' ? 'Available — Validated' : 'Available — Exploratory')}</dd></div>
                                    </dl>
                                </details>
                            </article>
                        );
                    })}
                </div>
            </div>
            {hasNegativeForecasts && <p className="predictive-inline-warning" role="status">Negative forecast values are shown exactly but their bars are omitted because the shared magnitude scale begins at zero.</p>}
            {numericValues.length === 0 && <p className="predictive-inline-warning" role="status">Forecast values are unavailable or non-finite; rows remain listed with their original values.</p>}
            <p className="predictive-chart-caption">Bar lengths use one shared scale from zero to the largest nonnegative monthly forecast. Validation colors describe only the existing backtest comparison; they do not guarantee future accuracy.</p>
            {showBenchmarkHelp && (
                <div
                    className="predictive-benchmark-lightbox-backdrop"
                    onMouseDown={event => {
                        if (event.target === event.currentTarget) setShowBenchmarkHelp(false);
                    }}
                >
                    <section
                        className="predictive-benchmark-lightbox"
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="predictive-benchmark-title"
                    >
                        <button
                            type="button"
                            className="predictive-benchmark-lightbox-close"
                            aria-label="Close benchmark explanation"
                            onClick={() => setShowBenchmarkHelp(false)}
                        >×</button>
                        <span className="predictive-benchmark-lightbox-eyebrow">FORECAST OVERVIEW</span>
                        <h3 id="predictive-benchmark-title">What does “Beats baseline reference” mean?</h3>
                        <ul className="predictive-benchmark-definitions">
                            <li><strong>Beats baseline reference:</strong> The forecast was closer to what actually happened than repeating the last training month’s sales throughout the test.</li>
                            <li><strong>Does not beat baseline:</strong> For the past months checked, repeating the last training month’s sales throughout the test was just as accurate or more accurate.</li>
                            <li><strong>Not established:</strong> There is not enough past information to tell which approach would be more accurate.</li>
                        </ul>
                        <p>These labels describe past results. They cannot guarantee how accurate a future forecast will be.</p>
                        <button
                            type="button"
                            className="predictive-benchmark-lightbox-done"
                            onClick={() => setShowBenchmarkHelp(false)}
                        >Got it</button>
                    </section>
                </div>
            )}
        </div>
    );
}

function SectionPagination({ total, page, setPage, label, always = false }) {
    const pageCount = Math.max(1, Math.ceil(total / ROWS_PER_PAGE));
    if (!always && pageCount === 1) return null;
    const firstPage = Math.max(1, Math.min(page - 2, pageCount - 4));
    const pages = Array.from({ length: Math.min(5, pageCount) }, (_, index) => firstPage + index);
    const firstRecord = total ? (page - 1) * ROWS_PER_PAGE + 1 : 0;
    const lastRecord = Math.min(page * ROWS_PER_PAGE, total);

    return <nav className="forecast-section-pagination" aria-label={`${label} pagination`}>
        <span>{total ? `${firstRecord}–${lastRecord} of ${total}` : '0 records'}</span>
        <div className="forecast-page-buttons">
            <button type="button" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(value => Math.max(1, value - 1))}>‹</button>
            {pages.map(number => <button type="button" key={number} aria-label={`Page ${number}`} aria-current={page === number ? 'page' : undefined} className={page === number ? 'active' : ''} onClick={() => setPage(number)}>{number}</button>)}
            <button type="button" aria-label="Next page" disabled={page === pageCount} onClick={() => setPage(value => Math.min(pageCount, value + 1))}>›</button>
        </div>
    </nav>;
}

function Metric({ label, value, meaning }) {
    return (
        <div className="predictive-metric" tabIndex="0">
            <div className="predictive-metric-top">
                <small>{label}</small>
                {meaning && <FaInfoCircle className="predictive-metric-info-icon" />}
            </div>
            <strong>{value}</strong>
            {meaning && (
                <div className="predictive-metric-hover-popover" role="tooltip">
                    <div className="predictive-popover-title">
                        <FaLightbulb />
                        <strong>Meaning of {value}</strong>
                    </div>
                    <p className="predictive-popover-meaning">
                        <b>{label}:</b> {meaning}
                    </p>
                </div>
            )}
        </div>
    );
}

function Status({ status, forecastStatus }) {
    const isReady = status === 'available';
    const text = forecastStatus || (isReady ? 'Available' : 'Insufficient history');
    const meaning = isReady
        ? forecastStatus || 'Meets the selected forecast eligibility checks. Review validation and history before using the projection.'
        : 'The selected missing-month mode found insufficient verified history, an unknown gap, or another eligibility issue. Review the pair-specific reason.';
    return (
        <span className="predictive-status-wrap">
            <span className={`predictive-status-pill ${status}`}>{text}</span>
            <span className="predictive-status-hover-popover" role="tooltip">
                <div className="predictive-popover-title">
                    <FaLightbulb />
                    <strong>Status: {text}</strong>
                </div>
                <p className="predictive-popover-meaning">
                    {meaning}
                </p>
            </span>
        </span>
    );
}

function trendLabel(trend) {
    if (trend === 'Increasing') return '↑ Increasing';
    if (trend === 'Decreasing') return '↓ Decreasing';
    if (trend === 'Stable') return '→ Stable';
    return 'N/A';
}

function growthTone(value) {
    if (value == null || !Number.isFinite(Number(value))) return 'unavailable';
    if (Number(value) > 0) return 'positive';
    if (Number(value) < 0) return 'negative';
    return 'neutral';
}

function overviewGrowthValue(row) {
    const current = Number(row?.currentDemand);
    const forecast = Number(row?.forecastDemand);
    if (row?.currentDemand == null || row?.forecastDemand == null || !Number.isFinite(current) || !Number.isFinite(forecast)) return null;
    return forecast - current;
}

function formatOverviewGrowth(row, display, target) {
    if (display !== 'value') return formatPercent(row?.growth);
    const value = overviewGrowthValue(row);
    return value == null ? 'N/A' : formatValue(value, target);
}

function trendTone(trend) {
    if (trend === 'Increasing') return 'increasing';
    if (trend === 'Decreasing') return 'decreasing';
    if (trend === 'Stable') return 'stable';
    return 'unavailable';
}

function EmptyState({ message }) {
    return <p className="predictive-empty">{message}</p>;
}

function ForecastComparisonChartView({ series, target, seriesLabel = 'Product Category' }) {
    const [xInterval, setXInterval] = useState('monthly');
    const [yInterval, setYInterval] = useState('auto');
    const [trendView, setTrendView] = useState('standard');
    const [zoom, setZoom] = useState(1);
    const [containerWidth, setContainerWidth] = useState(800);
    const [expanded, setExpanded] = useState(false);
    const [hoveredPoint, setHoveredPoint] = useState(null);
    const plotScrollRef = useRef(null);
    const usable = series.filter(item => item.chart?.history?.length);
    const monthSet = new Set(usable.flatMap(item => [...item.chart.history, ...(item.chart.forecast || [])].map(point => point.month)));
    const months = [...monthSet].sort();
    const pointsBySeries = usable.map(item => ({
        ...item,
        history: new Map(item.chart.history.map(point => [point.month, point])),
        forecast: new Map((item.chart.forecast || []).map(point => [point.month, point]))
    }));
    const adjustedMonths = [...new Set(pointsBySeries.flatMap(item => item.chart.history.filter(point => point.adjusted).map(point => point.month)))];
    const values = pointsBySeries.flatMap(item => [...item.chart.history, ...(item.chart.forecast || [])]
        .flatMap(point => [point.value, point.lower, point.upper])
        .filter(value => Number.isFinite(value)));
    const rawMinimum = Math.min(0, ...values);
    const rawMaximum = Math.max(1, ...values);
    const rawSpan = rawMaximum - rawMinimum || 1;
    const autoInterval = niceAxisInterval(rawSpan / 4);
    const numericYInterval = Number(yInterval);
    const validManualInterval = yInterval !== 'auto' && Number.isFinite(numericYInterval) && numericYInterval > 0;
    const requestedInterval = validManualInterval ? numericYInterval : autoInterval;
    const manualIntervalTooSmall = trendView === 'standard' && yInterval !== 'auto' && (!validManualInterval || rawSpan / requestedInterval > 12);
    const axisInterval = manualIntervalTooSmall ? autoInterval : requestedInterval;
    const axisMin = trendView === 'log' ? 0 : Math.floor(rawMinimum / axisInterval) * axisInterval;
    const axisMax = trendView === 'log'
        ? Math.max(1, 10 ** Math.ceil(Math.log10(rawMaximum)))
        : Math.max(axisMin + axisInterval, Math.ceil(rawMaximum / axisInterval) * axisInterval);
    const span = axisMax - axisMin || 1;
    const plotWidth = Math.max(320, containerWidth - 2) * zoom;
    const plotHeight = expanded ? 430 : 290;
    const plotTop = 25;
    const plotBottom = plotHeight - 50;
    const plotLeft = 112;
    const plotRight = 26;
    const columnWidth = (plotWidth - plotLeft - plotRight) / Math.max(1, months.length - 1);
    const xPosition = index => plotLeft + index * (plotWidth - plotLeft - plotRight) / Math.max(1, months.length - 1);
    const yPosition = value => {
        const numericValue = Number(value);
        const safeValue = Number.isFinite(numericValue) ? Math.max(0, numericValue) : 0;
        if (trendView === 'log') {
            const denominator = Math.log(1 + axisMax);
            const fraction = denominator > 0 ? Math.log(1 + safeValue) / denominator : 0;
            return plotBottom - Math.min(1, Math.max(0, fraction)) * (plotBottom - plotTop);
        }
        return plotBottom - (safeValue - axisMin) / span * (plotBottom - plotTop);
    };
    const xEvery = Math.max(1, Math.ceil(months.length / Math.max(4, Math.floor((plotWidth - 100) / 60))));
    const tickIndices = new Set(months.length ? [0, months.length - 1] : []);
    months.forEach((month, index) => {
        if (xInterval === 'yearly' ? month.endsWith('-01') : index % xEvery === 0) tickIndices.add(index);
    });
    const xTicks = thinAxisTickIndices([...tickIndices], months.length, xPosition, 60).map(index => ({
        index,
        label: xInterval === 'yearly' ? months[index].slice(0, 4) : monthLabel(months[index])
    }));
    const yTicks = trendView === 'log'
        ? [...new Set([0, ...Array.from(
            { length: Math.max(1, Math.ceil(Math.log10(axisMax)) + 1) },
            (_, exponent) => exponent
        ).flatMap(exponent => [1, 2, 5].map(multiplier => multiplier * 10 ** exponent))
            .filter(value => value < axisMax), axisMax])]
        : Array.from({ length: Math.floor((axisMax - axisMin) / axisInterval) + 1 }, (_, index) => axisMin + index * axisInterval);
    const periodLabel = month => {
        const date = new Date(`${month}-01T00:00:00Z`);
        return `${longMonthFormatter.format(date)} (${month})`;
    };
    const valueLabel = value => formatValue(value, target);
    const pathFor = valuesByMonth => {
        let connected = false;
        return months.map((month, index) => {
            const value = valuesByMonth.get(month);
            if (value == null || !Number.isFinite(value)) { connected = false; return ''; }
            const command = connected ? 'L' : 'M';
            connected = true;
            return `${command} ${xPosition(index)} ${yPosition(value)}`;
        }).filter(Boolean).join(' ');
    };
    const unavailable = series.filter(item => item.error || item.chart?.status !== 'available');

    useEffect(() => {
        if (!usable.length) return undefined;
        const element = plotScrollRef.current;
        if (!element) return undefined;
        const updateWidth = () => {
            const width = Math.round(element.clientWidth);
            if (width > 0) setContainerWidth(current => current === width ? current : width);
        };
        updateWidth();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateWidth);
            return () => window.removeEventListener('resize', updateWidth);
        }
        const observer = new ResizeObserver(updateWidth);
        observer.observe(element);
        return () => observer.disconnect();
    }, [usable.length > 0]);

    useEffect(() => {
        if (!expanded) return undefined;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const closeOnEscape = event => { if (event.key === 'Escape') setExpanded(false); };
        window.addEventListener('keydown', closeOnEscape);
        return () => {
            document.body.style.overflow = previousOverflow;
            window.removeEventListener('keydown', closeOnEscape);
        };
    }, [expanded]);

    useEffect(() => {
        const scrollElement = plotScrollRef.current;
        if (expanded && scrollElement) scrollElement.scrollTop = 0;
    }, [expanded, trendView]);

    const plotSvg = useMemo(() => (<svg className="predictive-chart" style={{ width: expanded && zoom === 1 ? '100%' : `${plotWidth}px`, height: expanded ? 'min(62vh, 560px)' : undefined }} viewBox={`0 0 ${plotWidth} ${plotHeight}`} role="img" aria-label={`Historical and projected ${target} comparison for ${series.map(item => item.name).join(', ')}${trendView === 'log' ? ' on a logarithmic scale' : ''}`}>
                {yTicks.map(value => <g key={`y-${value}`}><line x1={plotLeft} x2={plotWidth - plotRight} y1={yPosition(value)} y2={yPosition(value)} className="predictive-chart-grid" /><text x={plotLeft - 8} y={yPosition(value) + 4} textAnchor="end">{formatAxisValue(value, target)}</text></g>)}
                {adjustedMonths.map(month => <rect key={`adjusted-${month}`} x={xPosition(months.indexOf(month)) - columnWidth / 2} y={plotTop} width={columnWidth} height={plotBottom - plotTop} fill="currentColor" opacity="0.08"><title>{`${periodLabel(month)}: adjusted period; not used for model training`}</title></rect>)}
                {pointsBySeries.map(item => {
                    const historyValues = new Map([...item.history.entries()].map(([month, point]) => [month, point.value]));
                    const lastObserved = [...item.chart.history].reverse().find(point => point.value != null);
                    const forecastValues = new Map();
                    if (lastObserved) forecastValues.set(lastObserved.month, lastObserved.value);
                    for (const [month, point] of item.forecast.entries()) forecastValues.set(month, point.value);
                    return <g key={item.name}>
                        <path d={pathFor(historyValues)} className="predictive-chart-history predictive-category-history" style={{ stroke: item.color }} />
                        <path d={pathFor(forecastValues)} className="predictive-chart-forecast predictive-category-forecast" style={{ stroke: item.color }} />
                        {item.chart.history.map(point => point.value == null ? null : <circle key={`history-${point.month}`} cx={xPosition(months.indexOf(point.month))} cy={yPosition(point.value)} r="3.5" className="predictive-chart-actual predictive-category-point" style={{ fill: item.color, stroke: item.color }} tabIndex="0" aria-label={`${item.name}, actual, ${periodLabel(point.month)}, ${valueLabel(point.value)}`} onPointerEnter={() => setHoveredPoint({ category: item.name, kind: 'Actual', point })} onPointerLeave={() => setHoveredPoint(null)} onFocus={() => setHoveredPoint({ category: item.name, kind: 'Actual', point })} onBlur={() => setHoveredPoint(null)} />)}
                        {(item.chart.forecast || []).map(point => <circle key={`forecast-${point.month}`} cx={xPosition(months.indexOf(point.month))} cy={yPosition(point.value)} r="3.5" className="predictive-chart-projected predictive-category-point" style={{ fill: item.color, stroke: item.color }} tabIndex="0" aria-label={`${item.name}, forecast, ${periodLabel(point.month)}, ${valueLabel(point.value)}`} onPointerEnter={() => setHoveredPoint({ category: item.name, kind: 'Forecast', point })} onPointerLeave={() => setHoveredPoint(null)} onFocus={() => setHoveredPoint({ category: item.name, kind: 'Forecast', point })} onBlur={() => setHoveredPoint(null)} />)}
                    </g>;
                })}
                {xTicks.map(({ index, label }) => <text key={`x-${index}`} x={xPosition(index)} y={plotHeight - 15} textAnchor={index === 0 ? 'start' : index === months.length - 1 ? 'end' : 'middle'}>{label}</text>)}
            </svg>), [series, target, xInterval, yInterval, trendView, zoom, containerWidth, expanded]);

    if (!usable.length) return <div className="predictive-category-comparison-empty">
        <EmptyState message="No selected comparison series have enough historical data to plot." />
        {unavailable.map(item => <p key={item.name} className="predictive-inline-warning" role="status"><strong>{item.name}:</strong> {item.error || item.chart?.reason || 'Insufficient historical data for a forecast.'}</p>)}
    </div>;

    return <div className={`predictive-chart-shell predictive-comparison-chart ${expanded ? 'expanded' : ''}`}>
        <div className="predictive-chart-toolbar" aria-label="Chart controls">
            <label><span>X-axis labels</span><select value={xInterval} onChange={event => setXInterval(event.target.value)}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label>
            <label><span>Trend view</span><select value={trendView} onChange={event => setTrendView(event.target.value)} aria-label="Trend view"><option value="standard">Standard scale</option><option value="log">Show smaller trends</option></select></label>
            <label><span>Y-axis interval</span><input type="number" min="0" step="any" value={yInterval === 'auto' ? '' : yInterval} placeholder="Auto" aria-label="Y-axis value interval" disabled={trendView === 'log'} onChange={event => setYInterval(event.target.value || 'auto')} /></label>
            <button type="button" className="predictive-chart-control" onClick={() => setYInterval('auto')} disabled={yInterval === 'auto' || trendView === 'log'}>Auto scale</button>
            <div className="predictive-chart-zoom" aria-label="Chart zoom controls"><button type="button" aria-label="Zoom out" onClick={() => setZoom(value => Math.max(1, value - 0.5))} disabled={zoom <= 1}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => setZoom(value => Math.min(3, value + 0.5))} disabled={zoom >= 3}>+</button></div>
            {!expanded && <button type="button" className="predictive-chart-control expand" onClick={() => setExpanded(true)}>Expand chart</button>}
            {expanded && <button type="button" className="predictive-chart-control expand" onClick={() => setExpanded(false)}>Close expanded chart ×</button>}
        </div>
        {trendView === 'log' && <p className="predictive-chart-hint" role="status">This view uses a logarithmic Y-axis so smaller and larger series remain visible together. Labels, tooltips, and forecast ranges show actual values; zero stays at the baseline.</p>}
        {manualIntervalTooSmall && <p className="predictive-chart-hint" role="status">That interval is too small for this value range, so the axis uses an automatic interval to keep labels readable.</p>}
        <div className="predictive-chart-scroll" ref={plotScrollRef}><div className="predictive-chart-plot">
            {hoveredPoint && <div className="predictive-chart-tooltip" role="status"><strong>{hoveredPoint.category} · {hoveredPoint.kind}</strong><span>{periodLabel(hoveredPoint.point.month)}</span><b>{valueLabel(hoveredPoint.point.value)}</b>{hoveredPoint.kind === 'Forecast' && <small>Range: {valueLabel(hoveredPoint.point.lower)} – {valueLabel(hoveredPoint.point.upper)}</small>}</div>}
            {plotSvg}
        </div></div>
        <div className="predictive-chart-legend predictive-comparison-legend" aria-label={`${seriesLabel} comparison legend`}>
            <span><i className="comparison-history-key" />Historical</span><span><i className="comparison-forecast-key" />Forecast</span>{adjustedMonths.length > 0 && <span><i className="adjusted-key" />Adjusted period</span>}
            {series.map(item => <span key={item.name}><i className="comparison-category-key" style={{ backgroundColor: item.color }} />{item.name}</span>)}
        </div>
        {unavailable.map(item => <p key={item.name} className="predictive-inline-warning predictive-category-warning" role="status"><strong>{item.name}:</strong> {item.error || item.chart?.reason || 'Insufficient historical data for a forecast.'}</p>)}
    </div>;
}

export const ForecastComparisonChart = memo(ForecastComparisonChartView);

const ignoreChartPoint = () => {};
function ForecastChartView({ result, target, dataCompleteness, selectedPointKey = '', onSelectPoint = ignoreChartPoint }) {
    const [xInterval, setXInterval] = useState('monthly');
    const [yInterval, setYInterval] = useState('auto');
    const [trendView, setTrendView] = useState('standard');
    const [zoom, setZoom] = useState(1);
    const [expanded, setExpanded] = useState(false);
    const [hoveredPoint, setHoveredPoint] = useState(null);
    const plotScrollRef = useRef(null);
    const history = result.history;
    const forecast = result.forecast;
    const points = [...history, ...forecast];
    const chartValues = points.flatMap(point => [point.value, point.lower, point.upper].filter(value => Number.isFinite(value)));
    const rawMinimum = Math.min(0, ...chartValues);
    const rawMaximum = Math.max(1, ...chartValues);
    const rawSpan = rawMaximum - rawMinimum || 1;
    const autoInterval = niceAxisInterval(rawSpan / 4);
    const numericYInterval = Number(yInterval);
    const validManualInterval = yInterval !== 'auto' && Number.isFinite(numericYInterval) && numericYInterval > 0;
    const requestedInterval = validManualInterval ? numericYInterval : autoInterval;
    const manualIntervalTooSmall = trendView === 'standard' && yInterval !== 'auto' && (!validManualInterval || rawSpan / requestedInterval > 12);
    const axisInterval = manualIntervalTooSmall ? autoInterval : requestedInterval;
    const minimum = trendView === 'log' ? 0 : Math.floor(rawMinimum / axisInterval) * axisInterval;
    const maximum = trendView === 'log'
        ? Math.max(1, 10 ** Math.ceil(Math.log10(rawMaximum)))
        : Math.max(minimum + axisInterval, Math.ceil(rawMaximum / axisInterval) * axisInterval);
    const span = maximum - minimum || 1;
    const plotWidth = 800 * zoom;
    const plotHeight = expanded ? 430 : 290;
    const plotTop = 25;
    const plotBottom = plotHeight - 50;
    const plotLeft = 112;
    const plotRight = 26;
    const xPosition = index => plotLeft + index * (plotWidth - plotLeft - plotRight) / Math.max(1, points.length - 1);
    const yPosition = value => {
        const numericValue = Number(value);
        const safeValue = Number.isFinite(numericValue) ? Math.max(0, numericValue) : 0;
        if (trendView === 'log') {
            const denominator = Math.log(1 + maximum);
            const fraction = denominator > 0 ? Math.log(1 + safeValue) / denominator : 0;
            return plotBottom - Math.min(1, Math.max(0, fraction)) * (plotBottom - plotTop);
        }
        return plotBottom - (safeValue - minimum) / span * (plotBottom - plotTop);
    };
    const xLabelEvery = Math.max(1, Math.ceil(points.length / Math.max(4, Math.floor((plotWidth - 100) / 60))));
    const xTickIndices = new Set(points.length ? [0, points.length - 1] : []);
    points.forEach((point, index) => {
        if (xInterval === 'yearly' ? point.month.endsWith('-01') : index % xLabelEvery === 0) xTickIndices.add(index);
    });
    const xTicks = thinAxisTickIndices([...xTickIndices], points.length, xPosition, 60).map(index => ({
        index,
        label: xInterval === 'yearly' ? points[index].month.slice(0, 4) : monthLabel(points[index].month)
    }));
    const yTicks = trendView === 'log'
        ? [...new Set([0, ...Array.from(
            { length: Math.max(1, Math.ceil(Math.log10(maximum)) + 1) },
            (_, exponent) => exponent
        ).flatMap(exponent => [1, 2, 5].map(multiplier => multiplier * 10 ** exponent))
            .filter(value => value < maximum), maximum])]
        : Array.from({ length: Math.floor((maximum - minimum) / axisInterval) + 1 }, (_, index) => minimum + index * axisInterval);
    const formatPeriod = month => {
        const date = new Date(`${month}-01T00:00:00Z`);
        return `${longMonthFormatter.format(date)} (${month})`;
    };
    useEffect(() => {
        if (!expanded) return undefined;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        function closeOnEscape(event) {
            if (event.key === 'Escape') setExpanded(false);
        }
        window.addEventListener('keydown', closeOnEscape);
        return () => {
            document.body.style.overflow = previousOverflow;
            window.removeEventListener('keydown', closeOnEscape);
        };
    }, [expanded]);
    useEffect(() => {
        const scrollElement = plotScrollRef.current;
        if (expanded && scrollElement) scrollElement.scrollTop = 0;
    }, [expanded, trendView]);
    const makeLine = rows => {
        let connected = false;
        return rows.map((point, index) => {
            if (point.value == null) {
                connected = false;
                return '';
            }
            const command = connected ? 'L' : 'M';
            connected = true;
            return `${command} ${xPosition(index)} ${yPosition(point.value)}`;
        }).filter(Boolean).join(' ');
    };
    // Start the forecast line at the last month with real sales; adjusted months at the end have no value.
    const lastObservedIndex = history.reduce((found, point, index) => point.value == null ? found : index, -1);
    const columnWidth = (plotWidth - plotLeft - plotRight) / Math.max(1, points.length - 1);
    const forecastLine = forecast.length && lastObservedIndex >= 0
        ? [`${xPosition(lastObservedIndex)},${yPosition(history[lastObservedIndex].value)}`, ...forecast.map((point, index) => `${xPosition(history.length + index)},${yPosition(point.value)}`)].join(' ')
        : '';
    const band = forecast.length ? [
        ...forecast.map((point, index) => `${xPosition(history.length + index)},${yPosition(point.upper)}`),
        ...forecast.map((point, index) => `${xPosition(history.length + index)},${yPosition(point.lower)}`).reverse()
    ].join(' ') : '';
    const dividerX = history.length ? xPosition(history.length - 1) : xPosition(0);

    const plotSvg = useMemo(() => (<svg className="predictive-chart" style={{ width: expanded && zoom === 1 ? '100%' : zoom > 1 ? `${plotWidth}px` : '100%', height: expanded ? 'min(62vh, 560px)' : undefined }} viewBox={`0 0 ${plotWidth} ${plotHeight}`} role="img" aria-label={`Historical and forecast monthly ${target} for the selected scope${trendView === 'log' ? ' on a logarithmic scale' : ''}`}>
                        {yTicks.map(value => <g key={`y-${value}`}><line x1={plotLeft} x2={plotWidth - plotRight} y1={yPosition(value)} y2={yPosition(value)} className="predictive-chart-grid" /><text x={plotLeft - 8} y={yPosition(value) + 4} textAnchor="end">{formatAxisValue(value, target)}</text></g>)}
                        {band && <polygon points={band} className="predictive-chart-band" />}
                        {history.map((point, index) => point.adjusted ? <rect key={`adjusted-${point.month}`} x={xPosition(index) - columnWidth / 2} y={plotTop} width={columnWidth} height={plotBottom - plotTop} fill="currentColor" opacity="0.08"><title>{`${formatPeriod(point.month)}: adjusted period (${describeAdjustment(adjustmentInfo(dataCompleteness, point.month).kinds, adjustmentInfo(dataCompleteness, point.month).reason)}); not used for model training`}</title></rect> : null)}
                        <path d={makeLine(history)} className="predictive-chart-history" />
                        {forecastLine && <polyline points={forecastLine} className="predictive-chart-forecast" />}
                        {history.map((point, index) => point.value == null ? null : <circle
                            key={`actual-${point.month}`}
                            cx={xPosition(index)}
                            cy={yPosition(point.value)}
                            r={selectedPointKey === `actual:${point.month}` ? "6" : "4"}
                            tabIndex="0"
                            role="button"
                            aria-pressed={selectedPointKey === `actual:${point.month}`}
                            aria-label={`Actual sales, ${formatPeriod(point.month)}, ${formatValue(point.value, target)}. Click to ${selectedPointKey === `actual:${point.month}` ? 'clear' : 'select'} this month.`}
                            onClick={() => onSelectPoint({ point, kind: 'actual' })}
                            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectPoint({ point, kind: 'actual' }); } }}
                            onPointerEnter={() => setHoveredPoint({ point, kind: 'Actual' })}
                            onPointerLeave={() => setHoveredPoint(null)}
                            onFocus={() => setHoveredPoint({ point, kind: 'Actual' })}
                            onBlur={() => setHoveredPoint(null)}
                            className={`predictive-chart-actual${selectedPointKey === `actual:${point.month}` ? ' selected' : ''}`}
                        ><title>{`${formatPeriod(point.month)} · Actual · ${formatValue(point.value, target)}`}</title></circle>)}
                        {forecast.map((point, index) => <circle
                            key={`forecast-${point.month}`}
                            cx={xPosition(history.length + index)}
                            cy={yPosition(point.value)}
                            r={selectedPointKey === `forecast:${point.month}` ? "6" : "4"}
                            tabIndex="0"
                            role="button"
                            aria-pressed={selectedPointKey === `forecast:${point.month}`}
                            aria-label={`Forecast, ${formatPeriod(point.month)}, ${formatValue(point.value, target)}, range ${formatValue(point.lower, target)} to ${formatValue(point.upper, target)}. Click to ${selectedPointKey === `forecast:${point.month}` ? 'clear' : 'select'} this month.`}
                            onClick={() => onSelectPoint({ point, kind: 'forecast' })}
                            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelectPoint({ point, kind: 'forecast' }); } }}
                            onPointerEnter={() => setHoveredPoint({ point, kind: 'Forecast' })}
                            onPointerLeave={() => setHoveredPoint(null)}
                            onFocus={() => setHoveredPoint({ point, kind: 'Forecast' })}
                            onBlur={() => setHoveredPoint(null)}
                            className={`predictive-chart-projected${selectedPointKey === `forecast:${point.month}` ? ' selected' : ''}`}
                        ><title>{`${formatPeriod(point.month)} · Forecast · ${formatValue(point.value, target)} · Range ${formatValue(point.lower, target)}–${formatValue(point.upper, target)}`}</title></circle>)}
                        {history.length > 0 && <line x1={dividerX} x2={dividerX} y1={plotTop} y2={plotBottom} className="predictive-chart-divider" />}
                        {xTicks.map(({ index, label }) => <text key={`x-${index}`} x={xPosition(index)} y={plotHeight - 15} textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}>{label}</text>)}
                    </svg>), [result, target, dataCompleteness, selectedPointKey, onSelectPoint, xInterval, yInterval, trendView, zoom, expanded]);

    return <>
        <div className={`predictive-chart-shell ${expanded ? 'expanded' : ''}`}>
            <div className="predictive-chart-toolbar" aria-label="Chart controls">
                <label><span>X-axis labels</span><select value={xInterval} onChange={event => setXInterval(event.target.value)}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></label>
                <label><span>Trend view</span><select value={trendView} onChange={event => setTrendView(event.target.value)} aria-label="Trend view"><option value="standard">Standard scale</option><option value="log">Show smaller trends</option></select></label>
                <label><span>Y-axis interval</span><input type="number" min="0" step="any" value={yInterval === 'auto' ? '' : yInterval} placeholder="Auto" aria-label="Y-axis value interval" disabled={trendView === 'log'} onChange={event => setYInterval(event.target.value || 'auto')} /></label>
                <button type="button" className="predictive-chart-control" onClick={() => setYInterval('auto')} disabled={yInterval === 'auto' || trendView === 'log'}>Auto scale</button>
                <div className="predictive-chart-zoom" aria-label="Chart zoom controls"><button type="button" aria-label="Zoom out" onClick={() => setZoom(value => Math.max(1, value - 0.5))} disabled={zoom <= 1}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Zoom in" onClick={() => setZoom(value => Math.min(3, value + 0.5))} disabled={zoom >= 3}>+</button></div>
                {!expanded && <button type="button" className="predictive-chart-control expand" onClick={() => setExpanded(true)}>Expand chart</button>}
                {expanded && <button type="button" className="predictive-chart-control expand" onClick={() => setExpanded(false)}>Close expanded chart ×</button>}
            </div>
            {trendView === 'log' && <p className="predictive-chart-hint" role="status">This view uses a logarithmic Y-axis to make lower sales values easier to see. Labels, tooltips, and forecast ranges show actual values; zero stays at the baseline.</p>}
            {manualIntervalTooSmall && <p className="predictive-chart-hint" role="status">That interval is too small for this value range, so the axis uses an automatic interval to keep labels readable.</p>}
            <div className="predictive-chart-scroll" ref={plotScrollRef}>
                <div className="predictive-chart-plot">
                    {hoveredPoint && <div className="predictive-chart-tooltip" role="status"><strong>{hoveredPoint.kind}</strong><span>{formatPeriod(hoveredPoint.point.month)}</span><b>{formatValue(hoveredPoint.point.value, target)}</b>{hoveredPoint.kind === 'Forecast' && <small>Range: {formatValue(hoveredPoint.point.lower, target)} – {formatValue(hoveredPoint.point.upper, target)}</small>}</div>}
                    {plotSvg}
                </div>
            </div>
            <div className="predictive-chart-legend"><span><i className="history-key" />Historical demand</span><span><i className="forecast-key" />Forecast demand</span><span><i className="range-key" />{forecast[0]?.rangeMethod === 'backtest_rmse' ? 'Indicative range (RMSE·√months ahead; lower bound ≥ 0)' : forecast[0]?.rangeMethod === 'exploratory_holdout_rmse' ? 'Exploratory holdout-error range · not an interval' : 'Estimated range'}</span>{history.some(point => point.adjusted) && <span><i className="adjusted-key" />Adjusted period</span>}</div>
            <p className="predictive-chart-caption">Forecast starts in {forecast[0] ? monthLabel(forecast[0].month) : 'the month after the last actual observation'}. Hover or focus a point for details; click any point to update the summary, or click it again to clear the selection. X-axis labels do not change the monthly data.</p>
        </div>
    </>;
}

export const ForecastChart = memo(ForecastChartView);

function niceAxisInterval(value) {
    if (!Number.isFinite(value) || value <= 0) return 1;
    const magnitude = 10 ** Math.floor(Math.log10(value));
    const fraction = value / magnitude;
    const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
    return niceFraction * magnitude;
}

function thinAxisTickIndices(indices, pointCount, xPosition, minSpacing) {
    if (pointCount <= 2) return [...new Set(indices)].sort((a, b) => a - b);
    const lastIndex = pointCount - 1;
    const ordered = [...new Set(indices)].sort((a, b) => a - b);
    const visible = [0];
    for (const index of ordered) {
        if (index === 0 || index === lastIndex) continue;
        if (xPosition(index) - xPosition(visible.at(-1)) >= minSpacing
            && xPosition(lastIndex) - xPosition(index) >= minSpacing) visible.push(index);
    }
    const previous = visible.at(-1);
    if (xPosition(lastIndex) - xPosition(previous) < minSpacing && visible.length > 1) visible.pop();
    if (lastIndex !== 0) visible.push(lastIndex);
    return visible;
}

function previousMonthKey(value) {
    const [year, month] = String(value || '').slice(0, 7).split('-').map(Number);
    if (!year || !month) return null;
    return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

function monthList(months, limit = 6) {
    const labels = months.map(monthLabel);
    return labels.length > limit ? `${labels.slice(0, limit).join(', ')} and ${labels.length - limit} more` : labels.join(', ');
}

// Small "Avg. error 14.2% · Good" pill used in chart headers (Predictive + Executive Overview).
export function ForecastAccuracyPill({ chart }) {
    const verdict = forecastAccuracyVerdict({ validation: chart?.validation, forecastStatus: chart?.forecastStatus, reliability: chart?.reliability, status: chart?.status });
    if (verdict.mape == null) return null;
    return <span className={`predictive-accuracy-pill ${verdict.tone}`} title={`${forecastAccuracyLabel(verdict.mape)} ${verdict.sentence}`}>{verdict.headline}</span>;
}

// The Forecast Summary KPI row. Shared by Predictive Analytics (with optional chart-point selection)
// and Executive Overview (always the unselected view).
export function ForecastSummaryKpis({ data, target, forecastModel, missingMonthMode, selectionLabel, selectedChartPoint = null, comparisonForecasts = [], comparisonBreakdownLoading = false, comparisonBreakdownDimension = 'category' }) {
    const monthlyDemandVal = formatValue(data.chart.forecastDemand, target);
    const totalHorizonVal = data.chart.forecastDemand != null ? formatValue(data.chart.forecastDemand * data.horizon, target) : '';
    const unitWord = target === 'revenue' ? 'revenue' : target === 'orders' ? 'orders' : 'units';
    const growthVal = formatPercent(data.chart.growth);
    const isGrowthPos = data.chart.growth > 0;
    const isGrowthNeg = data.chart.growth < 0;
    const readyPairs = data.options?.forecastablePairs || 0;
    const totalPairs = data.options?.totalPairs || 0;
    const readyPct = totalPairs > 0 ? Math.round((readyPairs / totalPairs) * 100) : 0;
    const accuracy = forecastAccuracyVerdict({ validation: data.chart.validation, forecastStatus: data.chart.forecastStatus, reliability: data.chart.reliability, status: data.chart.status });
    const comparisonScopeActive = !selectedChartPoint && (comparisonBreakdownLoading || comparisonForecasts.length > 0);
    const comparisonScopeDescription = comparisonBreakdownDimension === 'category'
        ? 'combined selected categories'
        : 'combined selected provinces';
    const showComparisonBreakdowns = !selectedChartPoint && comparisonForecasts.length > 1;
    const projectedDemandBreakdown = showComparisonBreakdowns ? comparisonForecasts.map(item => ({
        name: item.name,
        color: item.color,
        value: item.chart?.status === 'available' && item.chart.forecastDemand != null
            && Number.isFinite(Number(item.chart.forecastDemand))
            ? formatValue(item.chart.forecastDemand, target)
            : null
    })) : null;
    const projectedGrowthBreakdown = showComparisonBreakdowns ? comparisonForecasts.map(item => {
        const chart = item.chart;
        const hasGrowth = chart?.status === 'available' && chart.growth != null && Number.isFinite(Number(chart.growth));
        return {
            name: item.name,
            color: item.color,
            value: hasGrowth ? formatPercent(Number(chart.growth)) : null,
            meta: chart?.growthWithinError ? 'Within typical forecast error' : null
        };
    }) : null;
    const forecastAccuracyBreakdown = showComparisonBreakdowns ? comparisonForecasts.map(item => {
        const chart = item.chart;
        const verdict = forecastAccuracyVerdict({
            validation: chart?.validation,
            forecastStatus: chart?.forecastStatus,
            reliability: chart?.reliability,
            status: chart?.status || 'unavailable'
        });
        const validation = chart?.validation;
        const evidenceDetail = verdict.evidenceLabel;
        const testHistory = validation?.months != null ? `${validation.months} test months` : 'No test history';
        const benchmark = validation?.beatsBaseline === true
            ? 'Beats baseline reference'
            : validation?.beatsBaseline === false ? 'Does not beat baseline reference' : null;
        return {
            name: item.name,
            color: item.color,
            value: verdict.mape == null ? null : `${formatErrorPercent(verdict.mape)} · ${verdict.tierName}`,
            tone: verdict.tone,
            meta: [evidenceDetail, testHistory, benchmark].filter(Boolean).join(' · ')
        };
    }) : null;

    return (
            <section className="rd-kpi-grid predictive-kpis" aria-label="Forecast summary">
                <Kpi
                    label={selectedChartPoint ? `${selectedChartPoint.kind === 'actual' ? 'Actual Sales' : 'Projected Demand'} · ${monthLabel(selectedChartPoint.month)}` : 'Projected Monthly Demand'}
                    value={selectedChartPoint ? formatValue(selectedChartPoint.value, target) : monthlyDemandVal}
                    detail={selectedChartPoint ? `${selectedChartPoint.kind === 'actual' ? 'Recorded sales' : 'Forecast for'} the selected month` : 'Average projected sales per month across the selected duration'}
                    breakdown={projectedDemandBreakdown}
                    breakdownLoading={!selectedChartPoint && comparisonBreakdownLoading}
                    breakdownDimension={comparisonBreakdownDimension}
                    breakdownLabel="projected demand"
                    breakdownNote={{ text: `Each selected ${comparisonBreakdownDimension} is forecast independently. The combined projection can differ from the sum of these values.` }}
                    meaning={selectedChartPoint
                        ? `${formatValue(selectedChartPoint.value, target)} ${selectedChartPoint.kind === 'actual' ? 'was recorded' : 'is projected'} for ${selectionLabel} in ${monthLabel(selectedChartPoint.month)}.${selectedChartPoint.kind === 'forecast' ? ` Estimated range: ${formatValue(selectedChartPoint.lower, target)} to ${formatValue(selectedChartPoint.upper, target)}.` : ''}`
                        : `Forecasted average: ${monthlyDemandVal} per month for ${selectionLabel} over the upcoming ${data.horizon} months using ${forecastModelLabel(data.chart.model || forecastModel)} (about ${totalHorizonVal} over the full ${data.horizon}-month horizon).`}
                />
                <Kpi
                    label={selectedChartPoint ? (selectedChartPoint.kind === 'actual' ? 'Recent Monthly Baseline' : 'Estimated Range') : 'Projected Growth'}
                    value={selectedChartPoint
                        ? selectedChartPoint.kind === 'actual' ? formatValue(data.chart.currentDemand, target) : `${formatValue(selectedChartPoint.lower, target)} – ${formatValue(selectedChartPoint.upper, target)}`
                        : growthVal}
                    detail={selectedChartPoint ? (selectedChartPoint.kind === 'actual' ? 'Average monthly sales across the recent baseline period' : 'Possible range for the selected month') : 'Projected monthly average vs. historical baseline'}
                    breakdown={projectedGrowthBreakdown}
                    breakdownLoading={!selectedChartPoint && comparisonBreakdownLoading}
                    breakdownDimension={comparisonBreakdownDimension}
                    breakdownLabel="projected growth"
                    breakdownNote={{ text: `Each percentage compares that ${comparisonBreakdownDimension}'s projected monthly average with its own historical baseline.` }}
                    meaning={selectedChartPoint
                        ? selectedChartPoint.kind === 'actual'
                            ? `The recent historical monthly baseline is ${formatValue(data.chart.currentDemand, target)}. Compare it with the selected month’s recorded sales.`
                            : `The estimated range for ${monthLabel(selectedChartPoint.month)} is ${formatValue(selectedChartPoint.lower, target)} to ${formatValue(selectedChartPoint.upper, target)}. ${selectedChartPoint.rangeMethod === 'exploratory_holdout_rmse' ? 'This is based on exploratory holdout error and is not a confidence interval.' : 'This range reflects the model’s estimated forecast uncertainty.'}`
                        : `${growthVal} compares the average projected month over the next ${data.horizon} months with the historical monthly baseline. ${HISTORICAL_BASELINE_EXPLANATION}${isGrowthPos ? ' The projection is above the baseline.' : isGrowthNeg ? ' The projection is below the baseline.' : ''} It is not a year-over-year figure and does not adjust for seasonality.${data.chart.growthWithinError ? ' This difference is smaller than the typical monthly forecast error of the backtest, so treat the direction as uncertain.' : ''}`}
                
                />
                <Kpi
                    label={selectedChartPoint ? (selectedChartPoint.kind === 'actual' ? 'Forecast Monthly Average' : 'Horizon Average') : 'Forecast-Ready Segments'}
                    value={selectedChartPoint ? monthlyDemandVal : `${readyPairs} / ${totalPairs}`}
                    detail={selectedChartPoint ? `Average projected per month over the ${data.horizon}-month horizon` : 'Available province × category pairs'}
                    meaning={selectedChartPoint
                        ? `The overall projected average is ${monthlyDemandVal} per month over the selected ${data.horizon}-month horizon. This provides context for the selected ${selectedChartPoint.kind === 'actual' ? 'historical' : 'forecast'} month.`
                        : `${readyPairs} of ${totalPairs} pairs (${readyPct}%) currently produce forecasts under ${missingMonthModeLabel(missingMonthMode)}. Check the Forecast Overview for each result’s validated or exploratory status.`}
                />
                <Kpi
                    label={comparisonScopeActive ? 'Combined Forecast Error' : 'Forecast Accuracy'}
                    value={formatErrorPercent(accuracy.mape)}
                    detail={accuracy.mape == null
                        ? comparisonScopeActive ? `No test result for the ${comparisonScopeDescription}` : 'Not enough past sales to test accuracy'
                        : comparisonScopeActive
                            ? `${comparisonScopeDescription[0].toUpperCase()}${comparisonScopeDescription.slice(1)} · Average test-month error · ${accuracy.tierName}`
                            : `Average error on past test months · ${accuracy.tierName}`}
                    tone={accuracy.tone}
                    breakdown={forecastAccuracyBreakdown}
                    breakdownLoading={!selectedChartPoint && comparisonBreakdownLoading}
                    breakdownDimension={comparisonBreakdownDimension}
                    breakdownLabel="forecast accuracy"
                    breakdownNote={{
                        text: 'Each error is measured on that segment’s holdout. Test-month counts can differ, and zero-sales months are excluded from MAPE.'
                    }}
                    meaning={`${accuracy.sentence} ${comparisonScopeActive ? `This value measures the ${comparisonScopeDescription} as one forecast series; it is not an average of the individual ${comparisonBreakdownDimension} errors shown below. ` : ''}${FORECAST_ACCURACY_GUIDE} Open “Forecast Explanation” for the month-by-month test.`}
                />
            </section>
    );
}

function HoldoutChart({ points, target }) {
    const usable = (points || []).filter(point => Number.isFinite(point.actual) && Number.isFinite(point.predicted));
    if (usable.length < 2) return null;
    const width = 520, height = 150, left = 10, right = 10, top = 12, bottom = 22;
    const values = usable.flatMap(point => [point.actual, point.predicted]);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || Math.abs(max) || 1;
    const x = index => left + index * (width - left - right) / (usable.length - 1);
    const y = value => top + (1 - (value - min) / span) * (height - top - bottom);
    const path = key => usable.map((point, index) => `${index ? 'L' : 'M'}${x(index).toFixed(1)},${y(point[key]).toFixed(1)}`).join(' ');
    return <figure className="predictive-holdout-chart">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Actual versus predicted sales for the ${usable.length} test months, ${monthLabel(usable[0].month)} to ${monthLabel(usable.at(-1).month)}`}>
            <line x1={left} x2={width - right} y1={height - bottom} y2={height - bottom} className="axis" />
            <path d={path('actual')} className="actual" fill="none" />
            <path d={path('predicted')} className="predicted" fill="none" strokeDasharray="5 4" />
            {usable.map((point, index) => <g key={point.month}>
                <circle cx={x(index)} cy={y(point.actual)} r="3" className="actual-dot"><title>{`${monthLabel(point.month)} actual: ${formatValue(point.actual, target)}`}</title></circle>
                <circle cx={x(index)} cy={y(point.predicted)} r="3" className="predicted-dot"><title>{`${monthLabel(point.month)} predicted: ${formatValue(point.predicted, target)}`}</title></circle>
            </g>)}
            <text x={left} y={height - 6} className="label">{monthLabel(usable[0].month)}</text>
            <text x={width - right} y={height - 6} textAnchor="end" className="label">{monthLabel(usable.at(-1).month)}</text>
        </svg>
        <figcaption><span className="actual">Actual sales</span><span className="predicted">Predicted by the model</span><span>Scale: {formatValue(min, target)} to {formatValue(max, target)}</span></figcaption>
    </figure>;
}

function MetricRow({ label, help, children }) {
    return <div><dt>{label}</dt><dd>{children}{help && <small className="predictive-metric-help">{help}</small>}</dd></div>;
}

// Keep the comparison tied to the actual forecast response. If a manually
// selected model is fixed, request only the
// aggregate chart comparison for the current scope, without changing settings.
const comparisonModelLabel = model => ({ arima: 'ARIMA', prophet: 'Prophet', random_forest: 'Random Forest' }[model] || forecastModelLabel(model));

export function ForecastAccuracyHeader({ selectionLabel, model, horizon }) {
    const [location, ...categories] = String(selectionLabel || '').split(' × ');
    return <p className="predictive-accuracy-context">
        <strong>{location}</strong>{categories.length > 0 && <><span className="context-dot" aria-hidden="true"> • </span>{categories.join(' × ')}</>}
        <span className="context-dot" aria-hidden="true"> • </span>Model: <span className="context-model">{comparisonModelLabel(model)}</span>
        <span className="context-dot" aria-hidden="true"> • </span>Duration: <span className="context-duration">{horizon} months ahead</span>
    </p>;
}

function EvaluationTimeline({ chart, assignment }) {
    const segments = evaluationTimeline(chart, assignment);
    const selection = assignment?.selectionWindow;
    const validation = chart.validation;
    return <section className="rd-card predictive-fit-card predictive-model-comparison predictive-evaluation-timeline" aria-label="Historical data evaluation">
        <div className="rd-card-head"><div><h3>Historical Data Evaluation</h3><p>{chart.coverage?.calendarMonths ?? 0} calendar months in the selected history</p></div></div>
        {segments ? <>
            <div className="predictive-evaluation-bar" aria-hidden="true">{segments.map(segment => <div key={segment.tone} className={segment.tone} style={{ flex: segment.months }} title={`${segment.label}: ${segment.months} months`}>{segment.months}</div>)}</div>
            <div className="predictive-evaluation-legend">{segments.map(segment => <div key={segment.tone}><i className={segment.tone} /><div><strong>{segment.label} · {segment.months} months</strong><small>{monthLabel(segment.start)} – {monthLabel(segment.end)}</small></div></div>)}</div>
            <p className="predictive-method-note">The earlier selection window chooses the model. The final test is held apart from selection; final test training uses eligible history before it. Calendar spans may include adjusted or unscored months.</p>
        </> : <>
            {selection && <p className="predictive-comparison-period">Primary model selection: {monthLabel(selection.start)} – {monthLabel(selection.end)} · {selection.months} months</p>}
            {validation?.independent && <p className="predictive-comparison-period">Independent test: {monthLabel(validation.start)} – {monthLabel(validation.end)} · {validation.months} months</p>}
            <p className="predictive-method-note">A complete three-stage timeline is not available for this selection. Only available evaluation periods are shown.</p>
        </>}
    </section>;
}

export function IndependentModelComparison({ data, target, comparisonOptions }) {
    const current = requestedPrimaryModel(data);
    const key = comparisonOptions ? JSON.stringify({ ...comparisonOptions, chartOnly: true, refresh: false }) : '';
    const [lookup, setLookup] = useState({ key: '', forecast: null, results: {} });
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (!key) return undefined;
        const controller = new AbortController();
        const options = JSON.parse(key);
        setLookup({ key, forecast: data, results: {} });
        for (const model of PRIMARY_MODELS.filter(model => model !== current)) {
            const params = { ...options, model };
            const cached = getCachedPredictive(params) || getCachedPredictive({ ...params, chartOnly: false });
            const load = cached && sameForecastHistory(data, cached) ? Promise.resolve(cached) : fetchPredictive(params, controller.signal);
            load.then(result => {
                if (!controller.signal.aborted) setLookup(old => ({ key, forecast: data, results: { ...old.results, [model]: { data: result } } }));
            }).catch(error => {
                if (!controller.signal.aborted) setLookup(old => ({ key, forecast: data, results: { ...old.results, [model]: { error: error.message || 'Could not load model results.' } } }));
            });
        }
        return () => controller.abort();
    }, [key, data, current, retry]);
    const rows = independentComparisonRows(data, lookup.key === key && lookup.forecast === data ? lookup.results : {});
    const reference = data.chart.validation?.independent ? data.chart.validation : rows.find(row => row.validation)?.validation;
    const evaluated = rows.filter(row => row.validation);
    const comparable = Boolean(reference && evaluated.every(row => sameTest(reference, row.validation)));
    const errors = rows.some(row => row.error);
    const pending = rows.some(row => row.pending);
    const versus = v => !v ? 'N/A' : v.improvementVsBaseline == null ? (v.beatsBaseline ? 'Better' : 'Not better') : v.improvementVsBaseline === 0 ? 'Equal' : `${formatErrorPercent(Math.abs(v.improvementVsBaseline))} ${v.beatsBaseline ? 'better' : 'worse'}`;
    return <section className="rd-card predictive-fit-card predictive-model-comparison" aria-label="Independent model performance comparison">
        <div className="rd-card-head"><div><h3>Independent Model Performance Comparison</h3><p>Final holdout · Lower error is better · Does not change Auto selection</p></div></div>
        {reference && comparable && <p className="predictive-comparison-period">Independent test period: {monthLabel(reference.start)} – {monthLabel(reference.end)} · {reference.months} months</p>}
        {!comparable && evaluated.length > 0 && <p className="predictive-inline-warning">Evaluation windows or scored observations differ. Compare each row only against its own baseline.</p>}
        <div className="rd-table-wrap"><table className="rd-table predictive-table"><thead><tr>
            <th>Model</th><th>MAE</th><th>RMSE</th><th>MAPE</th><th>Evaluated months</th><th title="Relative MAE compared with repeating the last training month">Vs baseline (MAE)</th><th>Reliability</th>
        </tr></thead><tbody>{rows.map(row => <tr key={row.model} className={row.current ? 'predictive-comparison-selected' : undefined}>
            <td>{comparisonModelLabel(row.model)}{row.current && <small className="predictive-current-model">Currently used</small>}{row.validation && !comparable && <small className="predictive-current-model">{monthLabel(row.validation.start)} – {monthLabel(row.validation.end)}</small>}</td>
            <td>{formatValue(row.validation?.mae, target)}</td><td>{formatValue(row.validation?.rmse, target)}</td><td title={row.validation?.mapeExcludedMonths > 0 ? `${row.validation.mapeExcludedMonths} zero-actual months excluded` : undefined}>{formatErrorPercent(row.validation?.mape)}</td><td>{row.validation?.scoredMonths ?? 'N/A'}</td><td>{versus(row.validation)}</td><td title={row.error || row.reason}>{row.error ? 'Unavailable' : row.pending ? (key ? 'Loading…' : 'Unavailable') : row.reliability}</td>
        </tr>)}</tbody></table></div>
        {reference && comparable && <div className="predictive-method-note" aria-label="Baseline reference"><strong>Baseline Reference — Last Training Month</strong><p>MAE {formatValue(reference.baselineMae, target)} · RMSE {formatValue(reference.baselineRmse, target)} · MAPE {formatErrorPercent(reference.baselineMape)} · {reference.scoredMonths} evaluated months</p><p>Fixed reference for validation only; not a selectable forecasting model.</p></div>}
        {errors && <div className="predictive-inline-warning" role="status">{rows.filter(row => row.error).map(row => <p key={row.model}>{comparisonModelLabel(row.model)}: {row.error}</p>)}<button type="button" onClick={() => setRetry(value => value + 1)}>Retry performance comparison</button></div>}
        {pending && key && <p className="predictive-method-note" role="status">Loading remaining model results…</p>}
        <p className="predictive-method-note">The highlighted row uses the same result as the detailed accuracy test below. MAPE excludes zero-actual months. The baseline repeats the last training month's value throughout the test. Reliability follows the existing forecast validation rules; the final holdout is for reporting, not selecting a different winner.</p>
    </section>;
}

export function ModelComparison({ data, target, comparisonOptions, compact = false, forecastModel = 'auto' }) {
    const directAssignment = data.modelAssignment?.requested === 'auto' ? data.modelAssignment : null;
    const optionsKey = comparisonOptions ? JSON.stringify({ ...comparisonOptions, model: 'auto', chartOnly: true, refresh: false }) : '';
    const [lookup, setLookup] = useState({ key: '', forecast: null, source: null, error: '' });
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        if (directAssignment || !optionsKey) return undefined;
        const options = JSON.parse(optionsKey);
        const controller = new AbortController();
        // A full auto response for the exact same options already has the scores.
        const candidate = getCachedPredictive({ ...options, chartOnly: false }) || getCachedPredictive(options);
        const cached = sameForecastHistory(data, candidate) ? candidate : null;
        setLookup({ key: optionsKey, forecast: data, source: cached?.modelAssignment || null, error: '' });
        if (cached?.modelAssignment) return () => controller.abort();
        fetchPredictive(options, controller.signal).then(result => {
            if (!controller.signal.aborted) {
                const matches = sameForecastHistory(data, result);
                setLookup({ key: optionsKey, forecast: data, source: matches ? result.modelAssignment || null : null,
                    error: !matches ? 'History changed. Refresh the forecast and reopen this dialog.' : result.modelAssignment ? '' : 'Comparison results are unavailable.' });
            }
        }).catch(error => {
            if (!controller.signal.aborted) setLookup({ key: optionsKey, forecast: data, source: null, error: error.message || 'Comparison could not be loaded.' });
        });
        return () => controller.abort();
    }, [directAssignment, optionsKey, data, retry]);
    const lookupMatches = lookup.key === optionsKey && lookup.forecast === data;
    const assignment = directAssignment || (lookupMatches ? lookup.source : null);
    const error = lookupMatches ? lookup.error : '';
    const rows = assignment?.comparedModels || [];
    const selected = !assignment?.fallback && rows.find(row => row.model === assignment?.assignedModel && row.eligible && Number.isFinite(row.rmse));
    const excluded = rows.some(row => row.mapeExcludedMonths > 0);
    if (compact) {
        const lowest = !assignment?.fallback ? rows.filter(row => row.eligible && Number.isFinite(row.rmse)).reduce((best, row) => !best || row.rmse < best.rmse ? row : best, null) : null;
        const maxRmse = rows.reduce((max, row) => Number.isFinite(row.rmse) ? Math.max(max, row.rmse) : max, 0);
        const automatic = modelAssignmentRequested(data) === 'auto' || forecastModel === 'auto';
        const currentModel = data.chart.model || forecastModel;
        const rmseHelp = 'RMSE (root mean squared error) is the square root of the average squared difference between predicted and actual sales. Squaring gives larger misses more weight.';
        return <section className="rd-card predictive-fit-card predictive-model-comparison forecast-explanation-section" aria-label="Model selection evidence">
            <div className="rd-card-head"><div><h3>Forecast Method Comparison <span className="forecast-method-help" tabIndex={0} role="img" aria-label={`RMSE definition: ${rmseHelp}`} title={rmseHelp}>?</span></h3></div></div>
            {assignment ? <>
                <p className="forecast-method-plain-explanation">Prediction error (RMSE; lower is better). Bars show how far past sales estimates differed from actual sales. These amounts are not financial losses, expenses, or expected revenue.</p>
                <div className="forecast-method-chart" role="list" aria-label="Past prediction error by forecasting model">
                    {rows.map(row => {
                        const isLowest = lowest?.model === row.model;
                        const width = Number.isFinite(row.rmse) ? (maxRmse > 0 ? Math.max(3, row.rmse / maxRmse * 100) : 100) : 0;
                        return <div className={`forecast-method-row${isLowest ? ' is-lowest' : ''}`} key={row.model} role="listitem">
                            <div className="forecast-method-row-head"><span>{comparisonModelLabel(row.model)}{row.model === currentModel && <small className="forecast-method-tag">Currently used</small>}{isLowest && <small className="forecast-method-tag winner">Lowest error</small>}</span><strong>{formatValue(row.rmse, target)}</strong></div>
                            <div className="forecast-method-track" aria-hidden="true"><span className={isLowest ? 'winner' : ''} style={{ width: `${width}%` }} /></div>
                        </div>;
                    })}
                </div>
                <p className="predictive-comparison-explanation">{automatic ? (selected ? <><strong>Why selected:</strong> {comparisonModelLabel(selected.model)} had the lowest eligible prediction error.</> : <><strong>Why selected:</strong> no model had an eligible comparison, so {comparisonModelLabel(currentModel)} was used under the existing fallback rule.</>) : <><strong>Why selected:</strong> {comparisonModelLabel(currentModel)} was chosen manually in forecast settings. {lowest ? `${comparisonModelLabel(lowest.model)} had the lowest eligible error in this comparison.` : 'A model comparison is not available.'}</>}</p>
            </> : error ? <div className="predictive-inline-warning" role="status">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry comparison</button></div> : <p className="predictive-method-note" role="status">{optionsKey ? 'Loading model comparison…' : 'Model comparison results are unavailable for this forecast.'}</p>}
        </section>;
    }
    return <>
    <EvaluationTimeline chart={data.chart} assignment={assignment} />
    <section className="rd-card predictive-fit-card predictive-model-comparison" aria-label="Forecasting model comparison">
        <div className="rd-card-head"><div><h3>Model Selection Comparison</h3><p>Automatic model selection · Lower error is better</p></div></div>
        {assignment ? <>
            {assignment.selectionWindow && <p className="predictive-comparison-period">Selection period: {monthLabel(assignment.selectionWindow.start)} – {monthLabel(assignment.selectionWindow.end)} · {assignment.selectionWindow.months} months</p>}
            <div className="rd-table-wrap"><table className="rd-table predictive-table"><thead><tr>
                <th>Model</th><th title="Mean absolute error">MAE</th><th title="Root mean squared error; the selection criterion">RMSE</th><th title="Mean absolute percentage error; excludes zero actual values">MAPE</th><th title="Number of scored historical months">Evaluated months</th><th>Eligibility</th><th>Auto Selection</th>
            </tr></thead><tbody>{rows.map(row => <tr key={row.model} className={selected?.model === row.model ? 'predictive-comparison-selected' : undefined}>
                <td>{comparisonModelLabel(row.model)}</td><td>{formatValue(row.mae, target)}</td><td>{formatValue(row.rmse, target)}</td><td title={row.mapeExcludedMonths > 0 ? `${row.mapeExcludedMonths} zero-actual months excluded` : undefined}>{formatErrorPercent(row.mape)}</td><td>{row.scoredMonths}</td><td>{row.eligible ? 'Eligible' : 'Not eligible'}</td><td>{selected?.model === row.model ? <strong className="predictive-comparison-winner">Selected</strong> : row.eligible ? 'Not selected' : 'Unavailable'}</td>
            </tr>)}</tbody></table></div>
            <p className="predictive-comparison-explanation">{selected ? <><strong>Model selected by Auto: {comparisonModelLabel(selected.model)}.</strong> Lowest RMSE in the earlier selection period.</> : <><strong>No eligible model comparison.</strong> Auto falls back to ARIMA, subject to forecast eligibility; no winner was established by error.</>}</p>
            {!directAssignment && <p className="predictive-method-note">Reference comparison for the current scope. Your displayed forecast and selected model are unchanged.</p>}
            <p className="predictive-method-note">These are earlier selection-period errors, not the independent historical accuracy test below. MAE and RMSE use the selected sales metric; MAPE is a percentage and does not influence model selection.{excluded ? ' Zero-actual months are excluded from MAPE; N/A means a percentage error is unavailable.' : ' MAPE excludes zero-actual months.'}</p>
        </> : error ? <div className="predictive-inline-warning" role="status">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry comparison</button></div> : <p className="predictive-method-note" role="status">{optionsKey ? 'Loading model comparison…' : 'Generate an automatic forecast to view model comparison results.'}</p>}
    </section>
    <IndependentModelComparison data={data} target={target} comparisonOptions={comparisonOptions} />
    </>;
}

function modelAssignmentRequested(data) { return data.modelAssignment?.requested || ''; }

export function ForecastAccuracyModal({ data, target, horizon, selectionLabel, forecastModel, comparisonOptions = null, comparisonLabel = '', onClose }) {
    const [technicalOpen, setTechnicalOpen] = useState(false);
    const chart = data.chart;
    const validation = chart.validation;
    const verdict = forecastAccuracyVerdict({ validation, forecastStatus: chart.forecastStatus, reliability: chart.reliability, status: chart.status });
    const model = chart.model || forecastModel;
    const descriptions = {
        arima: ['Finds patterns in past sales and uses them to estimate what comes next.', 'Useful for steady patterns and shorter histories.'],
        prophet: ['Captures repeating seasonal patterns and longer-term changes in sales.', 'Useful when sales follow seasonal or long-term trends.'],
        random_forest: ['Finds more complex relationships in historical sales data.', 'Useful when sales patterns are more complex.']
    };
    const [description, strength] = descriptions[model] || ['Uses patterns in the available sales history to estimate future sales.', 'Selected for this forecast using the configured forecasting settings.'];
    const autoSelected = data.modelAssignment?.requested === 'auto' || forecastModel === 'auto';
    const isFallback = Boolean(data.modelAssignment?.fallback);
    const explanation = autoSelected
        ? isFallback ? `${forecastModelLabel(model)} was used because no eligible model could be selected by the existing comparison rules.` : `${forecastModelLabel(model)} was selected automatically based on the eligible models' lowest RMSE.`
        : `${forecastModelLabel(model)} was selected manually in forecast settings.`;
    const lastForecast = chart.status === 'available' ? chart.forecast?.at(-1) : null;
    const completeness = data.dataCompleteness;
    const partialMonths = completeness?.partialMonths || [];
    const adjustedMonths = chart.coverage?.adjustedMonths || [];
    const adjustedKinds = [...new Set(adjustedMonths.flatMap(month => adjustmentInfo(completeness, month).kinds))];
    const adjustedReason = adjustedMonths.map(month => adjustmentInfo(completeness, month).reason).find(Boolean) || '';

    useEffect(() => {
        const onKeyDown = event => { if (event.key === 'Escape') onClose(); };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    return <div className="prescriptive-lightbox-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
        <section className="prescriptive-lightbox predictive-verification-lightbox forecast-explanation" role="dialog" aria-modal="true" aria-label="Forecast Explanation">
            <div className="prescriptive-lightbox-head predictive-accuracy-header">
                <div><h2>Forecast Explanation</h2><ForecastAccuracyHeader selectionLabel={selectionLabel} model={model} horizon={horizon} /></div>
                <button type="button" aria-label="Close modal" onClick={onClose}>×</button>
            </div>
            {comparisonLabel && <p className="predictive-inline-warning" role="status">This explanation describes the combined selection ({selectionLabel}) across {comparisonLabel}.</p>}
            <div className="forecast-explanation-grid">
                <section className="rd-card predictive-fit-card forecast-explanation-section">
                    <div className="rd-card-head"><div><h3>Selected Forecasting Model</h3></div></div>
                    <strong className="forecast-explanation-model">{comparisonModelLabel(model)}</strong>
                    <p>{description}</p><p><strong>Why selected:</strong> {explanation}</p><small>{strength}</small>
                </section>
                <ModelComparison data={data} target={target} comparisonOptions={comparisonOptions} compact forecastModel={forecastModel} />
                <section className={`rd-card predictive-fit-card forecast-explanation-section forecast-explanation-reliability ${verdict.tone}`}>
                    <div className="rd-card-head"><div><h3>Forecast Reliability</h3></div></div>
                    <div className="forecast-explanation-reliability-values"><div><span>Historical Forecast Error (MAPE)</span><strong>{validation?.mape == null ? 'Not available' : formatErrorPercent(validation.mape)}</strong></div><span className={`predictive-evidence-badge ${verdict.evidence}`}>{verdict.evidenceLabel}</span></div>
                    <p>{validation?.mape == null ? (chart.status === 'available' ? 'There is not enough historical data to calculate a past forecast error yet.' : 'A reliability estimate is not available for this forecast.') : `In past test months, forecasts differed from actual sales by about ${formatErrorPercent(validation.mape)} on average. ${verdict.sentence}`}</p>
                </section>
                <section className="rd-card predictive-fit-card forecast-explanation-section forecast-explanation-range">
                    <div className="rd-card-head"><div><h3>Expected Demand Range</h3><p>Projected sales with lower and upper estimates.</p></div></div>
                    {lastForecast ? <div className="rd-table-wrap"><table className="rd-table predictive-table"><thead><tr><th>Month</th><th>Projected sales</th><th>Lower estimate</th><th>Upper estimate</th></tr></thead><tbody>{chart.forecast.map(row => <tr key={row.month}><td>{monthLabel(row.month)}</td><td>{formatValue(row.value, target)}</td><td>{formatValue(row.lower, target)}</td><td>{formatValue(row.upper, target)}</td></tr>)}</tbody></table></div> : <EmptyState message={chart.reason || 'A forecast range is unavailable for this scope.'} />}
                </section>
            </div>
            <details className="forecast-explanation-technical" onToggle={event => setTechnicalOpen(event.currentTarget.open)}>
                <summary>View Technical Details</summary>
                {technicalOpen && <div className="forecast-explanation-technical-body">
                    <ModelComparison data={data} target={target} comparisonOptions={comparisonOptions} forecastModel={forecastModel} />
                    <section className="rd-card predictive-fit-card">
                        <div className="rd-card-head"><div><h3>Historical Accuracy Test Details</h3><p>{validation ? `${validation.months} historical test months` : `${chart.coverage.calendarMonths} months of history available`}</p></div></div>
                        {validation ? <>
                            <dl className="predictive-validation-metrics">
                                <MetricRow label="Evaluation method">{validation.independent ? 'Independent chronological final holdout' : 'Exploratory evaluation'}</MetricRow>
                                <MetricRow label="Training months">{validation.trainingMonths ?? 'Not available'}</MetricRow>
                                <MetricRow label="Historical test period">{monthLabel(validation.start)} to {monthLabel(validation.end)}</MetricRow>
                                <MetricRow label="MAPE exclusions">{validation.mapeExcludedMonths || 0} months with zero actual sales excluded</MetricRow>
                                <MetricRow label="Mean absolute error (MAE)">{formatValue(validation.mae, target)}</MetricRow>
                                <MetricRow label="Root mean squared error (RMSE)">{formatValue(validation.rmse, target)}</MetricRow>
                                <MetricRow label="Baseline MAE / RMSE">{formatValue(validation.baselineMae, target)} / {formatValue(validation.baselineRmse, target)}</MetricRow>
                                <MetricRow label="Compared with baseline">{validation.improvementVsBaseline == null ? 'Not available' : validation.beatsBaseline ? `${formatPercent(validation.improvementVsBaseline)} lower error` : `${formatPercent(Math.abs(validation.improvementVsBaseline)).replace('+', '')} higher error`}</MetricRow>
                                <MetricRow label="Available history">{chart.coverage.calendarMonths} calendar months, {chart.coverage.observedMonths} usable observations, {chart.coverage.activeMonths} active months</MetricRow>
                            </dl>
                            {(partialMonths.length > 0 || adjustedMonths.length > 0) && <div className="predictive-data-used-note" role="note">
                                <strong>Data handling for this test</strong>
                                {partialMonths.length > 0 && <p>{monthList(partialMonths)} {partialMonths.length === 1 ? 'is' : 'are'} excluded because the data runs only through {completeness.dataThrough}.</p>}
                                {adjustedMonths.length > 0 && <p>{monthList(adjustedMonths)} {adjustedMonths.length === 1 ? 'is' : 'are'} left out of model training because of {describeAdjustment(adjustedKinds, adjustedReason)}.</p>}
                            </div>}
                            <HoldoutChart points={validation.points} target={target} />
                            <div className="rd-table-wrap predictive-inspection-table-wrap"><table className="rd-table predictive-table predictive-inspection-table"><thead><tr><th>Test month</th><th>Actual</th><th>Predicted</th><th>Difference</th><th>% error</th></tr></thead><tbody>{validation.points.map(point => {
                                const percentError = point.actual ? Math.abs(point.predicted - point.actual) / Math.abs(point.actual) * 100 : null;
                                return <tr key={point.month}><td>{monthLabel(point.month)}</td><td>{formatValue(point.actual, target)}</td><td>{formatValue(point.predicted, target)}</td><td>{formatChange(point.actual, point.predicted, target)}</td><td>{percentError == null ? 'N/A' : formatErrorPercent(percentError)}</td></tr>;
                            })}</tbody></table></div>
                            <p className="predictive-method-note">The final holdout evaluates the forecast separately from automatic model selection. MAPE excludes months with zero actual sales. Reliability status follows existing validation safeguards.</p>
                        </> : <p>{chart.reason || 'A historical accuracy test is not available.'}</p>}
                    </section>
                    {lastForecast && <section className="rd-card predictive-fit-card"><div className="rd-card-head"><div><h3>Range Method</h3></div></div><p className="predictive-method-note">{chart.forecast[0]?.rangeMethod === 'backtest_rmse' ? 'Forecast plus or minus independent holdout RMSE scaled by the square root of forecast distance; lower bound limited to zero.' : 'Illustrative range from historical variability with the existing minimum buffer; lower bound limited to zero. This is not a statistical confidence interval.'}</p></section>}
                </div>}
            </details>
            <div className="prescriptive-lightbox-actions"><button type="button" onClick={onClose}>Close</button></div>
        </section>
    </div>;
}
