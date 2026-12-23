import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsv, validateData } from './check-data.mjs';

const headers = {
  'menus.csv': ['menu_id', 'name', 'cuisine', 'variant_count', 'review_status'],
  'variants.csv': ['variant_id', 'menu_id', 'variant_type', 'variant_name', 'servings', 'cook_time_min', 'steps', 'review_status'],
  'ingredients.csv': ['ingredient_name', 'is_basic_seasoning', 'units_used', 'product_name', 'notes'],
  'recipes.csv': ['variant_id', 'line_no', 'ingredient_name', 'quantity', 'unit', 'is_basic_seasoning', 'review_status', 'reviewed_by'],
  'products.csv': ['ingredient_name', 'brand', 'pack_size', 'price', 'collected_date', 'product_url'],
  'raw/lotuss_prices_new_2026-12-16.csv': ['ingredient_name', 'product_name', 'brand', 'pack_size', 'price', 'product_url', 'collected_date', 'note'],
  'raw/bigc_prices_2026-12-16.csv': ['ingredient_name', 'product_name', 'brand', 'pack_size', 'price', 'product_url', 'collected_date', 'note'],
  'raw/tops_prices_2026-12-16.csv': ['ingredient_name', 'product_name', 'brand', 'pack_size', 'price', 'product_url', 'collected_date', 'note'],
};

function encodeCell(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function encodeTable(columns, rows) {
  return [columns.join(','), ...rows.map((row) => columns.map((column) => encodeCell(row[column] ?? '')).join(','))].join('\n');
}

function makeDataset() {
  const data = Object.fromEntries(Object.keys(headers).map((file) => [file, []]));
  for (let index = 1; index <= 40; index += 1) {
    const suffix = String(index).padStart(2, '0');
    const menuId = `${index <= 20 ? 'T' : 'F'}${suffix}`;
    const variantId = `${menuId}-H`;
    const ingredientName = `Synthetic ingredient ${index}`;
    data['menus.csv'].push({ menu_id: menuId, name: `Synthetic menu ${index}`, cuisine: index <= 20 ? 'T' : 'F', variant_count: '1', review_status: 'reviewed' });
    data['variants.csv'].push({ variant_id: variantId, menu_id: menuId, variant_type: 'homemade', variant_name: 'Homemade', servings: '1', cook_time_min: '15', steps: 'Mix and cook', review_status: 'reviewed' });
    data['ingredients.csv'].push({ ingredient_name: ingredientName, is_basic_seasoning: '0', units_used: 'ก.', product_name: ingredientName, notes: '' });
    data['recipes.csv'].push({ variant_id: variantId, line_no: '1', ingredient_name: ingredientName, quantity: '25', unit: 'ก.', is_basic_seasoning: '0', review_status: 'reviewed', reviewed_by: 'Fixture author' });
    data['products.csv'].push({ ingredient_name: ingredientName, brand: 'Synthetic brand', pack_size: '500 ก.', price: '12.50', collected_date: '2026-12-16', product_url: `https://www.lotuss.com/${index}` });
  }
  return Object.fromEntries(Object.entries(data).map(([file, rows]) => [file, encodeTable(headers[file], rows)]));
}

function addRawProduct(files, sourceFile, row) {
  const existing = parseCsv(files[sourceFile]);
  const rows = existing.rows.map(({ values }) => Object.fromEntries(headers[sourceFile].map((header, index) => [header, values[index]])));
  rows.push(row);
  files[sourceFile] = encodeTable(headers[sourceFile], rows);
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

test('adapts the exact v4 source headers and maps price sources to the three allowed stores', () => {
  const files = makeDataset();
  addRawProduct(files, 'raw/lotuss_prices_new_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Lotus product', brand: 'Lotus brand', pack_size: '1 กก.', price: '20',
    product_url: 'https://www.lotuss.com/item', collected_date: '2026-12-16', note: '',
  });
  addRawProduct(files, 'raw/bigc_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Big C product', brand: 'Big C brand', pack_size: '1,000 กรัม', price: '21.00',
    product_url: 'https://www.bigc.co.th/item', collected_date: '2026-12-16', note: '',
  });
  addRawProduct(files, 'raw/tops_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Tops product', brand: 'Tops brand', pack_size: '1 kg', price: '19.50',
    product_url: 'https://www.tops.co.th/item', collected_date: '2026-12-16', note: '',
  });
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
  assert.ok(result.incomplete.some(({ message }) => message.includes('no aliases')));
  assert.ok(result.incomplete.some(({ message }) => message.includes('no dish_type')));
  assert.ok(result.incomplete.some(({ message }) => message.includes('no quality_tier')));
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
    ingredient_name: ingredient.ingredient_name, brand: 'Synthetic brand', pack_size: '100 ก.', price: '10',
    collected_date: '2026-12-16', product_url: `https://www.lotuss.com/extra/${index}`,
  }));
  files['ingredients.csv'] = encodeTable(headers['ingredients.csv'], [...parseCsv(files['ingredients.csv']).rows.map(({ values }) => Object.fromEntries(headers['ingredients.csv'].map((header, index) => [header, values[index]]))), ...ingredients]);
  files['recipes.csv'] = encodeTable(headers['recipes.csv'], [...parseCsv(files['recipes.csv']).rows.map(({ values }) => Object.fromEntries(headers['recipes.csv'].map((header, index) => [header, values[index]]))), ...recipes]);
  files['products.csv'] = encodeTable(headers['products.csv'], [...parseCsv(files['products.csv']).rows.map(({ values }) => Object.fromEntries(headers['products.csv'].map((header, index) => [header, values[index]]))), ...products]);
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

test('reports unresolved names and priced rows with missing or ambiguous cost fields; skips unavailable raw rows', () => {
  const files = makeDataset();
  addRawProduct(files, 'raw/lotuss_prices_new_2026-12-16.csv', {
    ingredient_name: 'Unknown exact spelling', product_name: 'Variable item', brand: 'Brand', pack_size: 'ชั่งน้ำหนัก (กก.)', price: '149.00/Kg',
    product_url: 'https://www.lotuss.com/item', collected_date: '2026-12-16', note: '',
  });
  addRawProduct(files, 'raw/bigc_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Missing details', brand: 'Brand', pack_size: '', price: '',
    product_url: 'https://www.bigc.co.th/item', collected_date: '2026-12-16', note: '',
  });
  addRawProduct(files, 'raw/bigc_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Missing pack size', brand: 'Brand', pack_size: '', price: '13.00',
    product_url: 'https://www.bigc.co.th/item-2', collected_date: '2026-12-16', note: '',
  });
  addRawProduct(files, 'raw/tops_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Ambiguous package', brand: 'Brand', pack_size: '1 ซอง (210 ก.)', price: '12',
    product_url: 'https://www.tops.co.th/item', collected_date: '2026-12-16', note: '',
  });

  const result = validateData(files);
  assert.equal(result.status, 'INCOMPLETE');
  assert.deepEqual(result.errors, []);
  assert.ok(result.incomplete.some(({ file, message }) => file.startsWith('raw/') && message.includes('does not exactly match')));
  assert.ok(result.incomplete.some(({ message }) => message.includes('Variable-weight price per kg')));
  assert.ok(result.incomplete.some(({ message }) => message.includes('Pack size is missing')));
  assert.equal(result.incomplete.some(({ message }) => message.includes('Price is missing')), false);
  assert.ok(result.incomplete.some(({ message }) => message.includes('Variable-weight pack size')));
  assert.ok(result.incomplete.some(({ message }) => message.includes('Pack unit cannot be resolved')));
});

test('rejects malformed comma grouping instead of reading it as a package amount', () => {
  const files = makeDataset();
  addRawProduct(files, 'raw/lotuss_prices_new_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Malformed size', brand: 'Brand', pack_size: '1,2 ก.', price: '12.00',
    product_url: 'https://www.lotuss.com/malformed-size', collected_date: '2026-12-16', note: '',
  });
  const result = validateData(files);
  assert.equal(result.counts.eligibleProducts, 40);
  assert.ok(result.incomplete.some(({ message }) => message.includes('Pack size "1,2 ก." is ambiguous or unsupported')));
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
  const product = {
    ingredient_name: ingredient.ingredient_name, brand: 'Synthetic brand', pack_size: '10 ซอง', price: '15.00',
    collected_date: '2026-12-16', product_url: 'https://www.lotuss.com/sachets',
  };
  for (const [file, row] of [['ingredients.csv', ingredient], ['recipes.csv', recipe], ['products.csv', product]]) {
    const existing = parseCsv(files[file]).rows.map(({ values }) => Object.fromEntries(headers[file].map((header, index) => [header, values[index]])));
    files[file] = encodeTable(headers[file], [...existing, row]);
  }
  addRawProduct(files, 'raw/tops_prices_2026-12-16.csv', {
    ingredient_name: ingredient.ingredient_name, product_name: 'Malformed sachet size', brand: 'Brand', pack_size: '1,2 ซอง', price: '12.00',
    product_url: 'https://www.tops.co.th/malformed-sachet-size', collected_date: '2026-12-16', note: '',
  });

  const result = validateData(files);
  assert.equal(result.errors.length, 0);
  assert.equal(result.counts.eligibleProducts, 41);
  assert.ok(result.incomplete.some(({ message }) => message.includes('Pack size "1,2 ซอง" is ambiguous or unsupported')));
  assert.equal(result.incomplete.some(({ message }) => message.includes('Pack unit cannot be resolved')), false);
});

test('rejects a product URL whose host conflicts with its source store', () => {
  const files = makeDataset();
  addRawProduct(files, 'raw/bigc_prices_2026-12-16.csv', {
    ingredient_name: 'Synthetic ingredient 1', product_name: 'Wrong store link', brand: 'Brand', pack_size: '500 ก.', price: '12',
    product_url: 'https://www.lotuss.com/item', collected_date: '2026-12-16', note: '',
  });
  const result = validateData(files);
  assert.ok(result.errors.some(({ message }) => message.includes('host does not match source store Big C')));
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

test('requires exact source headers and core files but reports absent raw price sources as incomplete', () => {
  const files = makeDataset();
  files['menus.csv'] = files['menus.csv'].replace('menu_id,name', 'name,menu_id');
  delete files['variants.csv'];
  delete files['raw/tops_prices_2026-12-16.csv'];
  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.equal(result.exitCode, 1);
  assert.ok(result.errors.some(({ file, message }) => file === 'menus.csv' && message.includes('Header must be exactly')));
  assert.ok(result.errors.some(({ file, message }) => file === 'variants.csv' && message.includes('missing')));
  assert.ok(result.incomplete.some(({ file, message }) => file === 'raw/tops_prices_2026-12-16.csv' && message.includes('missing')));
});

test('rejects invalid prices, dates, URLs, and inconsistent recipe units', () => {
  const files = makeDataset();
  const products = parseCsv(files['products.csv']).rows.map(({ values }) => Object.fromEntries(headers['products.csv'].map((header, index) => [header, values[index]])));
  products[0].price = '12.345';
  products[1].collected_date = '2026-02-30';
  products[2].product_url = 'http://lotuss.example/item';
  files['products.csv'] = encodeTable(headers['products.csv'], products);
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
