import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildSeedSql } from '../scripts/build-seed.mjs';
import worker from './index.js';

const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

const variant = (variant_id, menu_id, variant_type = 'homemade') => ({
  variant_id, menu_id, variant_type, variant_name: variant_id, servings: '1', cook_time_min: '10', steps: 'Cook', review_status: 'reviewed',
});
const ingredient = (ingredient_name, is_basic_seasoning = '0') => ({
  ingredient_name, is_basic_seasoning, units_used: 'ก.', product_name: ingredient_name, notes: '',
});
const recipe = (variant_id, line_no, ingredient_name, quantity, is_basic_seasoning = '0') => ({
  variant_id, line_no, ingredient_name, quantity, unit: 'ก.', is_basic_seasoning, review_status: 'reviewed',
});
const product = (ingredient_name, store, host, packQuantity, priceSatang) => ({
  ingredient_name, store, product_name: `${ingredient_name} ${store}`, brand: 'Brand', packQuantity, packUnit: 'ก.',
  priceSatang, collected_date: '2026-12-16', product_url: `https://${host}/${packQuantity}`,
});

const db = new DatabaseSync(':memory:');
db.exec(buildSeedSql({
  menus: ['T01', 'T02', 'T03', 'T04', 'T05', 'T06'].map((menu_id) => ({ menu_id, name: `Menu ${menu_id}`, cuisine: 'thai', review_status: 'reviewed' })),
  menuAliases: [{ menu_id: 'T01', alias: 'Other name' }],
  variants: [variant('T01-H', 'T01'), variant('T02-H', 'T02'), variant('T02-R', 'T02', 'ready_made'), variant('T03-H', 'T03'),
    variant('T04-H', 'T04'), variant('T04-R', 'T04', 'ready_made'), variant('T05-H', 'T05'), variant('T05-R', 'T05', 'ready_made'), variant('T06-H', 'T06')],
  ingredients: [ingredient('Pork'), ingredient('Unpriced'), ingredient('Rice'), ingredient('Salt', '1')],
  recipes: [
    recipe('T01-H', '1', 'Pork', '250'), recipe('T01-H', '2', 'Salt', '5', '1'),
    recipe('T02-H', '1', 'Unpriced', '10'), recipe('T02-R', '1', 'Pork', '100'), recipe('T03-H', '1', 'Unpriced', '10'),
    recipe('T04-H', '1', 'Pork', '400'), recipe('T04-R', '1', 'Pork', '100'), recipe('T05-H', '1', 'Pork', '100'), recipe('T05-R', '1', 'Pork', '150'),
    recipe('T06-H', '1', 'Rice', '100'),
  ],
  products: [product('Pork', "Lotus's", 'www.lotuss.com', 200, 3500), product('Pork', 'Tops', 'www.tops.co.th', 500, 6000),
    { ...product('Rice', "Lotus's", 'www.lotuss.com', 100, 2000), quality_tier: '1' }, { ...product('Rice', 'Tops', 'www.tops.co.th', 100, 5000), quality_tier: '3' }],
}, schema));

// The subset of the D1 API that the Worker uses, backed by the real schema.
const DB = {
  prepare: (sql) => ({ sql, values: [], bind: (...values) => ({ sql, values }) }),
  batch: async (statements) => statements.map(({ sql, values }) => ({ results: db.prepare(sql).all(...values).map((row) => ({ ...row })) })),
};

async function call(query, { method = 'GET', path = '/api/shopping-list', env = { DB } } = {}) {
  const response = await worker.fetch(new Request(`http://localhost${path}?${new URLSearchParams(query)}`, { method }), env);
  return { status: response.status, headers: response.headers, body: await response.json() };
}

test('lists menus and marks those that cannot be priced', async () => {
  const { status, body } = await call({}, { path: '/api/menus' });
  assert.equal(status, 200);
  assert.deepEqual(body.menus.map((menu) => [menu.menuId, menu.priceComplete]), [['T01', true], ['T02', true], ['T03', false], ['T04', true], ['T05', true], ['T06', true]]);
  assert.deepEqual(body.menus[0], { menuId: 'T01', name: 'Menu T01', cuisine: 'thai', aliases: ['Other name'], priceComplete: true });
});

test('returns the list with pack, store, date, and link for every priced item', async () => {
  const { status, body } = await call({ menu_id: 'T01', budget: '100.50' });
  assert.equal(status, 200);
  assert.equal(body.budgetSatang, 10050);
  assert.equal(body.totalSatang, 6000);
  assert.deepEqual(body.items, [{
    ingredientName: 'Pork', neededQuantity: 250, unit: 'ก.', packs: 1, costSatang: 6000, leftoverQuantity: 250,
    productName: 'Pork Tops', brand: 'Brand', store: 'Tops', packQuantity: 500, soldByWeight: false, packPriceSatang: 6000,
    collectedDate: '2026-12-16', productUrl: 'https://www.tops.co.th/500', qualityTier: null, upgraded: false,
    storePicked: false,
    storeOptions: [
      { store: "Lotus's", costSatang: 7000, packs: 2, productName: "Pork Lotus's", brand: 'Brand', packQuantity: 200, soldByWeight: false, collectedDate: '2026-12-16' },
      { store: 'Tops', costSatang: 6000, packs: 1, productName: 'Pork Tops', brand: 'Brand', packQuantity: 500, soldByWeight: false, collectedDate: '2026-12-16' },
    ],
  }]);
  assert.deepEqual(body.pantryItems, [{ ingredientName: 'Salt', neededQuantity: 5, unit: 'ก.' }]);
});

test('defaults to a fully priced variant and honours an explicit choice', async () => {
  const automatic = await call({ menu_id: 'T02', budget: '100' });
  assert.equal(automatic.body.variantId, 'T02-R');
  assert.deepEqual(automatic.body.variants.map((item) => item.priceComplete), [false, true]);
  const explicit = await call({ menu_id: 'T02', variant_id: 'T02-H', budget: '100' });
  assert.equal(explicit.status, 409);
});

test('defaults to the cheapest fully priced variant, keeping the first on a tie', async () => {
  const cheapest = (await call({ menu_id: 'T04', budget: '100' })).body;
  assert.deepEqual([cheapest.variantId, cheapest.totalSatang], ['T04-R', 3500]);
  assert.equal((await call({ menu_id: 'T04', variant_id: 'T04-H', budget: '100' })).body.totalSatang, 6000);
  assert.equal((await call({ menu_id: 'T05', budget: '100' })).body.variantId, 'T05-H');
});

test('owned items stay in the list but leave the total; invalid names are rejected', async () => {
  const { body } = await call({ menu_id: 'T01', budget: '100', owned: 'Pork' });
  assert.deepEqual([body.items.length, body.totalSatang], [1, 0]);
  assert.equal((await call({ menu_id: 'T01', budget: '100', owned: 'Not in this menu' })).body.totalSatang, 6000);
  assert.equal((await call({ menu_id: 'T01', budget: '100', owned: '' })).body.error.code, 'INVALID_OWNED');
  assert.equal((await call({ menu_id: 'T01', budget: '100', owned: 'x'.repeat(101) })).status, 400);
  assert.equal((await call([['menu_id', 'T01'], ['budget', '100'], ...Array.from({ length: 21 }, (_, i) => ['owned', `x${i}`])])).status, 400);
});

test('TC-45, TC-46: a picked store is used at the price shown, in both modes, and never upgraded', async () => {
  const pick = async (query) => {
    const { body } = await call({ menu_id: 'T06', ...query });
    return [body.items[0].store, body.totalSatang, body.items[0].storePicked, body.items[0].upgraded];
  };
  for (const mode of ['cheapest', 'best']) {
    assert.deepEqual(await pick({ budget: '100', mode, store: 'Rice:Tops' }), ['Tops', 5000, true, false]);
    assert.deepEqual(await pick({ budget: '100', mode, store: "Rice:Lotus's" }), ["Lotus's", 2000, true, false]);
    // Over budget is reported, not silently replaced by another store.
    assert.deepEqual(await pick({ budget: '30', mode, store: 'Rice:Tops' }), ['Tops', 5000, true, false]);
  }
  // No price at Big C, or an ingredient that is not in this menu: the app chooses as usual.
  assert.deepEqual(await pick({ budget: '100', store: 'Rice:Big C' }), ["Lotus's", 2000, false, false]);
  assert.deepEqual(await pick({ budget: '100', store: 'Other:Tops' }), ["Lotus's", 2000, false, false]);
  for (const store of ['', 'Rice', ':Tops', 'Rice:', 'Rice:Makro', `${'x'.repeat(101)}:Tops`]) {
    assert.equal((await call({ menu_id: 'T06', budget: '100', store })).body.error.code, 'INVALID_STORE', store);
  }
});

test('TC-42, TC-44: cheapest is the default and ignores spare budget; best upgrades only within it', async () => {
  const pick = async (query) => {
    const { body } = await call({ menu_id: 'T06', ...query });
    return [body.mode, body.totalSatang, body.items[0].upgraded];
  };
  assert.deepEqual(await pick({ budget: '500' }), ['cheapest', 2000, false]);
  assert.deepEqual(await pick({ budget: '500', mode: 'cheapest' }), ['cheapest', 2000, false]);
  assert.deepEqual(await pick({ budget: '50', mode: 'best' }), ['best', 5000, true]);
  assert.deepEqual(await pick({ budget: '49.99', mode: 'best' }), ['best', 2000, false]);
  assert.deepEqual(await pick({ budget: '10', mode: 'best' }), ['best', 2000, false]);
  for (const mode of ['', 'BEST', 'premium']) {
    assert.equal((await call({ menu_id: 'T06', budget: '500', mode })).body.error.code, 'INVALID_MODE');
  }
});

test('TC-16: a menu without full prices returns no list or total', async () => {
  const { status, body } = await call({ menu_id: 'T03', budget: '100' });
  assert.equal(status, 409);
  assert.deepEqual(body, { error: { code: 'PRICE_INCOMPLETE', message: 'เมนูนี้ยังไม่มีราคาครบ', missingIngredients: ['Unpriced'] } });
});

test('rejects invalid input with 400 and a Thai message', async () => {
  for (const budget of ['', '0', '0.00', '-1', '1.234', '1,000', '1e3', 'abc', '9'.repeat(30)]) {
    const { status, body } = await call({ menu_id: 'T01', budget });
    assert.equal(status, 400, budget);
    assert.equal(body.error.code, 'INVALID_BUDGET');
    assert.match(body.error.message, /[ก-๙]/);
  }
  assert.equal((await call({ menu_id: 'T01' })).status, 400);
  assert.equal((await call({ budget: '100' })).body.error.code, 'INVALID_MENU_ID');
  assert.equal((await call({ menu_id: "T01' OR 1=1", budget: '100' })).status, 400);
  assert.equal((await call({ menu_id: 'T01', variant_id: '', budget: '100' })).status, 400);
});

test('returns 404 for unknown menus, variants of another menu, and paths; 405 for other methods', async () => {
  assert.equal((await call({ menu_id: 'T99', budget: '100' })).body.error.code, 'MENU_NOT_FOUND');
  assert.equal((await call({ menu_id: 'T01', variant_id: 'T02-R', budget: '100' })).body.error.code, 'VARIANT_NOT_FOUND');
  assert.equal((await call({}, { path: '/api/plan' })).status, 404);
  const post = await call({}, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET');
});

test('hides internal details when the database fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  const failing = { DB: { ...DB, batch: async () => { throw new Error('secret detail'); } } };
  const { status, body } = await call({ menu_id: 'T01', budget: '100' }, { env: failing });
  assert.equal(status, 500);
  assert.doesNotMatch(JSON.stringify(body), /secret/);
});

async function report(body, { type = 'application/json', method = 'POST', path = '/api/price-reports' } = {}) {
  const response = await worker.fetch(new Request(`http://localhost${path}`, {
    method, headers: { 'Content-Type': type }, body: method === 'GET' ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }), { DB });
  return { status: response.status, body: await response.json() };
}

test('TC-29, TC-30: a report copies the product, counts repeats, and stores nothing else the client sends', async () => {
  const target = { ingredientName: 'Pork', productUrl: 'https://www.tops.co.th/500' };
  assert.deepEqual(await report({ ...target, email: 'a@example.com', store: 'Fake' }), { status: 201, body: { reported: true } });
  assert.equal((await report(target)).status, 201);
  const rows = db.prepare('SELECT * FROM price_reports').all().map(({ id, reported_date, ...row }) => {
    assert.match(reported_date, /^\d{4}-\d{2}-\d{2}$/);
    return row;
  });
  assert.deepEqual(rows, [{
    store: 'Tops', ingredient_name: 'Pork', product_name: 'Pork Tops', product_url: 'https://www.tops.co.th/500',
    price_satang: 6000, collected_date: '2026-12-16', report_count: 2,
  }]);
});

test('rejects unusable reports without saving them', async () => {
  const before = db.prepare('SELECT count(*) AS n FROM price_reports').get().n;
  const target = { ingredientName: 'Pork', productUrl: 'https://www.tops.co.th/500' };
  for (const body of ['', 'not json', 'null', '[]', {}, { ...target, productUrl: '' }, { ...target, ingredientName: 5 }, { ...target, note: 'x'.repeat(2000) }]) {
    assert.equal((await report(body)).body.error.code, 'INVALID_REPORT');
  }
  assert.equal((await report(target, { type: 'text/plain' })).status, 400);
  assert.equal((await report({ ...target, productUrl: 'https://www.tops.co.th/other' })).status, 404);
  assert.equal((await report(target, { method: 'GET' })).status, 405);
  assert.equal(db.prepare('SELECT count(*) AS n FROM price_reports').get().n, before);
});

const random = (query) => call(query, { path: '/api/random-menu' });

test('TC-40: random menus fit the budget, are fully priced, and never repeat the excluded menu', async (t) => {
  // T03 has no full price; T01 costs 60 baht; T02, T04, and T05 cost 35 baht; T06 costs 20 baht.
  for (const [budget, expected] of [['100', ['T01', 'T02', 'T04', 'T05', 'T06']], ['60', ['T01', 'T02', 'T04', 'T05', 'T06']], ['59.99', ['T02', 'T04', 'T05', 'T06']], ['20', ['T06']]]) {
    const seen = [];
    for (let step = 0; step < expected.length; step += 1) {
      const mock = t.mock.method(Math, 'random', () => (step + 0.5) / expected.length);
      const { body } = await random({ budget });
      mock.mock.restore();
      assert.equal(body.matchCount, expected.length);
      seen.push(body.menu.menuId);
    }
    assert.deepEqual(seen, expected);
  }
  let previous = 'T06';
  for (let i = 0; i < 50; i += 1) {
    const { menuId } = (await random({ budget: '35', exclude: previous })).body.menu;
    assert.notEqual(menuId, previous);
    previous = menuId;
  }
  assert.equal((await random({ budget: '20', exclude: 'T06' })).body.menu.menuId, 'T06', 'the only match may repeat');
});

test('TC-41: a budget below every menu returns no menu and the smallest budget needed', async () => {
  const { status, body } = await random({ budget: '19.99' });
  assert.equal(status, 200);
  assert.deepEqual(body, { menu: null, matchCount: 0, minimumBudgetSatang: 2000 });
  assert.equal((await random({ budget: '0' })).body.error.code, 'INVALID_BUDGET');
  assert.equal((await random({ budget: '100', exclude: "x' OR 1" })).body.error.code, 'INVALID_MENU_ID');
});

test('TC-35: stores only the random id and day, once a day, and counts returns within 7 days', async () => {
  const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
  const send = (body, options) => report(body, { path: '/api/list-days', ...options });
  assert.deepEqual(await send({ visitorId: id(1), name: 'x', menuId: 'T01' }), { status: 201, body: { recorded: true } });
  assert.equal((await send({ visitorId: id(1) })).status, 201);
  const rows = db.prepare('SELECT * FROM list_days').all();
  assert.equal(rows.length, 1);
  assert.deepEqual(Object.keys(rows[0]), ['visitor_id', 'list_date']);
  assert.match(rows[0].list_date, /^\d{4}-\d{2}-\d{2}$/);
  for (const body of ['x', 'null', {}, { visitorId: 5 }, { visitorId: 'a@example.com' }, { visitorId: id(1).toUpperCase().replace('4000', '1000') }]) {
    assert.equal((await send(body)).body.error.code, 'INVALID_VISITOR_ID');
  }
  assert.equal((await send({ visitorId: id(2) }, { type: 'text/plain' })).status, 400);
  assert.equal((await send({}, { method: 'GET' })).status, 405);

  db.exec('DELETE FROM list_days');
  const summary = () => ({ ...db.prepare('SELECT * FROM repeat_use').get() });
  assert.deepEqual(summary(), { visitors: 0, repeat_visitors: 0 });
  const add = db.prepare('INSERT INTO list_days VALUES (?, ?)');
  // Visitor 1 returns on day 3, 2 after exactly 7 days, 3 after 8 days, 4 never, 5 late and then again soon.
  for (const [n, days] of [[1, ['2026-12-28', '2026-12-30']], [2, ['2026-12-28', '2027-01-04']], [3, ['2026-12-28', '2027-01-05']], [4, ['2026-12-28']], [5, ['2026-12-01', '2026-12-28', '2026-12-29']]]) {
    for (const day of days) add.run(id(n), day);
  }
  assert.deepEqual(summary(), { visitors: 5, repeat_visitors: 3 });
});

test('v6 TC-12: servings multiply the amount needed before rounding up to packs', async () => {
  const one = (await call({ menu_id: 'T01', budget: '500' })).body;
  const three = (await call({ menu_id: 'T01', budget: '500', servings: '3' })).body;
  assert.deepEqual([one.servings, one.items[0].neededQuantity, one.totalSatang], [1, 250, 6000]);
  // 750 g is 2 packs of 500 g, not 3 times the single-serving price.
  assert.deepEqual([three.servings, three.items[0].neededQuantity, three.items[0].packs, three.totalSatang], [3, 750, 2, 12000]);
  assert.equal(three.pantryItems[0].neededQuantity, 15);
  assert.equal((await call({ menu_id: 'T06', budget: '100', servings: '2', mode: 'best' })).body.totalSatang, 10000);
});

test('servings outside 1 to 10 are rejected', async () => {
  for (const servings of ['0', '-1', '11', '1.5', '', 'x', '02']) {
    for (const path of ['/api/shopping-list', '/api/random-menu']) {
      assert.equal((await call({ menu_id: 'T01', budget: '100', servings }, { path })).body.error?.code, 'INVALID_SERVINGS', `${path} ${servings}`);
    }
  }
  assert.equal((await call({ menu_id: 'T01', budget: '100', servings: '10' })).status, 200);
});

test('random menus fit the budget for the chosen servings', async () => {
  const one = (await call({ budget: '1000' }, { path: '/api/random-menu' })).body.minimumBudgetSatang;
  const ten = (await call({ budget: '1000', servings: '10' }, { path: '/api/random-menu' })).body.minimumBudgetSatang;
  // Cheapest for 1: 100 g rice. For 10: 1,000 g pork in two 500 g packs.
  assert.deepEqual([one, ten], [2000, 12000]);
});
