import assert from 'node:assert/strict';
import test from 'node:test';
import { compareWithBudget, filterMenus, formatBaht, formatDate, formatProduct, formatQuantity } from './format.mjs';

const menus = [
  { name: 'ลาบหมู', cuisine: 'thai', aliases: [], priceComplete: false },
  { name: 'ข้าวมันไก่', cuisine: 'thai', aliases: ['chicken rice'], priceComplete: true },
  { name: 'พิซซ่า', cuisine: 'international', aliases: [], priceComplete: true },
];
const names = (options) => filterMenus(menus, options).map(({ name }) => name);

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

test('filters by part of a name or alias and by cuisine, priced menus first', () => {
  assert.deepEqual(names(), ['ข้าวมันไก่', 'พิซซ่า', 'ลาบหมู']);
  assert.deepEqual(names({ query: ' มัน ' }), ['ข้าวมันไก่']);
  assert.deepEqual(names({ query: 'CHICKEN' }), ['ข้าวมันไก่']);
  assert.deepEqual(names({ cuisine: 'international' }), ['พิซซ่า']);
  assert.deepEqual(names({ query: 'ไม่มี' }), []);
});
