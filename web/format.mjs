const DATE_FORMAT = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function formatBaht(satang) {
  const digits = satang % 100 === 0 ? 0 : 2;
  return `${(satang / 100).toLocaleString('th-TH', { minimumFractionDigits: digits, maximumFractionDigits: digits })} บาท`;
}

export function compareWithBudget(totalSatang, budgetSatang) {
  const difference = budgetSatang - totalSatang;
  if (difference < 0) return { overBudget: true, message: `เกินงบ ${formatBaht(-difference)}` };
  return { overBudget: false, message: difference === 0 ? 'พอดีงบ' : `เหลืองบ ${formatBaht(difference)}` };
}

export function formatDate(isoDate) {
  return DATE_FORMAT.format(new Date(`${isoDate}T00:00:00Z`));
}

export function formatQuantity(quantity, unit) {
  return `${quantity.toLocaleString('th-TH', { maximumFractionDigits: 3 })} ${unit}`;
}

// How much to take: whole packs, or a weight for vegetables weighed at the store.
export function formatAmount({ packs, packQuantity, soldByWeight }, unit) {
  return soldByWeight ? `ชั่งประมาณ ${formatQuantity(packs * packQuantity, unit)}` : `${packs} แพ็ก`;
}

// Some source rows only repeat the ingredient as the product name; add the brand so shoppers can find the item.
// Weighed vegetables have no real brand.
export function formatProduct({ productName, ingredientName, brand, soldByWeight }) {
  return productName === ingredientName && !soldByWeight ? `${productName} ยี่ห้อ ${brand}` : productName;
}

// PO decision, 22 Dec 2026: show leftovers from 10% of a pack upwards.
const LEFTOVER_MIN_PERCENT_OF_PACK = 10;

export function notableLeftovers(items) {
  return items.filter(({ leftoverQuantity, packQuantity }) => (
    // Compare whole thousandths, so decimals such as 0.3 of 3 land exactly on the threshold.
    Math.round(leftoverQuantity * 1000) * 100 >= Math.round(packQuantity * 1000) * LEFTOVER_MIN_PERCENT_OF_PACK
  ));
}

export function splitOwned(items, ownedNames) {
  const toBuy = items.filter((item) => !ownedNames.has(item.ingredientName));
  return {
    toBuy,
    owned: items.filter((item) => ownedNames.has(item.ingredientName)),
    totalSatang: toBuy.reduce((sum, item) => sum + item.costSatang, 0),
  };
}

// stores is the list from the API, [{ store, url }], in the order the app shows them.
export function groupByStore(items, stores) {
  return stores
    .map(({ store, url }) => {
      const storeItems = items.filter((item) => item.store === store);
      return { store, url, items: storeItems, subtotalSatang: storeItems.reduce((sum, item) => sum + item.costSatang, 0) };
    })
    .filter((group) => group.items.length > 0);
}

// One row per store (#24). The current row shows what is in the list now; the others show what picking them would cost.
export function storeChoices(item, stores) {
  const cheapest = Math.min(...item.storeOptions.map(({ costSatang }) => costSatang));
  return stores.map(({ store }) => {
    const selected = store === item.store;
    const option = selected ? item : item.storeOptions.find((candidate) => candidate.store === store);
    if (!option) return { store, selected, option: null, note: 'ไม่มีข้อมูลราคา' };
    const extra = option.costSatang - cheapest;
    return { store, selected, option, note: extra === 0 ? 'ถูกสุด' : `+${formatBaht(extra)}` };
  });
}

// What the list costs when one store is the main stop (#25). Items it does not have go to as few other stores
// as possible, then to the cheapest of those. Stores that have nothing on the list are left out.
export function storePlans(toBuy, stores) {
  const optionAt = (item, store) => item.storeOptions.find((option) => option.store === store);
  const cheapestIn = (item, names) => names.map((store) => optionAt(item, store)).filter(Boolean)
    .reduce((best, option) => (best && best.costSatang <= option.costSatang ? best : option), null);
  const names = stores.map(({ store }) => store).filter((store) => toBuy.some((item) => optionAt(item, store)));
  const cheapestTotal = toBuy.reduce((sum, item) => sum + cheapestIn(item, names).costSatang, 0);
  return names.map((main) => {
    const missing = toBuy.filter((item) => !optionAt(item, main));
    const others = names.filter((store) => store !== main);
    const costOf = (extra) => missing.reduce((sum, item) => sum + (cheapestIn(item, extra)?.costSatang ?? Infinity), 0);
    // Try every set of one extra store, then two, and so on. The first size that has everything wins, then the lowest cost.
    let sets = [[]];
    while (costOf(sets[0]) === Infinity) {
      sets = sets.flatMap((set) => others.slice(others.indexOf(set.at(-1)) + 1).map((store) => [...set, store]))
        .sort((a, b) => (costOf(a) < costOf(b) ? -1 : Number(costOf(a) > costOf(b))));
    }
    const chosen = toBuy.map((item) => ({ item, option: optionAt(item, main) ?? cheapestIn(item, sets[0]) }));
    const totalSatang = chosen.reduce((sum, { option }) => sum + option.costSatang, 0);
    return {
      store: main,
      picks: new Map(chosen.map(({ item, option }) => [item.ingredientName, option.store])),
      totalSatang,
      extraSatang: totalSatang - cheapestTotal,
      others: others.map((store) => ({ store, count: chosen.filter(({ option }) => option.store === store).length })).filter(({ count }) => count > 0),
      collectedDates: chosen.map(({ option }) => option.collectedDate),
    };
  });
}

export function planNote({ store, others }) {
  return others.length === 0 ? `ซื้อครบที่ ${store} ร้านเดียว`
    : `ซื้อที่ ${store} เป็นหลัก ต้องไป ${others.map((other) => `${other.store} อีก ${other.count} อย่าง`).join(' และ ')}`;
}

export function filterMenus(menus, { query = '', cuisine = 'all' } = {}) {
  const needle = query.trim().toLowerCase();
  return menus
    .filter((menu) => cuisine === 'all' || menu.cuisine === cuisine)
    .filter((menu) => [menu.name, ...menu.aliases].some((name) => name.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.priceComplete) - Number(a.priceComplete));
}

// Says what the chosen mode did, so an unchanged list after switching is not a surprise.
export function modeNote(mode, toBuy, overBudget) {
  const picked = toBuy.filter((item) => item.storePicked).length;
  if (picked > 0) {
    const rest = picked === toBuy.length ? '' : ` ที่เหลือแอปเลือก${mode === 'cheapest' ? 'ร้านที่ถูกที่สุด' : 'ของที่ดีที่สุดในงบ'}`;
    return `คุณเลือกร้านเอง ${picked} อย่าง${rest}`;
  }
  if (mode === 'cheapest') return 'เลือกชุดที่จ่ายน้อยที่สุด';
  if (overBudget) return 'งบยังไม่พอชุดที่ถูกที่สุด จึงยังอัปเกรดไม่ได้';
  const upgraded = toBuy.filter((item) => item.upgraded).length;
  return upgraded === 0 ? 'งบนี้ยังไม่มีของที่อัปเกรดได้' : `อัปเกรด ${upgraded} อย่างโดยไม่เกินงบ`;
}

// Prices are collected every 2 weeks (confirmed by the PO); a price is stale only after more than 14 days.
const PRICE_MAX_AGE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

// Collection dates are days in Thailand (UTC+7), whatever time zone the device uses.
export function todayInThailand(now = Date.now()) {
  return new Date(now + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isStalePrice(collectedDate, today) {
  return (Date.parse(today) - Date.parse(collectedDate)) / DAY_MS > PRICE_MAX_AGE_DAYS;
}

export function randomNote({ menu, matchCount, minimumBudgetSatang }) {
  if (!menu) {
    return minimumBudgetSatang === null ? 'ยังไม่มีเมนูที่ราคาครบ'
      : `งบนี้ยังไม่พอสำหรับเมนูไหน เพิ่มงบเป็นอย่างน้อย ${formatBaht(minimumBudgetSatang)}`;
  }
  return matchCount === 1 ? `ได้ ${menu.name} (งบนี้มีเมนูเดียว)` : `ได้ ${menu.name} จาก ${matchCount} เมนูที่อยู่ในงบ กดสุ่มใหม่ได้`;
}
