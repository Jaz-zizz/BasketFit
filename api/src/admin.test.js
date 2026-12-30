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
  db.exec(`INSERT INTO products VALUES (1, 'Main 1', 'Tops', 'Main 1 pack', 'Brand', 100, 'ก.', 5000, '2026-12-16', 'https://www.tops.co.th/1', NULL)`);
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
