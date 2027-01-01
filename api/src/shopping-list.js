// Quantities are compared as whole thousandths so sums such as 0.1 + 0.2 do not add an extra pack.
const QUANTITY_SCALE = 1000;

function toScaled(value, label) {
  const scaled = Math.round(value * QUANTITY_SCALE);
  if (typeof value !== 'number' || !Number.isSafeInteger(scaled) || scaled <= 0) {
    throw new RangeError(`${label} must be a positive number`);
  }
  return scaled;
}

function mergeRecipeItems(recipeItems, servings) {
  const merged = new Map();
  for (const item of recipeItems) {
    const needed = toScaled(item.quantity, `quantity of "${item.ingredient_name}"`) * servings;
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

// The store order only breaks exact ties, so the same input always gives the same list.
function compareOptions(storeOrder) {
  return (a, b) => a.costSatang - b.costSatang
    || storeOrder.indexOf(a.product.store) - storeOrder.indexOf(b.product.store)
    || (a.product.product_url < b.product.product_url ? -1 : Number(a.product.product_url > b.product.product_url));
}

// The cheapest option, then the cheapest option of each better tier. An unknown tier is never an upgrade.
function tierCandidates(options) {
  const [cheapest] = options;
  const cheapestTier = cheapest.product.quality_tier ?? null;
  if (cheapestTier === null) return [cheapest];
  const betterTiers = [...new Set(options.map(({ product }) => product.quality_tier ?? null))]
    .filter((tier) => tier > cheapestTier)
    .sort((a, b) => a - b);
  return [cheapest, ...betterTiers.map((tier) => options.find(({ product }) => product.quality_tier === tier))];
}

// Highest tier sum within the budget; equal sums keep the lower cost. Tracking only the lowest cost
// per tier sum gives the exact answer without trying every combination.
function chooseWithinBudget(candidatesPerItem, budgetSatang) {
  const cheapest = candidatesPerItem.map(([first]) => first);
  let states = new Map([[0, { costSatang: 0, picks: [] }]]);
  for (const candidates of candidatesPerItem) {
    const next = new Map();
    for (const [score, state] of states) {
      for (const candidate of candidates) {
        const costSatang = state.costSatang + candidate.costSatang;
        const newScore = score + (candidate.product.quality_tier ?? 0);
        if (costSatang <= budgetSatang && !(next.get(newScore)?.costSatang <= costSatang)) {
          next.set(newScore, { costSatang, picks: [...state.picks, candidate] });
        }
      }
    }
    states = next;
  }
  // Nothing fits, so return the cheapest set and let the caller report how far over budget it is.
  return states.size === 0 ? cheapest : states.get(Math.max(...states.keys())).picks;
}

/**
 * Builds the shopping list for one variant. Recipe quantities are for one serving and are multiplied by servings
 * before rounding up to whole packs, so two servings do not always cost twice as much.
 *
 * storeOrder lists every store name; only products at these stores are offered per store.
 * recipeItems and products use the column names in schema.sql. Pass only current prices:
 * the cheapest product is chosen by what the shopper pays, packs × pack price.
 * With budgetSatang, items move to a better quality_tier while the total stays within the budget.
 * stores maps an ingredient to the store the shopper picked: that store's cheapest product is used, never an upgrade.
 * A pick is ignored when the store has no price. storeOptions holds the cheapest option at each store that has one.
 * Items named in owned stay in the list at their cheapest price but do not count towards the total.
 * Basic seasonings are returned in pantryItems and never priced.
 * totalSatang is null when any ingredient has no price, so a partial total cannot be shown.
 */
export function buildShoppingList(recipeItems, products, { storeOrder, budgetSatang = null, owned = new Set(), stores = new Map(), servings = 1 }) {
  if (recipeItems.length === 0) throw new RangeError('recipeItems must not be empty');

  if (!Number.isSafeInteger(servings) || servings < 1) throw new RangeError('servings must be a positive integer');

  const priced = [];
  const pantryItems = [];
  const missingIngredients = [];
  for (const { ingredientName, unit, isBasicSeasoning, needed } of mergeRecipeItems(recipeItems, servings)) {
    const base = { ingredientName, neededQuantity: needed / QUANTITY_SCALE, unit };
    if (isBasicSeasoning) {
      pantryItems.push(base);
      continue;
    }
    const options = products
      .filter((product) => product.ingredient_name === ingredientName && product.pack_unit === unit)
      .map((product) => priceOption(product, needed))
      .sort(compareOptions(storeOrder));
    if (options.length === 0) {
      missingIngredients.push(ingredientName);
      continue;
    }
    const storeOptions = storeOrder.flatMap((store) => options.find(({ product }) => product.store === store) ?? []);
    const picked = storeOptions.find(({ product }) => product.store === stores.get(ingredientName));
    priced.push({ base, options: picked ? [picked] : options, storeOptions, storePicked: picked !== undefined });
  }

  const complete = missingIngredients.length === 0;
  const toBuy = priced.filter(({ base }) => !owned.has(base.ingredientName));
  const picks = complete && budgetSatang !== null
    ? chooseWithinBudget(toBuy.map(({ options }) => tierCandidates(options)), budgetSatang)
    : toBuy.map(({ options }) => options[0]);
  const pickByItem = new Map(toBuy.map((item, index) => [item, picks[index]]));
  const items = priced.map((item) => {
    const [cheapest] = item.options;
    const pick = pickByItem.get(item) ?? cheapest;
    return {
      ...item.base,
      product: pick.product,
      packs: pick.packs,
      costSatang: pick.costSatang,
      leftoverQuantity: pick.leftover / QUANTITY_SCALE,
      upgraded: pick !== cheapest,
      storePicked: item.storePicked,
      storeOptions: item.storeOptions,
    };
  });
  return {
    complete,
    items,
    pantryItems,
    missingIngredients,
    totalSatang: complete ? picks.reduce((sum, pick) => sum + pick.costSatang, 0) : null,
  };
}
