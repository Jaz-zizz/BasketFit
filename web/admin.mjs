import { formatBaht, formatDate } from './format.mjs';

const NETWORK_ERROR = 'เชื่อมต่อไม่ได้ กรุณาลองใหม่อีกครั้ง';
const MAX_SHOWN_PRODUCTS = 20;
const MAX_MAIN_INGREDIENTS = 10;
const byId = (id) => document.getElementById(id);

let products = [];
let ingredients = new Map();
let lineNumber = 0;

function element(tag, { text, className, ...attributes } = {}, children = []) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

async function call(path, body) {
  let response;
  let data;
  try {
    response = await fetch(`/api/admin/${path}`, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    data = await response.json();
  } catch {
    throw new Error(NETWORK_ERROR);
  }
  if (response.ok) return data;
  if (response.status === 401 && path !== 'login') showLogin();
  throw Object.assign(new Error(data.error?.message ?? NETWORK_ERROR), { status: response.status });
}

// The typed menu stays in the hidden form, so an expired session does not lose it.
function showLogin() {
  byId('page-status').textContent = '';
  byId('admin-view').hidden = true;
  byId('logout').hidden = true;
  byId('login-form').hidden = false;
}

function deleteButton(label, question, path, body, status) {
  const button = element('button', { type: 'button', className: 'report', text: 'ลบ', 'aria-label': label });
  button.addEventListener('click', async () => {
    if (!confirm(question)) return;
    button.disabled = true;
    try {
      await call(path, body);
      await load();
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  return button;
}

function renderAddedMenus(menus) {
  const status = byId('added-status');
  status.textContent = menus.length === 0 ? 'ยังไม่มี' : `${menus.length} เมนู`;
  byId('added-menus').replaceChildren(...menus.map(({ menuId, name }) => element('li', {}, [
    element('strong', { text: name }), deleteButton(`ลบเมนู ${name}`, `ลบเมนู "${name}"?`, 'delete-menu', { menuId }, status),
  ])));
}

function showNewUnit() {
  const unit = ingredients.get(byId('new-ingredient').value.trim())?.unit;
  byId('new-unit').textContent = unit ? `(${unit})` : '';
}

function productRow(product) {
  const input = element('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: String(product.priceSatang / 100), 'aria-label': `ราคา ${product.productName} (บาท)` });
  const save = element('button', { type: 'submit', className: 'secondary', text: 'บันทึก' });
  const status = element('p', { className: 'price-note', role: 'status' });
  const price = element('span', { className: 'price', text: formatBaht(product.priceSatang) });
  const date = element('span', { className: 'detail', text: `ราคา ณ วันที่ ${formatDate(product.collectedDate)}` });
  const form = element('form', { className: 'price-form' }, [input, save]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    save.disabled = true;
    status.className = 'price-note';
    status.textContent = 'กำลังบันทึก…';
    try {
      const saved = await call('prices', { productId: product.id, price: input.value.trim(), previousPriceSatang: product.priceSatang });
      Object.assign(product, { priceSatang: saved.priceSatang, collectedDate: saved.collectedDate });
      price.textContent = formatBaht(product.priceSatang);
      date.textContent = `ราคา ณ วันที่ ${formatDate(product.collectedDate)}`;
      status.textContent = 'บันทึกแล้ว';
    } catch (error) {
      status.className = 'error-text';
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  return element('li', {}, [
    element('strong', { text: product.ingredientName }), price,
    element('span', { className: 'detail', text: `${product.store} · ${product.productName} · ${product.packQuantity.toLocaleString('th-TH')} ${product.packUnit}` }),
    date,
    element('a', { href: product.productUrl, target: '_blank', rel: 'noopener noreferrer', text: `เปิดดูที่ ${product.store}` }),
    form, status, deleteButton(`ลบ ${product.productName}`, `ลบ "${product.productName}" ที่ ${product.store}? ถ้าเป็นราคาเดียวของ${product.ingredientName} เมนูที่ใช้จะเลือกไม่ได้`,
      'delete-product', { productId: product.id }, status),
  ]);
}

function renderProducts() {
  const words = byId('product-search').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    byId('product-status').textContent = `มีสินค้า ${products.length} รายการ พิมพ์เพื่อค้นหา`;
    byId('product-list').replaceChildren();
    return;
  }
  const matches = products.filter((product) => {
    const text = `${product.ingredientName} ${product.productName} ${product.store}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  byId('product-status').textContent = matches.length === 0 ? 'ไม่พบสินค้า'
    : `พบ ${matches.length} รายการ${matches.length > MAX_SHOWN_PRODUCTS ? ` แสดง ${MAX_SHOWN_PRODUCTS} รายการแรก` : ''}`;
  byId('product-list').replaceChildren(...matches.slice(0, MAX_SHOWN_PRODUCTS).map(productRow));
}

function readLines() {
  return [...byId('recipe-lines').children].map((line) => {
    const [name, quantity] = line.querySelectorAll('input');
    return { ingredientName: name.value.trim(), quantity: quantity.valueAsNumber };
  });
}

function updateRecipe() {
  for (const line of byId('recipe-lines').children) {
    const name = line.querySelector('input').value.trim();
    const ingredient = ingredients.get(name);
    line.querySelector('.unit').textContent = ingredient?.unit ?? '';
    line.querySelector('.line-note').textContent = name === '' ? ''
      : !ingredient ? 'ไม่มีในระบบ เลือกจากรายการที่ขึ้นมา'
        : ingredient.isBasicSeasoning ? 'เครื่องปรุงพื้นฐาน ไม่คิดเงิน'
          : ingredient.hasPrice ? '' : 'ยังไม่มีราคา ผู้ใช้จะเลือกเมนูนี้ไม่ได้';
  }
  const count = readLines().filter(({ ingredientName }) => ingredients.get(ingredientName)?.isBasicSeasoning === false).length;
  byId('recipe-count').textContent = `วัตถุดิบหลัก ${count} จาก ${MAX_MAIN_INGREDIENTS} อย่าง (ไม่นับเครื่องปรุงพื้นฐาน)`;
}

function addLine() {
  lineNumber += 1;
  const id = `line-${lineNumber}`;
  const remove = element('button', { type: 'button', text: 'ลบ', 'aria-label': 'ลบวัตถุดิบบรรทัดนี้' });
  const line = element('li', { className: 'recipe-line' }, [
    element('input', { list: 'ingredient-names', autocomplete: 'off', placeholder: 'วัตถุดิบ', required: '', 'aria-label': 'วัตถุดิบ', 'aria-describedby': id }),
    element('input', { type: 'number', inputmode: 'decimal', min: '0', step: 'any', placeholder: 'ปริมาณ', required: '', 'aria-label': 'ปริมาณ' }),
    element('span', { className: 'unit' }), remove,
    element('p', { id, className: 'price-note line-note' }),
  ]);
  remove.addEventListener('click', () => { line.remove(); updateRecipe(); });
  byId('recipe-lines').append(line);
  updateRecipe();
  return line;
}

async function load() {
  let data;
  try {
    data = await call('data');
  } catch (error) {
    if (error.status !== 401) byId('page-status').textContent = `${error.message} แล้วโหลดหน้าใหม่`;
    return;
  }
  products = data.products;
  ingredients = new Map(data.ingredients.map((ingredient) => [ingredient.name, ingredient]));
  byId('ingredient-names').replaceChildren(...data.ingredients.map(({ name }) => element('option', { value: name })));
  if (byId('recipe-lines').children.length === 0) addLine();
  renderProducts();
  renderAddedMenus(data.addedMenus);
  updateRecipe();
  showNewUnit();
  byId('page-status').textContent = '';
  byId('login-form').hidden = true;
  byId('logout').hidden = false;
  byId('admin-view').hidden = false;
}

byId('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  byId('login-error').textContent = '';
  try {
    await call('login', { password: byId('password').value });
    byId('password').value = '';
    await load();
  } catch (error) {
    byId('login-error').textContent = error.message;
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    await call('logout', {});
    showLogin();
  } catch (error) {
    byId('page-status').textContent = error.message;
  }
});

byId('menu-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  byId('menu-status').textContent = '';
  byId('menu-error').textContent = '';
  const items = readLines();
  try {
    const { name } = await call('menus', {
      name: byId('menu-name').value, cuisine: byId('menu-cuisine').value, dishType: byId('menu-dish-type').value,
      aliases: byId('menu-aliases').value.split(',').map((alias) => alias.trim()).filter(Boolean),
      cookTimeMin: byId('menu-time').valueAsNumber, steps: byId('menu-steps').value, items,
    });
    const priced = items.every(({ ingredientName }) => ingredients.get(ingredientName)?.isBasicSeasoning || ingredients.get(ingredientName)?.hasPrice);
    form.reset();
    byId('recipe-lines').replaceChildren();
    addLine();
    await load();
    byId('menu-status').textContent = `เพิ่ม "${name}" แล้ว ${priced ? 'ผู้ใช้เลือกได้ทันที' : 'แต่ผู้ใช้ยังเลือกไม่ได้ เพราะราคาไม่ครบ'}`;
  } catch (error) {
    byId('menu-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

byId('product-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  byId('new-status').textContent = '';
  byId('new-error').textContent = '';
  const productName = byId('new-name').value.trim();
  try {
    await call('products', {
      ingredientName: byId('new-ingredient').value, store: byId('new-store').value, productName, brand: byId('new-brand').value,
      packQuantity: byId('new-quantity').valueAsNumber, price: byId('new-price').value.trim(), productUrl: byId('new-url').value,
      qualityTier: byId('new-tier').value === '' ? null : Number(byId('new-tier').value),
    });
    form.reset();
    await load();
    byId('new-status').textContent = `เพิ่ม "${productName}" แล้ว`;
  } catch (error) {
    byId('new-error').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

byId('new-ingredient').addEventListener('input', showNewUnit);
byId('product-search').addEventListener('input', renderProducts);
byId('recipe-lines').addEventListener('input', updateRecipe);
byId('add-line').addEventListener('click', () => addLine().querySelector('input').focus());

load();
