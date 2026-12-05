import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FORECAST_SETTINGS, normalizeForecastSettings, revenueAssessmentSettings } from './forecastSettings.js';
import { forecastDraft } from '../utils/executiveSync.js';
import { clearAnalyticsMemoryCache, fetchPredictive, fetchPrescriptive, fetchForecastComparisons, getCachedPredictive, getCachedPrescriptive, getCachedForecastComparisons } from './analyticsApi.js';

test('retired settings fall back to complete history and both shared settings preserve confirmed zero', () => {
    const old = { ...DEFAULT_FORECAST_SETTINGS, missingMonthMode: 'intermittent', model: 'tsb', target: 'orders' };
    const settings = normalizeForecastSettings(old);
    assert.deepEqual(settings, { ...DEFAULT_FORECAST_SETTINGS, target: 'orders' });
    assert.equal(old.missingMonthMode, 'intermittent');
    assert.equal(forecastDraft({}, old).missingMonthMode, 'strict');
    assert.equal(revenueAssessmentSettings(old).missingMonthMode, 'strict');
    const confirmed = { ...DEFAULT_FORECAST_SETTINGS, missingMonthMode: 'confirmed_zero', target: 'quantity' };
    assert.deepEqual(normalizeForecastSettings(confirmed), confirmed);
    assert.equal(forecastDraft({}, confirmed).missingMonthMode, 'confirmed_zero');
    assert.equal(revenueAssessmentSettings(confirmed).missingMonthMode, 'confirmed_zero');
    assert.equal(revenueAssessmentSettings(confirmed).target, 'revenue');
});

test('legacy mode cannot enter any frontend API request or create a separate cache entry', async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options) => {
        const parsed = new URL(url);
        const body = options?.body ? JSON.parse(options.body) : null;
        calls.push({ mode: body?.missingMonthMode ?? parsed.searchParams.get('missingMonthMode'), target: body?.target ?? parsed.searchParams.get('target') });
        return new Response(JSON.stringify({ series: [], call: calls.length }), {status: 200});
    };
    const strict = { scope: {}, ...DEFAULT_FORECAST_SETTINGS, target: 'orders', comparisons: [] };
    const legacy = { ...strict, missingMonthMode: 'intermittent' };
    clearAnalyticsMemoryCache();
    try {
        for (const [fetcher, getter] of [[fetchPredictive, getCachedPredictive], [fetchPrescriptive, getCachedPrescriptive], [fetchForecastComparisons, getCachedForecastComparisons]]) {
            const result = await fetcher(legacy);
            assert.strictEqual(await fetcher(strict), result);
            assert.strictEqual(getter(strict), result);
            assert.strictEqual(getter(legacy), result);
            await fetcher({ ...strict, missingMonthMode: 'confirmed_zero' });
        }
        assert.deepEqual(calls.map(c => c.mode), ['strict','confirmed_zero','strict','confirmed_zero','strict','confirmed_zero']);
        assert.deepEqual(calls.map(c => c.target), ['orders','orders','revenue','revenue','orders','orders']);
    } finally { globalThis.fetch = originalFetch; clearAnalyticsMemoryCache(); }
});
