const $ = (id) => document.getElementById(id);
let page = 0;
let total = 0;
let pageSize = 25;
let searchTimer;
let masterSearchTimer;
let editingMasterId = null;
let nextMasterDishNumber = '1';
let restaurantRequest = 0;
let selectedRestaurant = null;

function message(text, error = false) {
  const node = $('notice');
  node.textContent = text;
  node.className = `notice ${error ? 'error' : 'success'}`;
}

async function api(path, options = {}) {
  const response = await fetch(`/api/admin${path}`, {
    ...options,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  if (response.status === 401) { showLogin(); throw new Error('Your admin session ended. Sign in again.'); }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path}: ${payload.error || `request failed (HTTP ${response.status})`}`);
  return payload;
}

function showLogin() {
  $('dashboard').classList.add('hidden');
  $('logout').classList.add('hidden');
  $('login-panel').classList.remove('hidden');
}

function showDashboard() {
  $('login-panel').classList.add('hidden');
  $('dashboard').classList.remove('hidden');
  $('logout').classList.remove('hidden');
  void refreshAll();
}

function el(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text ?? '';
  if (className) node.className = className;
  return node;
}

function option(select, value, label) {
  const node = document.createElement('option');
  node.value = value;
  node.textContent = label;
  select.append(node);
}

function dateInput(labelText, value, name, help) {
  const label = document.createElement('label');
  label.append(el('span', labelText));
  label.append(el('small', help, 'field-help'));
  const input = document.createElement('input');
  input.type = 'date'; input.value = value ? new Date(value).toISOString().slice(0, 10) : '';
  input.setAttribute('aria-label', `${labelText} for ${name}`);
  label.append(input);
  return { label, input };
}

function dateAtUtc(value, endOfDay = false) {
  return value ? new Date(`${value}T${endOfDay ? '23:59:59' : '00:00:00'}.000Z`).toISOString() : null;
}

function displayDate(value) {
  return value ? new Date(value).toLocaleDateString() : 'Not set';
}

async function refreshOverview() {
  const data = await api('/overview');
  const root = $('overview');
  root.replaceChildren();
  const cards = [
    ['Restaurants', data.totalRestaurants],
    ['Accepting orders', data.activeRestaurants],
    ['Paused', data.pausedRestaurants],
    ['On trial', data.trials],
    ['Marked active', data.activeSubscriptions],
    ['Marked past due', data.pastDue]
  ];
  for (const [label, count] of cards) {
    const card = document.createElement('article');
    card.className = 'metric';
    card.append(el('span', String(count)), el('small', label));
    root.append(card);
  }
}

async function refreshPricing() {
  const { pricing } = await api('/pricing');
  $('standard-price').value = String(pricing.pricePaise / 100);
  $('founding-price').value = String((pricing.foundingPricePaise ?? 69900) / 100);
  $('founding-limit').value = String(pricing.foundingLimit ?? 5);
  $('trial-days').value = String(pricing.trialDays ?? 14);
  const hasOffer = pricing.foundingPricePaise !== null && pricing.foundingLimit > 0;
  $('current-offer').textContent = hasOffer
    ? `Current offer: ₹${(pricing.foundingPricePaise / 100).toFixed(0)}/month for the first ${pricing.foundingLimit} signups. ${pricing.foundingSlotsClaimed} have claimed it. Then ₹${(pricing.pricePaise / 100).toFixed(0)}/month. New signups get ${pricing.trialDays} free trial days.`
    : `Current price: ₹${(pricing.pricePaise / 100).toFixed(0)}/month. No founding offer is active. New signups get ${pricing.trialDays} free trial days.`;
  $('pricing-form').querySelector('[type="submit"]').disabled = false;
}

function subscriptionEditor(restaurant) {
  const current = restaurant.subscription;
  const details = document.createElement('details');
  details.className = 'subscription-editor';
  details.append(el('summary', 'Edit subscription record'));
  const form = document.createElement('div');
  form.className = 'editor-fields';

  const statusLabel = document.createElement('label');
  statusLabel.append(el('span', 'Saved subscription status'));
  const status = document.createElement('select');
  status.setAttribute('aria-label', `Saved subscription status for ${restaurant.name}`);
  [
    ['TRIAL', 'On free trial'], ['ACTIVE', 'Marked active'], ['PAST_DUE', 'Marked past due'],
    ['CANCELED', 'Canceled'], ['SUSPENDED', 'Suspended'], ['LEGACY', 'Legacy']
  ].forEach(([value, label]) => option(status, value, label));
  status.value = current?.status || 'TRIAL';
  statusLabel.append(status);

  const trial = dateInput('Trial ends on', current?.trialEndsAt, restaurant.name, 'Last day of the free trial.');
  const periodStart = dateInput('Billing period starts', current?.currentPeriodStart, restaurant.name, 'Start of the paid period, if applicable.');
  const periodEnd = dateInput('Billing period ends', current?.currentPeriodEnd, restaurant.name, 'Last day covered by the paid period, if applicable.');
  const note = el('small', 'These fields save subscription notes and dates. They do not charge a card, verify payment, or pause restaurant access.');
  note.className = 'field-help wide';
  const reasonLabel = document.createElement('label');
  reasonLabel.className = 'wide';
  reasonLabel.append(el('span', 'Why are you changing this record?'));
  const reason = document.createElement('input');
  reason.required = true; reason.minLength = 4; reason.maxLength = 500;
  reason.placeholder = 'Example: confirmed payment by bank transfer';
  reasonLabel.append(reason);

  const actions = document.createElement('div');
  actions.className = 'row wide';
  const save = el('button', 'Save subscription record', 'button small');
  save.type = 'button';
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      if (reason.value.trim().length < 4) throw new Error('Add a short reason before saving.');
      await api(`/restaurants/${encodeURIComponent(restaurant.id)}/subscription`, { method: 'PATCH', body: JSON.stringify({
        status: status.value,
        trialEndsAt: dateAtUtc(trial.input.value, true),
        currentPeriodStart: dateAtUtc(periodStart.input.value),
        currentPeriodEnd: dateAtUtc(periodEnd.input.value, true),
        reason: reason.value.trim(), adminNote: reason.value.trim()
      }) });
      message(`Saved the subscription record for ${restaurant.name}.`);
      await Promise.all([refreshRestaurants(), refreshOverview(), refreshAudit()]);
    } catch (error) { message(error.message, true); }
    finally { save.disabled = false; }
  });
  actions.append(save);
  form.append(statusLabel, trial.label, periodStart.label, periodEnd.label, note, reasonLabel, actions);
  details.append(form);

  const pause = el('button', restaurant.active ? 'Pause restaurant' : 'Reactivate restaurant', `button small ${restaurant.active ? 'danger' : ''}`);
  pause.type = 'button'; pause.classList.add('access-action');
  pause.addEventListener('click', () => openAccessDialog(restaurant));
  details.append(pause);
  return details;
}

function renderRestaurants(data) {
  const body = $('restaurants');
  body.replaceChildren();
  total = data.total;
  pageSize = data.pageSize || 25;
  $('page-label').textContent = total ? `Showing ${page * pageSize + 1}–${Math.min((page + 1) * pageSize, total)} of ${total}` : 'No restaurants found';
  for (const restaurant of data.restaurants) {
    const row = document.createElement('tr');
    const title = document.createElement('td');
    title.append(el('strong', restaurant.name), el('small', restaurant.slug));
    title.append(el('span', restaurant.active ? 'Accepting orders' : 'Paused', `state ${restaurant.active ? 'active' : 'paused'}`));
    row.append(title);
    const owner = document.createElement('td');
    owner.append(el('span', restaurant.owner?.name || 'Owner unavailable'), el('small', restaurant.owner?.email || ''));
    row.append(owner);
    row.append(el('td', new Date(restaurant.createdAt).toLocaleDateString()));

    const sub = restaurant.subscription;
    const saved = document.createElement('td');
    if (sub) {
      saved.append(el('strong', sub.status === 'TRIAL' ? 'On free trial' : sub.status.replaceAll('_', ' ')));
      saved.append(el('small', `${sub.priceTier === 'FOUNDING' ? 'Founding price' : 'Saved price'}: ₹${((sub.pricePaise || 0) / 100).toFixed(0)}/month`));
      if (sub.status === 'TRIAL') saved.append(el('small', `Trial ends: ${displayDate(sub.trialEndsAt)}`));
    } else {
      saved.append(el('strong', 'No subscription record'), el('small', 'Save one below to add it.'));
    }
    row.append(saved);
    const manage = document.createElement('td');
    const manageBtn = el('button', 'Manage', 'button secondary small');
    manageBtn.type = 'button';
    manageBtn.addEventListener('click', () => openRestaurantDetail(restaurant));
    manage.append(manageBtn);
    row.append(manage);
    body.append(row);
  }
  if (!data.restaurants.length) {
    const row = document.createElement('tr');
    const cell = el('td', 'No restaurants match these filters.'); cell.colSpan = 5;
    row.append(cell); body.append(row);
  }
  $('previous').disabled = page === 0;
  $('next').disabled = (page + 1) * pageSize >= total;
}

function openRestaurantDetail(restaurant) {
  $('detail-title').textContent = restaurant.name;
  $('detail-subtitle').textContent = `${restaurant.slug} · Owner: ${restaurant.owner?.name || 'Unavailable'} (${restaurant.owner?.email || 'No email'})`;
  const body = $('detail-body');
  body.replaceChildren();
  const editor = subscriptionEditor(restaurant);
  editor.open = true;
  body.append(editor);
  $('restaurant-detail-dialog').showModal();
}

function openAccessDialog(restaurant) {
  selectedRestaurant = restaurant;
  const detailDialog = $('restaurant-detail-dialog');
  if (detailDialog && detailDialog.open) detailDialog.close();
  const pausing = restaurant.active;
  $('access-title').textContent = pausing ? `Pause ${restaurant.name}?` : `Reactivate ${restaurant.name}?`;
  $('access-description').textContent = pausing
    ? 'Staff will not be able to sign in and new QR orders will stop. Restaurant and order data will stay saved.'
    : 'Staff can sign in again and active QR tables can accept new orders.';
  $('access-confirm').textContent = pausing ? 'Pause restaurant' : 'Reactivate restaurant';
  $('access-reason').value = '';
  $('access-dialog').showModal();
  $('access-reason').focus();
}

async function refreshRestaurants() {
  const requestId = ++restaurantRequest;
  $('restaurant-loading').classList.remove('hidden');
  try {
    const params = new URLSearchParams({ page: String(page), q: $('search').value.trim(), state: $('access-filter').value });
    if ($('subscription-filter').value) params.set('subscriptionStatus', $('subscription-filter').value);
    const data = await api(`/restaurants?${params}`);
    if (requestId === restaurantRequest) renderRestaurants(data);
  } finally {
    if (requestId === restaurantRequest) $('restaurant-loading').classList.add('hidden');
  }
}

async function refreshAudit() {
  const audit = await api('/audit');
  const body = $('audit'); body.replaceChildren();
  for (const event of audit.events) {
    const row = document.createElement('tr');
    row.append(el('td', new Date(event.createdAt).toLocaleString()), el('td', event.action), el('td', `${event.targetType}: ${event.targetId}`), el('td', event.reason));
    const detailsCell = document.createElement('td');
    const details = document.createElement('details');
    const values = document.createElement('pre');
    values.textContent = JSON.stringify({ before: event.before ?? null, after: event.after ?? null }, null, 2);
    details.append(el('summary', 'View values'), values); detailsCell.append(details); row.append(detailsCell);
    body.append(row);
  }
  if (!audit.events.length) {
    const row = document.createElement('tr');
    const cell = el('td', 'No admin changes recorded yet.'); cell.colSpan = 5;
    row.append(cell); body.append(row);
  }
}

async function refreshMasterMenu() {
  const q = $('master-search').value.trim();
  const data = await api(`/master-menu${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  nextMasterDishNumber = data.nextDishNumber || '1';
  const body = $('master-menu-body');
  body.replaceChildren();
  for (const item of data.items) {
    const row = document.createElement('tr');
    const idCell = el('td', item.ean);
    idCell.style.fontFamily = 'monospace';
    const dishCell = document.createElement('td');
    const subParts = [item.defaultCategoryName];
    if (item.servingLabel) subParts.push(item.servingLabel);
    if (item.nutrition && item.nutrition.caloriesKcal != null) subParts.push(`${item.nutrition.caloriesKcal} kcal`);
    dishCell.append(el('strong', item.name), el('div', subParts.join(' · '), 'muted'));
    const dietCell = el('td', item.dietary);
    const suggested = `₹${(item.suggestedPricePaise / 100).toFixed(0)}`;
    const avg = item.avgAdoptedPricePaise ? ` (Avg ₹${(item.avgAdoptedPricePaise / 100).toFixed(0)})` : '';
    const priceCell = el('td', `${suggested}${avg}`);
    const usageCell = el('td', `${item.importCount || 0} imports · ${item.orderCount || 0} orders`);
    const statusCell = el('td', item.active ? 'Active' : 'Hidden');
    const manageCell = document.createElement('td');
    const editBtn = el('button', 'Edit', 'button secondary small');
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => openMasterForm(item));
    manageCell.append(editBtn);
    row.append(idCell, dishCell, dietCell, priceCell, usageCell, statusCell, manageCell);
    body.append(row);
  }
  if (!data.items.length) {
    const row = document.createElement('tr');
    const cell = el('td', 'No master dishes match your search.');
    cell.colSpan = 7;
    row.append(cell);
    body.append(row);
  }
}

function openMasterForm(item = null) {
  editingMasterId = item ? item._id : null;
  $('master-ean').value = item ? item.ean : nextMasterDishNumber;
  $('master-ean').disabled = Boolean(item);
  $('master-name').value = item ? item.name : '';
  $('master-category').value = item ? item.defaultCategoryName : '';
  $('master-dietary').value = item ? item.dietary : 'VEG';
  $('master-price').value = item ? String((item.suggestedPricePaise / 100).toFixed(2)) : '';
  $('master-serving').value = item ? (item.servingLabel || '') : '';
  $('master-kcal').value = item?.nutrition?.caloriesKcal != null ? String(item.nutrition.caloriesKcal) : '';
  $('master-protein').value = item?.nutrition?.proteinG != null ? String(item.nutrition.proteinG) : '';
  $('master-carbs').value = item?.nutrition?.carbsG != null ? String(item.nutrition.carbsG) : '';
  $('master-fat').value = item?.nutrition?.fatG != null ? String(item.nutrition.fatG) : '';
  $('master-fiber').value = item?.nutrition?.fiberG != null ? String(item.nutrition.fiberG) : '';
  $('master-prep').value = item && item.preparationMinutes ? String(item.preparationMinutes) : '';
  $('master-hi').value = item?.translations?.hi?.name || '';
  $('master-mr').value = item?.translations?.mr?.name || '';
  $('master-desc').value = item ? (item.description || '') : '';
  $('master-tags').value = item && Array.isArray(item.cuisineTags) ? item.cuisineTags.join(', ') : '';
  $('master-jain').checked = Boolean(item?.jainAvailable);
  $('master-packaged').checked = Boolean(item?.isPackagedGood);
  $('master-active').checked = item ? Boolean(item.active) : true;
  $('master-form').classList.remove('hidden');
  $('master-name').focus();
}

async function refreshAll() {
  try {
    const status = await api('/status');
    if (status.version !== 2) throw new Error('Admin page and server versions do not match.');
    await Promise.all([refreshOverview(), refreshPricing(), refreshRestaurants(), refreshMasterMenu(), refreshAudit()]);
  } catch (error) {
    const text = error.message.includes('/status:') || error.message.includes('versions do not match')
      ? 'The admin server is outdated or still running old code. Stop it with Ctrl+C, run npm run admin:local -w server again, then refresh this page.'
      : `Could not load admin data. ${error.message}`;
    message(text, true);
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const response = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: $('password').value, code: $('totp').value }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Sign in failed.');
    $('notice').classList.add('hidden');
    $('password').value = ''; $('totp').value = ''; showDashboard();
  } catch (error) { message(error.message, true); }
});

$('logout').addEventListener('click', async () => { try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } finally { showLogin(); } });
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { page = 0; void refreshRestaurants().catch((error) => message(error.message, true)); }, 300);
});
for (const id of ['access-filter', 'subscription-filter']) $(id).addEventListener('change', () => { page = 0; void refreshRestaurants().catch((error) => message(error.message, true)); });
$('previous').addEventListener('click', () => { page = Math.max(0, page - 1); void refreshRestaurants().catch((error) => message(error.message, true)); });
$('next').addEventListener('click', () => { if ((page + 1) * pageSize < total) page++; void refreshRestaurants().catch((error) => message(error.message, true)); });
$('access-cancel').addEventListener('click', () => $('access-dialog').close());
$('access-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selectedRestaurant) return;
  const confirm = $('access-confirm'); confirm.disabled = true;
  try {
    const active = !selectedRestaurant.active;
    await api(`/restaurants/${encodeURIComponent(selectedRestaurant.id)}/status`, { method: 'PATCH', body: JSON.stringify({ active, reason: $('access-reason').value.trim() }) });
    $('access-dialog').close();
    message(`${selectedRestaurant.name} is ${active ? 'active' : 'paused'}.`);
    selectedRestaurant = null;
    await Promise.all([refreshOverview(), refreshRestaurants(), refreshAudit()]);
  } catch (error) { message(error.message, true); }
  finally { confirm.disabled = false; }
});

$('pricing-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = $('pricing-form').querySelector('[type="submit"]'); submit.disabled = true;
  try {
    const standard = Number($('standard-price').value);
    const founding = Number($('founding-price').value);
    if (!Number.isFinite(standard) || !Number.isFinite(founding)) throw new Error('Enter valid prices in rupees.');
    if ($('pricing-reason').value.trim().length < 4) throw new Error('Explain why you are changing the prices.');
    await api('/pricing', { method: 'PUT', body: JSON.stringify({
      pricePaise: Math.round(standard * 100), foundingPricePaise: Math.round(founding * 100),
      foundingLimit: Number($('founding-limit').value), trialDays: Number($('trial-days').value),
      reason: $('pricing-reason').value.trim()
    }) });
    $('pricing-reason').value = '';
    message('Mesa price settings saved. Existing restaurants keep their saved price.');
    await Promise.all([refreshPricing(), refreshAudit()]);
  } catch (error) { message(error.message, true); }
  finally { submit.disabled = false; }
});

$('master-search').addEventListener('input', () => {
  clearTimeout(masterSearchTimer);
  masterSearchTimer = setTimeout(() => { void refreshMasterMenu().catch((error) => message(error.message, true)); }, 300);
});
$('master-new-btn').addEventListener('click', () => openMasterForm(null));
$('master-cancel').addEventListener('click', () => { editingMasterId = null; $('master-form').classList.add('hidden'); });

let ingestCandidates = [];
let ingestFileName = '';
let ingestFilter = 'ALL';

$('master-upload-btn').addEventListener('click', () => {
  $('master-form').classList.add('hidden');
  $('master-ingest-panel').classList.toggle('hidden');
});

$('ingest-close-btn').addEventListener('click', () => {
  $('master-ingest-panel').classList.add('hidden');
});

document.querySelectorAll('[data-ingest-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    ingestFilter = btn.getAttribute('data-ingest-filter') || 'ALL';
    document.querySelectorAll('[data-ingest-filter]').forEach((b) => {
      b.classList.toggle('secondary', b.getAttribute('data-ingest-filter') !== ingestFilter);
    });
    renderIngestPreview();
  });
});

function renderIngestPreview() {
  const body = $('ingest-preview-body');
  body.textContent = '';
  const visible = ingestFilter === 'ALL'
    ? ingestCandidates
    : ingestCandidates.filter((c) => c.matchStatus === ingestFilter);
  for (const cand of visible) {
    const tr = document.createElement('tr');

    const statusTd = document.createElement('td');
    const badgeClass = cand.matchStatus === 'MATCHED_EXISTING' ? 'ok' : cand.matchStatus === 'REVIEW_SIMILAR' ? 'warn' : 'muted';
    const statusLabel = cand.matchStatus === 'MATCHED_EXISTING'
      ? `Matched #${cand.matchedEan} (${Math.round(cand.similarityScore * 100)}%)`
      : cand.matchStatus === 'REVIEW_SIMILAR'
        ? `Similar to #${cand.matchedEan} (${cand.matchedName})`
        : 'New Dish';
    statusTd.append(el('span', statusLabel, `badge ${badgeClass}`));
    if (cand.rawVariants.length > 0) {
      statusTd.append(el('div', `Seen: ${cand.rawVariants.join(', ')} (${cand.occurrences}x)`, 'muted small'));
    }

    const nameTd = document.createElement('td');
    const nameInput = document.createElement('input');
    nameInput.value = cand.canonicalName;
    nameInput.style.minWidth = '150px';
    nameInput.addEventListener('input', () => { cand.canonicalName = nameInput.value; });
    nameTd.append(nameInput);

    const catTd = document.createElement('td');
    const catInput = document.createElement('input');
    catInput.value = cand.category;
    catInput.style.minWidth = '120px';
    catInput.addEventListener('input', () => { cand.category = catInput.value; });
    catTd.append(catInput);

    const dietTd = document.createElement('td');
    const dietSel = document.createElement('select');
    for (const [val, label] of [['VEG', 'Veg'], ['NON_VEG', 'Non-Veg'], ['EGG', 'Egg']]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (cand.dietary === val) opt.selected = true;
      dietSel.append(opt);
    }
    dietSel.addEventListener('change', () => { cand.dietary = dietSel.value; });
    dietTd.append(dietSel);

    const priceTd = document.createElement('td');
    const priceInput = document.createElement('input');
    priceInput.type = 'number';
    priceInput.min = '0';
    priceInput.step = '0.01';
    priceInput.style.width = '80px';
    priceInput.value = (cand.suggestedPricePaise / 100).toFixed(2);
    priceInput.addEventListener('input', () => {
      const v = Number(priceInput.value);
      cand.suggestedPricePaise = Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : 0;
    });
    priceTd.append(priceInput);

    const dinTd = document.createElement('td');
    dinTd.append(el('span', `#${cand.suggestedDin}`, 'mono'));

    const actionTd = document.createElement('td');
    const actionSel = document.createElement('select');
    const options = cand.matchedMasterId
      ? [['merge', `Merge alias → #${cand.matchedEan}`], ['create', 'Create New DIN'], ['skip', 'Skip']]
      : [['create', `Create DIN #${cand.suggestedDin}`], ['skip', 'Skip']];
    for (const [val, label] of options) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (cand.recommendedAction === val) opt.selected = true;
      actionSel.append(opt);
    }
    actionSel.addEventListener('change', () => { cand.recommendedAction = actionSel.value; });
    actionTd.append(actionSel);

    tr.append(statusTd, nameTd, catTd, dietTd, priceTd, dinTd, actionTd);
    body.append(tr);
  }
}

$('ingest-upload-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const fileInput = $('ingest-file-input');
  const file = fileInput.files && fileInput.files[0];
  if (!file) return message('Choose a .pdf, .xlsx, .xls, or .csv file first.', true);
  const btn = $('ingest-analyze-btn');
  btn.disabled = true;
  try {
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch('/api/admin/master-menu/ingest-preview', { method: 'POST', body: formData, credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to analyze menu file.');
    ingestCandidates = data.candidates || [];
    ingestFileName = data.fileName || file.name;
    ingestFilter = 'ALL';
    $('ingest-count-all').textContent = String(ingestCandidates.length);
    $('ingest-count-matched').textContent = String(data.summary.matched || 0);
    $('ingest-count-review').textContent = String(data.summary.review || 0);
    $('ingest-count-new').textContent = String(data.summary.newDishes || 0);
    document.querySelectorAll('[data-ingest-filter]').forEach((b) => {
      b.classList.toggle('secondary', b.getAttribute('data-ingest-filter') !== 'ALL');
    });
    $('ingest-summary').textContent = `Parsed ${data.totalRows} rows from "${ingestFileName}": ${data.summary.matched} matched existing DINs, ${data.summary.review} similar for review, ${data.summary.newDishes} new dishes.`;
    renderIngestPreview();
    $('ingest-results').classList.remove('hidden');
  } catch (error) {
    message(error.message, true);
  } finally {
    btn.disabled = false;
  }
});

$('ingest-commit-btn').addEventListener('click', async () => {
  if (ingestCandidates.length === 0) return;
  const btn = $('ingest-commit-btn');
  btn.disabled = true;
  try {
    const payload = {
      fileName: ingestFileName,
      items: ingestCandidates.map((c) => ({
        action: c.recommendedAction,
        matchedMasterId: c.matchedMasterId,
        ean: c.suggestedDin,
        name: c.canonicalName.trim(),
        defaultCategoryName: c.category.trim() || 'General Menu',
        dietary: c.dietary,
        suggestedPricePaise: c.suggestedPricePaise,
        description: c.description || '',
        rawVariants: c.rawVariants || []
      }))
    };
    const res = await api('/master-menu/ingest-commit', { method: 'POST', body: JSON.stringify(payload) });
    message(`Master Menu updated: ${res.createdCount} created, ${res.mergedCount} merged as aliases, ${res.skippedCount} skipped.`);
    ingestCandidates = [];
    $('ingest-results').classList.add('hidden');
    $('master-ingest-panel').classList.add('hidden');
    $('ingest-file-input').value = '';
    await Promise.all([refreshMasterMenu(), refreshAudit()]);
  } catch (error) {
    message(error.message, true);
  } finally {
    btn.disabled = false;
  }
});
$('master-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const submit = $('master-save');
  submit.disabled = true;
  try {
    const priceRupees = Number($('master-price').value);
    if (!Number.isFinite(priceRupees) || priceRupees < 0) throw new Error('Enter a valid suggested price in rupees.');
    const prepRaw = $('master-prep').value.trim();
    const numOrNull = (id) => {
      const raw = $(id).value.trim();
      return raw === '' ? null : Number(raw);
    };
    const tags = $('master-tags').value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    const payload = {
      name: $('master-name').value.trim(),
      defaultCategoryName: $('master-category').value.trim(),
      dietary: $('master-dietary').value,
      servingLabel: $('master-serving').value.trim(),
      nutrition: {
        caloriesKcal: numOrNull('master-kcal'),
        proteinG: numOrNull('master-protein'),
        carbsG: numOrNull('master-carbs'),
        fatG: numOrNull('master-fat'),
        fiberG: numOrNull('master-fiber')
      },
      suggestedPricePaise: Math.round(priceRupees * 100),
      preparationMinutes: prepRaw ? Number(prepRaw) : null,
      hiName: $('master-hi').value.trim(),
      mrName: $('master-mr').value.trim(),
      description: $('master-desc').value.trim(),
      cuisineTags: tags,
      jainAvailable: $('master-jain').checked,
      isPackagedGood: $('master-packaged').checked,
      active: $('master-active').checked
    };
    if (editingMasterId) {
      await api(`/master-menu/${encodeURIComponent(editingMasterId)}`, { method: 'PATCH', body: JSON.stringify(payload) });
      message(`Updated master dish "${payload.name}".`);
    } else {
      await api('/master-menu', { method: 'POST', body: JSON.stringify({ ...payload, ean: $('master-ean').value.trim().toUpperCase() }) });
      message(`Added master dish "${payload.name}".`);
    }
    editingMasterId = null;
    $('master-form').classList.add('hidden');
    await Promise.all([refreshMasterMenu(), refreshAudit()]);
  } catch (error) { message(error.message, true); }
  finally { submit.disabled = false; }
});

const ADMIN_TABS = ['overview', 'restaurants', 'master-menu', 'pricing', 'audit'];

function switchTab(tabName, updateHash = true) {
  const target = ADMIN_TABS.includes(tabName) ? tabName : 'overview';
  for (const name of ADMIN_TABS) {
    const panel = $(`tab-${name}`);
    if (panel) panel.classList.toggle('hidden', name !== target);
  }
  document.querySelectorAll('.admin-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === target);
  });
  if (updateHash && window.location.hash !== `#${target}`) {
    window.location.hash = target;
  }
}

document.querySelectorAll('.admin-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab || 'overview'));
});
document.querySelectorAll('[data-jump]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.jump || 'overview'));
});
window.addEventListener('hashchange', () => {
  const hashTab = window.location.hash.replace(/^#/, '');
  if (ADMIN_TABS.includes(hashTab)) switchTab(hashTab, false);
});
$('detail-close').addEventListener('click', () => $('restaurant-detail-dialog').close());

switchTab(window.location.hash.replace(/^#/, '') || 'overview', false);

fetch('/api/me', { credentials: 'same-origin' }).then((response) => response.json()).then((data) => data.authenticated ? showDashboard() : showLogin()).catch(showLogin);
