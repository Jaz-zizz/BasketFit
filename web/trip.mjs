// The list being shopped from (#26). It is a copy kept on this device, so prices and stores stay as they were
// when the shopper pressed "ใช้ลิสต์นี้", even with no signal in the store. Nothing here is sent.
import { formatAmount, formatProduct } from './format.mjs';
import { isServings, MIN_SERVINGS } from './servings.mjs';

const TRIP_KEY = 'basketfit:shopping-trip';
// Trips saved before stores came from the API were only for these.
const OLD_STORES = [
  { store: "Lotus's", url: 'https://www.lotuss.com/' },
  { store: 'Big C', url: 'https://www.bigc.co.th/' },
  { store: 'Tops', url: 'https://www.tops.co.th/' },
];
const MODES = ['cheapest', 'best'];

const isText = (value) => typeof value === 'string' && value !== '';
const isAmount = (value) => Number.isFinite(value) && value >= 0;

// Items picked earlier stay picked after editing, unless they moved to another store or now need more packs.
export function createTrip({ menu, budgetSatang, mode, servings, stores }, toBuy, previous = null) {
  const items = toBuy.map((item) => ({
    ingredientName: item.ingredientName, store: item.store, costSatang: item.costSatang, packs: item.packs, amount: formatAmount(item, item.unit),
    product: formatProduct(item), collectedDate: item.collectedDate,
  }));
  const wasPicked = (item) => previous?.menuId === menu.menuId && previous.picked.includes(item.ingredientName)
    && previous.items.some((old) => old.ingredientName === item.ingredientName && old.store === item.store && old.packs >= item.packs);
  return {
    active: true, menuId: menu.menuId, menuName: menu.name, mode, servings, budgetSatang, stores, items,
    picked: items.filter(wasPicked).map(({ ingredientName }) => ingredientName),
  };
}

export function setPicked(trip, ingredientName, picked) {
  const others = trip.picked.filter((name) => name !== ingredientName);
  return { ...trip, picked: picked ? [...others, ingredientName] : others };
}

export function tripNote({ items, picked }) {
  return picked.length === items.length ? `ซื้อครบแล้ว ${items.length} อย่าง` : `หยิบแล้ว ${picked.length} จาก ${items.length} อย่าง`;
}

export function saveTrip(storage, trip) {
  storage.setItem(TRIP_KEY, JSON.stringify(trip));
}

// A damaged trip is dropped, so the page opens as usual.
export function loadTrip(storage) {
  let trip;
  try {
    trip = JSON.parse(storage.getItem(TRIP_KEY));
  } catch {
    return null;
  }
  const stores = trip?.stores ?? OLD_STORES;
  const storesAreValid = Array.isArray(stores) && stores.every((row) => isText(row?.store) && isText(row.url) && row.url.startsWith('https://'));
  const itemIsValid = (item) => isText(item?.ingredientName) && stores.some(({ store }) => store === item.store) && isAmount(item.costSatang)
    && isAmount(item.packs) && isText(item.product) && (item.amount === undefined || isText(item.amount)) && /^\d{4}-\d{2}-\d{2}$/.test(item.collectedDate);
  const valid = storesAreValid && isText(trip?.menuId) && isText(trip.menuName) && MODES.includes(trip.mode) && isAmount(trip.budgetSatang)
    && Array.isArray(trip.items) && trip.items.length > 0 && trip.items.every(itemIsValid) && Array.isArray(trip.picked);
  if (!valid) return null;
  const names = new Set(trip.items.map(({ ingredientName }) => ingredientName));
  // Trips saved before weighed items existed only had packs.
  const items = trip.items.map((item) => ({ ...item, amount: item.amount ?? `${item.packs} แพ็ก` }));
  // Trips saved before servings existed were for one.
  const servings = isServings(trip.servings) ? trip.servings : MIN_SERVINGS;
  return { ...trip, stores, servings, items, active: trip.active === true, picked: [...new Set(trip.picked)].filter((name) => names.has(name)) };
}
