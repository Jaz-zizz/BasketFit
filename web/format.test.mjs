import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAmount, compareWithBudget, filterMenus, formatBaht, formatDate, formatProduct, formatQuantity, groupByStore, notableLeftovers, splitOwned, storeChoices, storePlans, planNote, modeNote, isStalePrice, todayInThailand, randomNote } from './format.mjs';

const menus = [
  { name: 'ลาบหมู', cuisine: 'thai', aliases: [], priceComplete: false },
  { name: 'ข้าวมันไก่', cuisine: 'thai', aliases: ['chicken rice'], priceComplete: true },
  { name: 'พิซซ่า', cuisine: 'international', aliases: [], priceComplete: true },
];
const names = (options) => filterMenus(menus, options).map(({ name }) => name);

const STORES = ["Lotus's", 'Big C', 'Tops'].map((store) => ({ store, url: `https://${store}` }));

test('shows satang only when present', () => {
  assert.equal(formatBaht(14500), '145 บาท');
  assert.equal(formatBaht(9975), '99.75 บาท');
  assert.equal(formatBaht(123450), '1,234.50 บาท');
});

test('compares the total with the budget (TC-24, TC-25)', () => {
  assert.deepEqual(compareWithBudget(24700, 22700), { overBudget: true, message: 'เกินงบ 20 บาท' });
  assert.deepEqual(compareWithBudget(24700, 24650), { overBudget: true, message: 'เกินงบ 0.50 บาท' });
  assert.deepEqual(compareWithBudget(24700, 24700), { overBudget: false, message: 'พอดีงบ' });
  assert.deepEqual(compareWithBudget(24700, 30000), { overBudget: false, message: 'เหลืองบ 53 บาท' });
});

test('formats collection dates and quantities in Thai', () => {
  assert.equal(formatDate('2026-12-16'), '16 ธ.ค. 2569');
  assert.equal(formatQuantity(0.5, 'ก.'), '0.5 ก.');
});

test('adds the brand only when the product name repeats the ingredient', () => {
  assert.equal(formatProduct({ productName: 'หมูสไลซ์', ingredientName: 'หมูสไลซ์', brand: 'A' }), 'หมูสไลซ์ ยี่ห้อ A');
  assert.equal(formatProduct({ productName: 'A หมู 180 ก.', ingredientName: 'หมูสไลซ์', brand: 'A' }), 'A หมู 180 ก.');
});

test('groups items by store in a fixed order with subtotals and skips unused stores', () => {
  const items = [
    { ingredientName: 'a', store: 'Tops', costSatang: 4100 },
    { ingredientName: 'b', store: "Lotus's", costSatang: 3550 },
    { ingredientName: 'c', store: 'Tops', costSatang: 1025 },
  ];
  const groups = groupByStore(items, STORES);
  assert.deepEqual(groups.map(({ store, subtotalSatang }) => [store, subtotalSatang]), [["Lotus's", 3550], ['Tops', 5125]]);
  assert.deepEqual(groups[1].items.map(({ ingredientName }) => ingredientName), ['a', 'c']);
  assert.deepEqual(groupByStore([...items].reverse(), STORES).map(({ store }) => store), ["Lotus's", 'Tops']);
});

test('removes owned items from the list and total, and restores them (TC-26, TC-307, TC-309)', () => {
  const items = [
    { ingredientName: 'a', costSatang: 4100 },
    { ingredientName: 'b', costSatang: 3550 },
    { ingredientName: 'c', costSatang: 1025 },
  ];
  const names = (list) => list.map(({ ingredientName }) => ingredientName);
  const some = splitOwned(items, new Set(['a', 'c']));
  assert.deepEqual([names(some.toBuy), names(some.owned), some.totalSatang], [['b'], ['a', 'c'], 3550]);
  assert.equal(splitOwned(items, new Set(['c'])).totalSatang, 7650);
  assert.deepEqual(names(splitOwned(items, new Set()).toBuy), ['a', 'b', 'c']);
  assert.deepEqual(splitOwned(items, new Set(['a', 'b', 'c'])).toBuy, []);
  assert.equal(splitOwned(items, new Set(['a', 'b', 'c'])).totalSatang, 0);
});

test('keeps leftovers of at least 10% of one pack (TC-28)', () => {
  const kept = (leftoverQuantity, packQuantity) => notableLeftovers([{ leftoverQuantity, packQuantity }]).length === 1;
  assert.equal(kept(6, 10), true);
  assert.equal(kept(50, 500), true);
  assert.equal(kept(49.999, 500), false);
  assert.equal(kept(0.3, 3), true);
  assert.equal(kept(0, 500), false);
});

test('filters by part of a name or alias and by cuisine, priced menus first', () => {
  assert.deepEqual(names(), ['ข้าวมันไก่', 'พิซซ่า', 'ลาบหมู']);
  assert.deepEqual(names({ query: ' มัน ' }), ['ข้าวมันไก่']);
  assert.deepEqual(names({ query: 'CHICKEN' }), ['ข้าวมันไก่']);
  assert.deepEqual(names({ cuisine: 'international' }), ['พิซซ่า']);
  assert.deepEqual(names({ query: 'ไม่มี' }), []);
});

test('the mode note explains why a list did or did not change', () => {
  const items = [{ upgraded: true }, { upgraded: false }];
  assert.equal(modeNote('cheapest', items, false), 'เลือกชุดที่จ่ายน้อยที่สุด');
  assert.equal(modeNote('best', items, false), 'อัปเกรด 1 อย่างโดยไม่เกินงบ');
  assert.equal(modeNote('best', [{ upgraded: false }], false), 'งบนี้ยังไม่มีของที่อัปเกรดได้');
  assert.equal(modeNote('best', [{ upgraded: false }], true), 'งบยังไม่พอชุดที่ถูกที่สุด จึงยังอัปเกรดไม่ได้');
});

test('a price is stale only after more than 14 days', () => {
  assert.equal(isStalePrice('2026-12-15', '2026-12-29'), false);
  assert.equal(isStalePrice('2026-12-15', '2026-12-30'), true);
  assert.equal(isStalePrice('2026-12-22', '2027-01-05'), false);
  assert.equal(isStalePrice('2026-12-22', '2027-01-06'), true);
  assert.equal(isStalePrice('2026-12-23', '2026-12-22'), false);
});

test('today is the day in Thailand', () => {
  assert.equal(todayInThailand(Date.parse('2026-12-29T16:59:59Z')), '2026-12-29');
  assert.equal(todayInThailand(Date.parse('2026-12-29T17:00:00Z')), '2026-12-30');
});

test('the random note names the menu or says how much budget is needed', () => {
  const menu = { menuId: 'T01', name: 'ราดหน้าหมู' };
  assert.equal(randomNote({ menu, matchCount: 6, minimumBudgetSatang: 15600 }), 'ได้ ราดหน้าหมู จาก 6 เมนูที่อยู่ในงบ กดสุ่มใหม่ได้');
  assert.equal(randomNote({ menu, matchCount: 1, minimumBudgetSatang: 15600 }), 'ได้ ราดหน้าหมู (งบนี้มีเมนูเดียว)');
  assert.equal(randomNote({ menu: null, matchCount: 0, minimumBudgetSatang: 15600 }), 'งบนี้ยังไม่พอสำหรับเมนูไหน เพิ่มงบเป็นอย่างน้อย 156 บาท');
  assert.equal(randomNote({ menu: null, matchCount: 0, minimumBudgetSatang: null }), 'ยังไม่มีเมนูที่ราคาครบ');
});

test('TC-45: store choices show the extra cost, the current item, and stores without a price', () => {
  const option = (store, costSatang) => ({ store, costSatang });
  const item = { store: "Lotus's", costSatang: 6700, storeOptions: [option("Lotus's", 6700), option('Tops', 6900)] };
  assert.deepEqual(storeChoices(item, STORES).map(({ store, selected, note }) => [store, selected, note]), [
    ["Lotus's", true, 'ถูกสุด'], ['Big C', false, 'ไม่มีข้อมูลราคา'], ['Tops', false, '+2 บาท'],
  ]);
  // An upgraded item shows what it really costs, not the cheapest product at that store.
  assert.deepEqual(storeChoices({ ...item, costSatang: 8000 }, STORES).map(({ note }) => note), ['+13 บาท', 'ไม่มีข้อมูลราคา', '+2 บาท']);
});

test('the mode note says how many stores the shopper picked', () => {
  const items = [{ storePicked: true, upgraded: false }, { storePicked: false, upgraded: false }];
  assert.equal(modeNote('cheapest', items, false), 'คุณเลือกร้านเอง 1 อย่าง ที่เหลือแอปเลือกร้านที่ถูกที่สุด');
  assert.equal(modeNote('best', items, true), 'คุณเลือกร้านเอง 1 อย่าง ที่เหลือแอปเลือกของที่ดีที่สุดในงบ');
  assert.equal(modeNote('cheapest', items.slice(0, 1), false), 'คุณเลือกร้านเอง 1 อย่าง');
});

const priced = (ingredientName, prices) => ({
  ingredientName, storeOptions: Object.entries(prices).map(([store, baht]) => ({ store, costSatang: baht * 100, collectedDate: '2026-12-16' })),
});

test('TC-48: a store plan totals everything at one store and shows the extra cost', () => {
  const plans = storePlans([priced('A', { "Lotus's": 10, Tops: 12 }), priced('B', { "Lotus's": 20, 'Big C': 15, Tops: 18 })], STORES);
  assert.deepEqual(plans.map(({ store, totalSatang, extraSatang, others }) => [store, totalSatang, extraSatang, others]), [
    ["Lotus's", 3000, 500, []], ['Big C', 2500, 0, [{ store: "Lotus's", count: 1 }]], ['Tops', 3000, 500, []],
  ]);
  assert.equal(planNote(plans[2]), 'ซื้อครบที่ Tops ร้านเดียว');
  assert.equal(planNote(plans[1]), "ซื้อที่ Big C เป็นหลัก ต้องไป Lotus's อีก 1 อย่าง");
});

test('TC-49: missing items use as few other stores as possible, and stores with nothing are left out', () => {
  const [lotus] = storePlans([priced('A', { "Lotus's": 10 }), priced('B', { 'Big C': 5, Tops: 9 }), priced('C', { 'Big C': 20, Tops: 8 })], STORES);
  // Splitting B and C would cost 13, but one extra stop at Tops costs 17.
  assert.deepEqual([lotus.totalSatang, lotus.others], [2700, [{ store: 'Tops', count: 2 }]]);
  const [split] = storePlans([priced('A', { "Lotus's": 10 }), priced('B', { 'Big C': 5 }), priced('C', { Tops: 8 })], STORES);
  assert.deepEqual(split.others, [{ store: 'Big C', count: 1 }, { store: 'Tops', count: 1 }]);
  assert.deepEqual(storePlans([priced('A', { Tops: 8 })], STORES).map(({ store }) => store), ['Tops']);
  assert.deepEqual(storePlans([], STORES), [], STORES);
});

test('#24: a store plan works with more than 3 stores and still uses as few stops as possible', () => {
  const stores = ['A', 'B', 'C', 'D'].map((store) => ({ store, url: `https://${store}` }));
  const toBuy = [priced('1', { A: 10 }), priced('2', { B: 1, D: 9 }), priced('3', { C: 1, D: 9 }), priced('4', { B: 1, C: 1 })];
  const [plan] = storePlans(toBuy, stores);
  // B + C (3 baht), B + D (11), and C + D (11) all have everything, so the cheapest pair wins.
  assert.deepEqual([plan.store, plan.totalSatang, plan.others], ['A', 1300, [{ store: 'B', count: 2 }, { store: 'C', count: 1 }]]);
});

test('weighed items show a weight instead of packs', () => {
  assert.equal(formatAmount({ packs: 2, packQuantity: 100, soldByWeight: true }, 'ก.'), 'ชั่งประมาณ 200 ก.');
  assert.equal(formatAmount({ packs: 2, packQuantity: 100, soldByWeight: false }, 'ก.'), '2 แพ็ก');
  assert.equal(formatProduct({ productName: 'แครอท', ingredientName: 'แครอท', brand: '-', soldByWeight: true }), 'แครอท');
});
