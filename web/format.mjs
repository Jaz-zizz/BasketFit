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

// Some source rows only repeat the ingredient as the product name; add the brand so shoppers can find the item.
export function formatProduct({ productName, ingredientName, brand }) {
  return productName === ingredientName ? `${productName} ยี่ห้อ ${brand}` : productName;
}

export function filterMenus(menus, { query = '', cuisine = 'all' } = {}) {
  const needle = query.trim().toLowerCase();
  return menus
    .filter((menu) => cuisine === 'all' || menu.cuisine === cuisine)
    .filter((menu) => [menu.name, ...menu.aliases].some((name) => name.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.priceComplete) - Number(a.priceComplete));
}
