# Aggregate checklist restoration

## Behavior
- Descriptive and Predictive Analytics retain separate selections for categories and provinces. In the selected grouping dimension, All Categories / All Provinces (Single Line) uses the combined scoped history. Select all enumerates every available individual series instead. The other dimension still restricts the selected records.
- Shared Executive Overview settings use the same controls and applied selection. Reopening settings and switching grouping does not turn an aggregate into explicit selections or pick the first province.
- Clear selection is an unapplied null draft for chart settings; Apply/Generate is disabled until each dimension is selected or All is chosen. Existing applied empty arrays mean aggregate, never a cleared draft.
- Prescriptive Analytics retains its existing two filters, row granularity and scoring. Search filters the visible checklist choices; Clear selection (show all) resets that dimension to its existing all-in-scope filter, not an aggregate score.

## Completed checks
- Standard automated suite: 300/303 passed; three existing component files blocked by unavailable Linux Rollup native package.
- Alternate TypeScript JSX loader: all six component assertions passed (combined result: 306/306 passed assertions).
- Four new regression tests cover aggregate shared settings round trips, remaining filter restrictions, direct aggregate forecasts, and cleared draft guards.
- Isolated Chromium test of the actual checklist component verified All/Single Line, Select all, Clear, search, individual selections, and Prescriptive reset without page errors. This is not full-app browser navigation.
- Frontend syntax parsed successfully across 67 JS/JSX source/test files.

## Manual acceptance checks
1. In Sales Overview, Compare By Product Category, select All Categories (Single Line), pick two provinces, Apply Filters; check one combined historical line and correctly restricted KPIs.
2. Reopen settings in Executive Overview: the same selections and historical results should be displayed. Switch to Select all categories and apply; check separate category lines on both pages.
3. Switch to Compare By Province; select All Provinces (Single Line) and a subset of categories. Apply and verify one aggregated line for the selected categories only. Select all provinces to restore province lines.
4. Repeat these combinations in Sales Forecast Settings and Executive Overview. Verify combined forecasts use combined history, not sums of separate forecasts, and other settings (metric, horizon, model, missing-month mode) remain unchanged.
5. Search either checklist and select an item. Clear; Apply/Generate must be disabled until selecting an item or All. Cancel and reopen; verify applied selections are retained.
6. In Prescriptive Analytics, search the existing category and province checklists; select a subset and confirm the same ranked province-category records are filtered without rescoring. Clear selection (show all) resets only the chosen dimension. No new comparison or aggregation mode is present.
7. Restrict global Analysis Scope; verify All and Select all stay inside it.
8. Test npm test and npm run build on the intended platform with native dependencies installed.

No backend or database changes were made. The local snapshot remains unchanged; sync from Supabase for the current nine-category dataset.
