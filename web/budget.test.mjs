import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBudgetInput, parseBudget, withoutCommas } from './budget.mjs';

test('accepts positive budgets and converts exactly to satang', () => {
  assert.deepEqual(parseBudget('1'), { valid: true, rawBudget: '1', amountSatang: '100' });
  assert.deepEqual(parseBudget('0.5'), { valid: true, rawBudget: '0.5', amountSatang: '50' });
  assert.deepEqual(parseBudget('123.45'), { valid: true, rawBudget: '123.45', amountSatang: '12345' });
});

test('preserves the typed string without rounding or formatting it', () => {
  assert.deepEqual(parseBudget('001.20'), { valid: true, rawBudget: '001.20', amountSatang: '120' });
});

test('accepts commas only as thousands separators and keeps them as typed', () => {
  assert.deepEqual(parseBudget('1,000'), { valid: true, rawBudget: '1,000', amountSatang: '100000' });
  assert.deepEqual(parseBudget('1,234,567.5'), { valid: true, rawBudget: '1,234,567.5', amountSatang: '123456750' });
  assert.equal(withoutCommas('1,234,567.5'), '1234567.5');
  for (const value of ['1,50', '1,00', ',100', '1,,000', '1000,000', '1,000,', '1,000.123', '1.000,50', '0,000', '1，000']) {
    assert.equal(parseBudget(value).valid, false, value);
  }
});

test('rejects Thai digits', () => {
  for (const value of ['๓๐๐', '1๐๐', '๑,๐๐๐']) assert.equal(parseBudget(value).valid, false, value);
});

test('rejects zero, negatives, excess decimals, and non-numeric input', () => {
  for (const value of ['', '0', '0.00', '-1', '1.001', 'abc', '1,25', '1e3', ' 10']) {
    assert.equal(parseBudget(value).valid, false, `expected ${JSON.stringify(value)} to be invalid`);
  }
});

test('invalid input keeps the last valid budget and does not request recalculation', () => {
  const activeBudget = parseBudget('50.25');
  const result = applyBudgetInput('50.255', activeBudget);
  assert.equal(result.status, 'invalid');
  assert.equal(result.activeBudget, activeBudget);
  assert.equal(result.shouldRecalculate, false);
  assert.match(result.message, /ทศนิยมไม่เกิน 2 ตำแหน่ง/);
});

test('valid changes request recalculation with exact satang', () => {
  const result = applyBudgetInput('80.05', parseBudget('50.25'));
  assert.equal(result.status, 'valid');
  assert.equal(result.activeBudget.rawBudget, '80.05');
  assert.equal(result.activeBudget.amountSatang, '8005');
  assert.equal(result.shouldRecalculate, true);
});
