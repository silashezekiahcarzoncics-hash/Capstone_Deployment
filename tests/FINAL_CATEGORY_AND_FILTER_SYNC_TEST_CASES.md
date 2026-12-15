# Final taxonomy, forecast-history and multi-select acceptance cases

Use a local/test instance with a synchronized dataset. Do not publish synthetic future-dated orders to production. Automated tests are in `server/futureForecastHistory.test.js`, `server/automaticProductClassification.test.js`, `src/utils/independentModelComparison.test.js`, and `src/utils/executiveSync.test.js`.

| ID | Steps | Expected result | Browser execution |
|---|---|---|---|
| F01 | Sales Overview: Compare By Product Category; choose two or three provinces; Apply Filters | Only the chosen provinces contribute to all KPIs and category trend lines | Pending |
| F02 | Switch Compare By to Province without changing either checklist; Apply Filters | Same filtered aggregate, one line per selected province | Pending |
| F03 | Clear either checklist | Apply Filters is disabled until at least one item is selected in each | Pending |
| F04 | Search for a province, check/uncheck it, clear search | Search changes visible options only; selections outside search retained | Pending |
| F05 | Select All, Apply; Reset Filters | All in-scope provinces/categories included; reset returns category grouping | Pending |
| F06 | In Executive Overview, open Historical Trend Settings; choose subset and Apply; navigate to Sales Overview | Identical selection, KPI values and historical trend | Pending |
| F07 | Modify Sales Overview filters; return to Executive Overview | Historical settings and filtered KPI values match | Pending |
| F08 | Forecast settings: compare by category, pick two provinces and two categories, Generate Forecast | Each category forecast aggregates only the two provinces; shared settings reflect both lists | Pending |
| F09 | Switch forecast grouping to Province; keep selected lists; Generate Forecast | One line per selected province; only the chosen categories contribute | Pending |
| F10 | Apply forecast subset in Executive Overview; open Sales Forecast, then reverse the operation | Identical selected categories, provinces, model, horizon and metric | Pending |
| F11 | Change global scope to a restricted region | Both local checklists only offer in-scope values; no out-of-scope data included | Pending |
| F12 | Change forecast metric between Revenue, Orders, Units with other settings unchanged | Prescriptive remains revenue-based; forecast settings stay synchronized | Pending |
| F13 | Sync from Supabase | Approved nine business categories shown from live dataset; no source records changed by this ZIP | Pending |
| F14 | In a test import, classify new tape, sticker, bubble wrap, courier pouch, receipts, tape measure | Packaging & Labeling Supplies; General Supplies; Packaging Accessories as appropriate | Pending |
| F15 | Run synthetic forecast-history regression (no publishing) | Future records cannot alter model selection, forecast history or prescriptive scores | Automated passed |
| F16 | Inspect Accuracy & Bounds for 58 completed historical months | 40/6/12 evaluation timeline, when all months qualify | Automated passed |

Notes: The shipped local prepared snapshot was preserved as uploaded (old 12-category labels). Sync from the authoritative Supabase data before verifying the nine-category scope. Custom categories and existing mapped products remain supported. The review bucket Other / Unclassified is not one of the nine approved business categories.
