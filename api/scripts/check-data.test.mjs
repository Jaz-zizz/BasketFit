import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsv, validateData } from './check-data.mjs';

const headers = {
  'menus.csv': ['menu_name', 'cuisine', 'dish_type', 'review_status'],
  'menu_aliases.csv': ['menu_name', 'alias'],
  'ingredients.csv': ['ingredient_name', 'standard_unit', 'review_status'],
  'recipes.csv': ['menu_name', 'ingredient_name', 'quantity_per_serving', 'unit', 'review_status'],
  'products.csv': [
    'ingredient_name', 'store', 'product_name', 'brand', 'pack_size', 'pack_unit',
    'price_baht', 'collected_date', 'product_url', 'quality_tier', 'review_status',
  ],
};

function encodeCell(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function encodeTable(columns, rows) {
  return [columns.join(','), ...rows.map((row) => columns.map((column) => encodeCell(row[column] ?? '')).join(','))].join('\n');
}

function makeDataset() {
  const menus = [];
  const aliases = [];
  const ingredients = [];
  const recipes = [];
  const products = [];

  for (let index = 1; index <= 40; index += 1) {
    const menuName = `Synthetic menu ${index}`;
    const ingredientName = `Synthetic ingredient ${index}`;
    menus.push({ menu_name: menuName, cuisine: index <= 20 ? 'thai' : 'international', dish_type: index % 2 ? 'savory' : 'sweet', review_status: 'approved' });
    aliases.push({ menu_name: menuName, alias: `Synthetic alias ${index}` });
    ingredients.push({ ingredient_name: ingredientName, standard_unit: 'g', review_status: 'approved' });
    recipes.push({ menu_name: menuName, ingredient_name: ingredientName, quantity_per_serving: '25', unit: 'g', review_status: 'approved' });
    products.push({
      ingredient_name: ingredientName,
      store: index % 3 === 0 ? 'Tops' : index % 3 === 1 ? "Lotus's" : 'Big C',
      product_name: `Synthetic product ${index}`,
      brand: 'Synthetic brand',
      pack_size: '100',
      pack_unit: 'g',
      price_baht: '12.50',
      collected_date: '2026-12-01',
      product_url: `https://example.test/product/${index}`,
      quality_tier: '1',
      review_status: 'approved',
    });
  }

  return { menus, aliases, ingredients, recipes, products };
}

function asCsvFiles(data) {
  return Object.fromEntries([
    ['menus.csv', data.menus],
    ['menu_aliases.csv', data.aliases],
    ['ingredients.csv', data.ingredients],
    ['recipes.csv', data.recipes],
    ['products.csv', data.products],
  ].map(([file, rows]) => [file, encodeTable(headers[file], rows)]));
}

test('parses escaped quotes, commas, and quoted newlines', () => {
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

test('reports valid header-only tables as incomplete', () => {
  const files = Object.fromEntries(Object.entries(headers).map(([file, columns]) => [file, columns.join(',')]));
  const result = validateData(files);
  assert.equal(result.status, 'INCOMPLETE');
  assert.equal(result.exitCode, 2);
  assert.deepEqual(result.errors, []);
  assert.ok(result.incomplete.some((message) => message.includes('40 menus')));
});

test('passes a fully populated synthetic dataset with 20 menus per cuisine group', () => {
  const result = validateData(asCsvFiles(makeDataset()));
  assert.equal(result.status, 'PASS');
  assert.equal(result.exitCode, 0);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.incomplete, []);
  assert.deepEqual(result.warnings, []);
});

test('rejects incorrect headers and missing files', () => {
  const files = asCsvFiles(makeDataset());
  files['menus.csv'] = files['menus.csv'].replace('menu_name,cuisine', 'cuisine,menu_name');
  delete files['products.csv'];
  const result = validateData(files);
  assert.equal(result.status, 'ERROR');
  assert.equal(result.exitCode, 1);
  assert.ok(result.errors.some(({ file, message }) => file === 'menus.csv' && message.includes('Header must be exactly')));
  assert.ok(result.errors.some(({ file, message }) => file === 'products.csv' && message.includes('missing')));
});

test('checks row values, references, and recipe unit equality', () => {
  const data = makeDataset();
  data.menus[0].dish_type = 'drink';
  data.recipes[0].quantity_per_serving = '0';
  data.recipes[1].unit = 'ml';
  data.products[0].store = 'Makro';
  data.products[1].price_baht = '12.345';
  data.products[2].collected_date = '2026-02-30';
  data.products[3].product_url = 'http://example.test/product';
  data.products[4].pack_size = '0';
  data.products[5].quality_tier = '0';
  data.recipes[6].ingredient_name = 'Unknown ingredient';

  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'ERROR');
  assert.equal(result.exitCode, 1);
  for (const expected of ['dish_type', 'quantity_per_serving', 'unit must match', 'store must be one of', 'price_baht', 'valid ISO date', 'https URL', 'pack_size', 'quality_tier', 'Unknown ingredient']) {
    assert.ok(result.errors.some(({ message }) => message.includes(expected)), `expected error containing ${expected}`);
  }
});

test('rejects unknown cuisine values and product units that do not match the ingredient', () => {
  const data = makeDataset();
  data.menus[0].cuisine = 'other';
  data.products[0].pack_unit = 'ml';
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('cuisine must be thai or international')));
  assert.ok(result.errors.some(({ message }) => message.includes('pack_unit must match standard_unit')));
});

test('rejects prices that overflow the D1 satang integer range', () => {
  const data = makeDataset();
  data.products[0].price_baht = '92233720368547758.08';
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('price_baht')));
});

test('rejects more than 100 distinct ingredients', () => {
  const data = makeDataset();
  for (let index = 41; index <= 101; index += 1) {
    const ingredientName = `Synthetic ingredient ${index}`;
    data.ingredients.push({ ingredient_name: ingredientName, standard_unit: 'g', review_status: 'approved' });
    data.products.push({
      ingredient_name: ingredientName,
      store: "Lotus's",
      product_name: `Synthetic product ${index}`,
      brand: 'Synthetic brand',
      pack_size: '100',
      pack_unit: 'g',
      price_baht: '12.50',
      collected_date: '2026-12-01',
      product_url: `https://example.test/product/${index}`,
      quality_tier: '1',
      review_status: 'approved',
    });
  }
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('no more than 100 ingredients')));
});


test('reports ingredients that are not used by any recipe', () => {
  const data = makeDataset();
  data.ingredients.push({ ingredient_name: 'Synthetic unused ingredient', standard_unit: 'g', review_status: 'approved' });
  data.products.push({
    ingredient_name: 'Synthetic unused ingredient', store: "Lotus's", product_name: 'Synthetic product',
    brand: 'Synthetic brand', pack_size: '100', pack_unit: 'g', price_baht: '12.50',
    collected_date: '2026-12-01', product_url: 'https://example.test/product/unused',
    quality_tier: '1', review_status: 'approved',
  });
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'INCOMPLETE');
  assert.ok(result.incomplete.some((message) => message.includes('not used by any recipe')));
});

test('marks absent aliases, recipes, and products as incomplete', () => {
  const data = makeDataset();
  data.aliases = data.aliases.filter((alias) => alias.menu_name !== 'Synthetic menu 1');
  data.recipes = data.recipes.filter((recipe) => recipe.menu_name !== 'Synthetic menu 2');
  data.products = data.products.filter((product) => product.ingredient_name !== 'Synthetic ingredient 3');
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'INCOMPLETE');
  assert.equal(result.exitCode, 2);
  assert.ok(result.incomplete.some((message) => message.includes('Synthetic menu 1') && message.includes('alias')));
  assert.ok(result.incomplete.some((message) => message.includes('Synthetic menu 2') && message.includes('recipe')));
  assert.ok(result.incomplete.some((message) => message.includes('Synthetic ingredient 3') && message.includes('product')));
});

test('warns about draft_ai and missing quality tiers without claiming review', () => {
  const data = makeDataset();
  data.menus[0].review_status = 'draft_ai';
  data.products[0].quality_tier = '';
  data.products[0].review_status = 'draft_ai';
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'PASS');
  assert.ok(result.warnings.some(({ message }) => message.includes('not reviewed')));
  assert.ok(result.warnings.some(({ message }) => message.includes('quality_tier is missing')));
  assert.ok(result.warnings.every(({ message }) => !message.toLowerCase().includes('reviewed successfully')));
});

test('rejects alias collisions and more than 10 ingredients per menu', () => {
  const data = makeDataset();
  data.aliases[0].alias = data.menus[1].menu_name;
  data.recipes = data.recipes.filter((recipe) => recipe.menu_name !== 'Synthetic menu 1');
  for (let index = 1; index <= 11; index += 1) {
    data.recipes.push({ menu_name: 'Synthetic menu 1', ingredient_name: `Synthetic ingredient ${index}`, quantity_per_serving: '1', unit: 'g', review_status: 'approved' });
  }
  const result = validateData(asCsvFiles(data));
  assert.equal(result.status, 'ERROR');
  assert.ok(result.errors.some(({ message }) => message.includes('collides with a menu name')));
  assert.ok(result.errors.some(({ message }) => message.includes('more than 10 ingredients')));
});
