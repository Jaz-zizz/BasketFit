import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from './index.js';

const PASSWORD = 'test-only-password-1234';
const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');

function setup() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  db.exec("INSERT INTO menus VALUES ('T09', 'Old menu', 'thai', NULL, 'reviewed'); INSERT INTO menu_aliases VALUES ('T09', 'Old alias');");
  const ingredient = db.prepare("INSERT INTO ingredients VALUES (?, ?, 'ก.', ?, NULL)");
  for (let i = 1; i <= 11; i += 1) ingredient.run(`Main ${i}`, 0, `Main ${i}`);
  ingredient.run('Salt', 1, 'Salt');
  db.exec(`INSERT INTO products VALUES (1, 'Main 1', 'Tops', 'Main 1 pack', 'Brand', 100, 'ก.', 5000, '2026-12-16', 'https://www.tops.co.th/1', NULL, 0)`);
  // D1 runs a batch as one transaction.
  const DB = {
    prepare: (sql) => ({ sql, values: [], bind: (...values) => ({ sql, values }) }),
    batch: async (statements) => {
      db.exec('BEGIN');
      try {
        const results = statements.map(({ sql, values }) => ({ results: db.prepare(sql).all(...values) }));
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB, ADMIN_PASSWORD: PASSWORD };
  const call = async (path, { method = 'POST', body, cookie, contentType = 'application/json' } = {}) => {
    const response = await worker.fetch(new Request(`https://localhost${path}`, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': contentType }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json(), setCookie: response.headers.get('Set-Cookie') };
  };
  const login = async () => (await call('/api/admin/login', { body: { password: PASSWORD } })).setCookie.split(';')[0];
  return { db, env, call, login };
}

const menu = (changes = {}) => ({
  name: 'New menu', cuisine: 'thai', dishType: 'savory', cookTimeMin: 10, steps: 'Cook', aliases: ['Nickname'],
  items: [{ ingredientName: 'Main 1', quantity: 150 }, { ingredientName: 'Salt', quantity: 1 }], ...changes,
});

test('admin login: every admin route rejects missing, forged, and expired sessions', async (t) => {
  const { db, call, login } = setup();
  const cookie = await login();
  const forged = cookie.replace(/.$/, (last) => (last === '0' ? '1' : '0'));
  const extended = cookie.replace(/=\d+/, '=99999999999');
  for (const bad of [undefined, forged, extended, 'basketfit_admin=1.abc']) {
    assert.equal((await call('/api/admin/data', { method: 'GET', cookie: bad })).status, 401);
    assert.equal((await call('/api/admin/menus', { body: menu(), cookie: bad })).status, 401);
    assert.equal((await call('/api/admin/prices', { body: { productId: 1, price: '1', previousPriceSatang: 5000 }, cookie: bad })).status, 401);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM menus').get().n, 1);
  assert.equal(db.prepare('SELECT price_satang FROM products').get().price_satang, 5000);
  assert.equal((await call('/api/admin/data', { method: 'GET', cookie })).status, 200);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 13 * 60 * 60 * 1000 });
  assert.equal((await call('/api/admin/data', { method: 'GET', cookie })).status, 401);
});

test('admin login: wrong passwords fail and the cookie is protected', async () => {
  const { env, call } = setup();
  for (const password of ['', 'wrong', `${PASSWORD} `, 1, null, 'x'.repeat(500)]) {
    const result = await call('/api/admin/login', { body: { password } });
    assert.deepEqual([result.status, result.setCookie], [401, null]);
  }
  const { setCookie } = await call('/api/admin/login', { body: { password: PASSWORD } });
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict']) assert.ok(setCookie.includes(part));
  assert.ok(!setCookie.includes(PASSWORD));
  for (const weak of [undefined, '', 'short']) {
    env.ADMIN_PASSWORD = weak;
    assert.equal((await call('/api/admin/login', { body: { password: weak ?? '' } })).status, 503);
  }
});

test('changing the password ends existing sessions', async () => {
  const { env, call, login } = setup();
  const cookie = await login();
  env.ADMIN_PASSWORD = 'another-long-password-5678';
  assert.equal((await call('/api/admin/data', { method: 'GET', cookie })).status, 401);
});

test('editing a price updates the date and the shopping list', async () => {
  const { call, login } = setup();
  const cookie = await login();
  await call('/api/admin/menus', { cookie, body: menu() });
  const list = () => call('/api/shopping-list?menu_id=T10&budget=500', { method: 'GET' });
  assert.equal((await list()).body.totalSatang, 10000);
  const saved = await call('/api/admin/prices', { cookie, body: { productId: 1, price: '62.50', previousPriceSatang: 5000 } });
  const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  assert.deepEqual(saved.body, { productId: 1, priceSatang: 6250, collectedDate: today });
  const after = (await list()).body;
  assert.deepEqual([after.totalSatang, after.items[0].collectedDate], [12500, today]);
});

test('bad, stale, and unknown price edits change nothing', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const save = async (body) => (await call('/api/admin/prices', { cookie, body: { productId: 1, previousPriceSatang: 5000, ...body } })).status;
  for (const price of ['-1', '0', '', '1.234', 'abc', 10, null]) assert.equal(await save({ price }), 400);
  assert.equal(await save({ price: '10', previousPriceSatang: 4000 }), 409);
  assert.equal(await save({ price: '10', productId: 99 }), 404);
  assert.deepEqual({ ...db.prepare('SELECT price_satang, collected_date FROM products').get() }, { price_satang: 5000, collected_date: '2026-12-16' });
});

test('a new menu appears to users at once with the next id', async () => {
  const { call, login } = setup();
  const cookie = await login();
  assert.deepEqual(await call('/api/admin/menus', { cookie, body: menu() }), { status: 201, body: { menuId: 'T10', name: 'New menu' }, setCookie: null });
  assert.equal((await call('/api/admin/menus', { cookie, body: menu({ name: 'Foreign', cuisine: 'international', aliases: [] }) })).body.menuId, 'F01');
  const { menus } = (await call('/api/menus', { method: 'GET' })).body;
  assert.deepEqual(menus.find(({ menuId }) => menuId === 'T10'), { menuId: 'T10', name: 'New menu', cuisine: 'thai', aliases: ['Nickname'], priceComplete: true });
  const { body } = await call('/api/shopping-list?menu_id=T10&budget=500', { method: 'GET' });
  assert.deepEqual([body.items[0].neededQuantity, body.items[0].packs, body.pantryItems.length], [150, 2, 1]);
});

test('at most 10 main ingredients, not counting basic seasonings', async () => {
  const { call, login } = setup();
  const cookie = await login();
  const items = (count) => [...Array.from({ length: count }, (_, i) => ({ ingredientName: `Main ${i + 1}`, quantity: 1 })), { ingredientName: 'Salt', quantity: 1 }];
  assert.equal((await call('/api/admin/menus', { cookie, body: menu({ items: items(11) }) })).status, 400);
  assert.equal((await call('/api/admin/menus', { cookie, body: menu({ items: items(10) }) })).status, 201);
});

test('invalid menus are rejected and save nothing', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const main = { ingredientName: 'Main 1', quantity: 1 };
  const cases = [
    { name: ' ' }, { cuisine: 'toString' }, { dishType: 'drink' }, { cookTimeMin: 0 }, { cookTimeMin: 1.5 }, { steps: '' }, { aliases: 'x' },
    { aliases: ['A', 'A'] }, { aliases: ['New menu'] }, { items: [] }, { items: [null] }, { items: [{ ...main, quantity: -1 }] }, { items: [{ ...main, quantity: '1' }] },
    { items: [main, main] }, { items: [{ ingredientName: 'Unknown', quantity: 1 }] }, { items: [{ ingredientName: 'Salt', quantity: 1 }] },
  ];
  for (const change of cases) assert.equal((await call('/api/admin/menus', { cookie, body: menu(change) })).status, 400, JSON.stringify(change));
  assert.equal((await call('/api/admin/menus', { cookie, body: null })).status, 400);
  assert.equal((await call('/api/admin/menus', { cookie, body: menu(), contentType: 'text/plain' })).status, 400);
  for (const change of [{ name: 'Old menu' }, { name: 'Old alias' }, { aliases: ['Old menu'] }]) {
    assert.equal((await call('/api/admin/menus', { cookie, body: menu(change) })).status, 409);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM menus').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM recipe_items').get().n, 0);
});

const product = (changes = {}) => ({
  ingredientName: 'Main 2', store: 'Big C', productName: 'Main 2 pack', brand: '', packQuantity: 100, price: '20', qualityTier: null,
  productUrl: 'https://www.bigc.co.th/product/main-2.1', ...changes,
});

test('adding the missing product makes a menu selectable, deleting it undoes that', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  await call('/api/admin/menus', { cookie, body: menu({ items: [{ ingredientName: 'Main 2', quantity: 150 }] }) });
  const priced = async () => (await call('/api/menus', { method: 'GET' })).body.menus.find(({ menuId }) => menuId === 'T10').priceComplete;
  assert.equal(await priced(), false);
  const added = await call('/api/admin/products', { cookie, body: product() });
  assert.equal(added.status, 201);
  assert.equal(await priced(), true);
  assert.equal((await call('/api/shopping-list?menu_id=T10&budget=500', { method: 'GET' })).body.totalSatang, 4000);
  const saved = db.prepare('SELECT pack_unit, brand FROM products WHERE id = ?').get(added.body.productId);
  assert.deepEqual({ ...saved }, { pack_unit: 'ก.', brand: '-' });
  assert.equal((await call('/api/admin/products', { cookie, body: product() })).status, 409);
  assert.equal((await call('/api/admin/delete-product', { cookie, body: { productId: added.body.productId } })).status, 200);
  assert.equal(await priced(), false);
  assert.equal((await call('/api/admin/delete-product', { cookie, body: { productId: added.body.productId } })).status, 404);
});

test('invalid products save nothing', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const cases = [{ ingredientName: 'Unknown' }, { store: 'Makro' }, { store: 'toString' }, { productName: '' }, { packQuantity: 0 }, { packQuantity: '1' }, { price: '-1' }, { price: 20 },
    { qualityTier: 4 }, ...['x', 'javascript:alert(1)', 'http://www.bigc.co.th/product/1', 'https://www.tops.co.th/th/x', 'https://bigc.co.th.evil.com/product/1', 'https://evilbigc.co.th/product/1',
      'https://www.bigc.co.th/', 'https://www.bigc.co.th/category/ham'].map((productUrl) => ({ productUrl }))];
  for (const change of cases) assert.equal((await call('/api/admin/products', { cookie, body: product(change) })).status, 400, JSON.stringify(change));
  assert.equal(db.prepare('SELECT count(*) AS n FROM products').get().n, 1);
});

const ROUTES = [['products', product()], ['edit-product', {}], ['delete-product', { productId: 1 }], ['edit-menu', {}], ['delete-menu', { menuId: 'T09' }],
  ['ingredients', { name: 'X', unit: 'ก.' }], ['edit-ingredient', { name: 'Main 1', newName: 'X', unit: 'ก.' }], ['delete-ingredient', { name: 'Main 11' }],
  ['stores', { name: 'X', url: 'https://x.com' }], ['edit-store', { name: 'Tops', newName: 'X', url: 'https://x.com' }], ['delete-store', { name: 'Big C' }]];

const dump = (db) => JSON.stringify(['menus', 'menu_aliases', 'variants', 'recipe_items', 'ingredients', 'products', 'stores'].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));

test('every route that changes data needs a login and rejects an empty body without changing anything', async () => {
  const { db, call, login } = setup();
  const before = dump(db);
  for (const [path, body] of ROUTES) assert.equal((await call(`/api/admin/${path}`, { body })).status, 401, path);
  assert.equal((await call('/api/admin/menu?menu_id=T09', { method: 'GET' })).status, 401);
  const cookie = await login();
  for (const [path] of ROUTES) for (const body of [{}, null, [], 'x']) assert.equal((await call(`/api/admin/${path}`, { cookie, body })).status, 400, path);
  assert.equal(dump(db), before);
});

test('TC-45: any menu can be edited and deleted, and users see it at once', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  await call('/api/admin/menus', { cookie, body: menu() });
  // A second way to cook it must stay untouched.
  db.exec("INSERT INTO variants VALUES ('T10-R', 'T10', 'ready_made', 'Ready', 1, 5, 'Open', 'reviewed'); INSERT INTO recipe_items VALUES ('T10-R', 1, 'Main 2', 7, 'ก.', 0, 'reviewed'); UPDATE menus SET dish_type = NULL");
  const loaded = (await call('/api/admin/menu?menu_id=T10', { method: 'GET', cookie })).body;
  assert.deepEqual([loaded.name, loaded.dishType, loaded.aliases, loaded.variants.map(({ variantId, items }) => [variantId, items])], ['New menu', null, ['Nickname'], [
    ['T10-H', [{ ingredientName: 'Main 1', quantity: 150 }, { ingredientName: 'Salt', quantity: 1 }]], ['T10-R', [{ ingredientName: 'Main 2', quantity: 7 }]],
  ]]);
  const edit = (changes) => call('/api/admin/edit-menu', { cookie, body: { menuId: 'T10', variantId: 'T10-H', ...menu({ dishType: null, ...changes }) } });
  // Keeping its own name and alias is not a clash.
  assert.equal((await edit({ aliases: ['Nickname', 'Second'], items: [{ ingredientName: 'Main 1', quantity: 250 }] })).status, 200);
  const { body } = await call('/api/shopping-list?menu_id=T10&budget=500&variant_id=T10-H', { method: 'GET' });
  assert.deepEqual([body.items[0].neededQuantity, body.totalSatang, body.pantryItems], [250, 15000, []]);
  assert.equal(db.prepare("SELECT quantity FROM recipe_items WHERE variant_id = 'T10-R'").get().quantity, 7);
  const before = dump(db);
  for (const [changes, status] of [[{ name: 'Old menu' }, 409], [{ aliases: ['Old alias'] }, 409], [{ items: [] }, 400], [{ dishType: 'drink' }, 400],
    [{ variantId: 'T09-H' }, 404], [{ menuId: 'T09' }, 404], [{ items: [{ ingredientName: 'Unknown', quantity: 1 }] }, 400]]) {
    assert.equal((await edit(changes)).status, status, JSON.stringify(changes));
  }
  assert.equal(dump(db), before);

  for (const menuId of ['T09', 'T10']) assert.equal((await call('/api/admin/delete-menu', { cookie, body: { menuId } })).status, 200);
  assert.equal((await call('/api/admin/delete-menu', { cookie, body: { menuId: 'T10' } })).status, 404);
  assert.deepEqual(['menus', 'menu_aliases', 'variants', 'recipe_items'].map((table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n), [0, 0, 0, 0]);
});

test('a product can be edited without touching its price or date', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const edit = (changes) => call('/api/admin/edit-product', { cookie, body: { productId: 1, productName: 'Renamed', brand: '', packQuantity: 250, qualityTier: 2, productUrl: 'https://www.tops.co.th/2', ...changes } });
  assert.equal((await edit({})).status, 200);
  const row = () => ({ ...db.prepare('SELECT product_name, brand, pack_quantity, price_satang, collected_date, product_url, quality_tier FROM products WHERE id = 1').get() });
  assert.deepEqual(row(), { product_name: 'Renamed', brand: '-', pack_quantity: 250, price_satang: 5000, collected_date: '2026-12-16', product_url: 'https://www.tops.co.th/2', quality_tier: 2 });
  for (const changes of [{ productName: '' }, { packQuantity: 0 }, { qualityTier: 9 }, { productUrl: 'https://www.bigc.co.th/product/1' }]) assert.equal((await edit(changes)).status, 400);
  assert.equal((await edit({ productId: 99 })).status, 404);
  // An old category link may stay while another field is fixed, but cannot be newly entered.
  db.exec("UPDATE products SET product_url = 'https://www.tops.co.th/category/x'");
  assert.equal((await edit({ productName: 'Fixed', productUrl: 'https://www.tops.co.th/category/x' })).status, 200);
  assert.equal((await edit({ productUrl: 'https://www.tops.co.th/category/y' })).status, 400);
  await call('/api/admin/products', { cookie, body: product({ ingredientName: 'Main 1' }) });
  assert.equal((await edit({ productId: 2, productUrl: 'https://www.bigc.co.th/product/new' })).status, 200);
  await call('/api/admin/products', { cookie, body: product({ ingredientName: 'Main 1' }) });
  assert.equal((await edit({ productId: 2, productUrl: product().productUrl })).status, 409);
});

test('TC-44: ingredients can be added, renamed, and deleted only while nothing uses them', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const post = (path, body) => call(`/api/admin/${path}`, { cookie, body });
  await post('menus', menu());
  assert.equal((await post('ingredients', { name: 'Fresh', unit: 'ลูก' })).status, 201);
  assert.equal((await post('ingredients', { name: 'Fresh', unit: 'ก.' })).status, 409);
  assert.equal((await post('edit-ingredient', { name: 'Fresh', newName: 'Fresh 2', unit: 'ใบ' })).status, 200);
  assert.deepEqual({ ...db.prepare("SELECT standard_unit, is_basic_seasoning FROM ingredients WHERE ingredient_name = 'Fresh 2'").get() }, { standard_unit: 'ใบ', is_basic_seasoning: 0 });
  assert.equal((await post('delete-ingredient', { name: 'Fresh 2' })).status, 200);
  assert.equal((await post('delete-ingredient', { name: 'Fresh 2' })).status, 404);

  const blocked = await post('delete-ingredient', { name: 'Main 1' });
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error.message, /New menu.*1 รายการ/);
  assert.equal((await post('edit-ingredient', { name: 'Main 1', newName: 'Main 1', unit: 'ลูก' })).status, 409);
  assert.equal((await post('edit-ingredient', { name: 'Main 1', newName: 'Main 2', unit: 'ก.' })).status, 409);
  // A rename follows into recipes and products, so the list costs the same.
  assert.equal((await post('edit-ingredient', { name: 'Main 1', newName: 'Pork', unit: 'ก.' })).status, 200);
  const { body } = await call('/api/shopping-list?menu_id=T10&budget=500', { method: 'GET' });
  assert.deepEqual([body.items[0].ingredientName, body.totalSatang], ['Pork', 10000]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('there can be at most 100 ingredients', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  for (let i = 13; i <= 99; i += 1) db.exec(`INSERT INTO ingredients VALUES ('Extra ${i}', 0, 'ก.', 'x', NULL)`);
  assert.equal((await call('/api/admin/ingredients', { cookie, body: { name: 'Number 100', unit: 'ก.' } })).status, 201);
  assert.equal((await call('/api/admin/ingredients', { cookie, body: { name: 'Number 101', unit: 'ก.' } })).body.error.code, 'TOO_MANY_INGREDIENTS');
});

test('TC-42: stores can be added, edited, and deleted only without products', async () => {
  const { db, call, login } = setup();
  const cookie = await login();
  const post = (path, body) => call(`/api/admin/${path}`, { cookie, body });
  await post('menus', menu());
  const list = async (query = '') => (await call(`/api/shopping-list?menu_id=T10&budget=500${query}`, { method: 'GET' })).body;
  for (const bad of [{ name: 'A:B', url: 'https://a.com' }, { name: '', url: 'https://a.com' }, { name: 'A', url: 'http://a.com' }, { name: 'A', url: 'javascript:alert(1)' }, { name: 'A', url: 'https://u:p@a.com' }]) {
    assert.equal((await post('stores', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await post('stores', { name: 'Makro', url: 'https://www.makro.pro' })).status, 201);
  assert.equal((await post('stores', { name: 'Makro', url: 'https://www.makro.pro' })).status, 409);
  assert.deepEqual((await list()).stores, [{ store: 'Tops', url: 'https://www.tops.co.th/' }], 'stores without products are not offered');
  // Products of a new store must link to that store.
  const makro = product({ ingredientName: 'Main 1', store: 'Makro', price: '10', productUrl: 'https://www.makro.pro/p/1' });
  assert.equal((await post('products', { ...makro, productUrl: 'https://www.tops.co.th/p/1' })).status, 400);
  const { body: { productId } } = await post('products', makro);
  assert.deepEqual([(await list()).items[0].store, (await list()).totalSatang, (await list('&store=Main%201:Tops')).totalSatang], ['Makro', 2000, 10000]);

  assert.equal((await post('edit-store', { name: 'Makro', newName: 'Tops', url: 'https://www.makro.pro' })).status, 409);
  assert.equal((await post('edit-store', { name: 'Nowhere', newName: 'X', url: 'https://x.com' })).status, 404);
  assert.equal((await post('edit-store', { name: 'Makro', newName: 'Makro PRO', url: 'https://www.makro.pro/th' })).status, 200);
  assert.deepEqual([(await list()).items[0].store, (await list()).stores.at(-1)], ['Makro PRO', { store: 'Makro PRO', url: 'https://www.makro.pro/th' }]);

  const blocked = await post('delete-store', { name: 'Makro PRO' });
  assert.deepEqual([blocked.status, /1 รายการ/.test(blocked.body.error.message)], [409, true]);
  await post('delete-product', { productId });
  assert.equal((await post('delete-store', { name: 'Makro PRO' })).status, 200);
  assert.equal((await post('delete-store', { name: 'Makro PRO' })).status, 404);
  assert.equal(db.prepare('SELECT count(*) AS n FROM stores').get().n, 3);
});

test('the migrations keep every row of an older database', async () => {
  const [stores, soldByWeight] = await Promise.all(['stores', 'sold-by-weight'].map((name) => readFile(new URL(`../migrations/2027-01-${name}.sql`, import.meta.url), 'utf8')));
  const db = new DatabaseSync(':memory:');
  // The schema as it was before stores had their own table.
  db.exec(schema.replace(/CREATE TABLE stores[\s\S]*?;\nINSERT INTO stores[\s\S]*?;/, '')
    .replace('REFERENCES stores(name) ON UPDATE CASCADE', "CHECK (store IN ('Lotus''s', 'Big C', 'Tops'))")
    .replace(/ {4}sold_by_weight .*\n/, ''));
  db.exec(`INSERT INTO ingredients VALUES ('A', 0, 'ก.', 'A', NULL);
    INSERT INTO products VALUES (7, 'A', 'Lotus''s', 'A pack', 'Brand', 100, 'ก.', 5000, '2026-12-16', 'https://www.lotuss.com/1', 2)`);
  const before = { ...db.prepare('SELECT * FROM products').get() };
  db.exec(stores);
  db.exec(soldByWeight);
  assert.deepEqual({ ...db.prepare('SELECT * FROM products').get() }, { ...before, sold_by_weight: 0 });
  const fresh = new DatabaseSync(':memory:');
  fresh.exec(schema);
  const shape = (base) => ['products', 'stores'].flatMap((table) => [
    ...base.prepare(`SELECT * FROM pragma_table_info('${table}')`).all(), ...base.prepare(`SELECT * FROM pragma_foreign_key_list('${table}')`).all(),
  ]).map((row) => ({ ...row }));
  assert.deepEqual(shape(db), shape(fresh));
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
