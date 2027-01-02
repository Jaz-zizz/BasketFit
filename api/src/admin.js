import { errorResponse, json, parseBahtToSatang, readJson } from './http.js';

const SESSION_COOKIE = 'basketfit_admin';
const SESSION_SECONDS = 12 * 60 * 60;
// There is no limit on login attempts, so a short password would be guessable. Login stays off without a long one.
const MIN_PASSWORD_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 200;
const MAX_MENU_BODY_LENGTH = 20000;
const MAX_NAME_LENGTH = 100;
const MAX_STEPS_LENGTH = 2000;
const MAX_ALIASES = 10;
// Basic seasonings do not count toward the limit of 10 (AGENTS.md).
const MAX_MAIN_INGREDIENTS = 10;
const MAX_RECIPE_LINES = 20;
const MAX_QUANTITY = 100000;
const MAX_COOK_MINUTES = 1440;
const MENU_ID_PREFIX = { thai: 'T', international: 'F' };
const DISH_TYPES = ['savory', 'sweet'];
// Menus added or edited here keep this status until QA reviews them.
const DRAFT_STATUS = 'draft';
// Same limit as check-data, counting basic seasonings.
const MAX_INGREDIENTS = 100;
const MAX_UNIT_LENGTH = 20;
const MAX_STORES = 10;
const MAX_STORE_NAME_LENGTH = 50;
const QUALITY_TIERS = [1, 2, 3];
const MAX_URL_LENGTH = 500;
const NO_STORE = { 'Cache-Control': 'no-store' };

const encoder = new TextEncoder();

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(text) {
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function configuredPassword(env) {
  const password = env.ADMIN_PASSWORD;
  return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH ? password : null;
}

function signingKey(password) {
  return crypto.subtle.importKey('raw', encoder.encode(password), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function sign(password, text) {
  return toHex(await crypto.subtle.sign('HMAC', await signingKey(password), encoder.encode(text)));
}

// crypto.subtle.verify compares in constant time.
async function verify(password, text, signature) {
  return crypto.subtle.verify('HMAC', await signingKey(password), fromHex(signature), encoder.encode(text));
}

function sessionCookie(url, value, maxAge) {
  // Browsers other than Chrome drop Secure cookies on http://localhost.
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; Path=/api/admin; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

// The cookie is "<expiry in seconds>.<signature>". Changing the password ends every session.
async function isLoggedIn(request, env) {
  const password = configuredPassword(env);
  if (password === null) return false;
  const match = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=(\\d{1,12})\\.([0-9a-f]{64})(?:;|$)`).exec(request.headers.get('Cookie') ?? '');
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  return verify(password, `session:${match[1]}`, match[2]);
}

async function postLogin(url, db, request, env) {
  const expected = configuredPassword(env);
  if (expected === null) return errorResponse(503, 'ADMIN_NOT_CONFIGURED', 'ยังไม่ได้ตั้งรหัสผ่านแอดมินบนเซิร์ฟเวอร์');
  const { password } = await readJson(request) ?? {};
  const valid = typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH
    && await verify(expected, 'login', await sign(password || ' ', 'login'));
  if (!valid) return errorResponse(401, 'WRONG_PASSWORD', 'รหัสผ่านไม่ถูกต้อง', {}, NO_STORE);
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const value = `${expires}.${await sign(expected, `session:${expires}`)}`;
  return json({ loggedIn: true }, 200, { ...NO_STORE, 'Set-Cookie': sessionCookie(url, value, SESSION_SECONDS) });
}

function postLogout(url) {
  return json({ loggedIn: false }, 200, { ...NO_STORE, 'Set-Cookie': sessionCookie(url, '', 0) });
}

async function getData(url, db) {
  const [ingredients, products, menus, stores] = await db.batch([
    db.prepare(`SELECT ingredient_name, standard_unit, is_basic_seasoning,
        (SELECT count(*) FROM products p WHERE p.ingredient_name = i.ingredient_name) AS product_count,
        (SELECT count(DISTINCT v.menu_id) FROM recipe_items r JOIN variants v ON v.variant_id = r.variant_id
          WHERE r.ingredient_name = i.ingredient_name) AS menu_count
      FROM ingredients i ORDER BY ingredient_name`),
    db.prepare(`SELECT id, ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier, sold_by_weight
      FROM products ORDER BY ingredient_name, store, id`),
    db.prepare('SELECT menu_id, name FROM menus ORDER BY menu_id'),
    db.prepare('SELECT name, url, (SELECT count(*) FROM products p WHERE p.store = s.name) AS product_count FROM stores s ORDER BY sort_order, name'),
  ]);
  return json({
    ingredients: ingredients.results.map((row) => ({
      name: row.ingredient_name, unit: row.standard_unit, isBasicSeasoning: row.is_basic_seasoning === 1, hasPrice: row.product_count > 0,
      productCount: row.product_count, menuCount: row.menu_count,
    })),
    products: products.results.map((row) => ({
      id: row.id, ingredientName: row.ingredient_name, store: row.store, productName: row.product_name, brand: row.brand,
      packQuantity: row.pack_quantity, packUnit: row.pack_unit, priceSatang: row.price_satang,
      collectedDate: row.collected_date, productUrl: row.product_url, qualityTier: row.quality_tier,
      soldByWeight: row.sold_by_weight === 1,
    })),
    menus: menus.results.map((row) => ({ menuId: row.menu_id, name: row.name })),
    stores: stores.results.map((row) => ({ name: row.name, url: row.url, productCount: row.product_count })),
  }, 200, NO_STORE);
}

// Saving also sets the collection date to today in Thailand, even when the price is the same: it was just checked.
async function postPrice(url, db, request) {
  const { productId, price, previousPriceSatang } = await readJson(request) ?? {};
  if (!Number.isSafeInteger(productId) || !Number.isSafeInteger(previousPriceSatang)) {
    return errorResponse(400, 'INVALID_PRODUCT', 'สินค้าไม่ถูกต้อง');
  }
  const priceSatang = typeof price === 'string' ? parseBahtToSatang(price) : null;
  if (priceSatang === null) return errorResponse(400, 'INVALID_PRICE', 'ราคาต้องมากกว่า 0 บาท และมีทศนิยมไม่เกิน 2 ตำแหน่ง');

  const [updated, existing] = await db.batch([
    db.prepare(`UPDATE products SET price_satang = ?, collected_date = date('now', '+7 hours')
      WHERE id = ? AND price_satang = ? RETURNING id, price_satang, collected_date`).bind(priceSatang, productId, previousPriceSatang),
    db.prepare('SELECT id FROM products WHERE id = ?').bind(productId),
  ]);
  if (existing.results.length === 0) return errorResponse(404, 'PRODUCT_NOT_FOUND', 'ไม่พบสินค้านี้แล้ว');
  const [row] = updated.results;
  if (!row) return errorResponse(409, 'PRICE_CHANGED', 'มีคนแก้ราคานี้ไปแล้ว กรุณาโหลดหน้าใหม่');
  return json({ productId: row.id, priceSatang: row.price_satang, collectedDate: row.collected_date }, 200, NO_STORE);
}

function cleanText(value, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' || text.length > maxLength ? null : text;
}

function parseHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || !URL.canParse(value.trim())) return null;
  const url = new URL(value.trim());
  return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hostname.includes('.') ? url : null;
}

// A page of one product at that store, so the price can be checked again later.
function parseProductUrl(value, storeUrl) {
  const url = parseHttpsUrl(value);
  if (url === null) return null;
  const domain = new URL(storeUrl).hostname.replace(/^www\./, '');
  const atStore = url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  const isListing = /\/(?:category|promotion|search)(?:\/|$)/i.test(url.pathname);
  return atStore && !isListing && url.pathname !== '/' ? url.href : null;
}

// The fields that adding and editing share. Returns { product } or { message }.
function parseProduct(body) {
  const productName = cleanText(body.productName, MAX_NAME_LENGTH * 2);
  if (productName === null) return { message: 'กรุณาใส่ชื่อสินค้า' };
  const brand = cleanText(body.brand, MAX_NAME_LENGTH) ?? '-';
  const { packQuantity, qualityTier = null } = body;
  if (typeof packQuantity !== 'number' || !(packQuantity > 0 && packQuantity <= MAX_QUANTITY)) return { message: 'ขนาดแพ็กต้องมากกว่า 0' };
  if (qualityTier !== null && !QUALITY_TIERS.includes(qualityTier)) return { message: 'ระดับสินค้าไม่ถูกต้อง' };
  return { product: { productName, brand, packQuantity, qualityTier } };
}

function invalidProduct(message) {
  return errorResponse(400, 'INVALID_PRODUCT', message);
}

function invalidProductUrl(store) {
  return invalidProduct(`ลิงก์ต้องเป็นหน้าสินค้าของ ${store} ไม่ใช่หน้าหมวดหรือหน้าค้นหา`);
}

async function postProduct(url, db, request) {
  const body = await readJson(request) ?? {};
  const ingredientName = cleanText(body.ingredientName, MAX_NAME_LENGTH);
  if (ingredientName === null) return invalidProduct('กรุณาเลือกวัตถุดิบ');
  const storeName = cleanText(body.store, MAX_STORE_NAME_LENGTH);
  if (storeName === null) return invalidProduct('กรุณาเลือกร้าน');
  const { product, message } = parseProduct(body);
  if (!product) return invalidProduct(message);
  const priceSatang = typeof body.price === 'string' ? parseBahtToSatang(body.price) : null;
  if (priceSatang === null) return invalidProduct('ราคาต้องมากกว่า 0 บาท และมีทศนิยมไม่เกิน 2 ตำแหน่ง');

  const [stores, ingredients] = await db.batch([
    db.prepare('SELECT name, url FROM stores WHERE name = ?').bind(storeName),
    db.prepare('SELECT ingredient_name FROM ingredients WHERE ingredient_name = ?').bind(ingredientName),
  ]);
  const [store] = stores.results;
  if (!store) return invalidProduct('ไม่มีร้านนี้ในระบบ กรุณาเลือกจากรายการ');
  if (ingredients.results.length === 0) return invalidProduct('ไม่มีวัตถุดิบนี้ในระบบ กรุณาเลือกจากรายการ');
  const productUrl = parseProductUrl(body.productUrl, store.url);
  if (productUrl === null) return invalidProductUrl(store.name);

  // The unit always comes from the ingredient, so a pack can never be in another unit than the recipe.
  const [inserted] = await db.batch([
    db.prepare(`INSERT INTO products (ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier)
      SELECT ingredient_name, ?, ?, ?, ?, standard_unit, ?, date('now', '+7 hours'), ?, ? FROM ingredients
      WHERE ingredient_name = ? AND NOT EXISTS (SELECT 1 FROM products WHERE ingredient_name = ? AND product_url = ?)
      RETURNING id`).bind(store.name, product.productName, product.brand, product.packQuantity, priceSatang, productUrl, product.qualityTier,
      ingredientName, ingredientName, productUrl),
  ]);
  if (inserted.results.length === 0) return errorResponse(409, 'PRODUCT_EXISTS', 'มีสินค้านี้แล้ว ค้นหาแล้วแก้ราคาได้เลย');
  return json({ productId: inserted.results[0].id }, 201, NO_STORE);
}

// The ingredient and store stay as they are, and the price has its own route because it also sets the collection date.
async function postEditProduct(url, db, request) {
  const body = await readJson(request) ?? {};
  if (!Number.isSafeInteger(body.productId)) return invalidProduct('สินค้าไม่ถูกต้อง');
  const { product, message } = parseProduct(body);
  if (!product) return invalidProduct(message);
  const [found] = await db.batch([
    db.prepare(`SELECT p.ingredient_name, p.store, p.product_url, s.url AS store_url
      FROM products p JOIN stores s ON s.name = p.store WHERE p.id = ?`).bind(body.productId),
  ]);
  const [current] = found.results;
  if (!current) return errorResponse(404, 'PRODUCT_NOT_FOUND', 'ไม่พบสินค้านี้แล้ว');
  // Some CSV rows link to a category page. Keeping that link must not stop other fixes.
  const productUrl = body.productUrl === current.product_url ? current.product_url : parseProductUrl(body.productUrl, current.store_url);
  if (productUrl === null) return invalidProductUrl(current.store);
  const [updated] = await db.batch([
    db.prepare(`UPDATE products SET product_name = ?, brand = ?, pack_quantity = ?, product_url = ?, quality_tier = ?
      WHERE id = ? AND NOT EXISTS (SELECT 1 FROM products o WHERE o.ingredient_name = ? AND o.product_url = ? AND o.id <> ?)
      RETURNING id`).bind(product.productName, product.brand, product.packQuantity, productUrl, product.qualityTier,
      body.productId, current.ingredient_name, productUrl, body.productId),
  ]);
  if (updated.results.length === 0) return errorResponse(409, 'PRODUCT_EXISTS', 'มีสินค้าอื่นใช้ลิงก์นี้แล้ว');
  return json({ productId: body.productId }, 200, NO_STORE);
}

async function postDeleteProduct(url, db, request) {
  const { productId } = await readJson(request) ?? {};
  if (!Number.isSafeInteger(productId)) return errorResponse(400, 'INVALID_PRODUCT', 'สินค้าไม่ถูกต้อง');
  const [deleted] = await db.batch([db.prepare('DELETE FROM products WHERE id = ? RETURNING id').bind(productId)]);
  if (deleted.results.length === 0) return errorResponse(404, 'PRODUCT_NOT_FOUND', 'ไม่พบสินค้านี้แล้ว');
  return json({ deleted: true }, 200, NO_STORE);
}

async function postDeleteMenu(url, db, request) {
  const { menuId } = await readJson(request) ?? {};
  if (typeof menuId !== 'string' || menuId === '') return errorResponse(400, 'INVALID_MENU_ID', 'เมนูไม่ถูกต้อง');
  const results = await db.batch([
    db.prepare('DELETE FROM recipe_items WHERE variant_id IN (SELECT variant_id FROM variants WHERE menu_id = ?)').bind(menuId),
    db.prepare('DELETE FROM menu_aliases WHERE menu_id = ?').bind(menuId),
    db.prepare('DELETE FROM variants WHERE menu_id = ?').bind(menuId),
    db.prepare('DELETE FROM menus WHERE menu_id = ? RETURNING menu_id').bind(menuId),
  ]);
  if (results.at(-1).results.length === 0) return errorResponse(404, 'MENU_NOT_FOUND', 'ไม่พบเมนูนี้แล้ว');
  return json({ deleted: true }, 200, NO_STORE);
}

// Returns { menu } or { message } with the first problem found.
function parseMenu(body, { editing = false } = {}) {
  const name = cleanText(body?.name, MAX_NAME_LENGTH);
  if (name === null) return { message: `กรุณาใส่ชื่อเมนู ไม่เกิน ${MAX_NAME_LENGTH} ตัวอักษร` };
  if (!Object.hasOwn(MENU_ID_PREFIX, body.cuisine)) return { message: 'กรุณาเลือกอาหารไทยหรือต่างชาติ' };
  // Menus from the CSV files have no dish type yet, so an edit may leave it empty.
  if (!DISH_TYPES.includes(body.dishType) && !(editing && body.dishType === null)) return { message: 'กรุณาเลือกคาวหรือหวาน' };
  if (!Number.isInteger(body.cookTimeMin) || body.cookTimeMin < 1 || body.cookTimeMin > MAX_COOK_MINUTES) {
    return { message: 'เวลาทำต้องเป็นจำนวนนาทีเต็ม ตั้งแต่ 1 ขึ้นไป' };
  }
  const steps = cleanText(body.steps, MAX_STEPS_LENGTH);
  if (steps === null) return { message: `กรุณาใส่วิธีทำ ไม่เกิน ${MAX_STEPS_LENGTH} ตัวอักษร` };

  const rawAliases = body.aliases ?? [];
  const aliases = Array.isArray(rawAliases) ? rawAliases.map((alias) => cleanText(alias, MAX_NAME_LENGTH)) : [null];
  if (aliases.length > MAX_ALIASES || aliases.includes(null) || new Set([name, ...aliases]).size !== aliases.length + 1) {
    return { message: `ชื่อเรียกอื่นต้องไม่ซ้ำกัน และไม่เกิน ${MAX_ALIASES} ชื่อ` };
  }

  if (!Array.isArray(body.items) || body.items.length === 0) return { message: 'กรุณาใส่วัตถุดิบอย่างน้อย 1 อย่าง' };
  if (body.items.length > MAX_RECIPE_LINES) return { message: `ใส่วัตถุดิบได้ไม่เกิน ${MAX_RECIPE_LINES} บรรทัด` };
  const items = body.items.map((item) => ({ ingredientName: item?.ingredientName, quantity: item?.quantity }));
  if (items.some(({ ingredientName }) => typeof ingredientName !== 'string' || ingredientName === '')) return { message: 'กรุณาเลือกวัตถุดิบให้ครบทุกบรรทัด' };
  if (items.some(({ quantity }) => typeof quantity !== 'number' || !(quantity > 0 && quantity <= MAX_QUANTITY))) {
    return { message: 'ปริมาณวัตถุดิบต้องมากกว่า 0' };
  }
  if (new Set(items.map((item) => item.ingredientName)).size !== items.length) return { message: 'มีวัตถุดิบซ้ำกันในสูตร' };
  return { menu: { name, cuisine: body.cuisine, dishType: body.dishType, cookTimeMin: body.cookTimeMin, steps, aliases, items } };
}

function invalidMenu(message) {
  return errorResponse(400, 'INVALID_MENU', message);
}

// Checks a menu against the database. Returns { known } or { problem }. Names used by menuId itself are not taken.
async function checkMenu(db, menu, menuId = '') {
  const marks = (values) => values.map(() => '?').join(', ');
  const itemNames = menu.items.map((item) => item.ingredientName);
  const menuNames = [menu.name, ...menu.aliases];
  const [ingredients, taken] = await db.batch([
    db.prepare(`SELECT ingredient_name, standard_unit, is_basic_seasoning FROM ingredients WHERE ingredient_name IN (${marks(itemNames)})`).bind(...itemNames),
    db.prepare(`SELECT name FROM menus WHERE name IN (${marks(menuNames)}) AND menu_id <> ?
      UNION SELECT alias FROM menu_aliases WHERE alias IN (${marks(menuNames)}) AND menu_id <> ?`)
      .bind(...menuNames, menuId, ...menuNames, menuId),
  ]);

  const known = new Map(ingredients.results.map((row) => [row.ingredient_name, row]));
  if (itemNames.some((name) => !known.has(name))) return { problem: invalidMenu('มีวัตถุดิบที่ไม่อยู่ในระบบ กรุณาเลือกจากรายการ') };
  const mainCount = itemNames.filter((name) => known.get(name).is_basic_seasoning === 0).length;
  if (mainCount === 0) return { problem: invalidMenu('ต้องมีวัตถุดิบหลักอย่างน้อย 1 อย่าง') };
  if (mainCount > MAX_MAIN_INGREDIENTS) {
    return { problem: invalidMenu(`วัตถุดิบหลักเกิน ${MAX_MAIN_INGREDIENTS} อย่าง (มี ${mainCount}) ไม่นับเครื่องปรุงพื้นฐาน`) };
  }
  if (taken.results.length > 0) return { problem: errorResponse(409, 'NAME_TAKEN', `มีชื่อ "${taken.results[0].name}" ในระบบแล้ว`) };
  return { known };
}

function insertAliases(db, menuId, aliases) {
  return aliases.map((alias) => db.prepare('INSERT INTO menu_aliases (menu_id, alias) VALUES (?, ?)').bind(menuId, alias));
}

function insertItems(db, variantId, items, known) {
  return items.map(({ ingredientName, quantity }, index) => {
    const { standard_unit: unit, is_basic_seasoning: isBasic } = known.get(ingredientName);
    return db.prepare(`INSERT INTO recipe_items (variant_id, line_no, ingredient_name, quantity, unit, is_basic_seasoning, review_status)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(variantId, index + 1, ingredientName, quantity, unit, isBasic, DRAFT_STATUS);
  });
}

// batch is one transaction. If someone else changed the same rows since they were checked, a constraint fails and nothing is half saved.
// Returns the results, or null when that happened.
async function saveAll(db, statements) {
  try {
    return await db.batch(statements);
  } catch (error) {
    if (!/constraint/i.test(String(error?.message))) throw error;
    return null;
  }
}

function saveConflict() {
  return errorResponse(409, 'SAVE_CONFLICT', 'มีคนแก้ข้อมูลพร้อมกัน กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง');
}

async function postMenu(url, db, request) {
  const { menu, message } = parseMenu(await readJson(request, MAX_MENU_BODY_LENGTH));
  if (!menu) return invalidMenu(message);
  const { known, problem } = await checkMenu(db, menu);
  if (problem) return problem;

  const [ids] = await db.batch([db.prepare('SELECT menu_id FROM menus')]);
  const prefix = MENU_ID_PREFIX[menu.cuisine];
  const numbers = ids.results.map(({ menu_id }) => new RegExp(`^${prefix}(\\d+)$`).exec(menu_id)).filter(Boolean).map((match) => Number(match[1]));
  const menuId = prefix + String(Math.max(0, ...numbers) + 1).padStart(2, '0');
  const variantId = `${menuId}-H`;
  const saved = await saveAll(db, [
    db.prepare('INSERT INTO menus (menu_id, name, cuisine, dish_type, review_status) VALUES (?, ?, ?, ?, ?)')
      .bind(menuId, menu.name, menu.cuisine, menu.dishType, DRAFT_STATUS),
    ...insertAliases(db, menuId, menu.aliases),
    db.prepare(`INSERT INTO variants (variant_id, menu_id, variant_type, variant_name, servings, cook_time_min, steps, review_status)
      VALUES (?, ?, 'homemade', 'ทำเอง', 1, ?, ?, ?)`).bind(variantId, menuId, menu.cookTimeMin, menu.steps, DRAFT_STATUS),
    ...insertItems(db, variantId, menu.items, known),
  ]);
  return saved === null ? saveConflict() : json({ menuId, name: menu.name }, 201, NO_STORE);
}

async function getMenu(url, db) {
  const menuId = url.searchParams.get('menu_id') ?? '';
  const [menus, aliases, variants, items] = await db.batch([
    db.prepare('SELECT menu_id, name, cuisine, dish_type FROM menus WHERE menu_id = ?').bind(menuId),
    db.prepare('SELECT alias FROM menu_aliases WHERE menu_id = ? ORDER BY alias').bind(menuId),
    db.prepare('SELECT variant_id, variant_name, cook_time_min, steps FROM variants WHERE menu_id = ? ORDER BY variant_id').bind(menuId),
    db.prepare(`SELECT r.variant_id, r.ingredient_name, r.quantity FROM recipe_items r JOIN variants v ON v.variant_id = r.variant_id
      WHERE v.menu_id = ? ORDER BY r.variant_id, r.line_no`).bind(menuId),
  ]);
  const [menu] = menus.results;
  if (!menu) return errorResponse(404, 'MENU_NOT_FOUND', 'ไม่พบเมนูนี้แล้ว');
  return json({
    menuId: menu.menu_id, name: menu.name, cuisine: menu.cuisine, dishType: menu.dish_type, aliases: aliases.results.map(({ alias }) => alias),
    variants: variants.results.map((variant) => ({
      variantId: variant.variant_id, name: variant.variant_name, cookTimeMin: variant.cook_time_min, steps: variant.steps,
      items: items.results.filter(({ variant_id }) => variant_id === variant.variant_id)
        .map((item) => ({ ingredientName: item.ingredient_name, quantity: item.quantity })),
    })),
  }, 200, NO_STORE);
}

// Changes the menu and one of its variants. The edited recipe has to be reviewed again, so it goes back to draft.
async function postEditMenu(url, db, request) {
  const body = await readJson(request, MAX_MENU_BODY_LENGTH);
  const { menu, message } = parseMenu(body, { editing: true });
  if (!menu) return invalidMenu(message);
  const { menuId, variantId } = body;
  if (typeof menuId !== 'string' || typeof variantId !== 'string') return invalidMenu('เมนูไม่ถูกต้อง');
  const [found] = await db.batch([db.prepare('SELECT variant_id FROM variants WHERE variant_id = ? AND menu_id = ?').bind(variantId, menuId)]);
  if (found.results.length === 0) return errorResponse(404, 'MENU_NOT_FOUND', 'ไม่พบเมนูนี้แล้ว');
  const { known, problem } = await checkMenu(db, menu, menuId);
  if (problem) return problem;

  const saved = await saveAll(db, [
    db.prepare('UPDATE menus SET name = ?, cuisine = ?, dish_type = ?, review_status = ? WHERE menu_id = ?')
      .bind(menu.name, menu.cuisine, menu.dishType, DRAFT_STATUS, menuId),
    db.prepare('DELETE FROM menu_aliases WHERE menu_id = ?').bind(menuId),
    ...insertAliases(db, menuId, menu.aliases),
    db.prepare('UPDATE variants SET cook_time_min = ?, steps = ?, review_status = ? WHERE variant_id = ?')
      .bind(menu.cookTimeMin, menu.steps, DRAFT_STATUS, variantId),
    db.prepare('DELETE FROM recipe_items WHERE variant_id = ?').bind(variantId),
    ...insertItems(db, variantId, menu.items, known),
  ]);
  return saved === null ? saveConflict() : json({ menuId, name: menu.name }, 200, NO_STORE);
}

function invalidIngredient(message) {
  return errorResponse(400, 'INVALID_INGREDIENT', message);
}

function ingredientNotFound() {
  return errorResponse(404, 'INGREDIENT_NOT_FOUND', 'ไม่พบวัตถุดิบนี้แล้ว');
}

// New ingredients always count as main ones: the PO decides the list of basic seasonings (AGENTS.md).
async function postIngredient(url, db, request) {
  const body = await readJson(request) ?? {};
  const name = cleanText(body.name, MAX_NAME_LENGTH);
  if (name === null) return invalidIngredient('กรุณาใส่ชื่อวัตถุดิบ');
  const unit = cleanText(body.unit, MAX_UNIT_LENGTH);
  if (unit === null) return invalidIngredient('กรุณาใส่หน่วย');
  const [inserted, existing] = await db.batch([
    db.prepare(`INSERT INTO ingredients (ingredient_name, is_basic_seasoning, standard_unit, product_name, notes)
      SELECT ?, 0, ?, ?, NULL WHERE (SELECT count(*) FROM ingredients) < ? ON CONFLICT DO NOTHING RETURNING ingredient_name`)
      .bind(name, unit, name, MAX_INGREDIENTS),
    db.prepare('SELECT count(*) AS total FROM ingredients WHERE ingredient_name = ?').bind(name),
  ]);
  if (inserted.results.length > 0) return json({ name }, 201, NO_STORE);
  return existing.results[0].total > 0 ? errorResponse(409, 'INGREDIENT_EXISTS', 'มีวัตถุดิบนี้แล้ว')
    : errorResponse(409, 'TOO_MANY_INGREDIENTS', `มีวัตถุดิบครบ ${MAX_INGREDIENTS} อย่างแล้ว ลบอย่างที่ไม่ใช้ก่อน`);
}

async function loadIngredientUse(db, name) {
  const [found, menus, products] = await db.batch([
    db.prepare('SELECT standard_unit FROM ingredients WHERE ingredient_name = ?').bind(name),
    db.prepare(`SELECT DISTINCT m.menu_id, m.name FROM menus m JOIN variants v ON v.menu_id = m.menu_id
      JOIN recipe_items r ON r.variant_id = v.variant_id WHERE r.ingredient_name = ? ORDER BY m.menu_id`).bind(name),
    db.prepare('SELECT count(*) AS total FROM products WHERE ingredient_name = ?').bind(name),
  ]);
  return { ingredient: found.results[0], menuNames: menus.results.map((menu) => menu.name), productCount: products.results[0].total };
}

function useText({ menuNames, productCount }) {
  return [
    ...(menuNames.length > 0 ? [`เมนูที่ใช้: ${menuNames.join(', ')}`] : []),
    ...(productCount > 0 ? [`สินค้าที่ผูกอยู่: ${productCount} รายการ`] : []),
  ].join(' · ');
}

async function postEditIngredient(url, db, request) {
  const body = await readJson(request) ?? {};
  const name = cleanText(body.name, MAX_NAME_LENGTH);
  const newName = cleanText(body.newName, MAX_NAME_LENGTH);
  const unit = cleanText(body.unit, MAX_UNIT_LENGTH);
  if (name === null || newName === null) return invalidIngredient('กรุณาใส่ชื่อวัตถุดิบ');
  if (unit === null) return invalidIngredient('กรุณาใส่หน่วย');
  const use = await loadIngredientUse(db, name);
  if (!use.ingredient) return ingredientNotFound();
  // Quantities and pack sizes are in this unit, so changing it under them would make every price wrong.
  if (unit !== use.ingredient.standard_unit && (use.menuNames.length > 0 || use.productCount > 0)) {
    return errorResponse(409, 'INGREDIENT_IN_USE', `เปลี่ยนหน่วยไม่ได้ เพราะปริมาณเดิมจะผิด ${useText(use)}`);
  }
  if (newName !== name && (await loadIngredientUse(db, newName)).ingredient) return errorResponse(409, 'INGREDIENT_EXISTS', 'มีวัตถุดิบชื่อนี้แล้ว');

  // Recipes and products point at the name, so a rename adds the new row, moves them to it, then removes the old row.
  const saved = await saveAll(db, newName === name ? [
    db.prepare('UPDATE ingredients SET standard_unit = ? WHERE ingredient_name = ?').bind(unit, name),
  ] : [
    db.prepare(`INSERT INTO ingredients (ingredient_name, is_basic_seasoning, standard_unit, product_name, notes)
      SELECT ?, is_basic_seasoning, ?, product_name, notes FROM ingredients WHERE ingredient_name = ?`).bind(newName, unit, name),
    db.prepare('UPDATE recipe_items SET ingredient_name = ? WHERE ingredient_name = ?').bind(newName, name),
    db.prepare('UPDATE products SET ingredient_name = ? WHERE ingredient_name = ?').bind(newName, name),
    db.prepare('DELETE FROM ingredients WHERE ingredient_name = ?').bind(name),
  ]);
  return saved === null ? saveConflict() : json({ name: newName }, 200, NO_STORE);
}

async function postDeleteIngredient(url, db, request) {
  const name = cleanText((await readJson(request))?.name, MAX_NAME_LENGTH);
  if (name === null) return invalidIngredient('วัตถุดิบไม่ถูกต้อง');
  const use = await loadIngredientUse(db, name);
  if (!use.ingredient) return ingredientNotFound();
  if (use.menuNames.length > 0 || use.productCount > 0) return errorResponse(409, 'INGREDIENT_IN_USE', `ลบไม่ได้ ${useText(use)}`);
  const saved = await saveAll(db, [db.prepare('DELETE FROM ingredients WHERE ingredient_name = ?').bind(name)]);
  return saved === null ? saveConflict() : json({ deleted: true }, 200, NO_STORE);
}

function invalidStore(message) {
  return errorResponse(400, 'INVALID_STORE', message);
}

function storeNotFound() {
  return errorResponse(404, 'STORE_NOT_FOUND', 'ไม่พบร้านนี้แล้ว');
}

// Returns { store } or { message }.
function parseStore(name, url) {
  const storeName = cleanText(name, MAX_STORE_NAME_LENGTH);
  // The API reads a picked store as "<ingredient>:<store>".
  if (storeName === null || storeName.includes(':')) return { message: `กรุณาใส่ชื่อร้าน ไม่เกิน ${MAX_STORE_NAME_LENGTH} ตัวอักษร และไม่มี :` };
  const storeUrl = parseHttpsUrl(url);
  if (storeUrl === null) return { message: 'ลิงก์เว็บร้านต้องขึ้นต้นด้วย https://' };
  return { store: { name: storeName, url: storeUrl.href } };
}

async function postStore(url, db, request) {
  const body = await readJson(request) ?? {};
  const { store, message } = parseStore(body.name, body.url);
  if (!store) return invalidStore(message);
  const [inserted, existing] = await db.batch([
    db.prepare(`INSERT INTO stores (name, url, sort_order)
      SELECT ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM stores) WHERE (SELECT count(*) FROM stores) < ?
      ON CONFLICT DO NOTHING RETURNING name`).bind(store.name, store.url, MAX_STORES),
    db.prepare('SELECT count(*) AS total FROM stores WHERE name = ?').bind(store.name),
  ]);
  if (inserted.results.length > 0) return json({ name: store.name }, 201, NO_STORE);
  return existing.results[0].total > 0 ? errorResponse(409, 'STORE_EXISTS', 'มีร้านนี้แล้ว')
    : errorResponse(409, 'TOO_MANY_STORES', `มีร้านได้ไม่เกิน ${MAX_STORES} ร้าน`);
}

// Products follow a new name through ON UPDATE CASCADE.
async function postEditStore(url, db, request) {
  const body = await readJson(request) ?? {};
  const { store, message } = parseStore(body.newName, body.url);
  if (!store) return invalidStore(message);
  const name = cleanText(body.name, MAX_STORE_NAME_LENGTH);
  if (name === null) return invalidStore('ร้านไม่ถูกต้อง');
  const saved = await saveAll(db, [
    db.prepare('UPDATE stores SET name = ?, url = ? WHERE name = ? RETURNING name').bind(store.name, store.url, name),
  ]);
  if (saved === null) return errorResponse(409, 'STORE_EXISTS', 'มีร้านชื่อนี้แล้ว');
  return saved[0].results.length === 0 ? storeNotFound() : json({ name: store.name }, 200, NO_STORE);
}

async function postDeleteStore(url, db, request) {
  const name = cleanText((await readJson(request))?.name, MAX_STORE_NAME_LENGTH);
  if (name === null) return invalidStore('ร้านไม่ถูกต้อง');
  const [deleted, products] = await db.batch([
    db.prepare('DELETE FROM stores WHERE name = ? AND NOT EXISTS (SELECT 1 FROM products WHERE store = ?) RETURNING name').bind(name, name),
    db.prepare('SELECT count(*) AS total FROM products WHERE store = ?').bind(name),
  ]);
  if (deleted.results.length > 0) return json({ deleted: true }, 200, NO_STORE);
  const { total } = products.results[0];
  return total === 0 ? storeNotFound() : errorResponse(409, 'STORE_IN_USE', `ลบไม่ได้ เพราะยังมีสินค้าของร้านนี้ ${total} รายการ ลบสินค้าก่อน`);
}

function adminOnly(handle) {
  return async (url, db, request, env) => {
    if (!await isLoggedIn(request, env)) return errorResponse(401, 'LOGIN_REQUIRED', 'กรุณาเข้าสู่ระบบแอดมิน', {}, NO_STORE);
    return handle(url, db, request, env);
  };
}

export const ADMIN_ROUTES = {
  '/api/admin/login': { method: 'POST', handle: postLogin },
  '/api/admin/logout': { method: 'POST', handle: postLogout },
  '/api/admin/data': { method: 'GET', handle: adminOnly(getData) },
  '/api/admin/prices': { method: 'POST', handle: adminOnly(postPrice) },
  '/api/admin/menus': { method: 'POST', handle: adminOnly(postMenu) },
  '/api/admin/products': { method: 'POST', handle: adminOnly(postProduct) },
  '/api/admin/delete-product': { method: 'POST', handle: adminOnly(postDeleteProduct) },
  '/api/admin/edit-product': { method: 'POST', handle: adminOnly(postEditProduct) },
  '/api/admin/menu': { method: 'GET', handle: adminOnly(getMenu) },
  '/api/admin/edit-menu': { method: 'POST', handle: adminOnly(postEditMenu) },
  '/api/admin/delete-menu': { method: 'POST', handle: adminOnly(postDeleteMenu) },
  '/api/admin/ingredients': { method: 'POST', handle: adminOnly(postIngredient) },
  '/api/admin/edit-ingredient': { method: 'POST', handle: adminOnly(postEditIngredient) },
  '/api/admin/delete-ingredient': { method: 'POST', handle: adminOnly(postDeleteIngredient) },
  '/api/admin/stores': { method: 'POST', handle: adminOnly(postStore) },
  '/api/admin/edit-store': { method: 'POST', handle: adminOnly(postEditStore) },
  '/api/admin/delete-store': { method: 'POST', handle: adminOnly(postDeleteStore) },
};
