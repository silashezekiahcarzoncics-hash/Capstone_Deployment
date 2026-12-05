import { geographicScopeLabel } from "../utils/geographicScope";
import { useEffect, useMemo, useRef, useState } from 'react';
import { FaChevronDown, FaChevronUp, FaDownload } from 'react-icons/fa';
import CategoryMultiSelect from '../components/CategoryMultiSelect';
import { recommendationSelectionLabel } from '../utils/checklistSelection';
import { buildRecommendationView, shortlistCountLabel } from '../utils/prescriptiveView';
import { number, metricValue, monthlyValue, monthlyDescription, metricName, plainInsufficientReasons, recommendationText, nextStepText, evidenceSentence, growthDescription, STRATEGIES, INSUFFICIENT_STATUS, strategyMeta, forecastReliability } from '../utils/prescriptivePresentation';
export { number, metricValue, monthlyDescription, recommendationText, nextStepText, evidenceSentence, growthDescription } from '../utils/prescriptivePresentation';
import { fetchPrescriptive, getCachedPrescriptive } from '../data/analyticsApi';
import { DEFAULT_FORECAST_SETTINGS, revenueAssessmentSettings } from '../data/forecastSettings';
import { DEFAULT_SCOPE, monthLabel } from '../hooks/useAnalytics';
import { FORECAST_ACCURACY_GUIDE, forecastAccuracyLabel, forecastAccuracyTone } from '../utils/forecastAccuracy';
import '../styles/analytics-redesign.css';
import '../styles/prescriptive.css';

import { DEFAULT_REVIEW_SETTINGS, REVIEW_METRICS, sortByReviewMetric, forecastChangeValue, consistencyValue, reliabilityLabel, salesPatternCsv } from '../utils/prescriptiveRanking';
export { REVIEW_METRICS, sortByReviewMetric };
const PAGE_SIZE = 30;
const EMPTY_SELECTION = Object.freeze({ categories: [], provinceKeys: [], pairKey: '' });


const metricChange = (current, forecast, target) => current == null || forecast == null ? 'Unavailable' : metricValue(Number(forecast) - Number(current), target);
const percent = value => value == null || !Number.isFinite(Number(value)) ? 'N/A' : `${value > 0 ? '+' : ''}${number(value)}%`;
const signedMetricValue = (value, target) => value == null || !Number.isFinite(Number(value))
    ? 'N/A'
    : `${Number(value) > 0 ? '+' : ''}${metricValue(Number(value), target)}`;
export const reviewMetricLabel = key => REVIEW_METRICS.find(metric => metric.value === key)?.label || REVIEW_METRICS[0].label;
export const reviewMetricDisplay = (row, key, target, settings = DEFAULT_REVIEW_SETTINGS) => {
    if (key === 'forecastChange') return row.forecastAvailable ? `${settings.monthlyFormat==='percent'?percent(row.forecastGrowth):signedMetricValue(forecastChangeValue(row), target)} · ${reliabilityLabel(row)}` : 'Unavailable';
    if (key === 'yearOverYear') return row.yoyGrowth == null && row.yoyChange == null ? 'Unavailable' : `${settings.yearlyFormat==='percent'?percent(row.yoyGrowth):signedMetricValue(row.yoyChange,target)} (${row.yoyMonthsCompared ?? 'N/A'} months)`;
    if (key === 'recentSales') return metricValue(row.demand,target);
    if (key === 'forecastSales') return row.forecastAvailable ? `${metricValue(row.forecastDemand,target)} · ${reliabilityLabel(row)}` : 'Unavailable';
    if (key === 'consistency') return `${row.activeMonths ?? 'N/A'} / ${row.calendarMonths ?? 'N/A'} (${number(consistencyValue(row))}%)`;
    if (key === 'localShare') return row.categoryShare == null ? 'Unavailable' : `${number(row.categoryShare)}% local revenue`;
    if (key === 'reliability') return `${reliabilityLabel(row)}${row.forecastAvailable && row.forecastMape!=null?` · ${number(row.forecastMape)}% error`:''}`;
    return row.opportunityScore == null ? 'Unavailable' : `${number(row.opportunityScore)} / 100`;
};
export { strategyMeta };

export default function PrescriptiveAnalytics({ scope = DEFAULT_SCOPE, active = true, forecastSettings = DEFAULT_FORECAST_SETTINGS, selectedSelection = EMPTY_SELECTION, onSelectionChange = () => {}, reviewMetric = 'salesScore', onReviewMetricChange = () => {}, reviewSettings = DEFAULT_REVIEW_SETTINGS, onReviewSettingsChange = () => {}, onViewPredictive = () => {}, returnRequest = null }) {
    const { horizon, target, model, missingMonthMode } = revenueAssessmentSettings(forecastSettings);
    const [showSummaryLightbox, setShowSummaryLightbox] = useState(false);
    const [showScoreModal, setShowScoreModal] = useState(false);
    const [showExtraMetrics, setShowExtraMetrics] = useState(false);
    const [showEligibilityChecks, setShowEligibilityChecks] = useState(false);
    const [showEvidenceDetails, setShowEvidenceDetails] = useState(false);
    const {monthlyFormat: monthlyChangeFormat, yearlyFormat: yearlyChangeFormat} = reviewSettings;
    const setMonthlyChangeFormat = update => onReviewSettingsChange(old=>({...old, monthlyFormat:update(old.monthlyFormat)}));
    const setYearlyChangeFormat = update => onReviewSettingsChange(old=>({...old, yearlyFormat:update(old.yearlyFormat)}));
    const [page, setPage] = useState(1);
    const [showAll, setShowAll] = useState(false);
    const [revision, setRevision] = useState(0);
    const forceRefresh = useRef(false);
    const scoreModalTriggerRef = useRef(null);
    const scoreModalCloseRef = useRef(null);
    const scopeKey = JSON.stringify(scope);
    const requestKey = JSON.stringify({ scopeKey, horizon, target, model, missingMonthMode, revision });
    const [state, setState] = useState(() => {
        const data = getCachedPrescriptive({ scope, horizon, target, model, missingMonthMode });
        return { key: data ? requestKey : '', loading: !data, data };
    });

    useEffect(() => {
        if (!active) return undefined;
        const controller = new AbortController();
        const options = { scope, horizon, target, model, missingMonthMode };
        const cached = forceRefresh.current ? null : getCachedPrescriptive(options);
        if (cached) {
            setState({ key: requestKey, loading: false, data: cached });
            return () => controller.abort();
        }
        setState(previous => previous.key === requestKey
            ? { ...previous, loading: true, error: '' }
            : { key: requestKey, loading: true, error: '' });

        async function load() {
            try {
                const refresh = forceRefresh.current;
                forceRefresh.current = false;
                const result = await fetchPrescriptive({ ...options, refresh }, controller.signal);
                setState({ key: requestKey, loading: false, data: result });
            } catch (error) {
                if (error.name !== 'AbortError') setState({ key: requestKey, loading: false, error: error.message });
            }
        }
        load();
        return () => controller.abort();
    }, [scopeKey, requestKey, active, revision, horizon, target, model, missingMonthMode]);

    useEffect(() => {
        setPage(1);
        setShowAll(false);
    }, [scopeKey]);

    useEffect(() => {
        setPage(1);
    }, [reviewMetric, reviewSettings]);

    useEffect(() => {
        if (!returnRequest) return;
        onSelectionChange({ ...selectedSelection, pairKey: returnRequest.pairKey });
        setPage(1);
        setShowAll(false);
        requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('prescriptive-selected-strategy')?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
    }, [returnRequest?.requestId]);

    useEffect(() => {
        if (!showSummaryLightbox && !showScoreModal) return undefined;
        function closeOnEscape(event) {
            if (event.key === 'Escape') {
                setShowSummaryLightbox(false);
                setShowScoreModal(false);
            }
        }
        window.addEventListener('keydown', closeOnEscape);
        return () => window.removeEventListener('keydown', closeOnEscape);
    }, [showSummaryLightbox, showScoreModal]);

    useEffect(() => {
        if (showScoreModal) scoreModalCloseRef.current?.focus();
        else scoreModalTriggerRef.current?.focus();
    }, [showScoreModal]);

    const openScoreGuide = event => {
        scoreModalTriggerRef.current = event.currentTarget;
        setShowScoreModal(true);
    };

    const current = state.key === requestKey ? state : (() => {
        const data = getCachedPrescriptive({ scope, horizon, target, model, missingMonthMode });
        return data ? { data, loading: false } : { loading: true };
    })();
    const data = current.data;
    const { filters, rows: categoryRows, eligibleRows, selected, selectedRank, shortlist: notable } = useMemo(
        () => buildRecommendationView(data, selectedSelection, reviewMetric, reviewSettings), [data, selectedSelection, reviewMetric, reviewSettings]);
    const { categories, provinceKeys } = filters;
    const category = categories.length === 1 ? categories[0] : 'All Categories';
    const filterLabel = recommendationSelectionLabel(categories, provinceKeys);
    const isOverview = categories.length !== 1;
    const pageCount = Math.max(1, Math.ceil(categoryRows.length / PAGE_SIZE));
    const effectivePage = Math.min(page, pageCount);
    const start = (effectivePage - 1) * PAGE_SIZE;
    const pageRows = isOverview && !showAll ? categoryRows.slice(0, 5) : categoryRows.slice(start, start + PAGE_SIZE);
    const summary = Object.fromEntries(STRATEGIES.slice(0, 4).map(item => [item.key, eligibleRows.filter(row => row.strategy === item.key).length]));
    function refresh() {
        forceRefresh.current = true;
        setRevision(value => value + 1);
    }

    function changeReviewMetric(value) {
        onReviewMetricChange(value);
        setPage(1);
    }

    function changeFilters(next) {
        onSelectionChange({ ...filters, ...next, pairKey: '' });
        setPage(1);
        setShowAll(false);
    }

    function selectPair(row) {
        onSelectionChange({ ...selectedSelection, pairKey: row.key });
    }

    function showAllRecommendations() {
        setShowAll(true);
        setPage(1);
        requestAnimationFrame(() => document.getElementById('prescriptive-recommendations')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }

    function collapseRecommendations() {
        setShowAll(false);
        setPage(1);
        requestAnimationFrame(() => document.getElementById('prescriptive-notable-opportunities')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }

    function handleExportCsv() {
        if (!categoryRows.length) return;
        const csvContent = salesPatternCsv(categoryRows, target, nextStepText, row => [recommendationText(row), evidenceSentence(row,target,horizon)].join(' '));
        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const timestamp = new Date().toISOString().slice(0, 10);
        link.setAttribute("href", url);
        link.setAttribute("download", `saipher_cg_sales_action_review_${filterLabel.replace(/[^a-zA-Z0-9]/g, '_')}_${timestamp}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    if (current.loading && !data) return <div className="rd-page prescriptive-page"><PageHeader scope={scope} /><div className="rd-card prescriptive-loading" role="status">Loading sales details…</div></div>;
    if (current.error && !data) return <div className="rd-page prescriptive-page"><PageHeader scope={scope} /><div className="rd-card prescriptive-error" role="alert"><strong>The sales review is unavailable.</strong><p>{current.error}</p><button type="button" className="prescriptive-button" onClick={refresh}>Retry</button></div></div>;
    if (!data) return null;
    if (data.status === 'returns_scope_not_supported') return <div className="rd-page prescriptive-page">
        <PageHeader scope={scope} data={data} />
        <div className="rd-card prescriptive-error" role="status"><strong>Sales-growth recommendations unavailable</strong><p>{data.message}</p></div>
    </div>;

    return <div className="rd-page prescriptive-page">
        <PageHeader scope={scope} data={data} />

        <div className="rd-card prescriptive-toolbar" id="pra-summary">
            <div className="prescriptive-toolbar-category">
                <CategoryMultiSelect categories={[...new Map((data.pairs || []).map(row => [JSON.stringify([row.region, row.province]), {
                    value: JSON.stringify([row.region, row.province]), label: `${row.province} · ${row.region}`
                }])).values()].sort((a, b) => a.label.localeCompare(b.label))}
                    selected={provinceKeys} onChange={next => changeFilters({ provinceKeys: next })}
                    label="Province" allLabel="All Provinces" searchable portalMenu />
            </div>
            <div className="prescriptive-toolbar-category">
                <CategoryMultiSelect categories={data.categories || []} selected={categories}
                    onChange={next => changeFilters({ categories: next })} label="Product Category" searchable portalMenu />
            </div>
            <div className="prescriptive-toolbar-divider" />

            <div className="prescriptive-toolbar-summary">
                <div className="prescriptive-toolbar-summary-head">
                    <span className="prescriptive-toolbar-summary-title">Sales Action Summary</span>
                    <button
                        type="button"
                        className="prescriptive-summary-help"
                        aria-label="Open notes about sales actions"
                        title="Open notes"
                        onClick={() => setShowSummaryLightbox(true)}
                    >
                        ?
                    </button>
                </div>
                <div className="prescriptive-summary-strip" aria-label="Sales action summary">
                    {STRATEGIES.slice(0, 4).map(item => (
                        <article className={`prescriptive-summary-card ${item.tone}`} key={item.key} title={`${summary[item.key]} province and product groups: ${item.description}`}>
                            <div>
                                <span className="prescriptive-status-dot" />
                                <strong>{item.title}</strong>
                            </div>
                            <b>{summary[item.key]}</b>
                        </article>
                    ))}
                </div>
            </div>
        </div>

        {showSummaryLightbox && <div className="prescriptive-lightbox-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowSummaryLightbox(false); }}>
            <section className="prescriptive-lightbox" role="dialog" aria-modal="true" aria-label="Sales action guide">
                <div className="prescriptive-lightbox-head"><div><span>SALES ACTION GUIDE</span><h2>What These Results Mean</h2></div><button type="button" aria-label="Close guide" onClick={() => setShowSummaryLightbox(false)}>×</button></div>
                <p>Each label suggests an action based on sales strength, changes in sales and signs that need closer attention. Counts show how many province and product groups meet the requirements for each action. {categoryRows.filter(row => !row.eligible).length > 0 ? `${categoryRows.filter(row => !row.eligible).length} groups do not yet meet the requirements for recommending an action.` : ''} This review uses recorded {metricName(target)} and, when suitable, estimates for the next {horizon} months.</p>
                <div className="prescriptive-lightbox-guide">{[...STRATEGIES, INSUFFICIENT_STATUS].map(item => <article className={`prescriptive-lightbox-guide-item ${item.tone}`} key={item.key}><strong>{item.title}</strong><p>{item.description}</p></article>)}</div>
            </section>
        </div>}

        <div className="prescriptive-top-row" id="pra-priorities">
            {selected ? <section id="prescriptive-selected-strategy" className={`prescriptive-featured ${selected.eligible ? '' : 'insufficient'}`} aria-label={selected.eligible ? 'Sales action review' : 'More records needed'}>
                <div className="prescriptive-featured-kicker">
                            <span>{selected.eligible ? 'SALES ACTION REVIEW' : 'MORE RECORDS NEEDED'}</span>
                    <span>{filterLabel}</span>
                    {selectedRank && <span className="prescriptive-rank" title="Ranked by Sales Score against the full Global Analysis Scope, not the current local filter or sort order.">Global priority rank #{selectedRank}</span>}
                </div>
                <div className="prescriptive-featured-main">
                    <div className="prescriptive-featured-place">
                        <span>{selected.category}</span>
                        <h2>{selected.province}</h2>
                        <small>{selected.region}</small>
                        <StrategyBadge strategy={selected.strategy} />
                    </div>
                    <div className={`prescriptive-featured-metrics ${showExtraMetrics ? 'expanded' : ''}`}>
                        <Metric
                            label={target === 'revenue' ? 'Average Monthly Sales' : target === 'orders' ? 'Average Monthly Orders' : 'Average Units Sold per Month'}
                            value={metricValue(selected.demand, target)}
                            meaning={`Average ${metricName(target)} per month in ${selected.province} over the most recent 12 months reviewed.`}
                        />
                        <Metric
                            label={target === 'revenue' ? 'Estimated Monthly Sales' : target === 'orders' ? 'Estimated Monthly Orders' : 'Estimated Units Sold per Month'}
                            value={selected.forecastAvailable ? metricValue(selected.forecastDemand, target) : 'Unavailable'}
                            meaning={`Estimated average ${metricName(target)} per month for ${selected.category} in ${selected.province} over the next ${data.horizon} months.`}
                        />
                        <Metric
                            label="Estimated Monthly Change"
                            value={selected.forecastAvailable ? metricChange(selected.demand, selected.forecastDemand, target) : 'Unavailable'}
                            tone={selected.forecastAvailable && selected.forecastDemand != null && selected.demand != null ? growthTone(selected.forecastDemand - selected.demand) : ''}
                            meaning={`Difference between recent average monthly ${metricName(target)} and the estimated average for the next ${data.horizon} months.`}
                        />
                        {showExtraMetrics && (
                            <>
                                <Metric
                                    label="Orders in Records"
                                    value={number(selected.orders)}
                                    meaning={`Number of distinct orders recorded for ${selected.category} in ${selected.province}.`}
                                />
                                <Metric
                                    label="Change Compared with Last Year"
                                    value={percent(selected.yoyGrowth)}
                                    tone={growthTone(selected.yoyGrowth)}
                                    meaning="Compares matching complete calendar months with the previous year."
                                />
                                <Metric
                                    label="Expected Change"
                                    value={selected.forecastAvailable ? percent(selected.forecastGrowth) : 'Unavailable'}
                                    tone={growthTone(selected.forecastGrowth)}
                                    meaning={`Compares the estimate for the next ${data.horizon} months with the recent average.`}
                                />
                                <div className="prescriptive-metric-wide">
                                    <Metric
                                        label="Past Estimate Check"
                                        value={forecastReliability(selected)}
                                        meaning="Shows the average percentage error in past months with nonzero sales. The comparison with the basic reference uses the average difference in revenue. Future sales may differ."
                                    />
                                </div>
                            </>
                        )}
                        <button
                            type="button"
                            className="prescriptive-metrics-toggle-btn"
                            onClick={() => setShowExtraMetrics(value => !value)}
                            aria-expanded={showExtraMetrics}
                        >
                            <span>{showExtraMetrics ? 'Hide extra details' : 'Show extra details'}</span>
                            {showExtraMetrics ? <FaChevronUp aria-hidden="true" /> : <FaChevronDown aria-hidden="true" />}
                        </button>
                    </div>
                </div>
                <div className="prescriptive-recommendation">
                    <div>
                        <span>SALES EVIDENCE · WHAT THE RECORDS SHOW</span>
                        <strong>{recommendationText(selected)}</strong>
                        <p>{evidenceSentence(selected, target, horizon)}</p>
                        <p className="prescriptive-next-step">{nextStepText(selected)}</p>
                        <button type="button" className="prescriptive-link-button" onClick={() => onViewPredictive({ category: selected.category, provinceKey: JSON.stringify([selected.region, selected.province]), pairKey: selected.key, region: selected.region, province: selected.province })}>View {selected.province} Revenue Estimates and Trends →</button>
                    </div>
                </div>
            </section> : <section className="rd-card prescriptive-empty" id="prescriptive-selected-strategy"><h2>No sales records match this selection</h2><p>Choose another province or product, or add more sales records.</p></section>}

            <section className="rd-card prescriptive-notable-card" id="prescriptive-notable-opportunities">
                <div className="rd-card-head between">
                    <div>
                        <h2>Sales Priorities</h2>
                    </div>
                    <div className="prescriptive-review-controls">
                        <ReviewMetricFilter id="areas-review-metric" value={reviewMetric} onChange={changeReviewMetric} settings={reviewSettings} onSettingsChange={onReviewSettingsChange} />
                        <span className="rd-tag">{shortlistCountLabel(notable, eligibleRows.length)}</span>
                    </div>
                </div>
                <p className="prescriptive-notable-description">{reviewMetricDescription(reviewMetric, target)}</p>
                {notable.length ? <div className="prescriptive-notable-list">{notable.map((row, index) => <button type="button" key={row.key} className={`prescriptive-notable ${selected?.key === row.key ? 'selected' : ''}`} onClick={() => selectPair(row)}>
                    <span className="prescriptive-notable-rank" title="Position in the selected ranking">{index + 1}</span>
                    <span className="prescriptive-notable-copy">
                        <strong>{row.province} <i>×</i> {row.category}</strong>
                        <small>{row.region} · Recent average: {monthlyDescription(row.demand, target)}</small>
                        <small title={reviewMetricDescription(reviewMetric, target, row)}>{reviewMetricLabel(reviewMetric)}: {reviewMetricDisplay(row, reviewMetric, target, reviewSettings)}</small>
                    </span>
                    <StrategyBadge strategy={row.strategy} />
                    <span className="prescriptive-arrow" aria-hidden="true">→</span>
                </button>)}</div> : <Empty message="No sales records match the current province and product selections." />}
                <button type="button" className="prescriptive-button secondary prescriptive-notable-view-all" onClick={showAllRecommendations}>View Full Overview <span aria-hidden="true">↓</span></button>
            </section>
        </div>

        {selected && <section className="prescriptive-evidence-section" id="why-this-province">
            <div className="rd-card prescriptive-evidence-card">
                <div className="rd-card-head between">
                    <div>
                        <span className="prescriptive-section-kicker">SCORING EVIDENCE</span>
                        <h2>Sales evidence for {selected.province} <span>({selected.category})</span> <button type="button" className="prescriptive-evidence-help-btn" onClick={openScoreGuide} aria-label="Help with sales evidence and scoring" aria-haspopup="dialog" aria-controls="prescriptive-score-guide">?</button></h2>
                        <p>These four comparisons explain how this area’s sales result compares with other areas.</p>
                    </div>
                    <span className={`prescriptive-eligibility ${selected.eligible ? 'eligible' : 'insufficient'}`}>{selected.eligible ? '✓ Minimum record requirements met' : '! More records needed'}</span>
                </div>
                {!selected.eligible && <div className="prescriptive-insufficient-message">The available sales information does not meet the requirements for recommending an action. {plainInsufficientReasons(selected.insufficientReasons)} Review the records before making a decision.</div>}
                <div className="prescriptive-evidence-layout">
                    <div className="prescriptive-factor-list">
                        <Factor label="Sales Compared with Other Areas" score={selected.factors.demandStrength} description={`Average monthly ${metricName(target)}: ${monthlyValue(selected.demand, target)}.`} tone="blue" />
                        <Factor label="Change in Sales" score={selected.factors.growthMomentum} description={growthDescription(selected)} tone="green" />
                        <Factor label="Months with Sales" score={selected.factors.demandConsistency} description={`Sales were recorded in ${selected.activeMonths} of ${selected.calendarMonths} months reviewed.`} tone="purple" />
                        <Factor
                            label="Share of Local Sales"
                            score={selected.factors.categoryAffinity}
                            description={selected.categoryShare == null || selected.overallCategoryShare == null ? 'Sales share comparison is unavailable.' : `${number(selected.categoryShare)}% of revenue here, compared with ${number(selected.overallCategoryShare)}% across the areas in this report.`}
                            tone="amber"
                        />
                    </div>
                    <div className="prescriptive-score-card">
                        <span>Sales Comparison Score</span>
                        <strong>{selected.opportunityScore == null ? '—' : number(selected.opportunityScore)}</strong>
                        <small>out of 100</small>
                        <StrategyBadge strategy={selected.strategy} />
                    </div>
                </div>
                <div className="prescriptive-evidence-collapsible">
                    <div className={`prescriptive-eligibility-details ${showEligibilityChecks ? 'expanded' : ''}`}>
                        <button
                            type="button"
                            className="prescriptive-evidence-details-toggle"
                            onClick={() => setShowEligibilityChecks(value => !value)}
                            aria-expanded={showEligibilityChecks}
                        >
                            <span>Record Eligibility Checks</span>
                            {showEligibilityChecks ? <FaChevronUp aria-hidden="true" /> : <FaChevronDown aria-hidden="true" />}
                        </button>
                        {showEligibilityChecks && <div className="prescriptive-eligibility-grid">
                            <EligibilityCheck pass={selected.orders >= data.minimumOrders} label={`At least ${data.minimumOrders} orders recorded (${number(selected.orders)} found)`} />
                            <EligibilityCheck pass={selected.activeMonths >= data.minimumActiveMonths} label={`Sales recorded in at least ${data.minimumActiveMonths} different months (${selected.activeMonths} found)`} />
                            <EligibilityCheck pass={selected.calendarMonths > 0} label={selected.calendarMonths ? `${selected.calendarMonths} months of records reviewed` : 'No dated sales records found'} />
                            <EligibilityCheck pass={selected.growthEvidenceAvailable} label={selected.growthEvidenceAvailable ? 'Comparable historical or usable validated forecast growth evidence is available' : 'No comparable historical or usable validated forecast growth evidence'} />
                            <EligibilityCheck pass={selected.forecastAvailable} label={selected.forecastAvailable ? `${data.horizon}-month sales estimate is available (${forecastReliability(selected)})` : `No sales estimate: ${plainForecastReason(selected.forecastReason)}`} neutral={!selected.forecastAvailable} />
                        </div>}
                    </div>
                    <button
                        type="button"
                        className="prescriptive-evidence-details-toggle"
                        onClick={() => setShowEvidenceDetails(value => !value)}
                        aria-expanded={showEvidenceDetails}
                    >
                        <span>Sales Evidence Breakdown</span>
                        {showEvidenceDetails ? <FaChevronUp aria-hidden="true" /> : <FaChevronDown aria-hidden="true" />}
                    </button>
                    {showEvidenceDetails && (
                        <div className="prescriptive-evidence-details-content">
                            <div className="prescriptive-evidence-details">
                                <Metric label={`Share of revenue in ${selected.province}`} value={selected.categoryShare == null ? 'Not available' : `${number(selected.categoryShare)}%`} />
                                <Metric label="Share of revenue across report" value={selected.overallCategoryShare == null ? 'Not available' : `${number(selected.overallCategoryShare)}%`} />
                                <Metric label="Recent comparable sales change" value={percent(selected.decisionEvidence?.recentComparableGrowth)} />
                                <Metric label="Expected change vs same months last year" value={percent(selected.decisionEvidence?.seasonAdjustedGrowth)} />
                                <Metric label="Expected change" value={selected.forecastAvailable ? selected.forecastTrend : 'No estimate available'} />
                                <Metric label="Past estimate check" value={forecastReliability(selected)} />
                                <Metric label="Months with sales records" value={`${selected.activeMonths} of ${selected.calendarMonths} months`} />
                            </div>
                            <p className="prescriptive-backtest-note">The past estimate check compares earlier estimates with actual sales. It shows how close those estimates were; future sales may differ.</p>
                        </div>
                    )}
                </div>
            </div>
        </section>}

        <section className="rd-card prescriptive-recommendations-card" id="prescriptive-recommendations">
            <div className="rd-card-head between">
                <div>
                    <h2>Full Overview</h2>
                    <p>{isOverview ? 'Suggested sales actions for each matching province and product category.' : `Suggested sales actions across provinces for ${category}.`}</p>
                </div>
                <div className="prescriptive-recommendations-header-actions">
                    <ReviewMetricFilter id="province-results-metric" value={reviewMetric} onChange={changeReviewMetric} settings={reviewSettings} onSettingsChange={onReviewSettingsChange} />
                    <button type="button" className="prescriptive-table-download-btn" onClick={handleExportCsv} disabled={!categoryRows.length} title="Download sales action review as a CSV">
                        <FaDownload aria-hidden="true" /> Download Sales Action Review (CSV)
                    </button>
                    <span className="rd-tag">{categoryRows.length} {isOverview ? 'province and product groups' : 'provinces'}</span>
                    {isOverview && showAll && <button type="button" className="prescriptive-button secondary" onClick={collapseRecommendations}>Show fewer rows <span aria-hidden="true">↑</span></button>}
                </div>
            </div>
            {categoryRows.length ? <>
                <div className="rd-table-wrap prescriptive-table-scroll prescriptive-compact-table-wrap"><table className="rd-table prescriptive-table prescriptive-compact-table"><colgroup>
                    <col className="ps-col-province" />{isOverview && <col className="ps-col-category" />}<col className="ps-col-region" />
                    <col className="ps-col-monthly" /><col className="ps-col-monthly" /><col className="ps-col-change" /><col className="ps-col-change" />
                    <col className="ps-col-months" /><col className="ps-col-share" /><col className="ps-col-error" /><col className="ps-col-score" /><col className="ps-col-pattern" /><col className="ps-col-details" />
                </colgroup><thead><tr>
                    <th>Province</th>{isOverview && <th>Category</th>}<th>Region</th>
                    <th title={target === 'revenue' ? 'Recent monthly sales' : target === 'orders' ? 'Recent monthly orders' : 'Recent units sold per month'}>Recent {target === 'revenue' ? 'sales' : target === 'orders' ? 'orders' : 'units'}<br />per month</th>
                    <th title={target === 'revenue' ? 'Estimated monthly sales' : target === 'orders' ? 'Estimated monthly orders' : 'Estimated units sold per month'}>Forecast {target === 'revenue' ? 'sales' : target === 'orders' ? 'orders' : 'units'}<br />per month</th>
                    <th className="ps-change-header" title="Difference between recent average and forecast. Use the button to switch between amount and percentage.">
                        <div className="prescriptive-monthly-change-heading">
                            <span>Monthly<br />change</span>
                            <div className="prescriptive-monthly-change-tools">
                                <button
                                    type="button"
                                    className="prescriptive-monthly-change-toggle"
                                    aria-label={monthlyChangeFormat === 'amount' ? 'Show monthly change as a percentage' : 'Show monthly change as an amount'}
                                    title={monthlyChangeFormat === 'amount' ? 'Switch to percentage' : 'Switch to amount'}
                                    aria-pressed={monthlyChangeFormat === 'percent'}
                                    onClick={() => setMonthlyChangeFormat(value => value === 'amount' ? 'percent' : 'amount')}
                                >{monthlyChangeFormat === 'amount' ? '%' : 'Amt'}</button>
                            </div>
                        </div>
                    </th>
                    <th className="ps-change-header" title="Change across matching complete calendar months versus last year"><div className="prescriptive-monthly-change-heading"><span>Change vs<br />last year</span><div className="prescriptive-monthly-change-tools"><button type="button" className="prescriptive-monthly-change-toggle" aria-label={yearlyChangeFormat === 'amount' ? 'Show annual change as a percentage' : 'Show annual change as an amount'} aria-pressed={yearlyChangeFormat === 'percent'} onClick={()=>setYearlyChangeFormat(value=>value==='amount'?'percent':'amount')}>{yearlyChangeFormat==='amount'?'%':'Amt'}</button></div></div></th>
                    <th title="How many of the months reviewed had recorded sales. This does not prove the records are complete.">Months with<br />sales</th>
                    <th title="How much of recorded revenue came from this category in the province, compared with its share across the selected areas. This always uses revenue.">Share of<br />local sales</th>
                    <th className="ps-error-header">Forecast<br />error <button type="button" className="prescriptive-table-help" aria-label="Forecast error guide" title={FORECAST_ACCURACY_GUIDE}>?</button></th>
                    <th title="Compares sales opportunities in the selected scope. A higher score indicates a stronger relative opportunity, but does not guarantee success.">Sales<br />score</th>
                    <th>Recommended<br />Action</th><th>Details</th>
                </tr></thead><tbody>
                    {pageRows.map(row => {
                        const monthlyChange = row.forecastAvailable
                            ? monthlyChangeFormat === 'percent'
                                ? percent(row.forecastGrowth)
                                : metricChange(row.demand, row.forecastDemand, target)
                            : 'Not available';
                        const monthlyChangeTone = monthlyChangeFormat === 'percent'
                            ? growthTone(row.forecastGrowth)
                            : row.forecastAvailable ? growthTone(row.forecastDemand - row.demand) : '';
                        const accuracyTone = forecastAccuracyTone(row.forecastMape);
                        return <tr key={row.key} className={selected?.key === row.key ? 'selected-row' : ''} onClick={() => selectPair(row)}>
                        <td data-label="Province"><strong>{row.province}</strong>{!row.eligible && <small>{row.orders} orders · sales in {row.activeMonths} months</small>}</td>{isOverview && <td data-label="Category">{row.category}</td>}<td data-label="Region">{row.region}</td><td data-label="Recent per month" title={row.demandBasis}>{metricValue(row.demand, target)}{row.demandBasis && <small>Observed only</small>}</td><td data-label="Forecast per month">{row.forecastAvailable ? metricValue(row.forecastDemand, target) : 'No estimate'}</td><td data-label="Monthly change" className={monthlyChangeTone}>{monthlyChange}</td><td data-label="Change vs last year" className={growthTone(yearlyChangeFormat==='percent'?row.yoyGrowth:row.yoyChange)}>{yearlyChangeFormat==='percent'?percent(row.yoyGrowth):signedMetricValue(row.yoyChange,target)}</td><td data-label="Months with sales" title="Months with recorded sales / months reviewed">{row.calendarMonths?`${row.activeMonths} / ${row.calendarMonths}`:'N/A'}</td><td data-label="Share of local sales" title="Share of recorded revenue from this category in the province, compared with its share across the selected areas.">{row.categoryShare==null?'N/A':`${number(row.categoryShare)}%`}<small>{row.overallCategoryShare==null?'N/A':`${number(row.overallCategoryShare)}% overall`}</small></td><td data-label="Forecast error" className="prescriptive-estimate-check">{row.forecastAvailable && row.forecastMape != null ? <strong className={`prescriptive-accuracy-value ${accuracyTone}`} title={forecastAccuracyLabel(row.forecastMape)}>{number(row.forecastMape)}%</strong> : row.forecastAvailable ? <span>N/A</span> : <span className="prescriptive-unavailable-reason" title={plainForecastReason(row.forecastReason)}>No forecast</span>}{row.forecastAvailable && <small>{reliabilityLabel(row)}</small>}</td><td data-label="Sales score">{row.opportunityScore == null ? '—' : number(row.opportunityScore)}</td><td data-label="Recommended Action"><StrategyBadge strategy={row.strategy} /></td><td data-label="Details"><button type="button" className="prescriptive-link-button" onClick={event => { event.stopPropagation(); selectPair(row); document.getElementById('why-this-province')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>View details</button></td>
                        </tr>;
                    })}
                </tbody></table></div>
                {(showAll || !isOverview) && <Pagination page={effectivePage} pageCount={pageCount} total={categoryRows.length} setPage={setPage} />}
            </> : <Empty message="No sales records match these province and product selections." />}
        </section>

        {showScoreModal && (
            <div className="prescriptive-lightbox-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowScoreModal(false); }}>
                <section className="prescriptive-lightbox prescriptive-score-lightbox" id="prescriptive-score-guide" role="dialog" aria-modal="true" aria-labelledby="prescriptive-score-guide-title" onKeyDown={event => { if (event.key === 'Tab') { event.preventDefault(); scoreModalCloseRef.current?.focus(); } }}>
                    <div className="prescriptive-lightbox-head">
                        <div>
                            <span>HOW THE SCORE IS MADE</span>
                            <h2 id="prescriptive-score-guide-title">What does the Sales Comparison Score mean?</h2>
                        </div>
                        <button ref={scoreModalCloseRef} type="button" aria-label="Close guide" onClick={() => setShowScoreModal(false)}>×</button>
                    </div>
                    <p>
                        The Sales Comparison Score ranges from 0 to 100. It compares recent sales, changes over time, months with sales records, and each category’s share of revenue across the areas in this report. It does not include stock, costs, or budgets. The score is relative to the selected Global Analysis Scope, not a profit or probability estimate. Even a high score on small sales does not establish a commercially viable market. Recent declines and conflicting evidence can override a high score. Scoring weights are 35% recent sales level, 30% change in sales, 20% months with sales, 15% category mix, and growth of +5% or more counts as growing. A recent decline of 10% or more is a provisional caution rule, not a proven commercial threshold.
                    </p>
                    <div className="prescriptive-lightbox-guide">
                        <article className="prescriptive-lightbox-guide-item maintain">
                            <strong>1. Sales Compared with Other Areas (35%)</strong>
                            <p>Compares the recent average for the selected measure in {selected.province} with other areas. A higher score means this area’s average is higher compared with the others in the report.</p>
                        </article>
                        <article className="prescriptive-lightbox-guide-item promote">
                            <strong>2. Change in Sales (30%)</strong>
                            <p>Compares historical growth and usable validated forecasts against matching calendar months. Exploratory forecasts and changes within historical forecast error do not count as strong growth evidence.</p>
                        </article>
                        <article className="prescriptive-lightbox-guide-item test">
                            <strong>3. Months with Sales (20%)</strong>
                            <p>Shows how many months had recorded sales: {selected.activeMonths} of {selected.calendarMonths} months reviewed. A higher score means records were present in more of those months.</p>
                        </article>
                        <article className="prescriptive-lightbox-guide-item monitor">
                            <strong>4. Share of Local Sales (15%)</strong>
                            <p>Compares how much of {selected.province}’s recorded revenue came from {selected.category} with its share across all areas. A higher score means this category makes up a larger share here than it does overall.</p>
                        </article>
                    </div>
                </section>
            </div>
        )}


        <button type="button" className="prescriptive-refresh" onClick={refresh} disabled={current.loading}>{current.loading ? 'Refreshing…' : 'Refresh data'}</button>
    </div>;
}

function PageHeader({ scope, data }) {
    return <header className="rd-header prescriptive-header">
        <div>
            <span className="rd-eyebrow">PRESCRIPTIVE ANALYTICS</span>
            <h1>Recommended Actions</h1>
            <p><strong>Assessment basis: Revenue.</strong> Recommendations use revenue performance regardless of the sales metric selected in Predictive Analytics.</p>
            <p>Review sales by province and product, how sales have changed, and how often sales were recorded. Stock, costs, capacity, and budgets are not included.</p>
            {data?.dataCompleteness?.partialMonths?.length > 0 && <p>Complete months only: {data.dataCompleteness.partialMonths.join(', ')} excluded (data runs through {data.dataCompleteness.dataThrough}).</p>}
            {data?.dataCompleteness?.adjustedMonths?.length > 0 && <p>Adjusted months ({data.dataCompleteness.adjustedMonths.join(', ')}) are left out of the scoring.</p>}
            {data?.qualityWarnings?.map(note => <p key={note} role="status">{note}</p>)}
            {data?.notes?.map(note => <p key={note}>{note}</p>)}
        </div>
        <div className="prescriptive-header-actions-group">
            <div className="prescriptive-header-facts">
                <div><span>Analysis period</span><strong>{data?.effectiveRange?.start && data?.effectiveRange?.end ? `${monthLabel(data.effectiveRange.start)} – ${monthLabel(data.effectiveRange.end)}` : scope.period || 'All available data'}</strong></div>
        <div><span>Area</span><strong>{geographicScopeLabel(scope)}</strong></div>
                <div><span>Returns</span><strong>{scope.returns || 'Include All'}</strong></div>
            </div>
        </div>
    </header>;
}

function Metric({ label, value, tone = '', meaning }) {
    return <div className={`prescriptive-metric ${tone}`} title={meaning || `${label}: ${value}`}><span>{label}</span><strong>{value}</strong></div>;
}

export function StrategyBadge({ strategy }) {
    const meta = strategyMeta(strategy);
    return (
        <span className="prescriptive-badge-container">
            <span className={`prescriptive-strategy-badge ${meta.tone}`}>
                <span className="prescriptive-badge-dot" />
                {meta.title}
            </span>
            <span className="prescriptive-badge-hover-card" role="tooltip">
                <span className="prescriptive-hover-card-head">
                    <span className={`prescriptive-hover-indicator ${meta.tone}`} />
                    <strong>{meta.title}</strong>
                </span>
                <span className="prescriptive-hover-card-meaning">
                    {meta.description}
                </span>
                <span className="prescriptive-hover-card-action">
                    <b>Review guidance:</b> {meta.action}
                </span>
            </span>
        </span>
    );
}

function EligibilityCheck({ pass, label, neutral = false }) {
    return <span className={`${pass ? 'pass' : neutral ? 'neutral' : 'fail'}`}><b aria-hidden="true">{pass ? '✓' : neutral ? 'i' : '!'}</b>{label}</span>;
}

function Factor({ label, score, description, tone, action }) {
    return <div className={`prescriptive-factor ${tone}`}>
        <div className="prescriptive-factor-head">
            <strong>{label}</strong>
            <div className="prescriptive-factor-head-right">
                {action}
                <b>{score == null ? 'N/A' : `${number(score)} / 100`}</b>
            </div>
        </div>
        <div className="prescriptive-progress"><span style={{ width: `${Math.max(0, Math.min(100, Number(score) || 0))}%` }} /></div>
        <small>{description}</small>
    </div>;
}

function Pagination({ page, pageCount, total, setPage }) {
    const startPage = Math.max(1, Math.min(page - 2, pageCount - 4));
    const pages = Array.from({ length: Math.min(5, pageCount) }, (_, index) => startPage + index);
    return <nav className="prescriptive-pagination" aria-label="Province recommendations pagination"><span>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}</span><div><button type="button" disabled={page === 1} onClick={() => setPage(value => Math.max(1, value - 1))} aria-label="Previous page">‹</button>{pages.map(value => <button type="button" key={value} className={page === value ? 'active' : ''} aria-current={page === value ? 'page' : undefined} onClick={() => setPage(value)}>{value}</button>)}<button type="button" disabled={page === pageCount} onClick={() => setPage(value => Math.min(pageCount, value + 1))} aria-label="Next page">›</button></div></nav>;
}

function Empty({ message }) {
    return <div className="prescriptive-empty-state">{message}</div>;
}

function growthTone(value) {
    return value == null ? '' : value > 0 ? 'positive' : value < 0 ? 'negative' : '';
}

export function reviewMetricDescription(key, target, row = null) {
    if (key === 'yearOverYear' && row?.yoyMonths?.length) return `Calendar-aligned months: ${row.yoyMonths.join(', ')}.`;
    return REVIEW_METRICS.find(metric=>metric.value===key)?.description || REVIEW_METRICS[0].description;
}

export function ReviewMetricFilter({ id, value, onChange, settings = DEFAULT_REVIEW_SETTINGS, onSettingsChange = () => {} }) {
    const [open,setOpen] = useState(false);
    const trigger = useRef(null);
    return <div className="prescriptive-review-filter">
        <label htmlFor={id}>Rank both sections by</label>
        <button ref={trigger} type="button" className="prescriptive-summary-help" aria-label="Explain ranking options" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(true)}>?</button>
        <select id={id} value={value} onChange={event => onChange(event.target.value)}>
            {REVIEW_METRICS.map(metric => <option key={metric.value} value={metric.value}>{metric.label}</option>)}
        </select>
        <button type="button" className="prescriptive-sort-direction" onClick={()=>onSettingsChange(old=>({...old,direction:old.direction==='asc'?'desc':'asc'}))}>{value==='reliability'?(settings.direction==='asc'?'Weaker first':'Stronger first'):(settings.direction==='asc'?'Lowest first':'Highest first')}</button>
        {open && <div className="prescriptive-lightbox-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget){setOpen(false);trigger.current?.focus();}}}><section className="prescriptive-lightbox prescriptive-ranking-lightbox" role="dialog" aria-modal="true" aria-labelledby={`${id}-help-title`} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);trigger.current?.focus();}else if(e.key==='Tab'){e.preventDefault();e.currentTarget.querySelector('button')?.focus();}}}>
            <div className="prescriptive-lightbox-head"><h2 id={`${id}-help-title`}>How to rank sales opportunities</h2><button autoFocus type="button" aria-label="Close ranking guide" onClick={()=>{setOpen(false);trigger.current?.focus();}}>×</button></div>
            <p>Ranking only changes the order, not scores or recommendations. Unavailable values stay at the end. For forecast growth and forecast monthly sales, validated forecasts come first. Select amount or percentage in Full Overview to change how growth is ranked.</p>
            <div className="prescriptive-lightbox-guide">{REVIEW_METRICS.map(metric=><article key={metric.value} className="prescriptive-lightbox-guide-item"><strong>{metric.label}</strong><p>{metric.description}</p></article>)}</div>
        </section></div>}
    </div>;
}

function plainForecastReason(reason = '') {
    if (/No matching transaction history/i.test(reason)) return 'No sales records were found for this selection.';
    if (/complete calendar months/i.test(reason)) return 'Choose dates that include full calendar months.';
    const missing = reason.match(/has (\d+) months? with no records/i);
    if (missing) return `Sales records are missing for ${missing[1]} month${missing[1] === '1' ? '' : 's'}`;
    if (/Negative monthly demand totals/i.test(reason)) return 'Refunds or adjustments make one or more monthly totals negative.';
    const short = reason.match(/has (\d+)\./i);
    if (/At least \d+ consecutive observed months/i.test(reason) && short) return `At least 3 months of sales records in a row are needed. This selection has ${short[1]}.`;
    return 'There is not enough complete monthly sales history to make a forecast.';
}

