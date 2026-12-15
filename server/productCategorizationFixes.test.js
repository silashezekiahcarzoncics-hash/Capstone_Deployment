import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import XLSX from 'xlsx';
import { createPreparationService } from './preparation.js';

const original = 'Bottle / Container';
const fallback = 'Other / Unclassified';
const makeRow = (id, name, category = original) => ({ id, etl_run_id: 'run-1',
  source_file_name: 'January.xlsx', source_row_number: id, order_id: `order-${id}`,
  order_status: 'Completed', return_refund_status: null, order_creation_date: '2025-01-01',
  year: 2025, month: 1, month_name: 'January', month_number: 1, year_month: '2025-01', quarter: 'Q1',
  raw_province: 'NCR', raw_city: 'Metro Manila', region: 'Metro Manila', province: 'Metro Manila',
  raw_product_name: name, category, quantity: 2, returned_quantity: 0, net_quantity: 2,
  line_revenue: 200, is_exact_duplicate: false, is_included_in_analysis: true });

function fixture(t, names = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saipher-product-fix-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const uploadDir = path.join(dir, 'uploads'); fs.mkdirSync(uploadDir);
  const databaseFile = path.join(dir, 'database.json');
  const write = (file, data) => fs.writeFileSync(path.join(dir, file), JSON.stringify(data));
  const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const imports = names.length ? [{ id: 'import-1', fileName: 'orders.xlsx', storedFileName: 'orders.xlsx', status: 'Ready', records: names.length, fileSize: 100 }] : [];
  write('database.json', { imports });
  if (names.length) {
    const rows = names.map((name, i) => ({ 'Order ID': `order-${i}`, 'Order Status': 'Completed', 'Product Name': name,
      'Quantity': 2, 'Total Buyer Payment': 200, 'Deal Price': 100, 'Order Creation Date': '2025-01-01',
      'Return / Refund Status': '', 'Returned quantity': 0, 'Province': 'NCR', 'City': 'Metro Manila' }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'orders');
    XLSX.writeFile(wb, path.join(uploadDir, 'orders.xlsx'));
  }
  const open = () => createPreparationService({ uploadDir, dataDir: dir, databaseFile });
  const sync = (service, transactions, productMapping = []) => service.replaceWithSupabaseSnapshot({
    syncedAt: '2025-02-01T00:00:00Z', transactions, productMapping, geographicMapping: [], summary: {}, mappingCounts: {} });
  return { dir, read, write, open, sync, imports, service: open() };
}
const categoryFor = (service, name) => service.products().records.find(row => row.rawProductName === name)?.category;

test('manual assignment to reused built-in name is literal; automatic rule still uses renamed category', t => {
  const { service, open, read } = fixture(t, ['Glass Bottle', 'Mystery Item']);
  service.renameCategory(original, 'Bottles');
  service.addCategory(original);
  service.saveProductMapping({ rawProductName: 'Mystery Item', category: original });
  assert.equal(categoryFor(service, 'Glass Bottle'), 'Bottles');
  assert.equal(categoryFor(service, 'Mystery Item'), original);
  assert.equal(categoryFor(open(), 'Mystery Item'), original);
  service.run();
  const rows = read('prepared_master_data.json');
  assert.equal(rows.find(r => r.raw_product_name === 'Mystery Item').category, original);
  assert.equal(rows.find(r => r.raw_product_name === 'Glass Bottle').category, 'Bottles');
  service.renameCategory(original, 'Manually Selected Bottles');
  assert.equal(categoryFor(service, 'Mystery Item'), 'Manually Selected Bottles');
  assert.equal(categoryFor(service, 'Glass Bottle'), 'Bottles');
  assert.equal(service.status().prepared, false);
});

test('old prepared output affected by category rename collision is marked outdated', t => {
  const { service, read, write, imports, open } = fixture(t, ['Glass Bottle', 'Mystery Item']);
  service.renameCategory(original, 'Bottles'); service.addCategory(original);
  service.saveProductMapping({ rawProductName: 'Mystery Item', category: original });
  service.run();
  const state = read('preparation_state.json');
  const previousInputs = { files: imports.map(item => ({ id: item.id, name: item.storedFileName, records: item.records, size: item.fileSize })),
    products: read('product_mapping_overrides.json'), categories: read('product_categories.json'), rulesVersion: 'saipher-preparation-v1' };
  state.inputFingerprint = crypto.createHash('sha256').update(JSON.stringify(previousInputs)).digest('hex');
  write('preparation_state.json', state);
  const reopened = open();
  assert.equal(reopened.status().prepared, false);
  assert.equal(reopened.run().unchanged, undefined);
  assert.equal(reopened.status().prepared, true);
});

test('published custom category is available in manager and dropdown after sync and restart', t => {
  const { service, open, sync, read } = fixture(t);
  const published = 'Custom Published Category';
  sync(service, [makeRow(1, 'Gift Set', published), makeRow(2, 'Glass Bottle')],
    [{ raw_product_name: 'Mapping Only', category: 'Dimension Category', mapping_status: 'Mapped' }]);
  const reopened = open();
  for (const api of [service, reopened]) {
    assert.equal(api.products().taxonomy[published], true);
    assert.equal(api.listCategories().categories.find(c => c.name === published).productCount, 1);
    assert.equal(api.listCategories().taxonomy['Dimension Category'], true);
  }
  reopened.saveProductMapping({ rawProductName: 'Glass Bottle', category: published });
  assert.equal(categoryFor(reopened, 'Glass Bottle'), published);
  assert.equal(read('prepared_master_data.json')[1].category, published);
  assert.equal(open().listCategories().taxonomy[published], true);
  reopened.renameCategory(published, 'New Published Name');
  assert.equal(reopened.listCategories().taxonomy[published], undefined);
  assert.equal(categoryFor(reopened, 'Gift Set'), 'New Published Name');
  assert.equal(reopened.status().readOnlySnapshot, true);
  assert.equal(reopened.masterSummary().prepared, false);
  assert.throws(() => reopened.run(), /read-only/);
});

test('missing names are rejected without changing mappings or prepared financial data', t => {
  const { service, dir, read } = fixture(t, ['', '   ', 'Glass Bottle']);
  const missing = service.products().records.find(row => row.missingProductName);
  assert.equal(missing.rawProductName, fallback); assert.equal(missing.category, fallback);
  service.run(); const before = read('prepared_master_data.json');
  for (const rawProductName of ['', '  \t ', null, undefined, fallback]) {
    assert.throws(() => service.saveProductMapping({ rawProductName, category: 'Plastic Bags' }), /Correct the missing product name/);
  }
  assert.equal(fs.existsSync(path.join(dir, 'product_mapping_overrides.json')), false);
  assert.deepEqual(read('prepared_master_data.json'), before);
  assert.equal(service.status().prepared, true);
  assert.equal(service.products().records.find(row => row.missingProductName).category, fallback);
});

test('legacy missing-name placeholder in synchronized data cannot be remapped', t => {
  const { service, sync, read } = fixture(t);
  sync(service, [makeRow(1, fallback, fallback), makeRow(2, '   ', fallback)]);
  const before = read('prepared_master_data.json');
  for (const name of [fallback, '   ']) assert.throws(() => service.saveProductMapping({ rawProductName: name, category: 'Plastic Bags' }), /Correct the missing product name/);
  assert.deepEqual(read('prepared_master_data.json'), before);
});

test('snapshot whitespace variants are grouped and edited together, preserving all non-category fields', t => {
  const { service, sync, open, read } = fixture(t, ['Glass Bottle', 'Glass  Bottle', 'Glass Bottles']);
  const rows = [makeRow(1, 'Glass Bottle'), makeRow(2, ' Glass  Bottle '), makeRow(3, 'Glass\tBottle'), makeRow(4, 'Glass Bottles')];
  sync(service, rows, [{ raw_product_name: ' Glass  Bottle ', category: original, mapping_status: 'Mapped' },
    { raw_product_name: 'Glass Bottle', category: original, mapping_status: 'Mapped' }]);
  assert.equal(service.products().records.filter(r => r.rawProductName === 'Glass Bottle').length, 1);
  service.saveProductMapping({ rawProductName: ' Glass  Bottle ', category: 'Plastic Bags' });
  const after = read('prepared_master_data.json');
  assert.deepEqual(after, rows.map((r, i) => i < 3 ? { ...r, category: 'Plastic Bags' } : r));
  assert.ok(read('preparation_state.json').supabaseSnapshot.productMapping.every(r => r.category === 'Plastic Bags'));
  const reopened = open();
  assert.equal(categoryFor(reopened, 'Glass Bottle'), 'Plastic Bags');
  reopened.activateLocalImports();
  assert.equal(categoryFor(reopened, 'Glass Bottle'), 'Plastic Bags');
  assert.equal(categoryFor(reopened, 'Glass Bottles'), original); // synchronized mapping is retained
  reopened.run();
  assert.equal(read('prepared_master_data.json').filter(r => r.category === 'Plastic Bags').length, 2);
});

test('old whitespace overrides and explicit replacement use one canonical key', t => {
  const { service, read, write, open } = fixture(t, ['Glass  Bottle', 'Glass Bottle']);
  write('product_mapping_overrides.json', { ' Glass\tBottle ': { category: 'Plastic Bags', status: 'Mapped' } });
  assert.equal(categoryFor(service, 'Glass Bottle'), 'Plastic Bags');
  service.saveProductMapping({ rawProductName: 'Glass   Bottle', category: 'Packaging & Labeling Supplies' });
  assert.deepEqual(Object.keys(read('product_mapping_overrides.json')), ['Glass Bottle']);
  assert.equal(categoryFor(open(), 'Glass Bottle'), 'Packaging & Labeling Supplies');
});
