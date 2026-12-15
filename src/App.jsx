import { DEFAULT_REVIEW_SETTINGS } from './utils/prescriptiveRanking';
import { scopeCategoryOptions, forecastCategoryOptions } from "./utils/geographicScope";
import { memo, useCallback, useEffect, useState } from "react";
import { clearAnalyticsMemoryCache } from "./data/analyticsApi";
import { reconcilePublishedCategories } from "./utils/preparationReviewFilters";

import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import SubNav from "./components/SubNav";

import DataManagement from "./pages/DataManagement";
import DataPreparation from "./pages/DataPreparation";
import AnalysisControls from "./pages/AnalysisControls";
import DescriptiveAnalytics from "./pages/DescriptiveAnalytics";
import PredictiveAnalytics from "./pages/PredictiveAnalytics";
import PrescriptiveAnalytics from "./pages/PrescriptiveAnalytics";
import ExecutiveOverview from "./pages/ExecutiveOverview";
import LoginPage from "./pages/LoginPage";
import { DEFAULT_SCOPE, useAnalytics } from "./hooks/useAnalytics";
import { DEFAULT_FORECAST_SETTINGS, revenueAssessmentSettings, normalizeForecastSettings } from "./data/forecastSettings";
import { defaultCategoryValues, resolveDefaultCategories } from "./utils/checklistSelection";
import { getPageMeta, scrollToSection } from "./data/navigationStructure";

const analyticsPages = ["overview", "descriptive-analytics", "predictive-analytics", "prescriptive-analytics"];
const MemoExecutiveOverview = memo(ExecutiveOverview);
const MemoDescriptiveAnalytics = memo(DescriptiveAnalytics);
const MemoPredictiveAnalytics = memo(PredictiveAnalytics);
const MemoPrescriptiveAnalytics = memo(PrescriptiveAnalytics);

export default function App() {
    const [analysisScope, setAnalysisScope] = useState(DEFAULT_SCOPE);
    const [scopeRevision, setScopeRevision] = useState(0);
    const [forecastSettings, updateForecastSettings] = useState(DEFAULT_FORECAST_SETTINGS);
    const setForecastSettings = useCallback(next => updateForecastSettings(previous => {
        const value = typeof next === "function" ? next(previous) : next;
        return value === previous ? previous : normalizeForecastSettings(value);
    }), []);
    const [descriptiveFilters, setDescriptiveFilters] = useState({ compareBy: 'category', categories: [], province: '', provinceKey: '', provinces: [], defaultCategories: true });
    const [descriptiveMetric, setDescriptiveMetric] = useState("Revenue");
    const [descriptiveTrendMode, setDescriptiveTrendMode] = useState("monthly");
    const [descriptivePreviousYear, setDescriptivePreviousYear] = useState("");
    const [descriptiveCurrentYear, setDescriptiveCurrentYear] = useState("");
    const [forecastSelection, setForecastSelection] = useState({ category: "", categories: [], provinceKey: "", defaultCategories: true });
    const [prescriptiveSelection, setPrescriptiveSelection] = useState({ categories: [], provinceKeys: [], pairKey: "", defaultCategories: true });
    const [prescriptiveReviewMetric, setPrescriptiveReviewMetric] = useState("salesScore");
    const [prescriptiveReviewSettings, setPrescriptiveReviewSettings] = useState(DEFAULT_REVIEW_SETTINGS);
    const [predictiveSelectionRequest, setPredictiveSelectionRequest] = useState(null);
    const [prescriptiveReturn, setPrescriptiveReturn] = useState(null);
    const [prescriptiveReturnRequest, setPrescriptiveReturnRequest] = useState(null);
    const [activePage, setActivePage] = useState("overview");
    const [activeSection, setActiveSection] = useState("ov-answers");
    const [visitedAnalyticsPages, setVisitedAnalyticsPages] = useState(() => new Set(["overview"]));
    const [isAuthenticated, setIsAuthenticated] = useState(() => {
        try {
            return window.sessionStorage.getItem("saipher-dashboard-authenticated") === "true";
        } catch {
            return false;
        }
    });

    useEffect(() => {
        document.title = isAuthenticated ? "SAIPHER CG DSS" : "Saipher Login";
    }, [isAuthenticated]);

    const { data: categoryScopeData, loading: categoryScopeLoading } = useAnalytics(analysisScope, isAuthenticated, null, { revision: scopeRevision });
    useEffect(() => {
        if (!isAuthenticated || !categoryScopeData) return;
        const values = defaultCategoryValues(scopeCategoryOptions(categoryScopeData, analysisScope), analysisScope);
        const forecastValues = defaultCategoryValues(forecastCategoryOptions(categoryScopeData, analysisScope), analysisScope);
        if (values.length) setDescriptiveFilters(previous => resolveDefaultCategories(previous, values));
        if (forecastValues.length) setForecastSelection(previous => resolveDefaultCategories(previous, forecastValues, { forecast: true }));
    }, [isAuthenticated, categoryScopeData, analysisScope]);

    const awaitingDefaultCategories = Boolean(forecastSelection.defaultCategories && (categoryScopeLoading || defaultCategoryValues(forecastCategoryOptions(categoryScopeData, analysisScope), analysisScope).length));

    const handleLogout = useCallback(() => {
        try {
            window.sessionStorage.removeItem("saipher-dashboard-authenticated");
        } catch {
            // The in-memory login gate still closes if session storage is unavailable.
        }
        setIsAuthenticated(false);
    }, []);

    const resetAnalyticSelections = useCallback(() => {
        setScopeRevision(previous => previous + 1);
        setPredictiveSelectionRequest(null);
        setPrescriptiveReturn(null);
        setPrescriptiveReturnRequest(null);
        // Resolve defaults from the newly applied scope, never from the old area's results.
        setForecastSelection({ category: "", categories: [], provinceKey: "", defaultCategories: true });
        setPrescriptiveSelection({ categories: [], provinceKeys: [], pairKey: "", defaultCategories: true });
        setDescriptiveFilters({ compareBy: 'category', categories: [], province: '', provinceKey: '', provinces: [], defaultCategories: true });
    }, []);

    const applyAnalysisScope = useCallback((scope) => {
        setAnalysisScope(scope);
        resetAnalyticSelections();
    }, [resetAnalyticSelections]);

    const refreshPublishedAnalytics = useCallback((categories) => {
        clearAnalyticsMemoryCache();
        setAnalysisScope(previous => ({ ...previous, categories: reconcilePublishedCategories(previous.categories, categories) }));
        resetAnalyticSelections();
    }, [resetAnalyticSelections]);

    const navigateToPage = useCallback((page, sectionId = null) => {
        if (analyticsPages.includes(page)) {
            setVisitedAnalyticsPages(previous => {
                if (previous.has(page)) return previous;
                return new Set([...previous, page]);
            });
        }
        if (typeof window !== "undefined") {
            window.__dssScrollLockUntil = Date.now() + 500;
        }
        setActivePage(page);
        const container = document.querySelector(".dss-content");
        if (container) {
            container.scrollTo({ top: 0, behavior: "instant" });
        }
        const meta = getPageMeta(page);
        if (sectionId) {
            setActiveSection(sectionId);
            requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                    scrollToSection(sectionId);
                });
            });
        } else if (meta?.subSections?.length) {
            setActiveSection(meta.subSections[0].id);
        }
    }, []);

    const openPredictiveForecast = useCallback(({ category, provinceKey, pairKey, region, province }) => {
        const requestId = Date.now();
        // A recommendation detail link must open the revenue forecast that supports it.
        setForecastSettings(previous => previous.target === "revenue" ? previous : revenueAssessmentSettings(previous));
        setForecastSelection({ category, categories: category ? [category] : [], provinceKey });
        setPredictiveSelectionRequest({ category, provinceKey, requestId });
        setPrescriptiveReturn({ category, pairKey, region, province });
        navigateToPage("predictive-analytics");
    }, [navigateToPage]);

    const returnToPrescriptiveStrategy = useCallback(() => {
        if (!prescriptiveReturn) return;
        setPrescriptiveReturnRequest({ ...prescriptiveReturn, requestId: Date.now() });
        navigateToPage("prescriptive-analytics");
    }, [prescriptiveReturn, navigateToPage]);

    const exitPrescriptivePairForecast = useCallback(() => {
        setPredictiveSelectionRequest(null);
        setPrescriptiveReturn(null);
        const categories = defaultCategoryValues(forecastCategoryOptions(categoryScopeData, analysisScope), analysisScope);
        setForecastSelection(resolveDefaultCategories({ category: "", categories: [], provinceKey: "", defaultCategories: true }, categories, { forecast: true }));
    }, [categoryScopeData, analysisScope]);

    const applyExecutiveForecastSelection = useCallback(selection => {
        setForecastSelection(selection);
        setPredictiveSelectionRequest(null);
        setPrescriptiveReturn(null);
    }, []);

    const viewPredictivePage = useCallback(() => navigateToPage("predictive-analytics"), [navigateToPage]);
    const viewPrescriptivePage = useCallback(() => navigateToPage("prescriptive-analytics"), [navigateToPage]);

    if (!isAuthenticated) {
        return <LoginPage onAuthenticated={() => {
            try {
                window.sessionStorage.setItem("saipher-dashboard-authenticated", "true");
            } catch {
                // Keep the dashboard available for this tab if session storage is disabled.
            }
            setIsAuthenticated(true);
        }} />;
    }

    function renderPage(page = activePage) {

        switch (page) {

            case "overview":
                return (
                    <MemoExecutiveOverview
                        active={page === activePage}
                        scope={analysisScope}
                        descriptiveFilters={descriptiveFilters}
                        onDescriptiveFiltersChange={setDescriptiveFilters}
                        scopeData={categoryScopeData}
                        scopeRevision={scopeRevision}
                        descriptiveMetric={descriptiveMetric}
                        onDescriptiveMetricChange={setDescriptiveMetric}
                        descriptiveTrendMode={descriptiveTrendMode}
                        onDescriptiveTrendModeChange={setDescriptiveTrendMode}
                        descriptivePreviousYear={descriptivePreviousYear}
                        onDescriptivePreviousYearChange={setDescriptivePreviousYear}
                        descriptiveCurrentYear={descriptiveCurrentYear}
                        onDescriptiveCurrentYearChange={setDescriptiveCurrentYear}
                        forecastSettings={forecastSettings}
                        forecastSelection={forecastSelection}
                        onForecastSelectionChange={applyExecutiveForecastSelection}
                        onForecastSettingsChange={setForecastSettings}
                        awaitingDefaultCategories={awaitingDefaultCategories}
                        prescriptiveSelection={prescriptiveSelection}
                        prescriptiveReviewMetric={prescriptiveReviewMetric}
                        prescriptiveReviewSettings={prescriptiveReviewSettings}
                        onPrescriptiveReviewSettingsChange={setPrescriptiveReviewSettings}
                        onPrescriptiveReviewMetricChange={setPrescriptiveReviewMetric}
                        onPrescriptiveSelectionChange={setPrescriptiveSelection}
                        onNavigate={navigateToPage}
                        onViewPredictive={openPredictiveForecast}
                    />
                );

            case "data-management":
                return <DataManagement setActivePage={navigateToPage} />;

            case "data-preparation":
                return <DataPreparation setActivePage={navigateToPage} onPublishedDataChange={refreshPublishedAnalytics} />;

            case "analysis-controls":
                return <AnalysisControls setActivePage={navigateToPage} scope={analysisScope} onApply={applyAnalysisScope} />;

            case "descriptive-analytics":
                return <MemoDescriptiveAnalytics scope={analysisScope} scopeRevision={scopeRevision} sharedFilters={descriptiveFilters} onSharedFiltersChange={setDescriptiveFilters} active={page === activePage} metric={descriptiveMetric} onMetricChange={setDescriptiveMetric} trendMode={descriptiveTrendMode} onTrendModeChange={setDescriptiveTrendMode} previousYear={descriptivePreviousYear} onPreviousYearChange={setDescriptivePreviousYear} currentYear={descriptiveCurrentYear} onCurrentYearChange={setDescriptiveCurrentYear} onViewPredictive={viewPredictivePage} />;

            case "predictive-analytics":
                return <MemoPredictiveAnalytics scope={analysisScope} active={page === activePage} forecastSettings={forecastSettings} onForecastSettingsChange={setForecastSettings} forecastSelection={forecastSelection} awaitingDefaultCategories={awaitingDefaultCategories} onForecastSelectionChange={setForecastSelection} selectionRequest={predictiveSelectionRequest} prescriptiveReturn={prescriptiveReturn} onReturnToStrategy={returnToPrescriptiveStrategy} onExitPairForecast={exitPrescriptivePairForecast} onViewPrescriptive={viewPrescriptivePage} />;

            case "prescriptive-analytics":
                return <MemoPrescriptiveAnalytics scope={analysisScope} active={page === activePage} forecastSettings={forecastSettings} selectedSelection={prescriptiveSelection} onSelectionChange={setPrescriptiveSelection} reviewMetric={prescriptiveReviewMetric} reviewSettings={prescriptiveReviewSettings} onReviewSettingsChange={setPrescriptiveReviewSettings} onReviewMetricChange={setPrescriptiveReviewMetric} returnRequest={prescriptiveReturnRequest} onViewPredictive={openPredictiveForecast} />;

            default:
                return (
                    <MemoExecutiveOverview
                        active={page === activePage}
                        scope={analysisScope}
                        descriptiveFilters={descriptiveFilters}
                        onDescriptiveFiltersChange={setDescriptiveFilters}
                        scopeData={categoryScopeData}
                        scopeRevision={scopeRevision}
                        descriptiveMetric={descriptiveMetric}
                        onDescriptiveMetricChange={setDescriptiveMetric}
                        descriptiveTrendMode={descriptiveTrendMode}
                        onDescriptiveTrendModeChange={setDescriptiveTrendMode}
                        descriptivePreviousYear={descriptivePreviousYear}
                        onDescriptivePreviousYearChange={setDescriptivePreviousYear}
                        descriptiveCurrentYear={descriptiveCurrentYear}
                        onDescriptiveCurrentYearChange={setDescriptiveCurrentYear}
                        forecastSettings={forecastSettings}
                        forecastSelection={forecastSelection}
                        onForecastSelectionChange={applyExecutiveForecastSelection}
                        onForecastSettingsChange={setForecastSettings}
                        awaitingDefaultCategories={awaitingDefaultCategories}
                        prescriptiveSelection={prescriptiveSelection}
                        prescriptiveReviewMetric={prescriptiveReviewMetric}
                        prescriptiveReviewSettings={prescriptiveReviewSettings}
                        onPrescriptiveReviewSettingsChange={setPrescriptiveReviewSettings}
                        onPrescriptiveReviewMetricChange={setPrescriptiveReviewMetric}
                        onPrescriptiveSelectionChange={setPrescriptiveSelection}
                        onNavigate={navigateToPage}
                        onViewPredictive={openPredictiveForecast}
                    />
                );

        }

    }

    return (

        <div className="app-shell">

            <Sidebar
                activePage={activePage}
                setActivePage={navigateToPage}
                activeSection={activeSection}
                setActiveSection={setActiveSection}
            />

            <main className="dss-main">

                <Topbar
                    activePage={activePage}
                    activeSection={activeSection}
                    scope={analysisScope}
                    onLogout={handleLogout}
                />

                <SubNav
                    activePage={activePage}
                    setActivePage={navigateToPage}
                    activeSection={activeSection}
                    setActiveSection={setActiveSection}
                    scope={analysisScope}
                />

                <section className="dss-content">
                    {analyticsPages.map(page => visitedAnalyticsPages.has(page) && (
                        <div key={`${page}:${scopeRevision}`} hidden={activePage !== page}>
                            {renderPage(page)}
                        </div>
                    ))}
                    {!analyticsPages.includes(activePage) && renderPage()}

                </section>

            </main>

        </div>

    );

}
