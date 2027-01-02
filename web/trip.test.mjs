import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrip, loadTrip, saveTrip, setPicked, tripNote } from './trip.mjs';

const item = (ingredientName, store, costSatang) => ({
  ingredientName, store, costSatang, packs: 1, productName: `${ingredientName}สด`, brand: null, collectedDate: '2026-12-16',
});
const list = { menu: { menuId: 'T01', name: 'ราดหน้าหมู' }, servings: 2, budgetSatang: 30000, mode: 'best', stores: ["Lotus's", 'Big C', 'Tops', 'New'].map((store) => ({ store, url: 'https://example.com/' })) };
const storageWith = (value) => ({ getItem: () => value });

test('TC-50, TC-51: picking items counts up to a finished list and never changes the prices', () => {
  const trip = createTrip(list, [item('ไข่ไก่', 'Tops', 6900), item('คะน้า', 'Big C', 2100)]);
  assert.equal(tripNote(trip), 'หยิบแล้ว 0 จาก 2 อย่าง');
  const one = setPicked(trip, 'ไข่ไก่', true);
  assert.equal(tripNote(one), 'หยิบแล้ว 1 จาก 2 อย่าง');
  assert.deepEqual(setPicked(one, 'ไข่ไก่', true).picked, ['ไข่ไก่']);
  assert.equal(tripNote(setPicked(one, 'คะน้า', true)), 'ซื้อครบแล้ว 2 อย่าง');
  assert.deepEqual(setPicked(one, 'ไข่ไก่', false), trip);
  assert.deepEqual(one.items, trip.items);
});

test('TC-52: the trip survives reopening, and damaged data is ignored', () => {
  let saved;
  const trip = setPicked(createTrip(list, [item('ไข่ไก่', 'Tops', 6900)]), 'ไข่ไก่', true);
  saveTrip({ setItem: (_, value) => { saved = value; } }, trip);
  assert.deepEqual(loadTrip(storageWith(saved)), trip);
  assert.deepEqual(loadTrip(storageWith(JSON.stringify({ ...trip, picked: ['ไข่ไก่', 'ไข่ไก่', 'อื่น'] }))).picked, ['ไข่ไก่']);
  for (const bad of [null, '{', '5', '{}', JSON.stringify({ ...trip, items: [] }), JSON.stringify({ ...trip, items: [{ ...trip.items[0], store: 'x' }] })]) {
    assert.equal(loadTrip(storageWith(bad)), null, bad);
  }
});

test('editing keeps picked items that are still bought at the same store', () => {
  const items = [item('ไข่ไก่', 'Tops', 6900), item('คะน้า', 'Big C', 2100)];
  const before = setPicked(setPicked(createTrip(list, items), 'ไข่ไก่', true), 'คะน้า', true);
  assert.deepEqual(createTrip(list, [items[0], item('คะน้า', 'Tops', 4900)], before).picked, ['ไข่ไก่']);
  assert.deepEqual(createTrip({ ...list, menu: { menuId: 'T02', name: 'x' } }, items, before).picked, []);
});

test('a picked item is unticked when more servings need more packs', () => {
  const item = { ingredientName: 'A', store: 'Tops', costSatang: 100, packs: 1, productName: 'A', brand: 'B', collectedDate: '2026-12-16' };
  const list = { menu: { menuId: 'T01', name: 'M' }, budgetSatang: 1000, mode: 'cheapest', servings: 1 };
  const trip = setPicked(createTrip(list, [item]), 'A', true);
  assert.deepEqual(createTrip({ ...list, servings: 2 }, [item], trip).picked, ['A']);
  assert.deepEqual(createTrip({ ...list, servings: 5 }, [{ ...item, packs: 2 }], trip).picked, []);
});

test('#24: a trip keeps its own stores, and a trip saved before they existed still opens', () => {
  const trip = createTrip(list, [item('ไข่ไก่', 'New', 6900)]);
  assert.deepEqual(loadTrip(storageWith(JSON.stringify(trip))), trip);
  const { stores, ...old } = createTrip(list, [item('ไข่ไก่', 'Tops', 6900)]);
  assert.equal(loadTrip(storageWith(JSON.stringify(old))).stores.find(({ store }) => store === 'Tops').url, 'https://www.tops.co.th/');
  assert.equal(loadTrip(storageWith(JSON.stringify({ ...trip, stores: [{ store: 'New', url: 'javascript:alert(1)' }] }))), null);
});

test('a trip saved before weighed items existed shows packs', () => {
  const trip = createTrip(list, [{ ...item('ต้นหอม', 'Tops', 1250), packQuantity: 100, unit: 'ก.', soldByWeight: true }]);
  assert.equal(trip.items[0].amount, 'ชั่งประมาณ 100 ก.');
  const old = { ...trip, items: trip.items.map(({ amount, ...rest }) => rest) };
  assert.equal(loadTrip(storageWith(JSON.stringify(old))).items[0].amount, '1 แพ็ก');
});
