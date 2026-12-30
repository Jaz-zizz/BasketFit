import assert from 'node:assert/strict';
import test from 'node:test';
import { isServings, stepServings } from './servings.mjs';

test('v6 TC-11: servings stay between 1 and 10', () => {
  assert.deepEqual([stepServings(1, -1), stepServings(1, 1), stepServings(9, 1), stepServings(10, 1), stepServings(10, -1)], [1, 2, 10, 10, 9]);
  assert.deepEqual([1, 10].map(isServings), [true, true]);
  for (const value of [0, 11, 1.5, '2', null, undefined, NaN]) assert.equal(isServings(value), false);
});
