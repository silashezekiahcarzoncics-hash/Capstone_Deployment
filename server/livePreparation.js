import { isTransientSupabaseError, LOAD_DEFAULTS } from './analytics.js';
// Read-only representation of the published dataset for Data Preparation.
// Never consults local preparation files or writes to Supabase.
const LIVE_COLUMNS = [
  'id', 'etl_run_id', 'source_file_name', 'source_row_number', 'order_id',
  'order_status', 'return_refund_status', 'order_creation_date', 'year_month', 'year', 'month', 'month_name', 'month_number', 'quarter',
  'region', 'province', 'raw_province', 'raw_city', 'raw_product_name',
  'category', 'quantity', 'returned_quantity', 'net_quantity',
  'line_revenue', 'is_exact_duplicate', 'is_included_in_analysis', 'exclusion_reason'
].join(',');
const FALLBACK = 'Other / Unclassified';
const s = value => String(value ?? '').trim();
const dateOnly = value => s(value).slice(0, 10);
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(dateOnly(value)) && !Number.isNaN(Date.parse(dateOnly(value)));
const safeNumber = value => Number.isFinite(Number(value)) ? Number(value) : null;
const compare = (a, b) => a.localeCompare(b, undefined, { numeric: true });

export function createLivePreparationService(client, { ttl = 60000, concurrency = 4, loadOptions = {}, now = Date.now } = {}) {
  concurrency = Math.max(1, Math.min(6, Math.floor(Number(concurrency)) || 4));
  const options = { ...LOAD_DEFAULTS, ...loadOptions };
  async function readWithRetry(build) {
    let result;
    for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
      try {
        let query = build();
        if (typeof query.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(options.pageTimeoutMs + (attempt - 1) * options.timeoutGrowthMs));
        result = await query;
      } catch (error) { result = {error}; }
      if (!result?.error || !isTransientSupabaseError(result.error)) return result;
      if (attempt < options.maxAttempts && options.retryDelayMs > 0) await new Promise(resolve=>setTimeout(resolve, options.retryDelayMs * 2**(attempt-1)));
    }
    return result;
  }
  let cached = null;
  let expires = 0;
  let inFlight = null;
  let generation = 0;
  async function load(force = false) {
    if (!client) throw new Error('Supabase is not configured.');
    if (!force && cached && now() < expires) return cached;
    if (inFlight) return inFlight;
    const startedGeneration = generation;
    const attempt = (async () => {
      const rows = [];
      // The first page discovers the project row limit and exact dataset size.
      // Fetch remaining pages in bounded batches. Keep per-page counts and ordering
      // so the report never silently accepts incomplete or changing snapshots.
      const readPage = async (offset, size) => {
        if (startedGeneration !== generation) throw new Error('Published data changed while loading; refresh and try again.');
        const { data, error, count } = await readWithRetry(() => client.from('master_transactions')
          .select(LIVE_COLUMNS, { count: 'exact' }).order('id', { ascending: true })
          .range(offset, offset + size - 1));
        if (error) throw new Error(`Could not read published transactions: ${error.message}`);
        if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0) throw new Error('Published transaction response is incomplete.');
        return { data, count };
      };
      const first = await readPage(0, 1000);
      const expected = first.count;
      if (expected > 0 && !first.data.length) throw new Error('Supabase returned an empty first page of a populated dataset.');
      if (first.data.length > expected) throw new Error('Published transaction response is incomplete.');
      const pageSize = first.data.length || 1000;
      rows.push(...first.data);
      const offsets = [];
      for (let offset = pageSize; offset < expected; offset += pageSize) offsets.push(offset);
      for (let index = 0; index < offsets.length; index += concurrency) {
        const batch = offsets.slice(index, index + concurrency);
        const settled = await Promise.allSettled(batch.map(offset => readPage(offset, pageSize)));
        // Drain a failed batch before a retry from the UI can start another one.
        const failed = settled.find(page=>page.status==='rejected');
        if (failed) throw failed.reason;
        const pages = settled.map(page=>page.value);
        for (let i = 0; i < pages.length; i++) {
          const { data, count } = pages[i];
          if (expected !== count) throw new Error('Published data changed while reading; refresh and try again.');
          if (data.length !== Math.min(pageSize, expected - batch[i])) throw new Error('Published data page was incomplete; refresh and try again.');
          rows.push(...data);
        }
      }
      if (rows.length !== expected || new Set(rows.map(row => row.id)).size !== rows.length) {
        throw new Error('Published dataset changed during loading; refresh and try again.');
      }
      const productMap = new Map();
      const geographyMap = new Map();
      const orders = new Set();
      const months = new Map();
      const timeFields = new Map();
      let preparedTimeRecords = 0;
      const dateReview = [];
      const regions = new Set();
      const provinces = new Set();
      const sourceFiles = new Set();
      const nonCompletedOrders = new Map();
      const returnOrders = new Map();
      const duplicateRows = [];
      const analyticsCategories = new Set();
      let included = 0, invalidDates = 0, invalidNumbers = 0, noDate = 0;
      let minDate = null, maxDate = null;
      for (const row of rows) {
        if (row.is_included_in_analysis === true && row.is_exact_duplicate !== true) { included++; analyticsCategories.add(s(row.category) || FALLBACK); }
        if (s(row.source_file_name)) sourceFiles.add(s(row.source_file_name));
        if (s(row.order_id)) orders.add(s(row.order_id));
        if (s(row.region)) regions.add(s(row.region));
        if (s(row.province)) provinces.add(s(row.province));
        const period = s(row.year_month);
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
          if (!months.has(period)) months.set(period, { yearMonth: period, monthName: row.month_name || null, quarter: row.quarter || null, records: 0 });
          months.get(period).records++;
        }
        if (row.year != null && row.month != null && row.month_number != null && row.month_name && row.year_month && row.quarter) preparedTimeRecords++;
        for (const [field, key] of [['Year','year'],['Month','month_name'],['Month Number','month_number'],['Year-Month','year_month'],['Quarter','quarter']]) {
          if (!timeFields.has(field) && row[key] != null && row[key] !== '') timeFields.set(field, { field, source: `Published ${key} field`, format: 'Stored published value', example: row[key] });
        }
        const date = dateOnly(row.order_creation_date);
        if (validDate(row.order_creation_date)) {
          if (!minDate || date < minDate) minDate = date;
          if (!maxDate || date > maxDate) maxDate = date;
        } else {
          invalidDates++; if (!date) noDate++;
          dateReview.push({ row: row.source_row_number, orderId: row.order_id, productName: row.raw_product_name, date: row.order_creation_date });
        }
        if ([row.quantity, row.net_quantity, row.line_revenue].some(value => value == null || safeNumber(value) === null)) invalidNumbers++;
        if (row.is_exact_duplicate === true) duplicateRows.push(row);
        if (s(row.order_status).toLowerCase() !== 'completed') {
          const key = s(row.order_id) || row.id;
          if (!nonCompletedOrders.has(key)) nonCompletedOrders.set(key, { orderId: row.order_id, statuses: new Set(), products: new Set(), dates: new Set() });
          const item = nonCompletedOrders.get(key);
          if (s(row.order_status)) item.statuses.add(s(row.order_status));
          if (s(row.raw_product_name)) item.products.add(s(row.raw_product_name));
          if (date) item.dates.add(date);
        }
        if (s(row.return_refund_status) || Number(row.returned_quantity) > 0) {
          const key = s(row.order_id) || row.id;
          if (!returnOrders.has(key)) returnOrders.set(key, { orderId: row.order_id, returnStatuses: new Set(), products: new Set(), returnedQuantity: 0 });
          const item = returnOrders.get(key);
          if (s(row.return_refund_status)) item.returnStatuses.add(s(row.return_refund_status));
          if (s(row.raw_product_name)) item.products.add(s(row.raw_product_name));
          item.returnedQuantity += safeNumber(row.returned_quantity) ?? 0;
        }
        const product = s(row.raw_product_name);
        if (product && !productMap.has(product)) productMap.set(product, {
          rawProductName: product, category: s(row.category) || FALLBACK,
          status: s(row.category) && s(row.category) !== FALLBACK ? 'Mapped' : 'Review'
        });
        const geographyKey = JSON.stringify([row.raw_province, row.raw_city]);
        if (!geographyMap.has(geographyKey)) geographyMap.set(geographyKey, {
          rawProvince: row.raw_province, rawCity: row.raw_city,
          region: row.region, province: row.province,
          status: s(row.region) && s(row.province) ? 'Mapped' : 'Review'
        });
      }
      const products = [...productMap.values()].sort((a,b) => compare(a.rawProductName,b.rawProductName));
      const geography = [...geographyMap.values()].sort((a,b) => compare(s(a.province),s(b.province)));
      const monthsSorted = [...months.keys()].sort();
      const { data: runData, error: runError } = await readWithRetry(() => client.from('etl_runs')
        .select('run_id,created_at,status,source_row_count').eq('status', 'completed')
        .order('created_at', { ascending: false }).limit(1));
      if (runError) throw new Error(`Could not read live publication metadata: ${runError.message}`);
      if (!Array.isArray(runData)) throw new Error('Published metadata response is incomplete.');
      const latest = runData[0] || null;
      return {
        status: 'Live', source: 'supabase', records: rows.length,
        latestRunId: latest?.run_id ?? null,
        lastPublishedAt: latest?.created_at ?? null,
        profile: {
          filesImported: sourceFiles.size, transactionLines: rows.length,
          uniqueOrders: orders.size, productListings: products.length,
          regions: regions.size, provinces: provinces.size,
          coverage: minDate && maxDate ? `${minDate} – ${maxDate}` : 'No valid dates'
        },
        quality: {
          invalidDateRecords: invalidDates, missingDateRecords: noDate,
          invalidNumericRecords: invalidNumbers, duplicateRows: duplicateRows.length,
          nonCompletedOrders: nonCompletedOrders.size, returnRefundOrders: returnOrders.size,
          includedRows: included, excludedRows: rows.length - included
        },
        products, geography, analyticsCategories: [...analyticsCategories].sort(compare),
        time: { preparedRecords: preparedTimeRecords, periods: monthsSorted, periodDetails: monthsSorted.map(period => months.get(period)), fields: [...timeFields.values()], needsReview: invalidDates },
        dateReview,
        statusReview: [...nonCompletedOrders.values()].map(item => ({ ...item, statuses: [...item.statuses], products: [...item.products], dates: [...item.dates] })),
        returnReview: [...returnOrders.values()].map(item => ({ ...item, returnStatuses: [...item.returnStatuses], products: [...item.products] })),
        duplicateReview: duplicateRows.map(row => ({
          orderId: row.order_id, sourceFile: row.source_file_name, sourceRow: row.source_row_number, row: row.source_row_number, productName: row.raw_product_name, date: row.order_creation_date, quantity: row.quantity
        }))
      };
    })().then(result => {
      if (startedGeneration !== generation) throw new Error("Published data changed while loading; refresh and try again.");
      cached = result;
      expires = now() + ttl;
      return result;
    }).finally(() => { if (inFlight === attempt) inFlight = null; });
    inFlight = attempt;
    return attempt;
  }
  function invalidate() { generation += 1; cached = null; expires = 0; inFlight = null; }
  return { load, invalidate };
}
