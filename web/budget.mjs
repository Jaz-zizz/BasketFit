const INVALID_BUDGET_MESSAGE = 'กรุณากรอกเป็นเลขอารบิก มากกว่า 0 มีทศนิยมไม่เกิน 2 ตำแหน่ง ถ้าใส่ comma ให้คั่นหลักพัน เช่น 1,000';
// Commas are accepted only as thousands separators, so "1,50" is never read as 150. Thai digits are not accepted.
const BUDGET_PATTERN = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/;

// The API takes plain numbers; the page keeps showing what was typed.
export function withoutCommas(rawBudget) {
  return rawBudget.replaceAll(',', '');
}

export function parseBudget(rawBudget) {
  if (typeof rawBudget !== 'string' || !BUDGET_PATTERN.test(rawBudget)) {
    return { valid: false, message: INVALID_BUDGET_MESSAGE };
  }

  const [wholeBaht, fraction = ''] = withoutCommas(rawBudget).split('.');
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
