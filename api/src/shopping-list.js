// Fixed order used only to break exact ties, so the same input always gives the same list.
const STORE_ORDER = ["Lotus's", 'Big C', 'Tops'];
// Quantities are compared as whole thousandths so sums such as 0.1 + 0.2 do not add an extra pack.
const QUANTITY_SCALE = 1000;

function toScaled(value, label) {
  const scaled = Math.round(value * QUANTITY_SCALE);
  if (typeof value !== 'number' || !Number.isSafeInteger(scaled) || scaled <= 0) {
    throw new RangeError(`${label} must be a positive number`);
  }
  return scaled;
}

function mergeRecipeItems(recipeItems) {
  const merged = new Map();
  for (const item of recipeItems) {
    const needed = toScaled(item.quantity, `quantity of "${item.ingredient_name}"`);
    const existing = merged.get(item.ingredient_name);
    if (!existing) {
      merged.set(item.ingredient_name, {
        ingredientName: item.ingredient_name,
        unit: item.unit,
        isBasicSeasoning: item.is_basic_seasoning === 1,
        needed,
      });
    } else if (existing.unit !== item.unit) {
      throw new RangeError(`"${item.ingredient_name}" uses more than one unit`);
    } else {
      existing.needed += needed;
    }
  }
  return [...merged.values()];
}

function priceOption(product, needed) {
  const pack = toScaled(product.pack_quantity, `pack_quantity of "${product.ingredient_name}"`);
  if (!Number.isSafeInteger(product.price_satang) || product.price_satang <= 0) {
    throw new RangeError(`price_satang of "${product.ingredient_name}" must be a positive integer`);
  }
  const packs = Math.ceil(needed / pack);
  return { product, packs, costSatang: packs * product.price_satang, leftover: packs * pack - needed };
}

function compareOptions(a, b) {
  return a.costSatang - b.costSatang
    || STORE_ORDER.indexOf(a.product.store) - STORE_ORDER.indexOf(b.product.store)
    || (a.product.product_url < b.product.product_url ? -1 : Number(a.product.product_url > b.product.product_url));
}

/**
 * Builds the shopping list for one serving of one variant.
 *
 * recipeItems and products use the column names in schema.sql. Pass only current prices:
 * the cheapest product is chosen by what the shopper pays, packs × pack price.
 * Basic seasonings are returned in pantryItems and never priced.
 * totalSatang is null when any ingredient has no price, so a partial total cannot be shown.
 */
export function buildShoppingList(recipeItems, products) {
  if (recipeItems.length === 0) throw new RangeError('recipeItems must not be empty');

  const items = [];
  const pantryItems = [];
  const missingIngredients = [];
  for (const { ingredientName, unit, isBasicSeasoning, needed } of mergeRecipeItems(recipeItems)) {
    const base = { ingredientName, neededQuantity: needed / QUANTITY_SCALE, unit };
    if (isBasicSeasoning) {
      pantryItems.push(base);
      continue;
    }
    const [best] = products
      .filter((product) => product.ingredient_name === ingredientName && product.pack_unit === unit)
      .map((product) => priceOption(product, needed))
      .sort(compareOptions);
    if (!best) {
      missingIngredients.push(ingredientName);
      continue;
    }
    items.push({
      ...base,
      product: best.product,
      packs: best.packs,
      costSatang: best.costSatang,
      leftoverQuantity: best.leftover / QUANTITY_SCALE,
    });
  }

  const complete = missingIngredients.length === 0;
  return {
    complete,
    items,
    pantryItems,
    missingIngredients,
    totalSatang: complete ? items.reduce((sum, item) => sum + item.costSatang, 0) : null,
  };
}
