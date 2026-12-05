export const DEFAULT_FORECAST_SETTINGS = Object.freeze({
  target: "revenue",
  horizon: 6,
  model: "auto",
  missingMonthMode: "strict"
});

// Only the two supported modes may enter shared UI settings or request keys.
export const normalizeMissingMonthMode = mode => mode === "confirmed_zero" ? "confirmed_zero" : "strict";
export function normalizeForecastSettings(settings) {
  return { ...settings, missingMonthMode: normalizeMissingMonthMode(settings.missingMonthMode),
    model: ["auto", "arima", "prophet", "random_forest"].includes(settings.model) ? settings.model : "auto" };
}

// Recommendations have one assessment basis, independent of the displayed forecast metric.
export const PRESCRIPTIVE_TARGET = "revenue";

export function revenueAssessmentSettings(settings = DEFAULT_FORECAST_SETTINGS) {
  const { horizon, model, missingMonthMode = "strict" } = settings;
  return normalizeForecastSettings({ target: PRESCRIPTIVE_TARGET, horizon, model, missingMonthMode });
}
