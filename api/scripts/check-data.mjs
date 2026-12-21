import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FILES = {
  'menus.csv': ['menu_name', 'cuisine', 'dish_type', 'review_status'],
  'menu_aliases.csv': ['menu_name', 'alias'],
  'ingredients.csv': ['ingredient_name', 'standard_unit', 'review_status'],
  'recipes.csv': ['menu_name', 'ingredient_name', 'quantity_per_serving', 'unit', 'review_status'],
  'products.csv': [
    'ingredient_name', 'store', 'product_name', 'brand', 'pack_size', 'pack_unit',
    'price_baht', 'collected_date', 'product_url', 'quality_tier', 'review_status',
  ],
};
const STORES = new Set(["Lotus's", 'Big C', 'Tops']);
const REQUIRED_FIELDS = Object.fromEntries(
  Object.entries(FILES).map(([file, headers]) => [
    file,
    headers.filter((header) => !(file === 'products.csv' && header === 'quality_tier')),
  ]),
);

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

function isValidBahtPrice(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return false;
  try {
    const baht = BigInt(match[1]);
    const satang = baht * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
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

function parseTable(file, csv, errors) {
  if (typeof csv !== 'string') {
    addIssue(errors, file, null, 'Required CSV file is missing');
    return [];
  }

  let parsed;
  try {
    parsed = parseCsv(csv);
  } catch (error) {
    addIssue(errors, file, null, error.message);
    return [];
  }

  const expected = FILES[file];
  if (parsed.headers.length !== expected.length || expected.some((header, index) => parsed.headers[index] !== header)) {
    addIssue(errors, file, 1, `Header must be exactly: ${expected.join(',')}`);
    return [];
  }

  const records = [];
  for (const record of parsed.rows) {
    if (record.values.length !== expected.length) {
      addIssue(errors, file, record.line, `Expected ${expected.length} columns, found ${record.values.length}`);
      continue;
    }
    const values = Object.fromEntries(expected.map((header, index) => [header, record.values[index]]));
    let valid = true;
    for (const header of REQUIRED_FIELDS[file]) {
      if (values[header].trim() === '') {
        addIssue(errors, file, record.line, `Required field "${header}" is empty`);
        valid = false;
      }
    }
    if (valid) records.push({ ...values, _line: record.line });
    else records.push({ ...values, _line: record.line, _invalid: true });
  }
  return records;
}

export function validateData(csvFiles) {
  const errors = [];
  const warnings = [];
  const incomplete = [];
  const tables = Object.fromEntries(
    Object.keys(FILES).map((file) => [file, parseTable(file, csvFiles?.[file], errors)]),
  );
  const usable = (file) => tables[file].filter((record) => !record._invalid);
  const menus = usable('menus.csv');
  const aliases = usable('menu_aliases.csv');
  const ingredients = usable('ingredients.csv');
  const recipes = usable('recipes.csv');
  const products = usable('products.csv');

  for (const file of Object.keys(FILES)) {
    for (const record of usable(file)) {
      if (record.review_status === 'draft_ai') {
        addIssue(warnings, file, record._line, 'review_status is draft_ai; this data is not reviewed');
      }
    }
  }

  const menuNames = new Map();
  for (const menu of menus) {
    if (menuNames.has(menu.menu_name)) addIssue(errors, 'menus.csv', menu._line, `Duplicate menu name "${menu.menu_name}"`);
    else menuNames.set(menu.menu_name, menu._line);
    if (!['thai', 'international'].includes(menu.cuisine)) {
      addIssue(errors, 'menus.csv', menu._line, 'cuisine must be thai or international');
    }
    if (!['savory', 'sweet'].includes(menu.dish_type)) {
      addIssue(errors, 'menus.csv', menu._line, 'dish_type must be savory or sweet');
    }
  }

  const ingredientNames = new Map();
  for (const ingredient of ingredients) {
    if (ingredientNames.has(ingredient.ingredient_name)) {
      addIssue(errors, 'ingredients.csv', ingredient._line, `Duplicate ingredient name "${ingredient.ingredient_name}"`);
    } else {
      ingredientNames.set(ingredient.ingredient_name, ingredient._line);
    }
  }

  const aliasNames = new Map();
  for (const alias of aliases) {
    if (!menuNames.has(alias.menu_name)) {
      addIssue(errors, 'menu_aliases.csv', alias._line, `Unknown menu "${alias.menu_name}"`);
    }
    if (aliasNames.has(alias.alias)) addIssue(errors, 'menu_aliases.csv', alias._line, `Duplicate alias "${alias.alias}"`);
    else aliasNames.set(alias.alias, alias._line);
  }
  for (const [aliasName, aliasLine] of aliasNames) {
    if (menuNames.has(aliasName)) {
      addIssue(errors, 'menu_aliases.csv', aliasLine, `Alias "${aliasName}" collides with a menu name`);
    }
  }

  const recipePairs = new Set();
  const ingredientsByMenu = new Map();
  const ingredientsUsedInRecipes = new Set();
  for (const recipe of recipes) {
    if (!menuNames.has(recipe.menu_name)) addIssue(errors, 'recipes.csv', recipe._line, `Unknown menu "${recipe.menu_name}"`);
    if (!ingredientNames.has(recipe.ingredient_name)) {
      addIssue(errors, 'recipes.csv', recipe._line, `Unknown ingredient "${recipe.ingredient_name}"`);
    } else {
      ingredientsUsedInRecipes.add(recipe.ingredient_name);
    }
    const pair = `${recipe.menu_name}\u0000${recipe.ingredient_name}`;
    if (recipePairs.has(pair)) addIssue(errors, 'recipes.csv', recipe._line, 'Duplicate menu and ingredient recipe');
    recipePairs.add(pair);
    if (!isPositiveNumber(recipe.quantity_per_serving)) {
      addIssue(errors, 'recipes.csv', recipe._line, 'quantity_per_serving must be a positive number');
    }
    const ingredient = ingredients.find((item) => item.ingredient_name === recipe.ingredient_name);
    if (ingredient && recipe.unit !== ingredient.standard_unit) {
      addIssue(errors, 'recipes.csv', recipe._line, `unit must match standard_unit "${ingredient.standard_unit}"`);
    }
    if (menuNames.has(recipe.menu_name)) {
      if (!ingredientsByMenu.has(recipe.menu_name)) ingredientsByMenu.set(recipe.menu_name, new Set());
      ingredientsByMenu.get(recipe.menu_name).add(recipe.ingredient_name);
    }
  }
  for (const [menuName, recipeIngredients] of ingredientsByMenu) {
    if (recipeIngredients.size > 10) {
      addIssue(errors, 'recipes.csv', null, `Menu "${menuName}" has more than 10 ingredients`);
    }
  }

  const ingredientsWithProducts = new Set();
  for (const product of products) {
    if (!ingredientNames.has(product.ingredient_name)) {
      addIssue(errors, 'products.csv', product._line, `Unknown ingredient "${product.ingredient_name}"`);
    } else {
      ingredientsWithProducts.add(product.ingredient_name);
    }
    const ingredient = ingredients.find((item) => item.ingredient_name === product.ingredient_name);
    if (ingredient && product.pack_unit !== ingredient.standard_unit) {
      addIssue(errors, 'products.csv', product._line, `pack_unit must match standard_unit "${ingredient.standard_unit}"`);
    }
    if (!STORES.has(product.store)) addIssue(errors, 'products.csv', product._line, `store must be one of ${[...STORES].join(', ')}`);
    if (!isPositiveNumber(product.pack_size)) addIssue(errors, 'products.csv', product._line, 'pack_size must be a positive number');
    if (!isValidBahtPrice(product.price_baht)) {
      addIssue(errors, 'products.csv', product._line, 'price_baht must be greater than 0 with at most 2 decimal places');
    }
    if (!isIsoDate(product.collected_date)) addIssue(errors, 'products.csv', product._line, 'collected_date must be a valid ISO date (YYYY-MM-DD)');
    try {
      const url = new URL(product.product_url);
      if (!product.product_url.startsWith('https://') || url.protocol !== 'https:') throw new Error('not an absolute https URL');
    } catch {
      addIssue(errors, 'products.csv', product._line, 'product_url must be a valid https URL');
    }
    if (product.quality_tier.trim() === '') {
      addIssue(warnings, 'products.csv', product._line, 'quality_tier is missing; its allowed range is unresolved');
    } else if (!/^\d+$/.test(product.quality_tier.trim()) || Number(product.quality_tier) <= 0) {
      addIssue(errors, 'products.csv', product._line, 'quality_tier must be a positive integer when set');
    }
  }

  const thaiCount = menus.filter((menu) => menu.cuisine === 'thai').length;
  const internationalCount = menus.filter((menu) => menu.cuisine === 'international').length;
  if (menus.length > 40) addIssue(errors, 'menus.csv', null, 'There must be exactly 40 menus');
  if (thaiCount > 20 || internationalCount > 20) {
    addIssue(errors, 'menus.csv', null, 'Menu counts cannot exceed 20 Thai and 20 international menus');
  }
  if (menus.length < 40 || thaiCount < 20 || internationalCount < 20) {
    incomplete.push('Expected 40 menus, with 20 Thai and 20 international menus');
  }
  if (ingredients.length > 100) addIssue(errors, 'ingredients.csv', null, 'There must be no more than 100 ingredients');

  const menusWithAliases = new Set(aliases.filter((alias) => menuNames.has(alias.menu_name)).map((alias) => alias.menu_name));
  const menusWithRecipes = new Set(recipes.filter((recipe) => menuNames.has(recipe.menu_name)).map((recipe) => recipe.menu_name));
  for (const menu of menus) {
    if (!menusWithAliases.has(menu.menu_name)) incomplete.push(`Menu "${menu.menu_name}" has no alias`);
    if (!menusWithRecipes.has(menu.menu_name)) incomplete.push(`Menu "${menu.menu_name}" has no recipe`);
  }
  for (const ingredient of ingredients) {
    if (!ingredientsUsedInRecipes.has(ingredient.ingredient_name)) {
      incomplete.push(`Ingredient "${ingredient.ingredient_name}" is not used by any recipe`);
    }
    if (!ingredientsWithProducts.has(ingredient.ingredient_name)) {
      incomplete.push(`Ingredient "${ingredient.ingredient_name}" has no product`);
    }
  }

  const status = errors.length > 0 ? 'ERROR' : incomplete.length > 0 ? 'INCOMPLETE' : 'PASS';
  return {
    status,
    exitCode: status === 'ERROR' ? 1 : status === 'INCOMPLETE' ? 2 : 0,
    errors,
    warnings,
    incomplete,
  };
}

export async function checkDataDirectory(dataDirectory) {
  const files = {};
  const readErrors = [];
  for (const file of Object.keys(FILES)) {
    try {
      files[file] = await readFile(path.join(dataDirectory, file), 'utf8');
    } catch (error) {
      files[file] = undefined;
      if (error.code !== 'ENOENT') readErrors.push({ file, message: error.message });
    }
  }
  const result = validateData(files);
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

async function main() {
  const defaultDataDirectory = fileURLToPath(new URL('../data/', import.meta.url));
  const dataDirectory = path.resolve(process.argv[2] ?? defaultDataDirectory);
  const result = await checkDataDirectory(dataDirectory);
  console.log(result.status);
  printIssues('ERROR', result.errors);
  printIssues('INCOMPLETE', result.incomplete.map((message) => ({ file: 'dataset', row: null, message })));
  printIssues('WARNING', result.warnings);
  process.exitCode = result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`ERROR ${error.message}`);
    process.exitCode = 1;
  });
}
