import assert from 'node:assert/strict';
import test from 'node:test';
import { clearSavedData, loadChoice, saveChoice } from './last-choice.mjs';

// Like localStorage: saved keys are the object's own keys.
class FakeStorage {
  getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }
  setItem(key, value) { this[key] = String(value); }
  removeItem(key) { delete this[key]; }
}
const EMPTY = { menuId: null, variantId: null, rawBudget: null, servings: 1, owned: [], stores: [] };

test('TC-36: remembers the last choice and clears only BasketFit data', () => {
  const storage = new FakeStorage();
  assert.deepEqual(loadChoice(storage), EMPTY);
  saveChoice(storage, { menuId: 'T01', variantId: 'T01-H', rawBudget: '120.50', servings: 3, owned: new Set(['ไข่ไก่']), stores: new Map([['หมูสับ', 'Tops']]) });
  assert.deepEqual(loadChoice(storage), { menuId: 'T01', variantId: 'T01-H', rawBudget: '120.50', servings: 3, owned: ['ไข่ไก่'], stores: [['หมูสับ', 'Tops']] });
  storage.setItem('basketfit:visitor-id', 'x');
  storage.setItem('other-app', 'keep');
  clearSavedData(storage);
  assert.deepEqual(Object.keys(storage), ['other-app']);
  assert.deepEqual(loadChoice(storage), EMPTY);
});

test('damaged saved data is ignored', () => {
  const storage = new FakeStorage();
  for (const value of ['{', 'null', '5', '[]', '{"menuId":5,"rawBudget":"0","owned":"x"}', '{"stores":["x",[1,"Tops"],["a"]]}', '{"servings":11}', '{"servings":"2"}', '{"rawBudget":120,"owned":[1,""]}']) {
    storage.setItem('basketfit:last-choice', value);
    assert.deepEqual(loadChoice(storage), EMPTY, value);
  }
});
