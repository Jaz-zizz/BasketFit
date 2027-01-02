import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsv, PRICE_FILE, validateData } from './check-data.mjs';

const headers = {
  'menus.csv': ['menu_id', 'name', 'cuisine', 'variant_count', 'review_status'],
  'menu_aliases.csv': ['menu_name', 'alias'],
  'variants.csv': ['variant_id', 'menu_id', 'variant_type', 'variant_name', 'servings', 'cook_time_min', 'steps', 'review_status'],
  'ingredients.csv': ['ingredient_name', 'is_basic_seasoning', 'units_used', 'product_name', 'notes'],
  'recipes.csv': ['variant_id', 'line_no', 'ingredient_name', 'quantity', 'unit', 'is_basic_seasoning', 'review_status', 'reviewed_by'],
  [PRICE_FILE]: ['store', 'ingredient_name', 'product_name', 'brand', 'pack_qty', 'pack_unit', 'pack_count', 'sold_by_weight', 'price', 'is_promo', 'in_stock', 'match', 'product_url', 'collected_date', 'collected_by', 'note', 'quality_tier', 'tier_review_status'],
};

function encodeCell(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function encodeTable(columns, rows) {
  return [columns.join(','), ...rows.map((row) => columns.map((column) => encodeCell(row[column] ?? '')).join(','))].join('\n');
}

const STORE_URLS = { "Lotus's": 'https://www.lotuss.com/item', 'Big C': 'https://www.bigc.co.th/item', Tops: 'https://www.tops.co.th/item' };

function makeProduct(overrides = {}) {
  const store = overrides.store ?? "Lotus's";
  return {
    store, ingredient_name: 'Synthetic ingredient 1', product_name: 'Synthetic product', brand: 'Synthetic brand',
    pack_qty: '500', pack_unit: 'ก.', pack_count: '1', sold_by_weight: '', price: '12.50', match: 'exact',
    product_url: STORE_URLS[store], collected_date: '2026-12-16', collected_by: 'Fixture author',
    quality_tier: '2', tier_review_status: 'reviewed', ...overrides,
  };
}

function makeDataset() {
  const data = Object.fromEntries(Object.keys(headers).map((file) => [file, []]));
  for (let index = 1; index <= 40; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const menuId = `${index <= 20 ? 'T' : 'F'}${suffix}`;
    const variantId = `${menuId}-H`;
    const ingredientName = `Synthetic ingredient ${index}`;
    data['menus.csv'].push({ menu_id: menuId, name: `Synthetic menu ${index}`, cuisine: index <= 20 ? 'T' : 'F', variant_count: '1', review_status: 'reviewed' });
    data['menu_aliases.csv'].push({ menu_name: `Synthetic menu ${index}`, alias: `Alias ${index}` });
    data['variants.csv'].push({ variant_id: variantId, menu_id: menuId, variant_type: 'homemade', variant_name: 'Homemade', servings: '1', cook_time_min: '15', steps: 'Mix and cook', review_status: 'reviewed' });
    data['ingredients.csv'].push({ ingredient_name: ingredientName, is_basic_seasoning: '0', units_used: 'ก.', product_name: ingredientName, notes: '' });
    data['recipes.csv'].push({ variant_id: variantId, line_no: '1', ingredient_name: ingredientName, quantity: '25', unit: 'ก.', is_basic_seasoning: '0', review_status: 'reviewed', reviewed_by: 'Fixture author' });
    data[PRICE_FILE].push(makeProduct({ ingredient_name: ingredientName, product_url: `https://www.lotuss.com/${index}` }));
  }
  return Object.fromEntries(Object.entries(data).map(([file, rows]) => [file, encodeTable(headers[file], rows)]));
}

function addProduct(files, overrides) {
  const rows = parseCsv(files[PRICE_FILE]).rows.map(({ values }) => Object.fromEntries(headers[PRICE_FILE].map((header, index) => [header, values[index]])));
  files[PRICE_FILE] = encodeTable(headers[PRICE_FILE], [...rows, makeProduct(overrides)]);
}

test('parses escaped quotes, commas, quoted newlines, and physical source lines', () => {
  const parsed = parseCsv('name,note\n"A, B","says ""hello""\nand leaves"\nC,plain');
  assert.deepEqual(parsed.headers, ['name', 'note']);
  assert.deepEqual(parsed.rows, [
    { values: ['A, B', 'says "hello"\nand leaves'], line: 2 },
    { values: ['C', 'plain'], line: 4 },
  ]);
});

test('rejects malformed quoted fields', () => {
  assert.throws(() => parseCsv('a,b\n"open,value'), /Unclosed quoted field/);
  assert.throws(() => parseCsv('a,b\n"closed"x,value'), /Unexpected character after closing quote/);
  assert.throws(() => parseCsv('a,b\nnot"quoted,value'), /Unexpected quote/);
});

test('reads all three stores from the single price file and ignores the older price files', () => {
  const files = makeDataset();
  addProduct(files, { pack_qty: '1', pack_unit: 'กก.', price: '20' });
  addProduct(files, { store: 'Big C', pack_qty: '1000', pack_unit: 'กรัม', price: '21.00' });
  addProduct(files, { store: 'Tops', pack_qty: '1', pack_unit: 'kg', price: '19.50' });
  files['products.csv'] = 'must,not,be,used';
  files['raw/makro_prices_2026-12-16.csv'] = 'must,not,be,used';

  const result = validateData(files);
  assert.equal(result.status, 'INCOMPLETE');
  assert.equal(result.exitCode, 2);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.menus, 40);
  assert.equal(result.counts.variants, 40);
  assert.equal(result.counts.ingredients, 40);
  assert.equal(result.counts.recipeRows, 40);
  assert.equal(result.counts.products, 43);
  assert.equal(result.counts.eligibleProducts, 43);
  assert.deepEqual(result.counts.productsByStore, { "Lotus's": 41, 'Big C': 1, Tops: 1 });
  const converted = result.data.products.find((product) => product.store === 'Tops');
  assert.deepEqual([converted.packQuantity, converted.packUnit, converted.priceSatang], [1000, 'ก.', 1950]);
  assert.deepEqual(result.data.menuAliases[0], { menu_id: 'T01', alias: 'Alias 1' });
  assert.ok(result.incomplete.some(({ message }) => message.includes('no dish_type')));
  assert.ok(![...result.incomplete, ...result.warnings].some(({ message }) => message.includes('quality_tier')));
});

test('accepts tiers 1 to 3, reports draft and missing tiers, and rejects other values', () => {
  const files = makeDataset();
  addProduct(files, { quality_tier: '3', tier_review_status: 'draft_ai' });
  addProduct(files, { quality_tier: '', tier_review_status: '' });
  addProduct(files, { quality_tier: '', tier_review_status: 'reviewed' });
  const valid = validateData(files);
  assert.deepEqual(valid.errors, []);
  assert.ok(valid.warnings.some(({ message }) => message.startsWith('1 products use a draft_ai quality_tier')));
  assert.ok(valid.incomplete.some(({ message }) => message.startsWith('1 products have no quality_tier')));

  addProduct(files, { quality_tier: '4' });
  addProduct(files, { quality_tier: '1', tier_review_status: '' });
  addProduct(files, { quality_tier: '1', tier_review_status: 'checked' });
  assert.deepEqual(validateData(files).errors.map(({ message }) => message.split(' ')[0]).sort(), ['quality_tier', 'tier_review_status', 'tier_review_status']);
});

function makeElevenLineRecipe(seasoningCount) {
  const files = makeDataset();
  const ingredients = Array.from({ length: 10 }, (_, index) => ({
    ingredient_name: `Extra ingredient ${index + 1}`, is_basic_seasoning: index < seasoningCount ? '1' : '0', units_used: 'ก.',
    product_name: `Extra ingredient ${index + 1}`, notes: '',
  }));
  const recipes = Array.from({ length: 10 }, (_, index) => ({
    variant_id: 'T01-H', line_no: String(index + 2), ingredient_name: `Extra ingredient ${index + 1}`, quantity: '1', unit: 'ก.',
    is_basic_seasoning: index < seasoningCount ? '1' : '0', review_status: 'reviewed', reviewed_by: 'Fixture author',
  }));
  const products = ingredients.map((ingredient, index) => ({
    ...makeProduct({ ingredient_name: ingredient.ingredient_name, product_url: `https://www.lotuss.com/extra/${index}` }),
  }));
  files['ingredients.csv'] = encodeTable(headers['ingredients.csv'], [...parseCsv(files['ingredients.csv']).rows.map(({ values }) => Object.fromEntries(headers['ingredients.csv'].map((header, index) => [header, values[index]]))), ...ingredients]);
  files['recipes.csv'] = encodeTable(headers['recipes.csv'], [...parseCsv(files['recipes.csv']).rows.map(({ values }) => Object.fromEntries(headers['recipes.csv'].map((header, index) => [header, values[index]]))), ...recipes]);
  files[PRICE_FILE] = encodeTable(headers[PRICE_FILE], [...parseCsv(files[PRICE_FILE]).rows.map(({ values }) => Object.fromEntries(headers[PRICE_FILE].map((header, index) => [header, values[index]]))), ...products]);
  return files;
}

test('excludes basic seasonings from the 10-ingredient cap', () => {
  const result = validateData(makeElevenLineRecipe(1));
  assert.deepEqual(result.errors, []);
  assert.ok(!result.incomplete.some(({ message }) => message.includes('primary ingredients')));
  assert.deepEqual(result.counts.recipeLinesByVariant.find(({ variantId }) => variantId === 'T01-H'), { variantId: 'T01-H', total: 11, primary: 10 });
});

test('rejects a variant with more than 10 primary ingredients', () => {
  const result = validateData(makeElevenLineRecipe(0));
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('Variant "T01-H" has 11 primary ingredients; the maximum is 10')));
});

test('reports unresolved names and rows without a usable fixed pack', () => {
  const files = makeDataset();
  addProduct(files, { ingredient_name: 'Unknown exact spelling' });
  addProduct(files, { pack_qty: '1', sold_by_weight: '1' });
  addProduct(files, { store: 'Big C', pack_qty: '' });
  addProduct(files, { store: 'Big C', price: '' });
  addProduct(files, { store: 'Big C', product_name: '' });
  addProduct(files, { store: 'Tops', pack_qty: '1', pack_unit: 'ซอง' });

  const result = validateData(files);
  assert.equal(result.status, 'INCOMPLETE');
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.eligibleProducts, 40);
  for (const expected of ['does not exactly match', 'Sold by weight', 'is missing or unsupported', 'Price is missing', 'Product name is missing', 'Pack unit cannot be resolved']) {
    assert.ok(result.incomplete.some(({ file, message }) => file === PRICE_FILE && message.includes(expected)), expected);
  }
});

test('leaves out-of-stock products out and rejects unknown stock values', () => {
  const eligible = (in_stock) => {
    const files = makeDataset();
    addProduct(files, { product_name: 'Stock check', in_stock });
    const result = validateData(files);
    return { used: result.data.products.some(({ product_name }) => product_name === 'Stock check'), result };
  };
  assert.equal(eligible('').used, true);
  assert.equal(eligible('1').used, true);
  const out = eligible('0');
  assert.equal(out.used, false);
  assert.equal(out.result.errors.length, 0);
  assert.ok(out.result.incomplete.some(({ message }) => /Out of stock/.test(message)));
  const unknown = eligible('no');
  assert.equal(unknown.used, false);
  assert.ok(unknown.result.errors.some(({ message }) => /in_stock must be/.test(message)));
});

test('does not accept scientific notation or grouped digits as a pack quantity', () => {
  const files = makeDataset();
  addProduct(files, { pack_qty: '1e+06' });
  addProduct(files, { pack_qty: '1,2' });
  const result = validateData(files);
  assert.equal(result.counts.eligibleProducts, 40);
  assert.equal(result.incomplete.filter(({ message }) => message.includes('is missing or unsupported')).length, 2);
});

test('rejects a pack quantity that contradicts the size in the product name', () => {
  const files = makeDataset();
  addProduct(files, { product_name: 'Garlic 150 ก.', pack_qty: '150000' });
  addProduct(files, { product_name: 'Rice 5 กก.', pack_qty: '5' });
  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.equal(result.errors.filter(({ message }) => message.includes('does not match the size in product_name')).length, 2);
});

test('accepts names that state the item size, the total size, or no single size', () => {
  const files = makeDataset();
  addProduct(files, { product_name: 'Rice 5 กก.', pack_qty: '5000' });
  addProduct(files, { product_name: 'Noodles 55 ก. pack', pack_qty: '55', pack_count: '10' });
  addProduct(files, { product_name: 'Noodles 550 ก. pack', pack_qty: '55', pack_count: '10' });
  addProduct(files, { product_name: 'Combo 100 ก. + 20 ก.', pack_qty: '120' });
  const result = validateData(files);
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.eligibleProducts, 44);
});

test('reports unknown menus, duplicate aliases, and menus without an alias', () => {
  const files = makeDataset();
  files['menu_aliases.csv'] = encodeTable(headers['menu_aliases.csv'], [
    { menu_name: 'Synthetic menu 1', alias: 'Same' },
    { menu_name: 'Synthetic menu 2', alias: 'Same' },
    { menu_name: 'Not a menu', alias: 'Other' },
  ]);
  const result = validateData(files);
  assert.ok(result.errors.some(({ file, row, message }) => file === 'menu_aliases.csv' && row === 3 && message.includes('Duplicate alias')));
  assert.ok(result.errors.some(({ file, row, message }) => file === 'menu_aliases.csv' && row === 4 && message.includes('Unknown menu_name')));
  assert.equal(result.incomplete.filter(({ message }) => message.includes('has no alias')).length, 39);
});

test('accepts the zero-based line number used in the source recipes CSV', () => {
  const files = makeDataset();
  const rows = parseCsv(files['recipes.csv']).rows.map(({ values }) => Object.fromEntries(headers['recipes.csv'].map((header, index) => [header, values[index]])));
  rows[0].line_no = '0';
  files['recipes.csv'] = encodeTable(headers['recipes.csv'], rows);
  const result = validateData(files);
  assert.equal(result.errors.some(({ message }) => message.includes('line_no')), false);
});

test('accepts discrete pack units only when they exactly match the ingredient unit', () => {
  const files = makeDataset();
  const ingredient = {
    ingredient_name: 'Synthetic sachet ingredient', is_basic_seasoning: '0', units_used: 'ซอง',
    product_name: 'Synthetic sachet ingredient', notes: '',
  };
  const recipe = {
    variant_id: 'T01-H', line_no: '2', ingredient_name: ingredient.ingredient_name, quantity: '1', unit: 'ซอง',
    is_basic_seasoning: '0', review_status: 'reviewed', reviewed_by: 'Fixture author',
  };
  const product = makeProduct({ ingredient_name: ingredient.ingredient_name, pack_qty: '10', pack_unit: 'ซอง' });
  for (const [file, row] of [['ingredients.csv', ingredient], ['recipes.csv', recipe], [PRICE_FILE, product]]) {
    const existing = parseCsv(files[file]).rows.map(({ values }) => Object.fromEntries(headers[file].map((header, index) => [header, values[index]])));
    files[file] = encodeTable(headers[file], [...existing, row]);
  }
  addProduct(files, { store: 'Tops', ingredient_name: ingredient.ingredient_name, pack_unit: 'ถุง' });

  const result = validateData(files);
  assert.equal(result.errors.length, 0);
  assert.equal(result.counts.eligibleProducts, 41);
  assert.equal(result.incomplete.filter(({ message }) => message.includes('Pack unit cannot be resolved')).length, 1);
});

test('rejects a product URL whose host conflicts with its source store', () => {
  const files = makeDataset();
  addProduct(files, { store: 'Big C', product_url: 'https://www.lotuss.com/item' });
  addProduct(files, { store: 'Makro', product_url: 'https://www.makro.pro/item' });
  const result = validateData(files);
  assert.ok(result.errors.some(({ message }) => message.includes('host does not match source store Big C')));
  assert.ok(result.errors.some(({ message }) => message.includes('Store must be one of')));
});

test('does not treat reviewed CSV values as QA sign-off when checklist items remain unchecked', () => {
  const result = validateData(makeDataset(), { reviewChecklistText: '- [ ] recipe review pending\\n' });
  assert.ok(result.incomplete.some(({ file, message }) => file === 'docs/recipe-review-checklist.md' && message.includes('remain unchecked')));
});

test('reports the exact source line for a master-flag mismatch', () => {
  const files = makeDataset();
  const sourceLines = parseCsv(files['recipes.csv']).rows.map(({ values }) => Object.fromEntries(headers['recipes.csv'].map((header, index) => [header, values[index]])));
  const mismatch = { ...sourceLines[0], is_basic_seasoning: '1' };
  const padding = Array.from({ length: 176 }, (_, index) => ({
    variant_id: 'T01-H', line_no: String(index + 2), ingredient_name: 'Synthetic ingredient 1', quantity: '1', unit: 'ก.',
    is_basic_seasoning: '0', review_status: 'reviewed', reviewed_by: 'Fixture author',
  }));
  files['recipes.csv'] = encodeTable(headers['recipes.csv'], [...padding, mismatch, ...sourceLines.slice(1)]);
  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ file, row, message }) => file === 'recipes.csv' && row === 178 && message.includes('does not match')));
});

test('requires exact source headers and core files, including the price file', () => {
  const files = makeDataset();
  files['menus.csv'] = files['menus.csv'].replace('menu_id,name', 'name,menu_id');
  delete files['variants.csv'];
  delete files[PRICE_FILE];
  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.equal(result.exitCode, 1);
  assert.ok(result.errors.some(({ file, message }) => file === 'menus.csv' && message.includes('Header must be exactly')));
  assert.ok(result.errors.some(({ file, message }) => file === 'variants.csv' && message.includes('missing')));
  assert.ok(result.errors.some(({ file, message }) => file === PRICE_FILE && message.includes('missing')));
});

test('rejects invalid prices, dates, URLs, and inconsistent recipe units', () => {
  const files = makeDataset();
  const products = parseCsv(files[PRICE_FILE]).rows.map(({ values }) => Object.fromEntries(headers[PRICE_FILE].map((header, index) => [header, values[index]])));
  products[0].price = '12.345';
  products[1].collected_date = '2026-02-30';
  products[2].product_url = 'http://lotuss.example/item';
  files[PRICE_FILE] = encodeTable(headers[PRICE_FILE], products);
  const recipes = parseCsv(files['recipes.csv']).rows.map(({ values }) => Object.fromEntries(headers['recipes.csv'].map((header, index) => [header, values[index]])));
  recipes[3].unit = 'มล.';
  files['recipes.csv'] = encodeTable(headers['recipes.csv'], recipes);

  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('price must be greater than 0')));
  assert.ok(result.errors.some(({ message }) => message.includes('valid ISO date')));
  assert.ok(result.errors.some(({ message }) => message.includes('valid https URL')));
  assert.ok(result.errors.some(({ message }) => message.includes('must match units_used')));
});

test('vegetables priced per kilogram are bought in steps of 100 g, and other weighed rows stay out', () => {
  const files = makeDataset();
  addProduct(files, { ingredient_name: 'ต้นหอม', product_name: 'ต้นหอม', pack_qty: '1', sold_by_weight: '1', price: '125.00', quality_tier: '', tier_review_status: '' });
  addProduct(files, { ingredient_name: 'Synthetic ingredient 1', pack_qty: '1', sold_by_weight: '1', price: '55' });
  files['ingredients.csv'] += '\nต้นหอม,0,ก.,ต้นหอม,';
  const result = validateData(files);
  assert.deepEqual(result.errors, []);
  const weighed = result.data.products.filter(({ soldByWeight }) => soldByWeight === 1);
  assert.deepEqual(weighed.map((row) => [row.ingredient_name, row.packQuantity, row.packUnit, row.priceSatang]), [['ต้นหอม', 100, 'ก.', 1250]]);
});
