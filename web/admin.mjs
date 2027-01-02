import { formatBaht, formatDate } from './format.mjs';

const NETWORK_ERROR = 'เชื่อมต่อไม่ได้ กรุณาลองใหม่อีกครั้ง';
const MAX_SHOWN_PRODUCTS = 20;
const MAX_MAIN_INGREDIENTS = 10;
const MAX_INGREDIENTS = 100;
const byId = (id) => document.getElementById(id);

let products = [];
let ingredients = new Map();
let menus = [];
let stores = [];
// What each form is editing; null means it adds a new one.
const editing = { product: null, menu: null, ingredient: null, store: null };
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
    status.textContent = '';
    try {
      await call(path, body);
      await load();
    } catch (error) {
      status.className = 'error-text';
      status.textContent = error.message;
      button.disabled = false;
    }
  });
  return button;
}

function editButton(label, edit) {
  const button = element('button', { type: 'button', className: 'report', text: 'แก้', 'aria-label': label });
  button.addEventListener('click', edit);
  return button;
}

const matchesAll = (text, query) => query.trim().toLowerCase().split(/\s+/).every((word) => text.toLowerCase().includes(word));

const FORM_TITLES = { product: 'สินค้า', menu: 'เมนู', ingredient: 'วัตถุดิบ', store: 'ร้าน' };

// Switches a form between adding (target null) and editing one thing.
function setEditing(kind, target, name) {
  editing[kind] = target;
  byId(`${kind}-form-title`).textContent = target === null ? `เพิ่ม${FORM_TITLES[kind]}` : `แก้${FORM_TITLES[kind]}: ${name}`;
  byId(`${kind}-cancel`).hidden = target === null;
}

function showForm(kind) {
  const title = byId(`${kind}-form-title`);
  title.scrollIntoView();
  title.focus({ preventScroll: true });
}

function clearForm(kind) {
  byId(`${kind}-form`).reset();
  setEditing(kind, null);
  if (kind === 'product') showProductMode();
  if (kind === 'menu') {
    byId('variant-field').hidden = true;
    byId('dish-type-blank').disabled = true;
    byId('recipe-lines').replaceChildren();
    addLine();
  }
}

// The ingredient and store of a product cannot change, and its price is edited in the list above, where the date follows it.
function showProductMode() {
  const isEdit = editing.product !== null;
  byId('new-ingredient').disabled = isEdit;
  byId('new-store').disabled = isEdit;
  byId('new-price').disabled = isEdit;
  byId('new-price-field').hidden = isEdit;
  byId('product-form-note').textContent = isEdit ? 'แก้ราคาได้ที่ช่องราคาด้านบน ถ้าผิดร้านหรือผิดวัตถุดิบ ให้ลบแล้วเพิ่มใหม่'
    : 'ใช้กับของที่ขายเป็นแพ็กเท่านั้น ไม่ใช้กับราคาต่อกิโลหรือของชั่ง วันที่เก็บราคาจะเป็นวันนี้';
  showNewUnit();
}

function editProduct(product) {
  clearForm('product');
  setEditing('product', product.id, product.productName);
  byId('new-ingredient').value = product.ingredientName;
  byId('new-store').value = product.store;
  byId('new-name').value = product.productName;
  byId('new-brand').value = product.brand === '-' ? '' : product.brand;
  byId('new-quantity').value = product.packQuantity;
  byId('new-tier').value = product.qualityTier ?? '';
  byId('new-url').value = product.productUrl;
  byId('new-status').textContent = '';
  byId('new-error').textContent = '';
  showProductMode();
  showForm('product');
}

function fillVariant(variant) {
  byId('menu-time').value = variant.cookTimeMin;
  byId('menu-steps').value = variant.steps;
  byId('recipe-lines').replaceChildren();
  for (const { ingredientName, quantity } of variant.items) {
    const [name, amount] = addLine().querySelectorAll('input');
    name.value = ingredientName;
    amount.value = quantity;
  }
  updateRecipe();
}

async function editMenu(menuId, button) {
  button.disabled = true;
  byId('menus-error').textContent = '';
  try {
    const menu = await call(`menu?menu_id=${encodeURIComponent(menuId)}`);
    clearForm('menu');
    setEditing('menu', menu, menu.name);
    byId('menu-name').value = menu.name;
    byId('menu-cuisine').value = menu.cuisine;
    byId('dish-type-blank').disabled = menu.dishType !== null;
    byId('menu-dish-type').value = menu.dishType ?? '';
    byId('menu-aliases').value = menu.aliases.join(', ');
    byId('menu-variant').replaceChildren(...menu.variants.map(({ variantId, name }) => element('option', { value: variantId, text: name })));
    byId('variant-field').hidden = menu.variants.length < 2;
    fillVariant(menu.variants[0]);
    byId('menu-status').textContent = '';
    byId('menu-error').textContent = '';
    showForm('menu');
  } catch (error) {
    byId('menus-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function renderMenus() {
  const query = byId('menu-filter').value;
  const matches = menus.filter(({ name }) => matchesAll(name, query));
  byId('menus-status').textContent = matches.length === 0 ? 'ไม่พบเมนู' : `${matches.length} เมนู`;
  byId('menus-list').replaceChildren(...matches.map(({ menuId, name }) => {
    const edit = editButton(`แก้เมนู ${name}`, () => editMenu(menuId, edit));
    return element('li', {}, [element('strong', { text: name }), element('span', { className: 'row-actions' }, [
      edit, deleteButton(`ลบเมนู ${name}`, `ลบเมนู "${name}" พร้อมสูตร? กู้คืนไม่ได้`, 'delete-menu', { menuId }, byId('menus-error')),
    ])]);
  }));
}

function editIngredient({ name, unit }) {
  clearForm('ingredient');
  setEditing('ingredient', name, name);
  byId('ingredient-name').value = name;
  byId('ingredient-unit').value = unit;
  byId('ingredient-saved').textContent = '';
  byId('ingredient-error').textContent = '';
  showForm('ingredient');
}

function renderIngredients() {
  const query = byId('ingredient-filter').value;
  const matches = [...ingredients.values()].filter(({ name }) => matchesAll(name, query));
  byId('ingredients-status').textContent = matches.length === 0 ? 'ไม่พบวัตถุดิบ' : `${matches.length} อย่าง (ทั้งระบบมี ${ingredients.size} จากไม่เกิน ${MAX_INGREDIENTS})`;
  byId('ingredients-list').replaceChildren(...matches.map((ingredient) => {
    const { name, unit, isBasicSeasoning, menuCount, productCount } = ingredient;
    const price = isBasicSeasoning ? 'เครื่องปรุงพื้นฐาน ไม่คิดเงิน' : productCount === 0 ? 'ยังไม่มีราคา' : `${productCount} สินค้า`;
    return element('li', {}, [
      element('strong', { text: `${name} (${unit})` }),
      element('span', { className: 'row-actions' }, [
        editButton(`แก้วัตถุดิบ ${name}`, () => editIngredient(ingredient)),
        deleteButton(`ลบวัตถุดิบ ${name}`, `ลบวัตถุดิบ "${name}"?`, 'delete-ingredient', { name }, byId('ingredients-error')),
      ]),
      element('span', { className: 'detail', text: `ใช้ใน ${menuCount} เมนู · ${price}` }),
    ]);
  }));
}

function editStore({ name, url }) {
  clearForm('store');
  setEditing('store', name, name);
  byId('store-name').value = name;
  byId('store-url').value = url;
  byId('store-saved').textContent = '';
  byId('store-error').textContent = '';
  showForm('store');
}

function renderStores() {
  byId('stores-list').replaceChildren(...stores.map((store) => element('li', {}, [
    element('strong', { text: store.name }),
    element('span', { className: 'row-actions' }, [
      editButton(`แก้ร้าน ${store.name}`, () => editStore(store)),
      deleteButton(`ลบร้าน ${store.name}`, `ลบร้าน "${store.name}"?`, 'delete-store', { name: store.name }, byId('stores-error')),
    ]),
    element('span', { className: 'detail', text: `${store.productCount} สินค้า · ${store.url}` }),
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
    element('span', { className: 'detail', text: `${product.store} · ${product.productName} · ${product.soldByWeight ? 'ของชั่ง ราคาต่อ ' : ''}${product.packQuantity.toLocaleString('th-TH')} ${product.packUnit}` }),
    date,
    element('a', { href: product.productUrl, target: '_blank', rel: 'noopener noreferrer', text: `เปิดดูที่ ${product.store}` }),
    form, status, element('span', { className: 'row-actions' }, [editButton(`แก้ ${product.productName}`, () => editProduct(product)), deleteButton(`ลบ ${product.productName}`, `ลบ "${product.productName}" ที่ ${product.store}? ถ้าเป็นราคาเดียวของ${product.ingredientName} เมนูที่ใช้จะเลือกไม่ได้`,
      'delete-product', { productId: product.id }, status)]),
  ]);
}

function renderProducts() {
  const query = byId('product-search').value;
  if (query.trim() === '') {
    byId('product-status').textContent = `มีสินค้า ${products.length} รายการ พิมพ์เพื่อค้นหา`;
    byId('product-list').replaceChildren();
    return;
  }
  const matches = products.filter((product) => matchesAll(`${product.ingredientName} ${product.productName} ${product.store}`, query));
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
  menus = data.menus;
  stores = data.stores;
  byId('units').replaceChildren(...[...new Set(data.ingredients.map(({ unit }) => unit))].map((unit) => element('option', { value: unit })));
  const store = byId('new-store').value;
  byId('new-store').replaceChildren(...stores.map(({ name }) => element('option', { text: name })));
  if (stores.some(({ name }) => name === store)) byId('new-store').value = store;
  if (byId('recipe-lines').children.length === 0) addLine();
  // Leave edit mode when the thing being edited was just deleted or renamed.
  if (editing.product !== null && !products.some(({ id }) => id === editing.product)) clearForm('product');
  if (editing.menu !== null && !menus.some(({ menuId }) => menuId === editing.menu.menuId)) clearForm('menu');
  if (editing.ingredient !== null && !ingredients.has(editing.ingredient)) clearForm('ingredient');
  if (editing.store !== null && !stores.some(({ name }) => name === editing.store)) clearForm('store');
  renderProducts();
  renderMenus();
  renderIngredients();
  renderStores();
  updateRecipe();
  showProductMode();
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

// save sends the form and returns the message to show. The form is cleared only after the save worked.
function onSave(kind, statusId, errorId, save) {
  byId(`${kind}-form`).addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    byId(statusId).textContent = '';
    byId(errorId).textContent = '';
    try {
      const message = await save();
      clearForm(kind);
      await load();
      byId(statusId).textContent = message;
    } catch (error) {
      byId(errorId).textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  byId(`${kind}-cancel`).addEventListener('click', () => {
    clearForm(kind);
    byId(errorId).textContent = '';
    showForm(kind);
  });
}

onSave('menu', 'menu-status', 'menu-error', async () => {
  const items = readLines();
  const body = {
    name: byId('menu-name').value, cuisine: byId('menu-cuisine').value, dishType: byId('menu-dish-type').value || null,
    aliases: byId('menu-aliases').value.split(',').map((alias) => alias.trim()).filter(Boolean),
    cookTimeMin: byId('menu-time').valueAsNumber, steps: byId('menu-steps').value, items,
  };
  const isEdit = editing.menu !== null;
  const { name } = isEdit ? await call('edit-menu', { menuId: editing.menu.menuId, variantId: byId('menu-variant').value, ...body }) : await call('menus', body);
  const priced = items.every(({ ingredientName }) => ingredients.get(ingredientName)?.isBasicSeasoning || ingredients.get(ingredientName)?.hasPrice);
  return `${isEdit ? 'แก้' : 'เพิ่ม'} "${name}" แล้ว ${priced ? 'ผู้ใช้เห็นทันที' : 'แต่สูตรนี้ผู้ใช้ยังเลือกไม่ได้ เพราะราคาไม่ครบ'}`;
});

onSave('product', 'new-status', 'new-error', async () => {
  const productName = byId('new-name').value.trim();
  const body = {
    productName, brand: byId('new-brand').value, packQuantity: byId('new-quantity').valueAsNumber, productUrl: byId('new-url').value,
    qualityTier: byId('new-tier').value === '' ? null : Number(byId('new-tier').value),
  };
  if (editing.product !== null) {
    await call('edit-product', { productId: editing.product, ...body });
    return `แก้ "${productName}" แล้ว`;
  }
  await call('products', { ...body, ingredientName: byId('new-ingredient').value, store: byId('new-store').value, price: byId('new-price').value.trim() });
  return `เพิ่ม "${productName}" แล้ว`;
});

onSave('ingredient', 'ingredient-saved', 'ingredient-error', async () => {
  const name = byId('ingredient-name').value.trim();
  const unit = byId('ingredient-unit').value;
  if (editing.ingredient !== null) {
    await call('edit-ingredient', { name: editing.ingredient, newName: name, unit });
    return `แก้ "${name}" แล้ว`;
  }
  await call('ingredients', { name, unit });
  return `เพิ่ม "${name}" แล้ว เพิ่มสินค้าและราคาได้ที่แท็บสินค้าและราคา`;
});

onSave('store', 'store-saved', 'store-error', async () => {
  const name = byId('store-name').value.trim();
  const url = byId('store-url').value;
  if (editing.store !== null) {
    await call('edit-store', { name: editing.store, newName: name, url });
    return `แก้ "${name}" แล้ว`;
  }
  await call('stores', { name, url });
  return `เพิ่ม "${name}" แล้ว เพิ่มสินค้าของร้านได้ที่แท็บสินค้าและราคา`;
});

for (const button of document.querySelectorAll('[data-tab]')) {
  button.addEventListener('click', () => {
    for (const other of document.querySelectorAll('[data-tab]')) {
      other.setAttribute('aria-pressed', String(other === button));
      byId(`tab-${other.dataset.tab}`).hidden = other !== button;
    }
  });
}

byId('menu-variant').addEventListener('change', () => fillVariant(editing.menu.variants.find(({ variantId }) => variantId === byId('menu-variant').value)));
byId('menu-filter').addEventListener('input', renderMenus);
byId('ingredient-filter').addEventListener('input', renderIngredients);
byId('new-ingredient').addEventListener('input', showNewUnit);
byId('product-search').addEventListener('input', renderProducts);
byId('recipe-lines').addEventListener('input', updateRecipe);
byId('add-line').addEventListener('click', () => addLine().querySelector('input').focus());

load();
