const INVALID_BUDGET_MESSAGE = 'กรุณากรอกจำนวนเงินมากกว่า 0 และมีทศนิยมไม่เกิน 2 ตำแหน่ง';
const BUDGET_PATTERN = /^\d+(?:\.\d{1,2})?$/;

export function parseBudget(rawBudget) {
  if (typeof rawBudget !== 'string' || !BUDGET_PATTERN.test(rawBudget)) {
    return { valid: false, message: INVALID_BUDGET_MESSAGE };
  }

  const [wholeBaht, fraction = ''] = rawBudget.split('.');
  const amountSatang = (BigInt(wholeBaht) * 100n + BigInt(fraction.padEnd(2, '0'))).toString();
  if (amountSatang === '0') {
    return { valid: false, message: INVALID_BUDGET_MESSAGE };
  }

  return { valid: true, rawBudget, amountSatang };
}

export function applyBudgetInput(rawBudget, activeBudget = null) {
  const parsed = parseBudget(rawBudget);
  if (!parsed.valid) {
    return {
      status: 'invalid',
      activeBudget,
      shouldRecalculate: false,
      message: parsed.message,
    };
  }

  return {
    status: 'valid',
    activeBudget: parsed,
    shouldRecalculate: true,
    message: null,
  };
}
