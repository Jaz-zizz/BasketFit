import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The single price source for all three stores. Update this name when a new collection round replaces the file.
// Vegetables that stores sell by weight and price per kilogram. They are bought in steps of 100 g, rounded up.
// Other sold_by_weight rows stay out: some are really per pack or per piece, such as eggs and limes at Big C.
const WEIGHED_INGREDIENTS = new Set(['ต้นหอม', 'กะหล่ำปลี', 'ผักกาดขาว', 'แครอท', 'มะละกอดิบ']);
const WEIGHED_STEP_GRAMS = 100;

export const PRICE_FILE = 'prices-all-2026-12-22.csv';
const TABLES = {
  'menus.csv': {
    headers: ['menu_id', 'name', 'cuisine', 'variant_count', 'review_status'],
    required: ['menu_id', 'name', 'cuisine', 'variant_count', 'review_status'],
  },
  'menu_aliases.csv': {
    headers: ['menu_name', 'alias'],
    required: ['menu_name', 'alias'],
  },
  'variants.csv': {
    headers: ['variant_id', 'menu_id', 'variant_type', 'variant_name', 'servings', 'cook_time_min', 'steps', 'review_status'],
    required: ['variant_id', 'menu_id', 'variant_type', 'variant_name', 'servings', 'cook_time_min', 'steps', 'review_status'],
  },
  'ingredients.csv': {
    headers: ['ingredient_name', 'is_basic_seasoning', 'units_used', 'product_name', 'notes'],
    required: ['ingredient_name', 'is_basic_seasoning', 'units_used', 'product_name'],
  },
  'recipes.csv': {
    headers: ['variant_id', 'line_no', 'ingredient_name', 'quantity', 'unit', 'is_basic_seasoning', 'review_status', 'reviewed_by'],
    required: ['variant_id', 'line_no', 'ingredient_name', 'quantity', 'unit', 'is_basic_seasoning', 'review_status'],
  },
  [PRICE_FILE]: {
    headers: ['store', 'ingredient_name', 'product_name', 'brand', 'pack_qty', 'pack_unit', 'pack_count', 'sold_by_weight', 'price', 'is_promo', 'in_stock', 'match', 'product_url', 'collected_date', 'collected_by', 'note', 'quality_tier', 'tier_review_status'],
    required: ['store', 'ingredient_name'],
  },
};
const STORES = ["Lotus's", 'Big C', 'Tops'];
const STORE_DOMAINS = { "Lotus's": 'lotuss.com', 'Big C': 'bigc.co.th', Tops: 'tops.co.th' };
const CUISINE_BY_SOURCE_VALUE = { T: 'thai', F: 'international' };

export function parseCsv(text) {
  if (typeof text !== 'string') throw new TypeError('CSV input must be a string');

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;
  let line = 1;
  let rowLine = 1;

  const finishField = () => {
    row.push(field);
    field = '';
    closedQuote = false;
  };
  const finishRow = () => {
    finishField();
    rows.push({ values: row, line: rowLine });
    row = [];
    rowLine = line + 1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else if (char === '\r' || char === '\n') {
        if (char === '\r' && text[index + 1] === '\n') index += 1;
        field += '\n';
        line += 1;
      } else {
        field += char;
      }
      continue;
    }

    if (closedQuote && char !== ',' && char !== '\r' && char !== '\n') {
      throw new Error(`Unexpected character after closing quote at line ${line}`);
    }
    if (char === '"') {
      if (field !== '' || closedQuote) throw new Error(`Unexpected quote at line ${line}`);
      quoted = true;
    } else if (char === ',') {
      finishField();
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      finishRow();
      line += 1;
      rowLine = line;
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error(`Unclosed quoted field starting before line ${line}`);
  if (field !== '' || row.length > 0 || closedQuote) {
    finishField();
    rows.push({ values: row, line: rowLine });
  }

  if (rows.length === 0) throw new Error('CSV is empty and has no header row');
  const [headerRow, ...dataRows] = rows;
  const headers = [...headerRow.values];
  if (headers.length > 0) headers[0] = headers[0].replace(/^\uFEFF/, '');
  return {
    headers,
    rows: dataRows.map(({ values, line: rowNumber }) => ({ values, line: rowNumber })),
  };
}

function addIssue(list, file, row, message) {
  list.push({ file, row, message });
}

function isPositiveNumber(value) {
  return /^\d+(?:\.\d+)?$/.test(value.trim()) && Number.isFinite(Number(value)) && Number(value) > 0;
}

function isValidPrice(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return false;
  try {
    const satang = BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
    return satang > 0n && satang <= 9223372036854775807n;
  } catch {
    return false;
  }
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeUnit(unit) {
  const value = unit.trim().toLowerCase().replaceAll(' ', '');
  const aliases = new Map([
    ['g', { dimension: 'mass', baseUnit: 'g', factor: 1 }],
    ['กรัม', { dimension: 'mass', baseUnit: 'g', factor: 1 }],
    ['ก.', { dimension: 'mass', baseUnit: 'g', factor: 1 }],
    ['ก', { dimension: 'mass', baseUnit: 'g', factor: 1 }],
    ['kg', { dimension: 'mass', baseUnit: 'g', factor: 1000 }],
    ['กก.', { dimension: 'mass', baseUnit: 'g', factor: 1000 }],
    ['กก', { dimension: 'mass', baseUnit: 'g', factor: 1000 }],
    ['กิโลกรัม', { dimension: 'mass', baseUnit: 'g', factor: 1000 }],
    ['ml', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['มล.', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['มล', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['มิลลิลิตร', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['cc', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['ซีซี', { dimension: 'volume', baseUnit: 'ml', factor: 1 }],
    ['l', { dimension: 'volume', baseUnit: 'ml', factor: 1000 }],
    ['ล.', { dimension: 'volume', baseUnit: 'ml', factor: 1000 }],
    ['ล', { dimension: 'volume', baseUnit: 'ml', factor: 1000 }],
    ['ลิตร', { dimension: 'volume', baseUnit: 'ml', factor: 1000 }],
  ]);
  return aliases.get(value) ?? (value ? { dimension: 'discrete', unit: value, factor: 1 } : null);
}

function parsePack(product) {
  const quantity = product.pack_qty.trim();
  const count = product.pack_count.trim();
  const unit = normalizeUnit(product.pack_unit);
  if (!unit || !/^\d+(?:\.\d+)?$/.test(quantity) || !/^\d+$/.test(count)) return null;
  const itemAmount = Number(quantity) * unit.factor;
  const amount = itemAmount * Number(count);
  return amount > 0 ? { amount, itemAmount, dimension: unit.dimension, unit: unit.baseUnit ?? unit.unit } : null;
}

const NAME_SIZE_PATTERN = /(\d[\d,]*(?:\.\d+)?)\s*(กิโลกรัม|กก\.?|กรัม|ก\.|มิลลิลิตร|มล\.?|ลิตร|ล\.|ซีซี|kg|ml|cc|g|l)(?![a-z])/gi;

// Catches unit-conversion slips such as "150 ก." stored as 150000. Names without exactly one size are not judged.
function packMatchesName(pack, productName) {
  const sizes = [...productName.matchAll(NAME_SIZE_PATTERN)];
  if (sizes.length !== 1) return true;
  const unit = normalizeUnit(sizes[0][2]);
  if (unit.dimension !== pack.dimension) return true;
  const named = Number(sizes[0][1].replaceAll(',', '')) * unit.factor;
  return [pack.itemAmount, pack.amount].some((amount) => Math.abs(amount - named) <= named * 0.01);
}

function parseTable(file, csv, errors) {
  const spec = TABLES[file];
  if (typeof csv !== 'string') {
    addIssue(errors, file, null, 'Required source CSV is missing');
    return [];
  }

  let parsed;
  try {
    parsed = parseCsv(csv);
  } catch (error) {
    addIssue(errors, file, null, error.message);
    return [];
  }

  if (parsed.headers.length !== spec.headers.length || spec.headers.some((header, index) => parsed.headers[index] !== header)) {
    addIssue(errors, file, 1, `Header must be exactly: ${spec.headers.join(',')}`);
    return [];
  }

  const records = [];
  for (const record of parsed.rows) {
    if (record.values.length !== spec.headers.length) {
      addIssue(errors, file, record.line, `Expected ${spec.headers.length} columns, found ${record.values.length}`);
      continue;
    }
    const values = Object.fromEntries(spec.headers.map((header, index) => [header, record.values[index]]));
    let invalid = false;
    for (const header of spec.required) {
      if (values[header].trim() === '') {
        addIssue(errors, file, record.line, `Required field "${header}" is empty`);
        invalid = true;
      }
    }
    records.push({ ...values, _line: record.line, _invalid: invalid });
  }
  return records;
}

function addProductIssue(list, product, message) {
  addIssue(list, product.file, product._line, message);
}

function validateProduct(product, ingredientsByName, eligibleByIngredient, eligibleByStore, errors, incomplete) {
  let eligible = true;
  const price = product.price.trim();

  const ingredient = ingredientsByName.get(product.ingredient_name);
  if (!ingredient) {
    addProductIssue(incomplete, product, `Ingredient "${product.ingredient_name}" does not exactly match the ingredient master; no fuzzy match was attempted`);
    eligible = false;
  }

  if (price === '') {
    addProductIssue(incomplete, product, 'Price is missing; product is not eligible');
    eligible = false;
  } else if (!isValidPrice(price)) {
    addProductIssue(errors, product, 'price must be greater than 0 with at most 2 decimal places');
    eligible = false;
  }

  const soldByWeight = product.sold_by_weight.trim();
  let parsedPack;
  const weighed = soldByWeight === '1' && WEIGHED_INGREDIENTS.has(product.ingredient_name);
  if (weighed) {
    // The price of these rows is per kilogram, whatever pack_qty says.
    parsedPack = { amount: WEIGHED_STEP_GRAMS, dimension: 'mass', unit: 'g' };
  } else if (soldByWeight === '1') {
    addProductIssue(incomplete, product, 'Sold by weight; the price is not a fixed full-pack price');
    eligible = false;
  } else if (soldByWeight !== '' && soldByWeight !== '0') {
    addProductIssue(errors, product, 'sold_by_weight must be blank, 0, or 1');
    eligible = false;
  } else {
    parsedPack = parsePack(product);
    if (!parsedPack) {
      addProductIssue(incomplete, product, `Pack "${product.pack_qty} ${product.pack_unit} x ${product.pack_count}" is missing or unsupported; product is not eligible`);
      eligible = false;
    } else if (!packMatchesName(parsedPack, product.product_name)) {
      addProductIssue(errors, product, `Pack "${product.pack_qty} ${product.pack_unit}" does not match the size in product_name "${product.product_name}"`);
      eligible = false;
    }
  }

  const inStock = product.in_stock.trim();
  if (inStock === '0') {
    addProductIssue(incomplete, product, 'Out of stock; product is not eligible');
    eligible = false;
  } else if (inStock !== '' && inStock !== '1') {
    addProductIssue(errors, product, 'in_stock must be blank, 0, or 1');
    eligible = false;
  }

  const collectedDate = product.collected_date.trim();
  if (collectedDate === '') {
    addProductIssue(incomplete, product, 'Collection date is missing');
    eligible = false;
  } else if (!isIsoDate(collectedDate)) {
    addProductIssue(errors, product, 'collected_date must be a valid ISO date (YYYY-MM-DD)');
    eligible = false;
  }

  if (product.product_name.trim() === '') {
    addProductIssue(incomplete, product, 'Product name is missing; product is not eligible');
    eligible = false;
  }

  if (product.brand.trim() === '') {
    addProductIssue(incomplete, product, 'Brand is missing; product is not eligible');
    eligible = false;
  }

  const productUrl = product.product_url.trim();
  if (productUrl === '') {
    addProductIssue(incomplete, product, 'Product URL is missing');
    eligible = false;
  } else {
    try {
      const url = new URL(productUrl);
      if (url.protocol !== 'https:') throw new Error('not https');
      const expectedDomain = STORE_DOMAINS[product.store];
      if (expectedDomain && url.hostname !== expectedDomain && !url.hostname.endsWith(`.${expectedDomain}`)) {
        addProductIssue(errors, product, `product_url host does not match source store ${product.store}`);
        eligible = false;
      }
    } catch {
      addProductIssue(errors, product, 'product_url must be a valid https URL');
      eligible = false;
    }
  }

  // A blank tier is allowed: the product can be bought but is never used as an upgrade.
  if (!['', '1', '2', '3'].includes(product.quality_tier)) {
    addProductIssue(errors, product, 'quality_tier must be blank, 1, 2, or 3');
    eligible = false;
  }
  if (!['', 'draft_ai', 'reviewed'].includes(product.tier_review_status) || (product.quality_tier !== '' && product.tier_review_status === '')) {
    addProductIssue(errors, product, 'tier_review_status must be draft_ai or reviewed when quality_tier is set');
    eligible = false;
  }

  if (!STORES.includes(product.store)) {
    addProductIssue(errors, product, `Store must be one of ${STORES.join(', ')}`);
    eligible = false;
  }
  if (ingredient && parsedPack) {
    const ingredientUnit = normalizeUnit(ingredient.units_used);
    if (!ingredientUnit
      || ingredientUnit.dimension !== parsedPack.dimension
      || (ingredientUnit.dimension === 'discrete' && ingredientUnit.unit !== parsedPack.unit)) {
      addProductIssue(incomplete, product, `Pack unit cannot be resolved to ingredient unit "${ingredient.units_used}"; product is not eligible`);
      eligible = false;
    }
  }

  if (!eligible || !ingredient) return null;
  eligibleByIngredient.add(ingredient.ingredient_name);
  eligibleByStore.set(product.store, (eligibleByStore.get(product.store) ?? 0) + 1);
  return {
    ...product,
    packQuantity: parsedPack.amount / normalizeUnit(ingredient.units_used).factor,
    packUnit: ingredient.units_used,
    priceSatang: Math.round(Number(price) * 100 * (weighed ? WEIGHED_STEP_GRAMS / 1000 : 1)),
    soldByWeight: weighed ? 1 : 0,
  };
}

export function validateData(csvFiles, { reviewChecklistText } = {}) {
  const errors = [];
  const warnings = [];
  const incomplete = [];
  const tables = Object.fromEntries(Object.keys(TABLES).map((file) => [
    file,
    parseTable(file, csvFiles?.[file], errors),
  ]));
  const usable = (file) => tables[file].filter((record) => !record._invalid);
  const menus = usable('menus.csv').map((menu) => ({
    ...menu,
    sourceCuisine: menu.cuisine,
    cuisine: CUISINE_BY_SOURCE_VALUE[menu.cuisine] ?? null,
  }));
  const variants = usable('variants.csv');
  const ingredients = usable('ingredients.csv');
  const recipes = usable('recipes.csv');

  for (const file of ['menus.csv', 'recipes.csv']) {
    for (const record of usable(file)) {
      if (record.review_status !== 'reviewed') {
        addIssue(warnings, file, record._line, `review_status is "${record.review_status}"; this row is not confirmed as reviewed`);
      }
    }
  }

  const menuById = new Map();
  const menuNames = new Set();
  const cuisineCounts = { thai: 0, international: 0 };
  for (const menu of menus) {
    if (menuById.has(menu.menu_id)) addIssue(errors, 'menus.csv', menu._line, `Duplicate menu_id "${menu.menu_id}"`);
    else menuById.set(menu.menu_id, menu);
    if (menuNames.has(menu.name)) addIssue(errors, 'menus.csv', menu._line, `Duplicate menu name "${menu.name}"`);
    menuNames.add(menu.name);
    if (!['thai', 'international'].includes(menu.cuisine)) {
      addIssue(errors, 'menus.csv', menu._line, 'source cuisine must be T or F');
    } else {
      cuisineCounts[menu.cuisine] += 1;
    }
    if (!/^\d+$/.test(menu.variant_count) || Number(menu.variant_count) < 1) {
      addIssue(errors, 'menus.csv', menu._line, 'variant_count must be a positive integer');
    }
  }

  const menuIdByName = new Map(menus.map((menu) => [menu.name, menu.menu_id]));
  const seenAliases = new Set();
  const menuAliases = [];
  for (const row of usable('menu_aliases.csv')) {
    const alias = row.alias.trim();
    const menuId = menuIdByName.get(row.menu_name);
    if (!menuId) addIssue(errors, 'menu_aliases.csv', row._line, `Unknown menu_name "${row.menu_name}"`);
    if (seenAliases.has(alias)) addIssue(errors, 'menu_aliases.csv', row._line, `Duplicate alias "${alias}"`);
    else if (menuId) menuAliases.push({ menu_id: menuId, alias });
    seenAliases.add(alias);
  }
  const menusWithAlias = new Set(menuAliases.map(({ menu_id: menuId }) => menuId));
  for (const menu of menus) {
    if (!menusWithAlias.has(menu.menu_id)) addIssue(incomplete, 'menus.csv', menu._line, `Menu "${menu.name}" has no alias`);
  }

  const variantsById = new Map();
  const variantsByMenu = new Map();
  for (const variant of variants) {
    if (variantsById.has(variant.variant_id)) addIssue(errors, 'variants.csv', variant._line, `Duplicate variant_id "${variant.variant_id}"`);
    else variantsById.set(variant.variant_id, variant);
    if (!menuById.has(variant.menu_id)) {
      addIssue(errors, 'variants.csv', variant._line, `Unknown menu_id "${variant.menu_id}"`);
    } else {
      variantsByMenu.set(variant.menu_id, (variantsByMenu.get(variant.menu_id) ?? 0) + 1);
    }
    if (!isPositiveNumber(variant.servings)) addIssue(errors, 'variants.csv', variant._line, 'servings must be a positive number');
    else if (Number(variant.servings) !== 1) {
      addIssue(errors, 'variants.csv', variant._line, 'servings must be 1 because recipe quantities are per one serving');
    }
    if (!['homemade', 'ready_made'].includes(variant.variant_type)) {
      addIssue(errors, 'variants.csv', variant._line, 'variant_type must be homemade or ready_made');
    }
    if (!/^\d+$/.test(variant.cook_time_min) || Number(variant.cook_time_min) < 1) {
      addIssue(errors, 'variants.csv', variant._line, 'cook_time_min must be a positive integer');
    }
    if (variant.review_status !== 'reviewed') {
      addIssue(warnings, 'variants.csv', variant._line, `review_status is "${variant.review_status}"; this row is not confirmed as reviewed`);
    }
  }
  for (const menu of menus) {
    const actual = variantsByMenu.get(menu.menu_id) ?? 0;
    if (Number(menu.variant_count) !== actual) {
      addIssue(errors, 'menus.csv', menu._line, `variant_count is ${menu.variant_count}, but ${actual} variants reference this menu_id`);
    }
  }

  const ingredientsByName = new Map();
  for (const ingredient of ingredients) {
    if (ingredientsByName.has(ingredient.ingredient_name)) {
      addIssue(errors, 'ingredients.csv', ingredient._line, `Duplicate ingredient_name "${ingredient.ingredient_name}"`);
    } else {
      ingredientsByName.set(ingredient.ingredient_name, ingredient);
    }
    if (!['0', '1'].includes(ingredient.is_basic_seasoning)) {
      addIssue(errors, 'ingredients.csv', ingredient._line, 'is_basic_seasoning must be 0 or 1');
    }
  }

  const recipeKeys = new Set();
  const recipeLinesByVariant = new Map();
  const usedIngredients = new Set();
  for (const recipe of recipes) {
    const variant = variantsById.get(recipe.variant_id);
    if (!variant) addIssue(errors, 'recipes.csv', recipe._line, `Unknown variant_id "${recipe.variant_id}"`);
    const ingredient = ingredientsByName.get(recipe.ingredient_name);
    if (!ingredient) {
      addIssue(errors, 'recipes.csv', recipe._line, `Unknown ingredient "${recipe.ingredient_name}"`);
    } else {
      usedIngredients.add(recipe.ingredient_name);
      if (recipe.unit !== ingredient.units_used) {
        addIssue(errors, 'recipes.csv', recipe._line, `unit "${recipe.unit}" must match units_used "${ingredient.units_used}"`);
      }
      if (recipe.is_basic_seasoning !== ingredient.is_basic_seasoning) {
        addIssue(errors, 'recipes.csv', recipe._line, `is_basic_seasoning "${recipe.is_basic_seasoning}" does not match ingredients.csv value "${ingredient.is_basic_seasoning}"`);
      }
    }
    if (!/^\d+$/.test(recipe.line_no)) {
      addIssue(errors, 'recipes.csv', recipe._line, 'line_no must be a non-negative integer');
    }
    if (!isPositiveNumber(recipe.quantity)) addIssue(errors, 'recipes.csv', recipe._line, 'quantity must be a positive number');
    if (!['0', '1'].includes(recipe.is_basic_seasoning)) addIssue(errors, 'recipes.csv', recipe._line, 'is_basic_seasoning must be 0 or 1');
    if (recipe.review_status !== 'reviewed') {
      addIssue(warnings, 'recipes.csv', recipe._line, `review_status is "${recipe.review_status}"; this row is not confirmed as reviewed`);
    }
    const key = `${recipe.variant_id}\u0000${recipe.line_no}`;
    if (recipeKeys.has(key)) addIssue(errors, 'recipes.csv', recipe._line, `Duplicate line_no "${recipe.line_no}" for variant "${recipe.variant_id}"`);
    recipeKeys.add(key);
    if (variant) {
      const entry = recipeLinesByVariant.get(recipe.variant_id) ?? { total: 0, primary: 0, file: 'recipes.csv', row: recipe._line };
      entry.total += 1;
      if (recipe.is_basic_seasoning === '0') entry.primary += 1;
      recipeLinesByVariant.set(recipe.variant_id, entry);
    }
  }

  for (const variant of variants) {
    if (!recipeLinesByVariant.has(variant.variant_id)) {
      addIssue(incomplete, 'variants.csv', variant._line, `Variant "${variant.variant_id}" has no recipe rows`);
    }
  }

  const variantRecipeCounts = [...recipeLinesByVariant.entries()].map(([variantId, counts]) => ({
    variantId,
    total: counts.total,
    primary: counts.primary,
  }));
  // Basic seasonings do not count toward the per-menu cap (team rule in AGENTS.md).
  for (const { variantId, primary } of variantRecipeCounts) {
    if (primary > 10) {
      const sourceRow = recipeLinesByVariant.get(variantId).row;
      addIssue(errors, 'recipes.csv', sourceRow,
        `Variant "${variantId}" has ${primary} primary ingredients; the maximum is 10, excluding basic seasonings`);
    }
  }

  const products = usable(PRICE_FILE).map((product) => ({ ...product, file: PRICE_FILE }));

  const eligibleByIngredient = new Set();
  const eligibleByStore = new Map(STORES.map((store) => [store, 0]));
  const eligibleProducts = [];
  for (const product of products) {
    const eligibleProduct = validateProduct(product, ingredientsByName, eligibleByIngredient, eligibleByStore, errors, incomplete);
    if (eligibleProduct) eligibleProducts.push(eligibleProduct);
  }
  for (const ingredient of ingredients) {
    if (!usedIngredients.has(ingredient.ingredient_name)) {
      addIssue(incomplete, 'ingredients.csv', ingredient._line, `Ingredient "${ingredient.ingredient_name}" is not used by any recipe`);
    }
    if (!eligibleByIngredient.has(ingredient.ingredient_name)) {
      addIssue(incomplete, 'ingredients.csv', ingredient._line, `Ingredient "${ingredient.ingredient_name}" has no eligible price coverage at any allowed store`);
    }
  }

  const menuCount = menus.length;
  if (menuCount < 40 || cuisineCounts.thai < 20 || cuisineCounts.international < 20) {
    addIssue(incomplete, 'menus.csv', null, `Expected 40 menus, with 20 Thai and 20 international; found ${menuCount} menus, ${cuisineCounts.thai} Thai, and ${cuisineCounts.international} international`);
  }
  if (menuCount > 40) addIssue(errors, 'menus.csv', null, 'There must be exactly 40 menus');
  if (cuisineCounts.thai > 20 || cuisineCounts.international > 20) addIssue(errors, 'menus.csv', null, 'Menu counts cannot exceed 20 Thai and 20 international');
  if (ingredients.length > 100) addIssue(errors, 'ingredients.csv', null, 'There must be no more than 100 ingredients');

  addIssue(incomplete, 'menus.csv', 1, 'The source has no dish_type field; savory or sweet values are unresolved');
  const draftTiers = eligibleProducts.filter((product) => product.tier_review_status === 'draft_ai').length;
  if (draftTiers > 0) addIssue(warnings, PRICE_FILE, null, `${draftTiers} products use a draft_ai quality_tier; these tiers are not confirmed as reviewed`);
  const missingTiers = eligibleProducts.filter((product) => product.quality_tier === '' && product.tier_review_status === ''
    && ingredientsByName.get(product.ingredient_name).is_basic_seasoning === '0').length;
  if (missingTiers > 0) addIssue(incomplete, PRICE_FILE, null, `${missingTiers} products have no quality_tier and are never used as an upgrade`);

  const declaredReviewedRows = recipes.filter((recipe) => recipe.review_status === 'reviewed').length;
  if (declaredReviewedRows > 0) {
    if (typeof reviewChecklistText !== 'string') {
      addIssue(incomplete, 'docs/recipe-review-checklist.md', null,
        'Review checklist is unavailable; CSV review_status alone does not confirm QA review');
    } else {
      const checkedItems = [...reviewChecklistText.matchAll(/-\s*\[[xX]\]/g)].length;
      const uncheckedItems = [...reviewChecklistText.matchAll(/-\s*\[\s\]/g)].length;
      if (uncheckedItems > 0) {
        addIssue(incomplete, 'docs/recipe-review-checklist.md', null,
          `${uncheckedItems} review checklist items remain unchecked while ${declaredReviewedRows} recipe rows declare reviewed`);
      }
      if (checkedItems === 0 && uncheckedItems === 0) {
        addIssue(incomplete, 'docs/recipe-review-checklist.md', null,
          'Review checklist has no checked items; CSV review_status alone does not confirm QA review');
      }
    }
  }

  const counts = {
    menus: menuCount,
    variants: variants.length,
    ingredients: ingredients.length,
    recipeRows: recipes.length,
    products: products.length,
    eligibleProducts: eligibleProducts.length,
    productsByStore: Object.fromEntries(eligibleByStore),
    recipeLinesByVariant: variantRecipeCounts,
  };
  const status = errors.length > 0 ? 'ERROR' : incomplete.length > 0 ? 'INCOMPLETE' : 'PASS';
  return {
    status,
    exitCode: status === 'ERROR' ? 1 : status === 'INCOMPLETE' ? 2 : 0,
    errors,
    warnings,
    incomplete,
    counts,
    data: { menus, menuAliases, variants, ingredients, recipes, products: eligibleProducts },
  };
}

export async function checkDataDirectory(dataDirectory) {
  const files = {};
  const readErrors = [];
  for (const file of Object.keys(TABLES)) {
    try {
      files[file] = await readFile(path.join(dataDirectory, file), 'utf8');
    } catch (error) {
      files[file] = undefined;
      if (error.code !== 'ENOENT') readErrors.push({ file, message: error.message });
    }
  }
  let reviewChecklistText;
  try {
    reviewChecklistText = await readFile(path.join(path.dirname(path.resolve(dataDirectory)), 'docs/recipe-review-checklist.md'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') readErrors.push({ file: 'docs/recipe-review-checklist.md', message: error.message });
  }
  const result = validateData(files, { reviewChecklistText });
  for (const { file, message } of readErrors) addIssue(result.errors, file, null, message);
  if (readErrors.length > 0) {
    result.status = 'ERROR';
    result.exitCode = 1;
  }
  return result;
}

function printIssues(label, issues) {
  for (const issue of issues) {
    const location = issue.row === null ? issue.file : `${issue.file}:${issue.row}`;
    console.log(`${label} ${location} ${issue.message}`);
  }
}

function printSummary(counts) {
  console.log(`COUNTS menus=${counts.menus} variants=${counts.variants} ingredients=${counts.ingredients} recipe_rows=${counts.recipeRows} products=${counts.products} eligible_products=${counts.eligibleProducts}`);
  console.log(`ELIGIBLE_PRODUCTS_BY_STORE ${STORES.map((store) => `${store}=${counts.productsByStore[store]}`).join(' ')}`);
  for (const variant of counts.recipeLinesByVariant) {
    console.log(`RECIPE_LINES ${variant.variantId} total=${variant.total} primary=${variant.primary}`);
  }
}

async function main() {
  const dataDirectory = path.resolve(process.argv[2] ?? fileURLToPath(new URL('../../data/', import.meta.url)));
  const result = await checkDataDirectory(dataDirectory);
  console.log(result.status);
  printSummary(result.counts);
  printIssues('ERROR', result.errors);
  printIssues('INCOMPLETE', result.incomplete);
  printIssues('WARNING', result.warnings);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`ERROR ${error.message}`);
    process.exitCode = 1;
  });
}
