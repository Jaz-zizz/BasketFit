import assert from 'node:assert/strict';
import test from 'node:test';
import { buildShoppingList as build } from './shopping-list.js';

const buildShoppingList = (recipeItems, products, options) => build(recipeItems, products, { storeOrder: ["Lotus's", 'Big C', 'Tops'], ...options });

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

const tiered = (name, price, quality_tier) => product(name, 100, price, { quality_tier, product_url: `https://www.lotuss.com/${name}-${price}` });
const need = (...names) => names.map((name) => recipe(name, 100));
const picks = ({ items }) => items.map(({ product: { price_satang }, upgraded }) => [price_satang, upgraded]);

test('TC-21, TC-22: a small budget gets the cheapest set and a larger one gets better products', () => {
  const products = [tiered('A', 1000, 1), tiered('A', 1500, 2), tiered('A', 3000, 3), tiered('B', 1000, 1), tiered('B', 1200, 2)];
  const list = (budgetSatang) => buildShoppingList(need('A', 'B'), products, { budgetSatang });
  assert.deepEqual(picks(list(2000)), [[1000, false], [1000, false]]);
  assert.deepEqual(picks(list(2200)), [[1000, false], [1200, true]]);
  assert.deepEqual(picks(list(4199)), [[1500, true], [1200, true]]);
  assert.deepEqual(picks(list(4200)), [[3000, true], [1200, true]]);
  assert.equal(list(4200).totalSatang, 4200);
});

test('over budget returns the cheapest set, not a partial or upgraded one', () => {
  const list = buildShoppingList(need('A', 'B'), [tiered('A', 1000, 1), tiered('A', 1100, 3), tiered('B', 1000, 1)], { budgetSatang: 1999 });
  assert.deepEqual(picks(list), [[1000, false], [1000, false]]);
  assert.equal(list.totalSatang, 2000);
});

test('products without a tier are never upgraded', () => {
  const list = buildShoppingList(need('A', 'B'), [tiered('A', 1000, null), tiered('A', 1100, 3), tiered('B', 1000, 1), tiered('B', 1100, null)], { budgetSatang: 99999 });
  assert.deepEqual(picks(list), [[1000, false], [1000, false]]);
});

test('TC-27: an owned item leaves the total and its share of the budget upgrades another', () => {
  const products = [tiered('A', 1000, 1), tiered('B', 1000, 1), tiered('B', 1900, 3)];
  const list = buildShoppingList(need('A', 'B'), products, { budgetSatang: 2000, owned: new Set(['A']) });
  assert.deepEqual(picks(list), [[1000, false], [1900, true]]);
  assert.equal(list.totalSatang, 1900);
  assert.equal(buildShoppingList(need('A'), products, { budgetSatang: 1, owned: new Set(['A']) }).totalSatang, 0);
});

test('matches an exhaustive search and does not depend on product order', () => {
  let seed = 7;
  const random = (max) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let round = 0; round < 300; round += 1) {
    const names = ['A', 'B', 'C', 'D', 'E'].slice(0, 1 + random(5));
    const products = names.flatMap((name) => [1, 2, 3].slice(0, 1 + random(3)).map((_, index) => tiered(name, 500 + index + random(20) * 100, 1 + random(3))));
    const budgetSatang = 1000 + random(9000);
    const list = buildShoppingList(need(...names), products, { budgetSatang });
    let best = null;
    let sets = [[]];
    for (const name of names) sets = sets.flatMap((set) => products.filter((p) => p.ingredient_name === name).map((p) => [...set, p]));
    for (const set of sets) {
      const cost = set.reduce((sum, p) => sum + p.price_satang, 0);
      const score = set.reduce((sum, p) => sum + p.quality_tier, 0);
      if (cost <= budgetSatang && (!best || score > best.score || (score === best.score && cost < best.cost))) best = { score, cost };
    }
    if (best) {
      assert.deepEqual({ score: list.items.reduce((sum, item) => sum + item.product.quality_tier, 0), cost: list.totalSatang }, best);
    } else {
      assert.ok(list.totalSatang > budgetSatang && list.items.every(({ upgraded }) => !upgraded));
    }
    assert.deepEqual(buildShoppingList(need(...names), [...products].reverse(), { budgetSatang }), list);
  }
});

test('a weighed item is charged for every started 100 g', () => {
  const cost = (needed) => buildShoppingList([recipe('A', needed)], [product('A', 100, 1250, { sold_by_weight: 1 })]).items[0].costSatang;
  assert.deepEqual([5, 100, 101, 250].map(cost), [1250, 1250, 2500, 3750]);
});
