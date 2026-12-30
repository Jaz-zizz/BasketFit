import { buildShoppingList, STORE_ORDER } from './shopping-list.js';

const ID_PATTERN = /^[A-Za-z0-9-]{1,20}$/;
// A menu has at most 10 main ingredients; the longest name is far below 100 characters.
const MAX_LISTED_ITEMS = 20;
const MAX_INGREDIENT_LENGTH = 100;
const MAX_BODY_LENGTH = 2000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// cheapest: always the lowest total. best: better products while the total stays within the budget.
const MODES = ['cheapest', 'best'];
const BUDGET_PATTERN = /^\d+(?:\.\d{1,2})?$/;

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers });
}

function errorResponse(status, code, message, extra = {}, headers = {}) {
  return json({ error: { code, message, ...extra } }, status, headers);
}

// Same rule as the web form: more than 0 baht with at most 2 decimal places, never rounded.
function parseBudgetSatang(value) {
  if (!BUDGET_PATTERN.test(value ?? '')) return null;
  const [baht, fraction = ''] = value.split('.');
  const satang = Number(baht + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(satang) && satang > 0 ? satang : null;
}

function invalidBudget() {
  return errorResponse(400, 'INVALID_BUDGET', 'กรุณากรอกจำนวนเงินมากกว่า 0 และมีทศนิยมไม่เกิน 2 ตำแหน่ง');
}

// 1 to 10 servings (#5).
const SERVINGS_PATTERN = /^(?:[1-9]|10)$/;

// Defaults to 1 when the parameter is missing, and returns null when it is unusable.
function parseServings(url) {
  const value = url.searchParams.get('servings') ?? '1';
  return SERVINGS_PATTERN.test(value) ? Number(value) : null;
}

function invalidServings() {
  return errorResponse(400, 'INVALID_SERVINGS', 'จำนวนจานต้องเป็น 1 ถึง 10');
}

async function loadMenu(db, menuId) {
  const [menus, variants, recipeItems, products] = await db.batch([
    db.prepare('SELECT menu_id, name FROM menus WHERE menu_id = ?').bind(menuId),
    db.prepare('SELECT variant_id, variant_type, variant_name FROM variants WHERE menu_id = ? ORDER BY variant_id').bind(menuId),
    db.prepare(`SELECT r.variant_id, r.ingredient_name, r.quantity, r.unit, r.is_basic_seasoning
      FROM recipe_items r JOIN variants v ON v.variant_id = r.variant_id
      WHERE v.menu_id = ? ORDER BY r.variant_id, r.line_no`).bind(menuId),
    db.prepare(`SELECT ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier
      FROM products WHERE ingredient_name IN (
        SELECT r.ingredient_name FROM recipe_items r JOIN variants v ON v.variant_id = r.variant_id WHERE v.menu_id = ?
      )`).bind(menuId),
  ]);
  return { menu: menus.results[0], variants: variants.results, recipeItems: recipeItems.results, products: products.results };
}

async function getMenus(db) {
  const [menus, aliases] = await db.batch([
    // A menu is priced when at least one variant has a product for every ingredient except basic seasonings.
    db.prepare(`SELECT m.menu_id, m.name, m.cuisine, EXISTS (
        SELECT 1 FROM variants v
        WHERE v.menu_id = m.menu_id
          AND EXISTS (SELECT 1 FROM recipe_items r WHERE r.variant_id = v.variant_id)
          AND NOT EXISTS (
            SELECT 1 FROM recipe_items r
            WHERE r.variant_id = v.variant_id AND r.is_basic_seasoning = 0
              AND NOT EXISTS (SELECT 1 FROM products p WHERE p.ingredient_name = r.ingredient_name)
          )
      ) AS price_complete
      FROM menus m ORDER BY m.menu_id`),
    db.prepare('SELECT menu_id, alias FROM menu_aliases ORDER BY menu_id, alias'),
  ]);
  return json({
    menus: menus.results.map((menu) => ({
      menuId: menu.menu_id,
      name: menu.name,
      cuisine: menu.cuisine,
      aliases: aliases.results.filter(({ menu_id }) => menu_id === menu.menu_id).map(({ alias }) => alias),
      priceComplete: menu.price_complete === 1,
    })),
  });
}

// Every price shown needs its store and collection date, so each option carries them.
function toStoreOption({ product, packs, costSatang }) {
  return {
    store: product.store,
    costSatang,
    packs,
    productName: product.product_name,
    brand: product.brand,
    packQuantity: product.pack_quantity,
    collectedDate: product.collected_date,
  };
}

// Each value is "<ingredient>:<store>". Returns null when any value is unusable.
function parseStorePicks(values) {
  const picks = new Map();
  for (const value of values) {
    const split = value.lastIndexOf(':');
    const name = value.slice(0, split);
    const store = value.slice(split + 1);
    if (split < 1 || name.length > MAX_INGREDIENT_LENGTH || !STORE_ORDER.includes(store)) return null;
    picks.set(name, store);
  }
  return picks.size > MAX_LISTED_ITEMS ? null : picks;
}

function toResponseItem({ product, storeOptions, ...item }) {
  return {
    ...item,
    productName: product.product_name,
    brand: product.brand,
    store: product.store,
    packQuantity: product.pack_quantity,
    packPriceSatang: product.price_satang,
    collectedDate: product.collected_date,
    productUrl: product.product_url,
    qualityTier: product.quality_tier,
    storeOptions: storeOptions.map(toStoreOption),
  };
}

// The lowest total wins; ties keep the first variant by id, so the result never varies.
function cheapestOption(options) {
  const priced = options.filter(({ list }) => list.complete);
  if (priced.length === 0) return options[0];
  return priced.reduce((best, option) => (option.list.totalSatang < best.list.totalSatang ? option : best));
}

async function getShoppingList(url, db) {
  const menuId = url.searchParams.get('menu_id') ?? '';
  const variantId = url.searchParams.get('variant_id');
  if (!ID_PATTERN.test(menuId)) return errorResponse(400, 'INVALID_MENU_ID', 'กรุณาเลือกเมนู');
  if (variantId !== null && !ID_PATTERN.test(variantId)) return errorResponse(400, 'INVALID_VARIANT_ID', 'วิธีทำที่เลือกไม่ถูกต้อง');
  const budgetSatang = parseBudgetSatang(url.searchParams.get('budget'));
  if (budgetSatang === null) return invalidBudget();
  const owned = new Set(url.searchParams.getAll('owned'));
  if (owned.size > MAX_LISTED_ITEMS || [...owned].some((name) => name === '' || name.length > MAX_INGREDIENT_LENGTH)) {
    return errorResponse(400, 'INVALID_OWNED', 'รายการของที่มีแล้วไม่ถูกต้อง');
  }

  const stores = parseStorePicks(url.searchParams.getAll('store'));
  if (stores === null) return errorResponse(400, 'INVALID_STORE', 'ร้านที่เลือกไม่ถูกต้อง');

  const mode = url.searchParams.get('mode') ?? 'cheapest';
  if (!MODES.includes(mode)) return errorResponse(400, 'INVALID_MODE', 'รูปแบบการเลือกของไม่ถูกต้อง');

  const servings = parseServings(url);
  if (servings === null) return invalidServings();

  const { menu, variants, recipeItems, products } = await loadMenu(db, menuId);
  if (!menu) return errorResponse(404, 'MENU_NOT_FOUND', 'ไม่พบเมนู');

  const options = variants.map((variant) => ({
    variant,
    list: buildShoppingList(recipeItems.filter((item) => item.variant_id === variant.variant_id), products, { owned, stores, servings }),
  }));
  const selected = variantId === null
    ? cheapestOption(options)
    : options.find(({ variant }) => variant.variant_id === variantId);
  if (!selected) return errorResponse(404, 'VARIANT_NOT_FOUND', 'ไม่พบวิธีทำของเมนูนี้');
  if (!selected.list.complete) {
    return errorResponse(409, 'PRICE_INCOMPLETE', 'เมนูนี้ยังไม่มีราคาครบ', { missingIngredients: selected.list.missingIngredients });
  }

  // The variant is chosen by its cheapest total in both modes; best then only improves the items in it.
  const list = mode === 'cheapest' ? selected.list : buildShoppingList(
    recipeItems.filter((item) => item.variant_id === selected.variant.variant_id), products, { budgetSatang, owned, stores, servings },
  );
  return json({
    menu: { menuId: menu.menu_id, name: menu.name },
    variantId: selected.variant.variant_id,
    variants: options.map(({ variant, list }) => ({
      variantId: variant.variant_id, type: variant.variant_type, name: variant.variant_name, priceComplete: list.complete,
    })),
    mode,
    servings,
    budgetSatang,
    totalSatang: list.totalSatang,
    items: list.items.map(toResponseItem),
    pantryItems: list.pantryItems,
  });
}

// Picks one fully priced menu whose cheapest set fits the budget, avoiding the excluded menu when another fits.
async function getRandomMenu(url, db) {
  const budgetSatang = parseBudgetSatang(url.searchParams.get('budget'));
  if (budgetSatang === null) return invalidBudget();
  const exclude = url.searchParams.get('exclude');
  if (exclude !== null && !ID_PATTERN.test(exclude)) return errorResponse(400, 'INVALID_MENU_ID', 'เมนูไม่ถูกต้อง');

  const servings = parseServings(url);
  if (servings === null) return invalidServings();

  const [menus, recipeItems, products] = await db.batch([
    db.prepare('SELECT menu_id, name FROM menus ORDER BY menu_id'),
    db.prepare(`SELECT v.menu_id, r.variant_id, r.ingredient_name, r.quantity, r.unit, r.is_basic_seasoning
      FROM recipe_items r JOIN variants v ON v.variant_id = r.variant_id`),
    db.prepare('SELECT ingredient_name, store, pack_quantity, pack_unit, price_satang, product_url FROM products'),
  ]);
  const productsByIngredient = Map.groupBy(products.results, (product) => product.ingredient_name);
  const cheapestByMenu = new Map();
  for (const items of Map.groupBy(recipeItems.results, (item) => item.variant_id).values()) {
    const names = new Set(items.map((item) => item.ingredient_name));
    const { totalSatang } = buildShoppingList(items, [...names].flatMap((name) => productsByIngredient.get(name) ?? []), { servings });
    const menuId = items[0].menu_id;
    if (totalSatang !== null) cheapestByMenu.set(menuId, Math.min(totalSatang, cheapestByMenu.get(menuId) ?? Infinity));
  }

  const matches = menus.results.filter(({ menu_id }) => cheapestByMenu.get(menu_id) <= budgetSatang);
  const others = matches.filter(({ menu_id }) => menu_id !== exclude);
  const pool = others.length > 0 ? others : matches;
  const menu = pool[Math.floor(Math.random() * pool.length)];
  return json({
    menu: menu ? { menuId: menu.menu_id, name: menu.name } : null,
    matchCount: matches.length,
    // The smallest budget that gives any menu, so the page can say how much is needed.
    minimumBudgetSatang: cheapestByMenu.size > 0 ? Math.min(...cheapestByMenu.values()) : null,
  }, 200, { 'Cache-Control': 'no-store' });
}

// Returns null for anything that is not a small JSON body.
// Requiring JSON also stops plain HTML forms on other sites from sending data.
async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? '')) return null;
  try {
    const text = await request.text();
    return text.length > MAX_BODY_LENGTH ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

// The client only names a product; every stored value is copied from products, so no user text is saved.
async function postPriceReport(url, db, request) {
  const { ingredientName, productUrl } = await readJson(request) ?? {};
  if (typeof ingredientName !== 'string' || ingredientName === '' || typeof productUrl !== 'string' || productUrl === '') {
    return errorResponse(400, 'INVALID_REPORT', 'ข้อมูลที่แจ้งไม่ถูกต้อง');
  }

  // The date is the day in Thailand (UTC+7).
  const [saved] = await db.batch([
    db.prepare(`INSERT INTO price_reports
        (store, ingredient_name, product_name, product_url, price_satang, collected_date, reported_date)
      SELECT store, ingredient_name, product_name, product_url, price_satang, collected_date, date('now', '+7 hours')
      FROM products WHERE ingredient_name = ? AND product_url = ? LIMIT 1
      ON CONFLICT DO UPDATE SET report_count = report_count + 1
      RETURNING id`).bind(ingredientName, productUrl),
  ]);
  if (saved.results.length === 0) return errorResponse(404, 'PRODUCT_NOT_FOUND', 'ไม่พบสินค้านี้แล้ว');
  return json({ reported: true }, 201);
}

// Records only a random id and the day in Thailand (UTC+7), to count repeat use.
async function postListDay(url, db, request) {
  const { visitorId } = await readJson(request) ?? {};
  if (typeof visitorId !== 'string' || !UUID_PATTERN.test(visitorId)) {
    return errorResponse(400, 'INVALID_VISITOR_ID', 'รหัสสุ่มไม่ถูกต้อง');
  }
  await db.batch([
    db.prepare("INSERT INTO list_days (visitor_id, list_date) VALUES (?, date('now', '+7 hours')) ON CONFLICT DO NOTHING").bind(visitorId),
  ]);
  return json({ recorded: true }, 201);
}

const ROUTES = {
  '/api/menus': { method: 'GET', handle: (url, db) => getMenus(db) },
  '/api/shopping-list': { method: 'GET', handle: getShoppingList },
  '/api/random-menu': { method: 'GET', handle: getRandomMenu },
  '/api/list-days': { method: 'POST', handle: postListDay },
  '/api/price-reports': { method: 'POST', handle: postPriceReport },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null;
    if (!route) return errorResponse(404, 'NOT_FOUND', 'ไม่พบหน้าที่ต้องการ');
    if (request.method !== route.method) return errorResponse(405, 'METHOD_NOT_ALLOWED', 'ไม่รองรับคำขอนี้', {}, { Allow: route.method });
    try {
      return await route.handle(url, env.DB, request);
    } catch (error) {
      console.error(error);
      return errorResponse(500, 'INTERNAL_ERROR', 'ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง');
    }
  },
};
