// Remembers the last menu, budget, servings, ticked items, and picked stores (#19) on this device only. Nothing here is sent.
import { parseBudget } from './budget.mjs';
import { isServings, MIN_SERVINGS } from './servings.mjs';

const PREFIX = 'basketfit:';
const CHOICE_KEY = `${PREFIX}last-choice`;

const text = (value) => (typeof value === 'string' && value !== '' ? value : null);

export function saveChoice(storage, { menuId, variantId, rawBudget, servings, owned, stores }) {
  storage.setItem(CHOICE_KEY, JSON.stringify({ menuId, variantId, rawBudget, servings, owned: [...owned], stores: [...stores] }));
}

// Anything damaged or from an older version is dropped instead of breaking the page.
export function loadChoice(storage) {
  let saved;
  try {
    saved = JSON.parse(storage.getItem(CHOICE_KEY));
  } catch {
    saved = null;
  }
  return {
    menuId: text(saved?.menuId),
    variantId: text(saved?.variantId),
    rawBudget: parseBudget(saved?.rawBudget).valid ? saved.rawBudget : null,
    servings: isServings(saved?.servings) ? saved.servings : MIN_SERVINGS,
    owned: Array.isArray(saved?.owned) ? saved.owned.filter((name) => text(name) !== null) : [],
    stores: Array.isArray(saved?.stores)
      ? saved.stores.filter((pick) => Array.isArray(pick) && pick.length === 2 && pick.every((part) => text(part) !== null)) : [],
  };
}

// Also removes the random id used for counting, so nothing from BasketFit stays on the device.
export function clearSavedData(storage) {
  for (const key of Object.keys(storage)) if (key.startsWith(PREFIX)) storage.removeItem(key);
}
