import test from 'node:test';
import assert from 'node:assert/strict';
import { revenueAssessmentSettings } from './forecastSettings.js';
import { clearAnalyticsMemoryCache, fetchPrescriptive, getCachedPrescriptive, fetchPredictive, getCachedPredictive } from './analyticsApi.js';
import { prescriptiveAnalytics } from '../../server/forecasting.js';
import { prepareAnalyticsSnapshot } from '../../server/analytics.js';
import { fixture } from '../../server/cache/optimizationFixture.js';

const scope = { period: 'All Available Data' };
const settings = { horizon: 6, model: 'auto', missingMonthMode: 'strict' };
const targets = ['revenue', 'orders', 'quantity'];

test('revenue assessment settings ignore displayed forecast metric but preserve other settings', () => {
  for (const target of targets) {
    const input = { ...settings, target };
    assert.deepEqual(revenueAssessmentSettings(input), { target: 'revenue', ...settings });
    assert.equal(input.target, target);
  }
  assert.deepEqual(revenueAssessmentSettings({ target:'quantity', horizon:12, model:'prophet', missingMonthMode:'intermittent' }), { target:'revenue', horizon:12, model:'prophet', missingMonthMode:'strict' });
});

test('predictive metric changes retain distinct forecast requests but reuse one revenue recommendation cache', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async url => {
    const parsed = new URL(url);
    const target = parsed.searchParams.get('target');
    calls.push([parsed.pathname, target]);
    return new Response(JSON.stringify({ target, path: parsed.pathname }), {status:200});
  };
  clearAnalyticsMemoryCache();
  try {
    let previous;
    for (const target of targets) {
      const opts = { scope, ...settings, target };
      assert.equal((await fetchPredictive(opts)).target, target);
      assert.equal(getCachedPredictive(opts).target, target);
      const result = await fetchPrescriptive(opts);
      assert.equal(result.target, 'revenue');
      if (previous) assert.strictEqual(result, previous);
      assert.strictEqual(getCachedPrescriptive(opts), result);
      previous = result;
    }
    assert.equal(calls.filter(([path])=>path.endsWith('/prescriptive')).length, 1);
    assert.deepEqual(calls.filter(([path])=>path.endsWith('/forecasts')).map(([,target])=>target), targets);
    await fetchPrescriptive({scope,...settings,horizon:12,target:'orders'});
    assert.equal(calls.filter(([path])=>path.endsWith('/prescriptive')).length, 2);
  } finally { globalThis.fetch = original; clearAnalyticsMemoryCache(); }
});

test('actual prescriptive scoring engine produces identical revenue assessments across all displayed metrics', () => {
  const rows = prepareAnalyticsSnapshot(fixture({months:36,categories:3,provinces:3}));
  function assess(target) {
    const s = revenueAssessmentSettings({...settings,target});
    return prescriptiveAnalytics(rows, scope, s.horizon, s.target, s.model, s.missingMonthMode);
  }
  const revenue = assess('revenue');
  assert.equal(revenue.target,'revenue');
  assert.ok(revenue.pairs.length > 0);
  assert.deepEqual(assess('orders'), revenue);
  assert.deepEqual(assess('quantity'), revenue);
});
