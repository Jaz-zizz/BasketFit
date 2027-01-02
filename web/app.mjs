import { withoutCommas } from './budget.mjs';
import { compareWithBudget, filterMenus, formatAmount, formatBaht, formatDate, formatProduct, formatQuantity, groupByStore, isStalePrice, modeNote, notableLeftovers, planNote, randomNote, splitOwned, storeChoices, storePlans, todayInThailand } from './format.mjs';
import { clearSavedData, loadChoice, saveChoice } from './last-choice.mjs';
import { MAX_SERVINGS, MIN_SERVINGS, stepServings } from './servings.mjs';
import { createTrip, loadTrip, saveTrip, setPicked, tripNote } from './trip.mjs';
import { markRecorded, visitorToRecord } from './visitor.mjs';
// Imported here so the budget field is ready before a saved budget is put back.
import './budget-page.mjs';

const NETWORK_ERROR = 'เชื่อมต่อไม่ได้ กรุณาลองใหม่อีกครั้ง';
const RECALCULATE_DELAY_MS = 250;
const STALE_PRICE_TEXT = 'ราคาอาจไม่เป็นปัจจุบัน';
const REPORT_TEXT = {
  none: 'แจ้งราคาไม่ตรง', sending: 'กำลังแจ้ง…', sent: 'แจ้งแล้ว ขอบคุณ', failed: 'แจ้งไม่สำเร็จ กดเพื่อลองใหม่',
};
const CUISINES = [['thai', 'อาหารไทย'], ['international', 'อาหารต่างชาติ']];

const $ = (id) => document.getElementById(id);
const state = { menus: [], cuisine: 'all', menu: null, rawBudget: null, servings: MIN_SERVINGS, list: null, variantId: null, mode: 'cheapest', owned: new Set(), stores: new Map(), comparing: new Set(), plansOpen: false, reports: new Map(), trip: null };
let listRequest = null;
let listTimer = null;
let randomRequest = null;
let recordingDay = false;
// Nothing is saved until the previous choice was put back, so it cannot be overwritten while menus load.
let choiceRestored = false;
let listIsRestored = false;

function element(tag, { text, className, ...attributes } = {}, children = []) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// Server errors carry a Thai message meant for users; anything else becomes a generic one.
async function getJson(path, signal, options = {}) {
  let response;
  let body;
  try {
    response = await fetch(path, { signal, ...options });
    body = await response.json();
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error(NETWORK_ERROR);
  }
  if (!response.ok) {
    const error = new Error(body.error?.message ?? NETWORK_ERROR);
    error.missingIngredients = body.error?.missingIngredients;
    error.retryable = response.status >= 500;
    throw error;
  }
  return body;
}

function menuOption(menu) {
  const button = element('button', { type: 'button' }, [element('span', { text: menu.name })]);
  if (menu.priceComplete) button.addEventListener('click', () => selectMenu(menu));
  else {
    button.disabled = true;
    button.append(element('span', { text: 'ยังไม่มีราคาครบ', className: 'badge' }));
  }
  return element('li', {}, [button]);
}

function renderMenus() {
  const matches = filterMenus(state.menus, { query: $('menu-search').value, cuisine: state.cuisine });
  $('menu-status').textContent = matches.length === 0 ? 'ไม่พบเมนู' : `${matches.length} เมนู`;
  $('menu-list').replaceChildren(...CUISINES.flatMap(([cuisine, title]) => {
    const group = matches.filter((menu) => menu.cuisine === cuisine);
    return group.length === 0 ? [] : [element('h3', { text: title }), element('ul', { className: 'menu-options' }, group.map(menuOption))];
  }));
}

async function loadMenus() {
  $('menu-retry').hidden = true;
  $('menu-status').textContent = 'กำลังโหลดเมนู…';
  try {
    state.menus = (await getJson('/api/menus')).menus;
    renderMenus();
    restoreChoice();
  } catch (error) {
    $('menu-status').textContent = error.message;
    $('menu-retry').hidden = false;
  }
}

// Storage can be blocked or full; the app then works without remembering.
function rememberChoice() {
  if (!choiceRestored) return;
  try {
    saveChoice(localStorage, {
      menuId: state.menu?.menuId ?? null, variantId: state.variantId, rawBudget: state.rawBudget, servings: state.servings, owned: state.owned, stores: state.stores,
    });
  } catch {
    // Not remembered this time.
  }
}

// Anything the shopper already chose while menus were loading wins over the saved choice.
function restoreChoice() {
  let saved = null;
  try {
    saved = loadChoice(localStorage);
  } catch {
    // Start with an empty page.
  }
  const input = $('budget-input');
  if (saved?.rawBudget && input.value === '') {
    input.value = saved.rawBudget;
    input.dispatchEvent(new Event('input'));
  }
  if (saved && state.servings === MIN_SERVINGS) showServings(saved.servings);
  const menu = state.menus.find(({ menuId, priceComplete }) => menuId === saved?.menuId && priceComplete);
  const restoreMenu = menu && !state.menu && !randomRequest;
  if (restoreMenu) {
    showMenu(menu);
    state.variantId = saved.variantId;
    state.owned = new Set(saved.owned);
    state.stores = new Map(saved.stores);
    listIsRestored = true;
  }
  choiceRestored = true;
  rememberChoice();
}

function clearData() {
  // Reloading would otherwise be able to save the current choice again.
  choiceRestored = false;
  try {
    clearSavedData(localStorage);
  } catch {
    // Blocked storage holds nothing to clear.
  }
  location.reload();
}

// A typed budget or a menu picked by hand replaces a random pick that is still loading.
function cancelRandom() {
  randomRequest?.abort();
  randomRequest = null;
  $('random-status').textContent = '';
}

function showServings(servings) {
  state.servings = servings;
  $('servings-value').textContent = `${servings} จาน`;
  // aria-disabled keeps keyboard focus on the button, unlike disabled.
  $('servings-less').setAttribute('aria-disabled', String(servings === MIN_SERVINGS));
  $('servings-more').setAttribute('aria-disabled', String(servings === MAX_SERVINGS));
}

function changeServings(step) {
  const servings = stepServings(state.servings, step);
  if (servings === state.servings) return;
  cancelRandom();
  showServings(servings);
  updateList();
}

async function pickRandomMenu() {
  if (!state.rawBudget) {
    $('random-status').textContent = 'ใส่งบก่อน แล้วกดสุ่มอีกครั้ง';
    $('budget-input').focus();
    return;
  }
  if (randomRequest) return;
  const request = new AbortController();
  randomRequest = request;
  $('random-status').textContent = 'กำลังสุ่ม…';
  try {
    const query = new URLSearchParams({ budget: withoutCommas(state.rawBudget), servings: state.servings });
    if (state.menu) query.set('exclude', state.menu.menuId);
    const { menu, matchCount, minimumBudgetSatang } = await getJson(`/api/random-menu?${query}`, request.signal);
    if (request.signal.aborted) return;
    if (menu) showMenu(menu);
    $('random-status').textContent = randomNote({ menu, matchCount, minimumBudgetSatang });
  } catch (error) {
    if (request.signal.aborted) return;
    $('random-status').textContent = error.message;
  }
  randomRequest = null;
}

function selectMenu(menu) {
  cancelRandom();
  showMenu(menu);
  $('budget-input').focus();
}

function showMenu(menu) {
  if (menu.menuId !== state.list?.menu.menuId) {
    state.owned.clear();
    state.stores.clear();
    state.comparing.clear();
    state.variantId = null;
  }
  state.menu = menu;
  $('menu-selected-name').textContent = menu.name;
  $('menu-picker').hidden = true;
  $('menu-selected').hidden = false;
  updateList();
}

function changeMenu() {
  cancelRandom();
  state.menu = null;
  $('menu-selected').hidden = true;
  $('menu-picker').hidden = false;
  $('menu-search').focus();
  updateList();
}

function externalLink(text, href) {
  return element('a', { text, href, target: '_blank', rel: 'noopener noreferrer' });
}

function ownedCheckbox(item, checked) {
  const input = element('input', { type: 'checkbox', 'aria-label': `มี${item.ingredientName}แล้ว ไม่ต้องซื้อ` });
  input.checked = checked;
  input.addEventListener('change', () => {
    if (input.checked) state.owned.add(item.ingredientName);
    else state.owned.delete(item.ingredientName);
    renderList(state.list);
    rememberChoice();
    // Freed budget can only change the choice when upgrades are on.
    if (state.mode === 'best') updateList();
  });
  return element('label', { className: 'owned-check' }, [
    input,
    element('span', { text: checked ? item.ingredientName : 'มีแล้ว ไม่ต้องซื้อ' }),
  ]);
}

function pickStore(ingredientName, store) {
  if (store) state.stores.set(ingredientName, store);
  else state.stores.delete(ingredientName);
  updateList({ delay: 0 });
}

function storeRow(item, { store, selected, option, note }) {
  const input = element('input', { type: 'radio', name: `store-${item.ingredientName}`, value: store });
  input.checked = selected;
  input.disabled = option === null;
  input.addEventListener('change', () => pickStore(item.ingredientName, store));
  const text = [element('span', { text: option ? `${store} ${formatBaht(option.costSatang)} · ${note}` : `${store} · ${note}`, className: 'store-price' })];
  if (option) {
    const stale = isStalePrice(option.collectedDate, todayInThailand()) ? ` · ${STALE_PRICE_TEXT}` : '';
    text.push(element('span', {
      text: `${formatProduct({ ...option, ingredientName: item.ingredientName })} · ${formatAmount(option, item.unit)} · ราคา ณ วันที่ ${formatDate(option.collectedDate)}${stale}`,
      className: 'detail',
    }));
  }
  return element('label', { className: 'store-option' }, [input, element('span', {}, text)]);
}

// Lets the shopper buy an item at another store, for example to visit fewer stores (#24).
function compareStores(item) {
  if (item.storeOptions.length < 2) return [element('span', { text: `มีราคาแค่ที่ ${item.store}`, className: 'detail' })];
  const name = item.ingredientName;
  const panel = element('div', { className: 'store-options', role: 'radiogroup', 'aria-label': `เลือกร้านที่จะซื้อ${name}` }, storeChoices(item, state.list.stores).map((row) => storeRow(item, row)));
  if (item.storePicked) {
    const reset = element('button', { type: 'button', text: 'ให้แอปเลือกให้', className: 'secondary' });
    reset.addEventListener('click', () => pickStore(name, null));
    panel.append(reset);
  }
  const toggle = element('button', { type: 'button', className: 'compare', 'aria-label': `ดูราคา${name}ร้านอื่น` });
  const show = (open) => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'ซ่อนราคาร้านอื่น' : 'ดูราคาร้านอื่น';
  };
  show(state.comparing.has(name));
  toggle.addEventListener('click', () => {
    if (!state.comparing.delete(name)) state.comparing.add(name);
    show(state.comparing.has(name));
  });
  return [toggle, panel];
}

function planRow({ label, detail, checked, choose }) {
  const input = element('input', { type: 'radio', name: 'store-plan' });
  input.checked = checked;
  input.addEventListener('change', choose);
  return element('label', { className: 'store-option' }, [input, element('span', {}, [
    element('span', { text: label, className: 'store-price' }), element('span', { text: detail, className: 'detail' }),
  ])]);
}

// Moves the whole list to one main store by picking a store for every item (#25).
function renderPlans(list, toBuy, plans, activePlan) {
  const box = $('store-plans');
  const hadFocus = box.querySelector('.store-options')?.contains(document.activeElement);
  box.hidden = plans.length === 0;
  if (box.hidden) return;
  const today = todayInThailand();
  const choose = (picks) => {
    state.stores = new Map(picks);
    updateList({ delay: 0 });
  };
  const panel = element('div', { className: 'store-options', role: 'radiogroup', 'aria-label': 'เลือกร้านที่จะไป' }, [
    planRow({
      label: 'ให้แอปเลือกให้', detail: list.mode === 'cheapest' ? 'ร้านที่ถูกที่สุดของแต่ละอย่าง' : 'ของที่ดีที่สุดในงบ อาจต้องไปหลายร้าน',
      checked: state.stores.size === 0, choose: () => choose([]),
    }),
    ...plans.map((plan) => {
      const extra = plan.extraSatang === 0 ? 'ถูกสุด' : `+${formatBaht(plan.extraSatang)} จากถูกสุด`;
      const over = plan.totalSatang > list.budgetSatang ? ` · ${compareWithBudget(plan.totalSatang, list.budgetSatang).message}` : '';
      const stale = plan.collectedDates.some((date) => isStalePrice(date, today)) ? ` · ${STALE_PRICE_TEXT}` : '';
      return planRow({
        label: `${plan.store} ${formatBaht(plan.totalSatang)} · ${extra}`, detail: `${planNote(plan)}${over}${stale}`,
        checked: plan === activePlan, choose: () => choose(plan.picks),
      });
    }),
  ]);
  const toggle = element('button', { type: 'button', className: 'secondary', text: 'ซื้อร้านเดียว' });
  const show = (open) => {
    state.plansOpen = open;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  show(state.plansOpen);
  toggle.addEventListener('click', () => show(!state.plansOpen));
  box.replaceChildren(toggle, panel);
  if (hadFocus) panel.querySelector('input:checked')?.focus({ preventScroll: true });
}

function showReportStatus(button) {
  const status = state.reports.get(button.dataset.report) ?? 'none';
  button.textContent = REPORT_TEXT[status];
  // aria-disabled keeps keyboard focus on the button, unlike disabled.
  button.setAttribute('aria-disabled', String(status === 'sending' || status === 'sent'));
}

function reportButton({ ingredientName, productUrl }) {
  const body = JSON.stringify({ ingredientName, productUrl });
  const button = element('button', { type: 'button', className: 'report', 'data-report': body, 'aria-live': 'polite' });
  showReportStatus(button);
  button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') !== 'true') sendReport(body);
  });
  return button;
}

async function sendReport(body) {
  const setStatus = (status) => {
    state.reports.set(body, status);
    // The list may have been rebuilt while the report was being sent.
    for (const button of document.querySelectorAll('[data-report]')) if (button.dataset.report === body) showReportStatus(button);
  };
  setStatus('sending');
  try {
    await getJson('/api/price-reports', undefined, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    setStatus('sent');
  } catch {
    setStatus('failed');
  }
}

function shoppingItem(item) {
  return element('li', { 'data-ingredient': item.ingredientName }, [
    element('strong', { text: `${item.ingredientName} (ใช้ ${formatQuantity(item.neededQuantity, item.unit)})` }),
    element('span', { text: formatBaht(item.costSatang), className: 'price' }),
    element('span', { text: formatProduct(item), className: 'detail' }),
    ...(item.upgraded ? [element('span', { text: 'อัปเกรดเป็นของที่ดีกว่าในงบ', className: 'upgraded' })] : []),
    element('span', {
      text: item.soldByWeight
        ? `${formatAmount(item, item.unit)} (${formatQuantity(item.packQuantity, item.unit)} ละ ${formatBaht(item.packPriceSatang)})`
        : `ซื้อ ${formatAmount(item, item.unit)} (แพ็กละ ${formatQuantity(item.packQuantity, item.unit)} ราคา ${formatBaht(item.packPriceSatang)})`,
      className: 'detail',
    }),
    element('span', { className: 'detail' }, [
      externalLink(`ดูสินค้าที่ ${item.store}`, item.productUrl),
      ` · ราคา ณ วันที่ ${formatDate(item.collectedDate)}`,
    ]),
    ...(isStalePrice(item.collectedDate, todayInThailand()) ? [element('span', { text: STALE_PRICE_TEXT, className: 'stale' })] : []),
    ...compareStores(item),
    element('div', { className: 'item-actions' }, [ownedCheckbox(item, false), reportButton(item)]),
  ]);
}

function storeGroup({ store, url, items, subtotalSatang }, renderItem) {
  return element('section', { className: 'store-group' }, [
    element('h3', {}, [
      externalLink(store, url),
      element('span', { text: `${items.length} อย่าง รวม ${formatBaht(subtotalSatang)}` }),
    ]),
    element('ul', { className: 'shopping-items' }, items.map(renderItem)),
  ]);
}

function renderTotal(totalSatang, budgetSatang, toBuy) {
  const { overBudget, message } = compareWithBudget(totalSatang, budgetSatang);
  const nodes = [
    element('strong', { text: message, className: 'verdict' }),
    element('p', { className: 'total' }, [
      element('span', { text: `ยอดรวม ${formatBaht(totalSatang)}` }),
      element('span', { text: `งบ ${formatBaht(budgetSatang)}` }),
    ]),
    element('p', { text: 'ราคาจากเว็บไซต์ร้าน อาจต่างจากราคาหน้าร้าน', className: 'price-note' }),
  ];
  const today = todayInThailand();
  const staleCount = toBuy.filter(({ collectedDate }) => isStalePrice(collectedDate, today)).length;
  if (staleCount > 0) nodes.push(element('span', { text: `${STALE_PRICE_TEXT} ${staleCount} อย่าง`, className: 'stale' }));
  if (overBudget) nodes.push(element('p', { text: 'เพิ่มงบ ลดจำนวนจาน เปลี่ยนเมนู หรือติ๊กของที่มีแล้วออก', className: 'price-note' }));
  $('list-total').classList.toggle('over', overBudget);
  $('list-total').replaceChildren(...nodes);
}

function renderList(list) {
  const variant = list.variants.find(({ variantId }) => variantId === list.variantId);
  const { toBuy, owned, totalSatang } = splitOwned(list.items, state.owned);
  renderTotal(totalSatang, list.budgetSatang, toBuy);
  const plans = storePlans(toBuy, list.stores);
  const activePlan = plans.find(({ picks }) => toBuy.every((item) => item.storePicked && item.store === picks.get(item.ingredientName)));
  $('mode-note').textContent = activePlan ? planNote(activePlan) : modeNote(list.mode, toBuy, totalSatang > list.budgetSatang);
  renderPlans(list, toBuy, plans, activePlan);
  const groups = groupByStore(toBuy, list.stores);
  const nodes = groups.map((group) => storeGroup(group, shoppingItem));
  if (list.variants.length > 1) nodes.unshift(element('p', { text: `วิธีทำ: ${variant.name}`, className: 'status' }));
  const leftovers = notableLeftovers(toBuy);
  if (leftovers.length > 0) {
    nodes.push(
      element('h3', { text: 'ของที่จะเหลือ (โดยประมาณ)' }),
      element('p', { text: 'รวมในยอดที่จ่ายแล้ว เก็บไว้ใช้มื้อต่อไปได้', className: 'price-note' }),
      element('ul', { className: 'leftovers' }, leftovers.map((item) => element('li', {
        text: `${item.ingredientName}เหลือ ${formatQuantity(item.leftoverQuantity, item.unit)}`,
      }))),
    );
  }
  if (owned.length > 0) {
    nodes.push(
      element('h3', { text: 'ของที่มีแล้ว (ไม่รวมในยอด)' }),
      element('p', { text: 'เอาเครื่องหมายออกเพื่อใส่กลับในลิสต์', className: 'price-note' }),
      element('div', {}, owned.map((item) => ownedCheckbox(item, true))),
    );
  }
  if (list.pantryItems.length > 0) {
    nodes.push(
      element('h3', { text: 'เครื่องปรุงที่ควรมีติดบ้าน (ไม่รวมในยอด)' }),
      element('p', {
        text: list.pantryItems.map((item) => `${item.ingredientName} ${formatQuantity(item.neededQuantity, item.unit)}`).join(' · '),
        className: 'status',
      }),
    );
  }
  // The rows are rebuilt, so keep keyboard focus near where it was.
  const focused = [...document.querySelectorAll('.owned-check input')].indexOf(document.activeElement);
  const comparing = document.activeElement?.closest('.store-options, .compare')?.closest('li')?.dataset.ingredient;
  $('list-items').replaceChildren(...nodes);
  if (focused >= 0) document.querySelectorAll('.owned-check input')[focused]?.focus({ preventScroll: true });
  if (comparing) {
    // The item may have moved to another store's group, so follow it there.
    const row = [...document.querySelectorAll('.shopping-items li')].find((node) => node.dataset.ingredient === comparing);
    row?.querySelector('.store-options input:checked')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }
  $('trip-start').hidden = toBuy.length === 0;
  $('use-list').disabled = false;
  $('list-result').hidden = false;
  $('list-status').textContent = toBuy.length === 0 ? 'ไม่ต้องซื้ออะไรเพิ่ม'
    : `ต้องซื้อ ${toBuy.length} อย่าง จาก ${groups.length} ร้าน สำหรับ ${list.servings} จาน`;
}

function updateList({ delay = RECALCULATE_DELAY_MS } = {}) {
  clearTimeout(listTimer);
  listRequest?.abort();
  listIsRestored = false;
  rememberChoice();
  // The list on screen is about to be replaced, so it cannot be used until the new one is here.
  $('use-list').disabled = true;
  $('list-retry').hidden = true;
  if (!state.menu || !state.rawBudget) {
    $('list-result').hidden = true;
    $('list-status').textContent = state.menu ? 'ใส่งบ แล้วลิสต์จะแสดงที่นี่'
      : state.rawBudget ? 'เลือกเมนู แล้วลิสต์จะแสดงที่นี่' : 'เลือกเมนูและใส่งบ แล้วลิสต์จะแสดงที่นี่';
    return;
  }
  listTimer = setTimeout(loadList, delay);
}

// Usage counting must never get in the shopper's way: blocked storage or a failed request is ignored.
async function recordListDay() {
  if (recordingDay) return;
  recordingDay = true;
  try {
    const today = todayInThailand();
    const visitorId = visitorToRecord(localStorage, today, () => crypto.randomUUID());
    if (visitorId) {
      await getJson('/api/list-days', undefined, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visitorId }),
      });
      markRecorded(localStorage, today);
    }
  } catch {
    // Tried again with the next list.
  }
  recordingDay = false;
}

async function loadList() {
  const request = new AbortController();
  listRequest = request;
  $('list-status').textContent = 'กำลังคำนวณ…';
  try {
    const query = new URLSearchParams({ menu_id: state.menu.menuId, budget: withoutCommas(state.rawBudget), mode: state.mode, servings: state.servings });
    if (state.owned.size > 0 || state.stores.size > 0) {
      // Keep the variant the shopper ticked items or picked stores in.
      if (state.variantId) query.set('variant_id', state.variantId);
      for (const name of state.owned) query.append('owned', name);
      for (const [name, store] of state.stores) query.append('store', `${name}:${store}`);
    }
    const list = await getJson(`/api/shopping-list?${query}`, request.signal);
    if (request.signal.aborted) return;
    state.list = list;
    state.variantId = list.variantId;
    renderList(list);
    rememberChoice();
    // Only opening the app again is not a new list, so it does not count as use.
    if (!listIsRestored) recordListDay();
  } catch (error) {
    if (request.signal.aborted) return;
    if (listIsRestored && state.owned.size + state.stores.size > 0 && error.retryable === false) {
      // The saved variant may be gone after a data update; start this menu fresh.
      state.owned.clear();
      state.stores.clear();
      state.variantId = null;
      updateList({ delay: 0 });
      listIsRestored = true;
      return;
    }
    // Never leave an older list or total next to an error.
    $('list-result').hidden = true;
    $('list-status').textContent = error.missingIngredients
      ? `${error.message} (ขาด ${error.missingIngredients.join(', ')})` : error.message;
    $('list-retry').hidden = error.retryable === false;
  }
}

function setTrip(trip) {
  state.trip = trip;
  try {
    saveTrip(localStorage, trip);
  } catch {
    // Works until the page is closed.
  }
}

function tripItem(item) {
  const input = element('input', { type: 'checkbox' });
  input.checked = state.trip.picked.includes(item.ingredientName);
  input.addEventListener('change', () => {
    setTrip(setPicked(state.trip, item.ingredientName, input.checked));
    $('trip-note').textContent = tripNote(state.trip);
  });
  return element('li', {}, [element('label', { className: 'trip-item' }, [
    input,
    element('span', {}, [
      element('strong', { text: item.ingredientName }),
      element('span', { text: `${item.amount} · ${item.product}`, className: 'detail' }),
      element('span', { text: `ราคา ณ วันที่ ${formatDate(item.collectedDate)}`, className: 'detail' }),
      ...(isStalePrice(item.collectedDate, todayInThailand()) ? [element('span', { text: STALE_PRICE_TEXT, className: 'stale' })] : []),
    ]),
    element('span', { text: formatBaht(item.costSatang), className: 'price' }),
  ])]);
}

// Only what is needed in the store: no choices that would change the list (#26).
function showTrip() {
  const { menuName, items, budgetSatang, servings, stores } = state.trip;
  const totalSatang = items.reduce((sum, { costSatang }) => sum + costSatang, 0);
  const today = todayInThailand();
  const staleCount = items.filter(({ collectedDate }) => isStalePrice(collectedDate, today)).length;
  $('trip-title').textContent = `ไปซื้อของ: ${menuName} ${servings} จาน`;
  $('trip-note').textContent = tripNote(state.trip);
  $('trip-total').replaceChildren(
    element('p', { className: 'total' }, [
      element('span', { text: `ยอดรวม ${formatBaht(totalSatang)}` }),
      element('span', { text: compareWithBudget(totalSatang, budgetSatang).message }),
    ]),
    element('p', { text: 'ราคาจากเว็บไซต์ร้าน อาจต่างจากราคาหน้าร้าน', className: 'price-note' }),
    ...(staleCount > 0 ? [element('span', { text: `${STALE_PRICE_TEXT} ${staleCount} อย่าง`, className: 'stale' })] : []),
  );
  $('trip-items').replaceChildren(...groupByStore(items, stores).map((group) => storeGroup(group, tripItem)));
  $('plan-view').hidden = true;
  $('trip-view').hidden = false;
}

function startTrip() {
  const { toBuy } = splitOwned(state.list.items, state.owned);
  setTrip(createTrip(state.list, toBuy, state.trip));
  showTrip();
  window.scrollTo(0, 0);
  $('trip-title').focus({ preventScroll: true });
}

function editTrip() {
  setTrip({ ...state.trip, active: false });
  $('trip-view').hidden = true;
  $('plan-view').hidden = false;
  $('list-title').scrollIntoView();
  $('use-list').focus({ preventScroll: true });
}

function setMode(mode) {
  state.mode = mode;
  for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
}

// Opens before the menus load, so the list is readable even when the API cannot be reached.
function restoreTrip() {
  try {
    state.trip = loadTrip(localStorage);
  } catch {
    // Start with an empty page.
  }
  if (!state.trip?.active) return;
  // "แก้ลิสต์" must lead back to the list this trip was made from.
  setMode(state.trip.mode);
  showTrip();
}

$('use-list').addEventListener('click', startTrip);
$('trip-edit').addEventListener('click', editTrip);
$('menu-search').addEventListener('input', renderMenus);
$('menu-retry').addEventListener('click', loadMenus);
$('menu-change').addEventListener('click', changeMenu);
$('servings-less').addEventListener('click', () => changeServings(-1));
$('servings-more').addEventListener('click', () => changeServings(1));
$('random-menu').addEventListener('click', pickRandomMenu);
$('list-retry').addEventListener('click', () => updateList());
$('clear-data').addEventListener('click', clearData);
for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    if (state.mode === button.dataset.mode) return;
    setMode(button.dataset.mode);
    updateList({ delay: 0 });
  });
}
for (const button of document.querySelectorAll('[data-cuisine]')) {
  button.addEventListener('click', () => {
    state.cuisine = button.dataset.cuisine;
    for (const other of document.querySelectorAll('[data-cuisine]')) other.setAttribute('aria-pressed', String(other === button));
    renderMenus();
  });
}
window.addEventListener('basketfit:budgetchange', ({ detail }) => {
  cancelRandom();
  state.rawBudget = detail.rawBudget;
  updateList();
});
restoreTrip();
loadMenus();
