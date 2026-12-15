# Missing-month handling — final two-mode revision

## Intended behavior
- Complete Sales History (`strict`) remains the default. Unknown unadjusted monthly gaps make a forecast unavailable.
- Count Confirmed No-Sales Months (`confirmed_zero`) includes an absent month as zero only with verified full-month, non-excluded, conflict-free no-sales adjustments. Unknown gaps remain unavailable.
- The previous `intermittent` mode and Croston SBA/TSB forecasting implementations are retired. Shared frontend settings and request builders normalize old mode values to `strict`; direct API requests for unsupported modes are rejected with HTTP 400.
- ARIMA, Prophet, Random Forest and Auto continue to use the same fitting, selection, independent test and uncertainty calculations. Revenue-only prescriptive assessment is retained.
- Forecast coverage counts usable observations separately from months with recorded sales (confirmed zero-sales months without transactions are not counted as recorded sales).

## Completed checks
- Normal suite: 296 passing tests, three component test files blocked by missing Linux Rollup native package. The standard Vite production build is blocked for the same reason.
- Alternate JSX loader: all six assertions in the three blocked component files passed, using unchanged assertions and TypeScript JSX transformation instead of Vite SSR.
- The shared ForecastSettingsFields component was rendered using React server rendering for strict, confirmed_zero and legacy intermittent values. Each rendered exactly two radio options; the legacy value selected strict. This is not a browser interaction test.
- Local HTTP checks with no Supabase credentials: all three forecast/recommendation endpoints returned 400 for each of two unsupported mode values (six checks).
- Before/after comparison on the supplied 60,457 transaction rows with the approved nine-category remapping simulated in memory: 24 exact chart-response comparisons (two modes × three metrics × four horizons) and full prescriptive response comparisons for both modes (641 province-category pairs each, six-month horizon, Auto). No differences found.
- Controlled verified-zero fixture: 27 months with recorded sales, 9 confirmed zero months, 36 usable observations, 12-month independent test. Unknown gaps remained unavailable. Changing only final-test zero values did not alter earlier model selection.
- All original data files unchanged. No live Supabase operations performed.

## Manual acceptance checks (not completed in the browser)
1. Start the frontend and backend on the intended Windows environment after `npm ci` and restoring the private `.env`.
2. Open Sales Forecast Settings on Predictive Analytics. Confirm exactly two missing-month options and the default Complete Sales History.
3. Open the corresponding settings lightbox in Executive Overview. Confirm the same two options.
4. Apply Count Confirmed No-Sales Months in Executive Overview. Navigate to Predictive Analytics and verify the applied mode and forecast match.
5. Apply Complete Sales History in Predictive Analytics. Return to Executive Overview and verify the mode and forecast match.
6. Cancel a draft change; verify applied settings stay unchanged.
7. Switch between Revenue, Orders and Units forecasts while holding all other settings fixed; verify Prescriptive Analytics stays revenue-only and its recommendations do not change solely due to the predictive metric toggle.
8. Inspect Accuracy & Bounds for each retained mode; verify the actual primary model, periods, baseline and coverage values are consistent. Confirm no retired model or mode is displayed.
9. Review an existing verified full-month no-sales adjustment, if available. Verify it is not counted as a month with recorded sales. Do not create test adjustments in the live production database.
10. Run `npm test` and `npm run build` with native platform dependencies installed.
