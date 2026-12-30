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
// Menus added here keep this status until QA reviews them. Only these can be deleted here.
const ADDED_STATUS = 'draft';
const STORE_DOMAINS = { "Lotus's": 'lotuss.com', 'Big C': 'bigc.co.th', Tops: 'tops.co.th' };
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
  const [ingredients, products, addedMenus] = await db.batch([
    db.prepare(`SELECT ingredient_name, standard_unit, is_basic_seasoning,
        EXISTS (SELECT 1 FROM products p WHERE p.ingredient_name = i.ingredient_name) AS has_price
      FROM ingredients i ORDER BY ingredient_name`),
    db.prepare(`SELECT id, ingredient_name, store, product_name, pack_quantity, pack_unit, price_satang, collected_date, product_url
      FROM products ORDER BY ingredient_name, store, id`),
    db.prepare('SELECT menu_id, name FROM menus WHERE review_status = ? ORDER BY menu_id').bind(ADDED_STATUS),
  ]);
  return json({
    ingredients: ingredients.results.map((row) => ({
      name: row.ingredient_name, unit: row.standard_unit, isBasicSeasoning: row.is_basic_seasoning === 1, hasPrice: row.has_price === 1,
    })),
    products: products.results.map((row) => ({
      id: row.id, ingredientName: row.ingredient_name, store: row.store, productName: row.product_name,
      packQuantity: row.pack_quantity, packUnit: row.pack_unit, priceSatang: row.price_satang,
      collectedDate: row.collected_date, productUrl: row.product_url,
    })),
    addedMenus: addedMenus.results.map((row) => ({ menuId: row.menu_id, name: row.name })),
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

// A page of one product at that store, so the price can be checked again later.
function parseProductUrl(value, store) {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH || !URL.canParse(value.trim())) return null;
  const url = new URL(value.trim());
  const domain = STORE_DOMAINS[store];
  const atStore = url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  const isListing = /\/(?:category|promotion|search)(?:\/|$)/i.test(url.pathname);
  return url.protocol === 'https:' && atStore && !isListing && url.pathname !== '/' ? url.href : null;
}

async function postProduct(url, db, request) {
  const body = await readJson(request) ?? {};
  const invalid = (message) => errorResponse(400, 'INVALID_PRODUCT', message);
  const ingredientName = cleanText(body.ingredientName, MAX_NAME_LENGTH);
  if (ingredientName === null) return invalid('กรุณาเลือกวัตถุดิบ');
  if (!Object.hasOwn(STORE_DOMAINS, body.store)) return invalid('กรุณาเลือกร้าน');
  const productName = cleanText(body.productName, MAX_NAME_LENGTH * 2);
  if (productName === null) return invalid('กรุณาใส่ชื่อสินค้า');
  const brand = cleanText(body.brand, MAX_NAME_LENGTH) ?? '-';
  const { packQuantity, qualityTier = null } = body;
  if (typeof packQuantity !== 'number' || !(packQuantity > 0 && packQuantity <= MAX_QUANTITY)) return invalid('ขนาดแพ็กต้องมากกว่า 0');
  if (qualityTier !== null && !QUALITY_TIERS.includes(qualityTier)) return invalid('ระดับสินค้าไม่ถูกต้อง');
  const priceSatang = typeof body.price === 'string' ? parseBahtToSatang(body.price) : null;
  if (priceSatang === null) return invalid('ราคาต้องมากกว่า 0 บาท และมีทศนิยมไม่เกิน 2 ตำแหน่ง');
  const productUrl = parseProductUrl(body.productUrl, body.store);
  if (productUrl === null) return invalid(`ลิงก์ต้องเป็นหน้าสินค้าของ ${body.store} ไม่ใช่หน้าหมวดหรือหน้าค้นหา`);

  // The unit always comes from the ingredient, so a pack can never be in another unit than the recipe.
  const [ingredients, inserted] = await db.batch([
    db.prepare('SELECT ingredient_name FROM ingredients WHERE ingredient_name = ?').bind(ingredientName),
    db.prepare(`INSERT INTO products (ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier)
      SELECT ingredient_name, ?, ?, ?, ?, standard_unit, ?, date('now', '+7 hours'), ?, ? FROM ingredients
      WHERE ingredient_name = ? AND NOT EXISTS (SELECT 1 FROM products WHERE ingredient_name = ? AND product_url = ?)
      RETURNING id`).bind(body.store, productName, brand, packQuantity, priceSatang, productUrl, qualityTier, ingredientName, ingredientName, productUrl),
  ]);
  if (ingredients.results.length === 0) return invalid('ไม่มีวัตถุดิบนี้ในระบบ กรุณาเลือกจากรายการ');
  if (inserted.results.length === 0) return errorResponse(409, 'PRODUCT_EXISTS', 'มีสินค้านี้แล้ว ค้นหาแล้วแก้ราคาได้เลย');
  return json({ productId: inserted.results[0].id }, 201, NO_STORE);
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
  const added = '(SELECT menu_id FROM menus WHERE menu_id = ? AND review_status = ?)';
  const statement = (sql) => db.prepare(sql).bind(menuId, ADDED_STATUS);
  const results = await db.batch([
    statement(`DELETE FROM recipe_items WHERE variant_id IN (SELECT variant_id FROM variants WHERE menu_id IN ${added})`),
    statement(`DELETE FROM menu_aliases WHERE menu_id IN ${added}`),
    statement(`DELETE FROM variants WHERE menu_id IN ${added}`),
    statement('DELETE FROM menus WHERE menu_id = ? AND review_status = ? RETURNING menu_id'),
  ]);
  if (results.at(-1).results.length === 0) return errorResponse(404, 'MENU_NOT_FOUND', 'ลบได้เฉพาะเมนูที่เพิ่มจากหน้าแอดมิน');
  return json({ deleted: true }, 200, NO_STORE);
}

// Returns { menu } or { message } with the first problem found.
function parseMenu(body) {
  const name = cleanText(body?.name, MAX_NAME_LENGTH);
  if (name === null) return { message: `กรุณาใส่ชื่อเมนู ไม่เกิน ${MAX_NAME_LENGTH} ตัวอักษร` };
  if (!Object.hasOwn(MENU_ID_PREFIX, body.cuisine)) return { message: 'กรุณาเลือกอาหารไทยหรือต่างชาติ' };
  if (!DISH_TYPES.includes(body.dishType)) return { message: 'กรุณาเลือกคาวหรือหวาน' };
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

async function postMenu(url, db, request) {
  const { menu, message } = parseMenu(await readJson(request, MAX_MENU_BODY_LENGTH));
  if (!menu) return invalidMenu(message);

  const marks = (values) => values.map(() => '?').join(', ');
  const itemNames = menu.items.map((item) => item.ingredientName);
  const menuNames = [menu.name, ...menu.aliases];
  const [ingredients, taken, ids] = await db.batch([
    db.prepare(`SELECT ingredient_name, standard_unit, is_basic_seasoning FROM ingredients WHERE ingredient_name IN (${marks(itemNames)})`).bind(...itemNames),
    db.prepare(`SELECT name FROM menus WHERE name IN (${marks(menuNames)}) UNION SELECT alias FROM menu_aliases WHERE alias IN (${marks(menuNames)})`)
      .bind(...menuNames, ...menuNames),
    db.prepare('SELECT menu_id FROM menus'),
  ]);

  const known = new Map(ingredients.results.map((row) => [row.ingredient_name, row]));
  const unknown = itemNames.find((name) => !known.has(name));
  if (unknown !== undefined) return invalidMenu('มีวัตถุดิบที่ไม่อยู่ในระบบ กรุณาเลือกจากรายการ');
  const mainCount = itemNames.filter((name) => known.get(name).is_basic_seasoning === 0).length;
  if (mainCount === 0) return invalidMenu('ต้องมีวัตถุดิบหลักอย่างน้อย 1 อย่าง');
  if (mainCount > MAX_MAIN_INGREDIENTS) {
    return invalidMenu(`วัตถุดิบหลักเกิน ${MAX_MAIN_INGREDIENTS} อย่าง (มี ${mainCount}) ไม่นับเครื่องปรุงพื้นฐาน`);
  }
  if (taken.results.length > 0) return errorResponse(409, 'NAME_TAKEN', `มีชื่อ "${taken.results[0].name}" ในระบบแล้ว`);

  const prefix = MENU_ID_PREFIX[menu.cuisine];
  const numbers = ids.results.map(({ menu_id }) => new RegExp(`^${prefix}(\\d+)$`).exec(menu_id)).filter(Boolean).map((match) => Number(match[1]));
  const menuId = prefix + String(Math.max(0, ...numbers) + 1).padStart(2, '0');
  const variantId = `${menuId}-H`;
  // batch is one transaction. If two people save at once, the second hits the primary key and nothing is half saved.
  try {
    await db.batch([
      db.prepare("INSERT INTO menus (menu_id, name, cuisine, dish_type, review_status) VALUES (?, ?, ?, ?, ?)")
        .bind(menuId, menu.name, menu.cuisine, menu.dishType, ADDED_STATUS),
      ...menu.aliases.map((alias) => db.prepare('INSERT INTO menu_aliases (menu_id, alias) VALUES (?, ?)').bind(menuId, alias)),
      db.prepare(`INSERT INTO variants (variant_id, menu_id, variant_type, variant_name, servings, cook_time_min, steps, review_status)
        VALUES (?, ?, 'homemade', 'ทำเอง', 1, ?, ?, ?)`).bind(variantId, menuId, menu.cookTimeMin, menu.steps, ADDED_STATUS),
      ...menu.items.map(({ ingredientName, quantity }, index) => {
        const { standard_unit: unit, is_basic_seasoning: isBasic } = known.get(ingredientName);
        return db.prepare(`INSERT INTO recipe_items (variant_id, line_no, ingredient_name, quantity, unit, is_basic_seasoning, review_status)
          VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(variantId, index + 1, ingredientName, quantity, unit, isBasic, ADDED_STATUS);
      }),
    ]);
  } catch (error) {
    if (!/UNIQUE constraint/i.test(String(error?.message))) throw error;
    return errorResponse(409, 'SAVE_CONFLICT', 'มีคนบันทึกพร้อมกัน กรุณากดบันทึกอีกครั้ง');
  }
  return json({ menuId, name: menu.name }, 201, NO_STORE);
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
  '/api/admin/delete-menu': { method: 'POST', handle: adminOnly(postDeleteMenu) },
};
