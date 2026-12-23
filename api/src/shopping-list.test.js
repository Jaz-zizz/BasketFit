import assert from 'node:assert/strict';
import test from 'node:test';
import { buildShoppingList } from './shopping-list.js';

const recipe = (ingredient_name, quantity, overrides = {}) => ({
  ingredient_name, quantity, unit: 'ก.', is_basic_seasoning: 0, ...overrides,
});
const product = (ingredient_name, pack_quantity, price_satang, overrides = {}) => ({
  ingredient_name, store: "Lotus's", brand: 'Brand', pack_quantity, pack_unit: 'ก.', price_satang,
  collected_date: '2026-12-16', product_url: 'https://www.lotuss.com/item', ...overrides,
});

test('TC-13: rounds up to whole packs and charges the full pack price', () => {
  const { items, totalSatang } = buildShoppingList([recipe('A', 250)], [product('A', 200, 3550)]);
  assert.equal(items[0].packs, 2);
  assert.equal(items[0].costSatang, 7100);
  assert.equal(items[0].leftoverQuantity, 150);
  assert.equal(totalSatang, 7100);
});

test('buys exactly one pack when the need equals the pack size', () => {
  const { items } = buildShoppingList([recipe('A', 200)], [product('A', 200, 1000)]);
  assert.equal(items[0].packs, 1);
  assert.equal(items[0].leftoverQuantity, 0);
});

test('merges a repeated ingredient before rounding, without floating-point extra packs', () => {
  const { items } = buildShoppingList([recipe('A', 0.1), recipe('A', 0.2)], [product('A', 0.3, 1000)]);
  assert.equal(items.length, 1);
  assert.equal(items[0].neededQuantity, 0.3);
  assert.equal(items[0].packs, 1);
});

test('picks the lowest amount paid, not the lowest pack price', () => {
  const small = product('A', 100, 2000);
  const large = product('A', 500, 3500, { store: 'Tops', product_url: 'https://www.tops.co.th/item' });
  assert.equal(buildShoppingList([recipe('A', 200)], [small, large]).items[0].product, large);
  assert.equal(buildShoppingList([recipe('A', 100)], [small, large]).items[0].product, small);
});

test('breaks ties the same way whatever the input order', () => {
  const lotus = product('A', 100, 2000);
  const bigC = product('A', 100, 2000, { store: 'Big C', product_url: 'https://www.bigc.co.th/item' });
  for (const products of [[lotus, bigC], [bigC, lotus]]) {
    assert.equal(buildShoppingList([recipe('A', 50)], products).items[0].product, lotus);
  }
});

test('lists basic seasonings separately, unpriced and outside the total', () => {
  const result = buildShoppingList(
    [recipe('A', 50), recipe('น้ำปลา', 5, { unit: 'มล.', is_basic_seasoning: 1 })],
    [product('A', 100, 2000), product('น้ำปลา', 300, 1800, { pack_unit: 'มล.' })],
  );
  assert.deepEqual(result.pantryItems, [{ ingredientName: 'น้ำปลา', neededQuantity: 5, unit: 'มล.' }]);
  assert.equal(result.items.length, 1);
  assert.equal(result.totalSatang, 2000);
  assert.equal(result.complete, true);
});

test('gives no total when an ingredient has no price or only a price in another unit', () => {
  const result = buildShoppingList(
    [recipe('A', 50), recipe('B', 50), recipe('C', 3, { unit: 'แผ่น' })],
    [product('A', 100, 2000), product('C', 250, 2400)],
  );
  assert.equal(result.complete, false);
  assert.deepEqual(result.missingIngredients, ['B', 'C']);
  assert.equal(result.totalSatang, null);
});

test('a missing price for a basic seasoning does not block the menu', () => {
  const result = buildShoppingList([recipe('A', 50), recipe('เกลือ', 1, { is_basic_seasoning: 1 })], [product('A', 100, 2000)]);
  assert.equal(result.complete, true);
});

test('rejects invalid quantities, prices, and mixed units', () => {
  assert.throws(() => buildShoppingList([], []), RangeError);
  for (const quantity of [0, -1, NaN, '5']) assert.throws(() => buildShoppingList([recipe('A', quantity)], []), RangeError);
  for (const price of [0, -100, 10.5]) assert.throws(() => buildShoppingList([recipe('A', 1)], [product('A', 1, price)]), RangeError);
  assert.throws(() => buildShoppingList([recipe('A', 1)], [product('A', 0, 100)]), RangeError);
  assert.throws(() => buildShoppingList([recipe('A', 1), recipe('A', 1, { unit: 'มล.' })], []), /more than one unit/);
});
