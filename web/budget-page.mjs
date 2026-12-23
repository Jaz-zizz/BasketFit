import { applyBudgetInput } from './budget.mjs';

const input = document.querySelector('#budget-input');
const error = document.querySelector('#budget-error');
const summary = document.querySelector('#budget-summary');
let activeBudget = null;

input.addEventListener('input', () => {
  const result = applyBudgetInput(input.value, activeBudget);
  input.setAttribute('aria-invalid', String(result.status === 'invalid'));

  if (!result.shouldRecalculate) {
    error.textContent = result.message;
    error.hidden = false;
    summary.textContent = activeBudget
      ? `งบเดิมที่ใช้: ${activeBudget.rawBudget} บาท (ค่ายังไม่ถูกนำไปใช้)`
      : 'ยังไม่ได้ตั้งงบ';
    return;
  }

  activeBudget = result.activeBudget;
  error.textContent = '';
  error.hidden = true;
  summary.textContent = `${activeBudget.rawBudget} บาท`;
  window.dispatchEvent(new CustomEvent('basketfit:budgetchange', {
    detail: {
      rawBudget: activeBudget.rawBudget,
      amountSatang: activeBudget.amountSatang,
    },
  }));
});
