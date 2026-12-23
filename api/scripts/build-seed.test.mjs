import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildSeedSql } from './build-seed.mjs';

const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

function makeData() {
  return {
    menus: [{ menu_id: 'T01', name: "Chef's menu; DROP", cuisine: 'thai', review_status: 'reviewed' }],
    menuAliases: [{ menu_id: 'T01', alias: 'Other name' }],
    variants: [{
      variant_id: 'T01-H', menu_id: 'T01', variant_type: 'homemade', variant_name: 'Homemade', servings: '1',
      cook_time_min: '15', steps: 'Mix\nand cook', review_status: 'reviewed',
    }],
    ingredients: [{ ingredient_name: 'A', is_basic_seasoning: '0', units_used: 'ก.', product_name: 'A', notes: '' }],
    recipes: [{
      variant_id: 'T01-H', line_no: '0', ingredient_name: 'A', quantity: '0.5', unit: 'ก.',
      is_basic_seasoning: '0', review_status: 'reviewed',
    }],
    products: [{
      ingredient_name: 'A', store: "Lotus's", product_name: 'A 500 ก.', brand: 'Brand', packQuantity: 500, packUnit: 'ก.', priceSatang: 1250,
      collected_date: '2026-12-16', product_url: 'https://www.lotuss.com/item', quality_tier: '3',
    }],
  };
}

test('loads into the real schema, escapes text, and can run twice', () => {
  const db = new DatabaseSync(':memory:');
  const sql = buildSeedSql(makeData(), schema);
  db.exec(sql);
  db.exec(`INSERT INTO price_reports (store, ingredient_name, product_name, product_url, price_satang, collected_date, reported_date)
    VALUES ('Tops', 'A', 'A', 'https://www.tops.co.th/a', 100, '2026-12-16', '2026-12-23')`);
  db.exec("INSERT INTO list_days VALUES ('00000000-0000-4000-8000-000000000000', '2026-12-23')");
  db.exec(sql);
  assert.equal(db.prepare('SELECT count(*) AS n FROM list_days').get().n, 1, 'reseeding keeps usage days');
  assert.equal(db.prepare('SELECT count(*) AS n FROM price_reports').get().n, 1, 'reseeding keeps price reports');
  assert.equal(db.prepare('SELECT name FROM menus').get().name, "Chef's menu; DROP");
  assert.deepEqual(db.prepare('SELECT menu_id, alias FROM menu_aliases').all().map((row) => ({ ...row })), [{ menu_id: 'T01', alias: 'Other name' }]);
  assert.equal(db.prepare('SELECT steps FROM variants').get().steps, 'Mix\nand cook');
  assert.equal(db.prepare('SELECT quantity FROM recipe_items').get().quantity, 0.5);
  const products = db.prepare('SELECT store, pack_quantity, price_satang, quality_tier FROM products').all();
  assert.deepEqual(products.map((row) => ({ ...row })), [{ store: "Lotus's", pack_quantity: 500, price_satang: 1250, quality_tier: 3 }]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('a blank quality tier is stored as NULL', () => {
  const db = new DatabaseSync(':memory:');
  const data = makeData();
  data.products[0].quality_tier = '';
  db.exec(buildSeedSql(data, schema));
  assert.equal(db.prepare('SELECT quality_tier FROM products').get().quality_tier, null);
  db.close();
});

test('the schema rejects a product whose unit differs from the ingredient', () => {
  const db = new DatabaseSync(':memory:');
  const data = makeData();
  data.products[0].packUnit = 'มล.';
  assert.throws(() => db.exec(buildSeedSql(data, schema)), /FOREIGN KEY/);
  db.close();
});
