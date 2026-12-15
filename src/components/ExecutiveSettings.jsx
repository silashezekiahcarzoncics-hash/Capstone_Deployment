import { checklistDraftReady } from "../utils/checklistSelection";
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DescriptiveComparisonFields } from '../pages/DescriptiveAnalytics';
import { ForecastSettingsFields } from '../pages/PredictiveAnalytics';
import { comparisonOptions, switchComparison, forecastDraft, forecastSelectionFromDraft } from '../utils/executiveSync';
import { geographicScopeLabel } from '../utils/geographicScope';

function SettingsLightbox({ title, onClose, children }) {
    const id = useId();
    const dialog = useRef(null);
    useEffect(() => {
        const previous = document.activeElement;
        dialog.current?.focus();
        const escape = event => { if (event.key === 'Escape') onClose(); };
        window.addEventListener('keydown', escape);
        return () => { window.removeEventListener('keydown', escape); previous?.focus(); };
    }, []);
    return createPortal(<div className="prescriptive-lightbox-backdrop predictive-controls-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
        <section ref={dialog} tabIndex={-1} className="prescriptive-lightbox predictive-controls-lightbox executive-settings-lightbox" role="dialog" aria-modal="true" aria-labelledby={id}>
            <div className="prescriptive-lightbox-head"><div><span>SHARED ANALYTICS SETTINGS</span><h2 id={id}>{title}</h2><p>Changes apply to Executive Overview and the corresponding analytics page.</p></div><button type="button" aria-label="Close settings" onClick={onClose}>×</button></div>
            {children}
        </section>
    </div>, document.body);
}

export function ExecutiveSalesSettings({ selection, scope, scopeData, onApply, onClose }) {
    const options = comparisonOptions(scopeData, scope);
    const [draft, setDraft] = useState(() => switchComparison(selection.compareBy || "category", options, selection));
    const change = patch => setDraft(previous => ({ ...previous, ...patch }));
    return <SettingsLightbox title="Sales Overview Settings" onClose={onClose}>
        <div className="executive-settings-fields">
            <DescriptiveComparisonFields categories={options.categories} provinces={options.provinces} compareBy={draft.compareBy} selectedCategories={draft.categories} province={draft.province} selectedProvinces={draft.provinces}
                portalMenu onCategoriesChange={categories => change({ categories })} onCompareByChange={mode => change({ compareBy: mode })}
                onProvinceChange={province => change({ province, provinceKey: '' })} onProvincesChange={provinces => change({ provinces })} />
        </div>
        <p className="predictive-modal-scope">Analysis scope: {geographicScopeLabel(scope)} · {scope.period} · {scope.returns}</p>
        <div className="predictive-modal-actions"><button type="button" className="predictive-modal-cancel" onClick={onClose}>Cancel</button><button type="button" className="predictive-generate" disabled={!checklistDraftReady(draft.categories, draft.provinces)} onClick={() => onApply(draft)}>Apply Settings</button></div>
    </SettingsLightbox>;
}

export function ExecutiveForecastSettings({ selection, settings, scope, scopeData, onApply, onClose }) {
    const options = comparisonOptions(scopeData, scope, true);
    const [draft, setDraft] = useState(() => { const d = forecastDraft(selection, settings); const chosen = switchComparison(d.compareBy, options, d); return { ...d, categories: chosen.categories, provinceKey: "", provinceKeys: chosen.provinces }; });
    const change = patch => setDraft(previous => ({ ...previous, ...patch }));
    return <SettingsLightbox title="Sales Forecast Settings" onClose={onClose}>
        <ForecastSettingsFields draftCompareBy={draft.compareBy} draftCategories={draft.categories} draftProvinceKey={draft.provinceKey} draftComparisonProvinceKeys={draft.provinceKeys} draftHorizon={draft.horizon} draftForecastModel={draft.model} draftMissingMonthMode={draft.missingMonthMode}
            controlCategories={options.categories} controlProvinces={options.provinces.map(p => ({ ...p, key: p.value }))}
            setDraftCompareBy={mode => change({ compareBy: mode })}
            setDraftCategories={categories => change({ categories })} setDraftProvinceKey={provinceKey => change({ provinceKey })} setDraftComparisonProvinceKeys={provinceKeys => change({ provinceKeys, provinceKey: "" })}
            setDraftHorizon={horizon => change({ horizon })} setDraftForecastModel={model => change({ model })} setDraftMissingMonthMode={missingMonthMode => change({ missingMonthMode })} />
        <p className="predictive-modal-scope">Analysis scope: {geographicScopeLabel(scope)} · {scope.period} · {scope.returns}</p>
        <div className="predictive-modal-actions"><button type="button" className="predictive-modal-cancel" onClick={onClose}>Cancel</button><button type="button" className="predictive-generate" disabled={!checklistDraftReady(draft.categories, draft.provinceKeys)} onClick={() => onApply(forecastSelectionFromDraft(draft), { target: draft.target, horizon: draft.horizon, model: draft.model, missingMonthMode: draft.missingMonthMode })}>Generate Forecast</button></div>
    </SettingsLightbox>;
}
