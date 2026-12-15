import { decimalFormatter, pesoFormatter, twoDecimalFormatter } from "../utils/formatters.js";
import { useId, useMemo, useRef, useState } from 'react';
import { getDemandSignals } from '../data/demandSignals';

const formatDemand = (value, target) => {
    if (value == null || !Number.isFinite(Number(value))) return 'N/A';
    const formatted = (target === 'revenue' ? pesoFormatter : twoDecimalFormatter).format(Number(value));
    if (target === 'revenue') return formatted;
    return `${formatted} ${target === 'orders' ? 'orders' : 'units'}`;
};

const formatGrowth = value => value == null || !Number.isFinite(Number(value))
    ? 'N/A'
    : `${Number(value) > 0 ? '+' : ''}${decimalFormatter.format(Number(value))}%`;
const HISTORICAL_BASELINE_EXPLANATION = 'Historical monthly baseline calculated from up to the latest 12 eligible model-series observations.';

function SignalCard({ row, target, horizon, onSelect, canSelect }) {
    const content = <>
        <div className="demand-signal-card-heading">
            <strong>{row.source === 'category' ? row.category : `${row.province} × ${row.category}`}</strong>
        </div>
        <div className="demand-signal-card-meta">
            {row.source === 'pair' && <span>Province: {row.province}</span>}
            <span>Category: {row.category}</span>
            <span>Horizon: {horizon} months</span>
        </div>
        <div className="predictive-signal-metrics demand-signal-metrics">
            <span title={HISTORICAL_BASELINE_EXPLANATION}><b>Current / month</b>{formatDemand(row.currentDemand, target)}</span>
            <span><b>Forecast / month</b>{formatDemand(row.forecastDemand, target)}</span>
            <span className={Number(row.growth) < 0 ? 'negative' : 'positive'}><b>Projected growth</b>{formatGrowth(row.growth)}</span>
        </div>
        {row.smallBaselineFlag && <p className="demand-signal-small-baseline" role="note">Large growth percentage may be amplified by a very small historical baseline.</p>}
    </>;

    if (onSelect && canSelect) {
        const actionLabel = row.source === 'category'
            ? `Locate the highest-ranked province forecast for ${row.category} in Forecast Overview`
            : `Locate ${row.province} and ${row.category} in Forecast Overview`;
        const accessibleLabel = row.source === 'category'
            ? `${actionLabel}. ${row.category}, ${formatGrowth(row.growth)} projected growth.`
            : `${actionLabel}. ${row.province}, ${row.category}, ${formatGrowth(row.growth)} projected growth.`;
        return <button type="button" className="predictive-signal demand-signal-card" onClick={() => onSelect(row)} title={actionLabel} aria-label={accessibleLabel}>{content}</button>;
    }
    return <article className="predictive-signal demand-signal-card">{content}</article>;
}

function SignalGroup({ title, description, rows, target, horizon, onSelect, canSelectSignal, emptyText, panelId, tabId }) {
    const [expanded, setExpanded] = useState(false);
    const gridId = useId();
    const visibleRows = expanded ? rows : rows.slice(0, 9);

    return <div className="demand-signal-group" id={panelId} role="tabpanel" aria-labelledby={tabId} tabIndex={0}>
        <div className="demand-signal-group-heading">
            <h3>{title}</h3>
            <p>{description}</p>
        </div>
        {!rows.length && <p className="demand-signal-group-empty">{emptyText}</p>}
        <div id={gridId} className="predictive-signal-grid demand-signal-grid">
            {visibleRows.map(row => <SignalCard key={row.signalKey} row={row} target={target} horizon={horizon} onSelect={onSelect} canSelect={canSelectSignal(row)} />)}
        </div>
        {rows.length > 9 && <button type="button" className="demand-signal-toggle" aria-expanded={expanded} aria-controls={gridId} onClick={() => setExpanded(value => !value)}>
            {expanded ? 'Show less' : `Show more (${rows.length - 9})`}
        </button>}
    </div>;
}

export default function DemandSignalsSection({ id = 'demand-signals', data, target, horizon, onSelect, className = '', loading = false, error = '', metricSelector = null }) {
    const signals = useMemo(() => getDemandSignals(data), [data]);
    const [activeGroup, setActiveGroup] = useState(0);
    const tabRefs = useRef([]);
    const locationSignals = signals.source === 'pair';
    const selectableCategories = useMemo(() => new Set((data?.overview || []).map(pair => pair.category)), [data]);
    const canSelectSignal = row => row.source === 'pair' || selectableCategories.has(row.category);
    const emptyMessage = loading
        ? 'Loading demand signals…'
        : error || (signals.source === 'category'
            ? 'No province × category forecast qualifies. No eligible category-level forecasts with meaningful growth or decline are available for this scope and forecast mode.'
            : 'No forecasts show meaningful growth or decline. Stable forecasts are not listed as demand signals.');

    const groups = [
        { key: 'validated-growth', title: 'Validated Growth Opportunities', description: 'Positive growth that beats the existing benchmark.', rows: signals.validatedGrowth, emptyText: 'No validated positive-growth forecasts in this scope.' },
        { key: 'exploratory-growth', title: 'Exploratory Growth Signals', description: 'Positive growth with limited history or results that do not beat the benchmark.', rows: signals.exploratoryGrowth, emptyText: 'No exploratory positive-growth forecasts in this scope.' },
        { key: 'declines', title: 'Potential Demand Declines', description: 'Negative growth that may indicate a demand risk.', rows: signals.declines, emptyText: 'No meaningful negative-growth forecasts in this scope.' },
    ];
    const selectGroupByKey = (event, index) => {
        let nextIndex = index;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % groups.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index + groups.length - 1) % groups.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = groups.length - 1;
        else return;
        event.preventDefault();
        setActiveGroup(nextIndex);
        tabRefs.current[nextIndex]?.focus();
    };

    return <section id={id} className={`rd-card predictive-signals ${className}`.trim()} aria-labelledby={`${id}-title`}>
        <div className="rd-card-head between">
            <div>
                <h2 id={`${id}-title`}>Notable Demand Signals</h2>
                <p>{locationSignals
                    ? 'Available province × category forecasts, grouped by growth direction and validation.'
                    : 'Showing available product forecasts because no province × category forecast qualifies.'}</p>
            </div>
            <div className="demand-signal-header-actions">
                {metricSelector}
                <span className="rd-tag">{loading ? 'Loading' : `${signals.total} signals`}</span>
            </div>
        </div>
        {loading || error ? <p className="demand-signal-empty" role={error ? 'alert' : 'status'}>{emptyMessage}</p> : <div className="demand-signal-pages">
            <div className="demand-signal-tabs" role="tablist" aria-label="Demand signal groups" onKeyDown={event => selectGroupByKey(event, activeGroup)}>
                {groups.map((group, index) => {
                    const tabId = `${id}-${group.key}-tab`;
                    const panelId = `${id}-${group.key}-panel`;
                    return <button key={group.key} ref={element => { tabRefs.current[index] = element; }} type="button" id={tabId} role="tab" aria-selected={activeGroup === index} aria-controls={panelId} tabIndex={activeGroup === index ? 0 : -1} className={`demand-signal-tab${activeGroup === index ? ' active' : ''}`} onClick={() => setActiveGroup(index)}>
                        <span>{group.title}</span><b>{group.rows.length}</b>
                    </button>;
                })}
            </div>
            {groups.map((group, index) => index === activeGroup && <SignalGroup key={group.key} panelId={`${id}-${group.key}-panel`} tabId={`${id}-${group.key}-tab`} title={group.title} description={group.description} rows={group.rows} target={target} horizon={horizon} onSelect={onSelect} canSelectSignal={canSelectSignal} emptyText={group.emptyText} />)}
        </div>}
    </section>;
}
