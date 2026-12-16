/* Admin console — vanilla ES modules. */
import {
  escapeHtml as esc, formatMoney, formatDate, statusMeta, initials, icon, debounce,
} from './ui.js';

const config = window.__APP_CONFIG__;
if (!config) throw new Error('App config missing.');

const CURRENCY = config.currency || 'USD';
const LOCALE = config.locale || 'en-US';
const money = (cents) => formatMoney(cents, CURRENCY, LOCALE);
const root = document.getElementById('admin-root');

const THEME_VARS = {
  accent: '--accent', accentDeep: '--accent-deep', tint: '--tint', ink: '--ink',
  muted: '--muted', surface: '--surface', bg: '--bg', line: '--line',
  display: '--display', radius: '--radius', sans: '--sans',
  onAccent: '--on-accent', onInk: '--on-ink',
};
for (const [key, cssVar] of Object.entries(THEME_VARS)) {
  if (config.theme?.[key]) document.documentElement.style.setProperty(cssVar, config.theme[key]);
}

const state = { user: null, view: 'dashboard', items: [], categories: [], orders: [], stats: null, seq: 0 };

const VIEWS = {
  dashboard: { title: 'Dashboard', sub: 'Business at a glance', icon: 'dashboard' },
  items: { title: config.labels.items, sub: `Manage your ${config.labels.items.toLowerCase()} and stock`, icon: 'box' },
  orders: { title: config.labels.orders, sub: `Review and move ${config.labels.orders.toLowerCase()} through the pipeline`, icon: 'orders' },
  customers: { title: config.labels.customers, sub: 'Registered accounts and guest activity', icon: 'users' },
  settings: { title: 'Settings', sub: 'Brand, storefront notice and security', icon: 'settings' },
};

/* -------------------------------- helpers -------------------------------- */

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(message, type = 'ok') {
  const host = document.getElementById('toast-root');
  if (!host) return;
  const node = document.createElement('div');
  node.className = `toast toast--${type}`;
  node.innerHTML = `${icon(type === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  host.appendChild(node);
  setTimeout(() => { node.style.opacity = '0'; }, 3200);
  setTimeout(() => node.remove(), 3600);
}

function failBox(form, message) {
  const box = form.querySelector('[data-form-error]');
  if (box) { box.hidden = false; box.textContent = message; box.className = 'form-error notice'; box.focus?.(); }
  else toast(message, 'error');
}

/* --------------------------------- auth ---------------------------------- */

function renderLogin(message = '') {
  const initial = (config.name.match(/[A-Za-z]/) || ['A'])[0].toUpperCase();
  root.innerHTML = `
    <div class="admin-login">
      <form class="login-card" data-form="admin-login">
        <a class="brand" href="/">
          <img class="brand-mark" src="/images/monogram.svg" alt="" width="38" height="38">
          <span><span class="brand-name">${esc(config.name)}</span><span class="brand-tag">Operator console</span></span>
        </a>
        <h1>Sign in</h1>
        <p>Use the operator account created when this project's database was seeded.</p>
        ${message ? `<div class="form-error notice" role="alert">${esc(message)}</div>` : ''}
        <div class="form-error" data-form-error role="alert" hidden></div>
        <div class="field"><label for="admin-email">Email</label><input class="input" id="admin-email" name="email" type="email" autocomplete="username" required autofocus></div>
        <div class="field"><label for="admin-password">Password</label><input class="input" id="admin-password" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn btn--dark btn--block" type="submit">Sign in ${icon('arrow')}</button>
        <p class="help">First run? The generated password is written to <code>data/ADMIN-CREDENTIALS.txt</code> inside the project folder.</p>
        <p class="help" style="text-align:center"><a class="text-link small" href="/">← Back to ${esc(config.name)}</a></p>
      </form>
    </div>`;
}

async function submitLogin(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    const res = await api('/api/auth/login', { method: 'POST', body: { email: data.email, password: data.password } });
    if (!['owner', 'admin', 'staff', 'viewer'].includes(res.user.role)) {
      renderLogin('That account does not have operator access.');
      return;
    }
    state.user = res.user;
    state.view = currentViewFromHash();
    await renderShell();
    await renderView();
    toast(`Welcome back, ${res.user.name.split(' ')[0]}.`);
  } catch (err) {
    failBox(form, err.message);
  }
}

/* --------------------------------- shell --------------------------------- */

function navCounts() {
  const pending = state.stats?.pending || 0;
  const low = state.stats?.lowStock || 0;
  return { orders: pending, items: low };
}

function renderShell() {
  const counts = navCounts();
  const current = state.view;
  root.innerHTML = `
    <div class="admin-shell">
      <aside class="admin-sidebar" id="admin-sidebar">
        <div class="admin-brand">
          <img class="brand-mark" src="/images/monogram.svg" alt="" width="34" height="34">
          <span><strong>${esc(config.name)}</strong><span>Operator console</span></span>
        </div>
        <nav class="admin-nav" aria-label="Admin">
          ${Object.entries(VIEWS).map(([id, v]) => `
            <a href="#/${id}" class="${current === id ? 'is-active' : ''}">${icon(v.icon)} ${esc(v.title)}
              ${id === 'orders' && counts.orders ? `<span class="nav-count">${counts.orders}</span>` : ''}
              ${id === 'items' && counts.items ? `<span class="nav-count">${counts.items}</span>` : ''}
            </a>`).join('')}
        </nav>
        <div class="admin-user">
          <div class="who">
            <span class="avatar">${esc(initials(state.user?.name || 'A'))}</span>
            <div>${esc(state.user?.name || 'Operator')}<span>${esc(state.user?.email || '')}</span></div>
          </div>
          <a class="admin-user-link" href="/">${icon('arrow')} View storefront</a>
          <button data-action="logout">${icon('logout')} Sign out</button>
        </div>
      </aside>
      <div class="admin-main">
        <header class="admin-topbar">
          <div class="row">
            <button class="icon-btn admin-mobile-bar" data-action="admin-menu" aria-label="Open menu">${icon('menu')}</button>
            <div>
              <h1 id="admin-title">${esc(VIEWS[current].title)}</h1>
              <div class="sub">${esc(VIEWS[current].sub)}</div>
            </div>
          </div>
          <div class="row">
            ${config.demo ? '<span class="pill pill--warn">Demo data</span>' : ''}
            <a class="btn btn--ghost btn--sm" href="/" target="_blank" rel="noopener">View site ${icon('arrow')}</a>
          </div>
        </header>
        <main class="admin-content" id="admin-content">
          <div class="skeleton" style="height:120px"></div>
          <div class="skeleton" style="height:320px"></div>
        </main>
      </div>
    </div>`;
}

function setTitle() {
  const title = document.getElementById('admin-title');
  const sub = title?.parentElement?.querySelector('.sub');
  if (title) title.textContent = VIEWS[state.view].title;
  if (sub) sub.textContent = VIEWS[state.view].sub;
  document.title = `${VIEWS[state.view].title} · ${config.name} admin`;
  document.querySelectorAll('.admin-nav a').forEach((a) => {
    a.classList.toggle('is-active', a.getAttribute('href') === `#/${state.view}`);
  });
}

/* ------------------------------- dashboard ------------------------------- */

async function loadStats() {
  state.stats = await api('/api/admin/stats');
  return state.stats;
}

function dashboardView(stats) {
  const max = Math.max(1, ...stats.series.map((d) => d.revenueCents));
  const lowNote = stats.lowStock ? `<strong>${stats.lowStock} need attention</strong>` : 'All levels healthy';
  return `
    <div class="kpi-grid">
      <div class="kpi"><span class="kpi-label">Revenue</span><span class="kpi-value">${money(stats.revenueCents)}</span><span class="kpi-note">Excludes cancelled & refunded</span></div>
      <div class="kpi"><span class="kpi-label">${esc(config.labels.orders)}</span><span class="kpi-value">${stats.orderCount}</span><span class="kpi-note">${stats.pending} open</span></div>
      <div class="kpi"><span class="kpi-label">${esc(config.labels.items)}</span><span class="kpi-value">${stats.items}</span><span class="kpi-note">${lowNote}</span></div>
      <div class="kpi"><span class="kpi-label">Customers</span><span class="kpi-value">${stats.customers}</span><span class="kpi-note">${stats.subscribers} newsletter subscribers</span></div>
    </div>
    <div class="admin-grid">
      <div class="panel">
        <div class="panel-head"><h2>Last 14 days</h2><span class="muted small">Revenue and volume</span></div>
        <div class="panel-body">
          <div class="chart">
            <div class="chart-bars">
              ${stats.series.map((d) => `<div class="chart-bar ${d.revenueCents ? 'chart-bar--active' : ''}" style="height:${Math.max(3, Math.round(d.revenueCents / max * 100))}%" title="${d.day}: ${money(d.revenueCents)} · ${d.orders} orders"></div>`).join('')}
            </div>
            <div class="chart-labels"><span>${esc(stats.series[0]?.day.slice(5) || '')}</span><span>${esc(stats.series[stats.series.length - 1]?.day.slice(5) || '')}</span></div>
          </div>
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Top ${esc(config.labels.items.toLowerCase())}</h2><a class="text-link small" href="#/items">Manage</a></div>
        <div class="panel-body">
          ${stats.top.length ? `<div class="rank-list">
            ${stats.top.map((t) => {
              const maxRev = Math.max(1, stats.top[0].revenue);
              return `<div class="rank"><span>${esc(t.name)}</span><strong>${money(t.revenue)}</strong><div class="bar"><i style="width:${Math.round(t.revenue / maxRev * 100)}%"></i></div><span>${t.qty} sold</span></div>`;
            }).join('')}
          </div>` : '<div class="panel-empty">No sales recorded yet. Share the storefront to get the first order.</div>'}
        </div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Recent ${esc(config.labels.orders.toLowerCase())}</h2><a class="text-link small" href="#/orders">View all</a></div>
      <div class="table-wrap">
        ${stats.recent.length ? `<table class="data">
          <thead><tr><th>Reference</th><th>Customer</th><th>Date</th><th>Status</th><th class="num">Total</th></tr></thead>
          <tbody>${stats.recent.map((o) => `
            <tr>
              <td><a class="text-link" href="#/orders" data-action="view-order" data-ref="${esc(o.reference)}">${esc(o.reference)}</a></td>
              <td>${esc(o.customerName)}<br><span class="muted small">${esc(o.email)}</span></td>
              <td class="muted">${formatDate(o.createdAt, LOCALE)}</td>
              <td><span class="pill pill--${statusMeta(config.statuses, o.status).tone}">${esc(statusMeta(config.statuses, o.status).label)}</span></td>
              <td class="num">${money(o.totalCents)}</td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="panel-empty">No orders yet.</div>'}
      </div>
    </div>`;
}

/* --------------------------------- items --------------------------------- */

function itemsView() {
  const items = state.items;
  return `
    <div class="admin-toolbar">
      <label class="sr-only" for="item-search">Search items</label>
      <input class="input" id="item-search" type="search" placeholder="Search name or SKU…" value="${esc(state.itemQuery || '')}" data-action="item-search">
      <div class="spacer"></div>
      <button class="btn btn--dark btn--sm" data-action="new-item">${icon('plus')} New ${esc(config.labels.item.toLowerCase())}</button>
    </div>
    <div class="panel">
      <div class="table-wrap">
        ${items.length ? `<table class="data">
          <thead><tr><th>${esc(config.labels.item)}</th><th>Collection</th><th class="num">Price</th><th class="num">Stock</th><th>Status</th><th class="actions">Actions</th></tr></thead>
          <tbody>${items.map((item) => `
            <tr>
              <td><div class="cell-main"><img class="thumb" src="/${esc(item.image)}" alt=""><div><strong>${esc(item.name)}</strong><span>${esc(item.sku || item.slug)}</span></div></div></td>
              <td>${esc(item.categoryName)}</td>
              <td class="num">${money(item.priceCents)}</td>
              <td class="num"><strong>${item.stock}</strong>${item.stock <= 5 ? ' <span class="pill pill--warn">Low</span>' : ''}</td>
              <td><span class="pill ${item.active ? 'pill--ok' : 'pill--neutral'}">${item.active ? 'Active' : 'Hidden'}</span></td>
              <td class="actions">
                <button class="icon-action" data-action="edit-item" data-id="${item.id}" aria-label="Edit ${esc(item.name)}">${icon('edit')}</button>
                ${item.active ? `<button class="icon-action" data-action="hide-item" data-id="${item.id}" data-name="${esc(item.name)}" aria-label="Hide ${esc(item.name)}">${icon('trash')}</button>` : `<button class="icon-action" data-action="restore-item" data-id="${item.id}" aria-label="Restore ${esc(item.name)}">${icon('refresh')}</button>`}
              </td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="panel-empty">No items match. Create one or clear the search.</div>'}
      </div>
    </div>`;
}

function itemForm(item = null) {
  const fields = config.fields || [];
  return `
    <div class="modal-backdrop" data-modal>
      <form class="modal modal--wide" data-form="item-form" data-id="${item?.id || ''}">
        <div class="modal-head"><h2>${item ? `Edit ${esc(config.labels.item.toLowerCase())}` : `New ${esc(config.labels.item.toLowerCase())}`}</h2><button class="icon-btn" type="button" data-action="close-modal" aria-label="Close">${icon('close')}</button></div>
        <div class="modal-body">
          <div class="form-error" data-form-error role="alert" hidden></div>
          <div class="form-grid">
            <div class="field field--full"><label for="it-name">Name</label><input class="input" id="it-name" name="name" required value="${esc(item?.name || '')}"></div>
            <div class="field"><label for="it-category">Collection</label><select class="select" id="it-category" name="category" required>
              ${state.categories.map((c) => `<option value="${esc(c.slug)}" ${item?.category === c.slug ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select></div>
            <div class="field"><label for="it-sku">SKU <span class="muted small">(optional)</span></label><input class="input" id="it-sku" name="sku" value="${esc(item?.sku || '')}"></div>
            <div class="field"><label for="it-price">Price (${CURRENCY})</label><input class="input" id="it-price" name="price" type="number" min="0" step="0.01" required value="${item ? (item.priceCents / 100).toFixed(2) : ''}"></div>
            <div class="field"><label for="it-stock">Stock / capacity</label><input class="input" id="it-stock" name="stock" type="number" min="0" step="1" required value="${item?.stock ?? 0}"></div>
            <div class="field field--full"><label for="it-desc">Short description</label><textarea class="textarea" id="it-desc" name="description" maxlength="2000">${esc(item?.description || '')}</textarea></div>
            <div class="field field--full"><label for="it-details">Details</label><textarea class="textarea" id="it-details" name="details" maxlength="4000">${esc(item?.details || '')}</textarea></div>
            ${fields.map((f) => `
              <div class="field"><label for="it-attr-${esc(f.key)}">${esc(f.label)}</label>
                ${f.type === 'select'
                  ? `<select class="select" id="it-attr-${esc(f.key)}" name="attr_${esc(f.key)}">${(f.options || []).map((o) => `<option value="${esc(o)}" ${item?.attributes?.[f.key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
                  : `<input class="input" id="it-attr-${esc(f.key)}" name="attr_${esc(f.key)}" type="${f.type === 'number' ? 'number' : 'text'}" value="${esc(item?.attributes?.[f.key] ?? '')}">`}
              </div>`).join('')}
            <div class="field"><label class="checkbox"><input type="checkbox" name="featured" ${item?.featured ? 'checked' : ''}> Feature on the homepage</label></div>
            <div class="field"><label class="checkbox"><input type="checkbox" name="active" ${item ? (item.active ? 'checked' : '') : 'checked'}> Visible on the storefront</label></div>
            <p class="help field--full">Artwork is generated automatically for new items. No stock photography is downloaded.</p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="btn btn--ghost btn--sm" type="button" data-action="close-modal">Cancel</button>
          <button class="btn btn--dark btn--sm" type="submit">Save ${esc(config.labels.item.toLowerCase())}</button>
        </div>
      </form>
    </div>`;
}

async function submitItem(form) {
  const data = new FormData(form);
  const attributes = {};
  for (const f of config.fields || []) {
    const value = String(data.get(`attr_${f.key}`) || '').trim();
    if (value) attributes[f.key] = value;
  }
  const payload = {
    name: data.get('name'), category: data.get('category'), sku: data.get('sku'),
    price: data.get('price'), stock: data.get('stock'),
    description: data.get('description'), details: data.get('details'),
    featured: Boolean(data.get('featured')), active: Boolean(data.get('active')),
    attributes,
  };
  const id = form.dataset.id;
  try {
    const btn = form.querySelector('[type="submit"]');
    btn.disabled = true;
    await api(id ? `/api/admin/items/${id}` : '/api/admin/items', { method: id ? 'PATCH' : 'POST', body: payload });
    closeModal();
    toast(id ? 'Item updated.' : 'Item created.');
    await loadItems();
    await renderView();
  } catch (err) {
    btn.disabled = false;
    failBox(form, err.message);
  }
}

/* --------------------------------- orders -------------------------------- */

function ordersView() {
  const orders = state.orders;
  return `
    <div class="admin-toolbar">
      <label class="sr-only" for="order-search">Search orders</label>
      <input class="input" id="order-search" type="search" placeholder="Reference, name or email…" value="${esc(state.orderQuery || '')}" data-action="order-search">
      <select class="select" data-action="order-filter" aria-label="Filter by status">
        <option value="">All statuses</option>
        ${config.statuses.map((s) => `<option value="${esc(s.id)}" ${state.orderStatus === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
      </select>
      <div class="spacer"></div>
      <span class="muted small">${orders.length} shown</span>
    </div>
    <div class="panel">
      <div class="table-wrap">
        ${orders.length ? `<table class="data">
          <thead><tr><th>Reference</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Status</th><th class="actions"></th></tr></thead>
          <tbody>${orders.map((o) => `
            <tr>
              <td><strong>${esc(o.reference)}</strong><br><span class="muted small">${formatDate(o.createdAt, LOCALE)}</span></td>
              <td>${esc(o.customerName)}<br><span class="muted small">${esc(o.email)}</span></td>
              <td class="muted">${o.items.reduce((n, i) => n + i.qty, 0)} · ${esc(o.items[0]?.name || '')}${o.items.length > 1 ? ` +${o.items.length - 1}` : ''}</td>
              <td class="num">${money(o.totalCents)}</td>
              <td>
                <select class="status-select" data-action="order-status" data-ref="${esc(o.reference)}" aria-label="Update status for ${esc(o.reference)}">
                  ${config.statuses.map((s) => `<option value="${esc(s.id)}" ${o.status === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
                </select>
              </td>
              <td class="actions"><button class="icon-action" data-action="view-order" data-ref="${esc(o.reference)}" aria-label="View ${esc(o.reference)}">${icon('orders')}</button></td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="panel-empty">No orders match this filter.</div>'}
      </div>
    </div>`;
}

function orderModal(order) {
  return `
    <div class="modal-backdrop" data-modal>
      <div class="modal modal--wide" role="dialog" aria-modal="true" aria-label="Order ${esc(order.reference)}">
        <div class="modal-head">
          <div><h2>${esc(order.reference)}</h2><span class="muted small">${formatDate(order.createdAt, LOCALE)} · ${esc(order.customerName)}</span></div>
          <button class="icon-btn" data-action="close-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <div class="modal-body">
          <div class="kvs">
            <div class="kv"><dt>Status</dt><dd><span class="pill pill--${statusMeta(config.statuses, order.status).tone}">${esc(statusMeta(config.statuses, order.status).label)}</span></dd></div>
            <div class="kv"><dt>Total</dt><dd>${money(order.totalCents)}</dd></div>
            <div class="kv"><dt>Email</dt><dd style="font-weight:500;word-break:break-all">${esc(order.email)}</dd></div>
            <div class="kv"><dt>Phone</dt><dd style="font-weight:500">${esc(order.phone || '—')}</dd></div>
          </div>
          <div class="stack">
            <span class="eyebrow">${isCartKind() ? 'Delivery address' : 'Notes'}</span>
            <p class="small">${esc((isCartKind() ? order.address : order.notes) || '—')}</p>
            ${order.notes && isCartKind() ? `<span class="eyebrow">Notes</span><p class="small">${esc(order.notes)}</p>` : ''}
          </div>
          <hr class="hr">
          <div class="stack">
            ${order.items.map((i) => `<div class="summary-row"><span>${esc(i.name)} <span class="muted">× ${i.qty}</span></span><span>${money(i.unitPriceCents * i.qty)}</span></div>`).join('')}
            <div class="summary-row"><span>Subtotal</span><span>${money(order.subtotalCents)}</span></div>
            ${order.shippingCents ? `<div class="summary-row"><span>Shipping</span><span>${money(order.shippingCents)}</span></div>` : ''}
            <div class="summary-row summary-row--total"><span>Total</span><span>${money(order.totalCents)}</span></div>
          </div>
          <hr class="hr">
          <div class="field">
            <label for="modal-status">Update status</label>
            <select class="select" id="modal-status" data-action="order-status" data-ref="${esc(order.reference)}">
              ${config.statuses.map((s) => `<option value="${esc(s.id)}" ${order.status === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
            </select>
            <span class="help">Marking an order cancelled or declined returns its units to stock.</span>
          </div>
        </div>
        <div class="modal-foot"><button class="btn btn--ghost btn--sm" data-action="close-modal">Close</button></div>
      </div>
    </div>`;
}

function isCartKind() {
  return config.orderKind === 'cart';
}

async function updateStatus(reference, status) {
  try {
    await api(`/api/admin/orders/${encodeURIComponent(reference)}`, { method: 'PATCH', body: { status } });
    toast('Status updated.');
    await loadOrders();
    await loadStats();
    await renderView();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ------------------------------- customers -------------------------------- */

function customersView() {
  const customers = state.customers?.customers || [];
  const registered = new Set((state.customers?.registered || []).map((u) => u.email));
  return `
    <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr)">
      <div class="kpi"><span class="kpi-label">Guest + registered</span><span class="kpi-value">${customers.length}</span><span class="kpi-note">Unique emails with orders</span></div>
      <div class="kpi"><span class="kpi-label">Accounts</span><span class="kpi-value">${state.customers?.registered.length || 0}</span><span class="kpi-note">Self-service sign-ups</span></div>
      <div class="kpi"><span class="kpi-label">Subscribers</span><span class="kpi-value">${state.stats?.subscribers || 0}</span><span class="kpi-note">Newsletter opt-ins</span></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Customers</h2><span class="muted small">Order history grouped by email</span></div>
      <div class="table-wrap">
        ${customers.length ? `<table class="data">
          <thead><tr><th>Customer</th><th>Account</th><th class="num">Orders</th><th class="num">Spend</th><th>Last order</th></tr></thead>
          <tbody>${customers.map((c) => `
            <tr>
              <td><div class="cell-main"><span class="avatar" style="width:32px;height:32px;font-size:.72rem">${esc(initials(c.name || c.email))}</span><div><strong>${esc(c.name || 'Guest')}</strong><span>${esc(c.email)}</span></div></div></td>
              <td><span class="pill ${registered.has(c.email) ? 'pill--ok' : 'pill--neutral'}">${registered.has(c.email) ? 'Registered' : 'Guest'}</span></td>
              <td class="num">${c.orders}</td>
              <td class="num">${money(c.spend_cents)}</td>
              <td class="muted">${formatDate(c.last_order, LOCALE)}</td>
            </tr>`).join('')}</tbody>
        </table>` : '<div class="panel-empty">No customers yet. Orders will populate this list.</div>'}
      </div>
    </div>`;
}

/* -------------------------------- settings -------------------------------- */

function settingsView() {
  const settings = state.settings || {};
  return `
    <div class="admin-grid">
      <div class="panel">
        <div class="panel-head"><h2>Storefront identity</h2><span class="pill pill--neutral">Live</span></div>
        <form class="panel-body" data-form="settings-form" style="display:grid;gap:16px">
          <div class="form-error" data-form-error role="alert" hidden></div>
          <div class="field"><label for="set-name">Brand name</label><input class="input" id="set-name" name="name" maxlength="80" required value="${esc(settings.name || config.name)}"></div>
          <div class="field"><label for="set-tagline">Tagline</label><input class="input" id="set-tagline" name="tagline" maxlength="160" value="${esc(settings.tagline || config.tagline)}"></div>
          <div class="field"><label for="set-notice">Announcement bar</label><input class="input" id="set-notice" name="notice" maxlength="240" value="${esc(settings.notice || config.notice || '')}"><span class="help">Shown above the header. Leave blank to hide.</span></div>
          <div><button class="btn btn--dark btn--sm" type="submit">Save changes</button></div>
        </form>
      </div>
      <div class="stack" style="gap:20px">
        <div class="panel">
          <div class="panel-head"><h2>Security</h2></div>
          <form class="panel-body" data-form="password-form" style="display:grid;gap:14px">
            <div class="form-error" data-form-error role="alert" hidden></div>
            <div class="field"><label for="pw-current">Current password</label><input class="input" id="pw-current" name="currentPassword" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="pw-new">New password</label><input class="input" id="pw-new" name="newPassword" type="password" autocomplete="new-password" minlength="10" required><span class="help">At least 10 characters.</span></div>
            <div><button class="btn btn--ghost btn--sm" type="submit">Change password</button></div>
          </form>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Build notes</h2></div>
          <div class="panel-body stack" style="gap:10px">
            <p class="small muted">${esc(config.demoNotice || '')}</p>
            <p class="small muted">${esc(config.payment?.note || '')}</p>
            <p class="small muted">Archetype: <strong>${esc(config.archetypeLabel)}</strong> · ${config.modules.length} modules · generated ${formatDate(config.build?.createdAt, LOCALE)}.</p>
            <a class="text-link small" href="/images/manifest.json" target="_blank">View image licenses ${icon('arrow')}</a>
          </div>
        </div>
      </div>
    </div>`;
}

/* --------------------------------- modals --------------------------------- */

function mountModal(html) {
  closeModal();
  const backdrop = document.createElement('div');
  backdrop.id = 'admin-modal';
  backdrop.innerHTML = html;
  document.body.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
  setTimeout(() => backdrop.querySelector('input, select, textarea, button')?.focus(), 40);
}

function closeModal() {
  document.getElementById('admin-modal')?.remove();
  document.body.style.overflow = '';
}

function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    mountModal(`
      <div class="modal-backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-action="modal-dismiss" aria-label="Close">${icon('close')}</button></div>
          <div class="modal-body"><p>${esc(message)}</p></div>
          <div class="modal-foot">
            <button class="btn btn--ghost btn--sm" data-action="modal-dismiss">Cancel</button>
            <button class="btn ${danger ? 'btn--danger' : 'btn--dark'} btn--sm" data-action="modal-confirm">${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>`);
    const host = document.getElementById('admin-modal');
    host.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'modal-confirm') { closeModal(); resolve(true); }
      if (action === 'modal-dismiss') { closeModal(); resolve(false); }
    });
  });
}

/* --------------------------------- data ---------------------------------- */

async function loadItems() {
  const q = state.itemQuery ? `?q=${encodeURIComponent(state.itemQuery)}` : '';
  const data = await api(`/api/admin/items${q}`);
  state.items = data.items;
  state.categories = data.categories;
}

async function loadOrders() {
  const p = new URLSearchParams();
  if (state.orderStatus) p.set('status', state.orderStatus);
  if (state.orderQuery) p.set('q', state.orderQuery);
  const data = await api(`/api/admin/orders?${p}`);
  state.orders = data.orders;
}

async function loadCustomers() {
  state.customers = await api('/api/admin/customers');
}

async function loadSettings() {
  const data = await api('/api/admin/settings');
  state.settings = data.settings;
}

/* -------------------------------- rendering ------------------------------ */

async function renderView() {
  const seq = ++state.seq;
  const content = document.getElementById('admin-content');
  if (!content) return;
  setTitle();
  content.innerHTML = '<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:300px"></div>';
  try {
    let html = '';
    if (state.view === 'dashboard') { await loadStats(); if (seq !== state.seq) return; html = dashboardView(state.stats); }
    else if (state.view === 'items') { await loadItems(); if (seq !== state.seq) return; html = itemsView(); }
    else if (state.view === 'orders') { await loadStats(); await loadOrders(); if (seq !== state.seq) return; html = ordersView(); }
    else if (state.view === 'customers') { await loadStats(); await loadCustomers(); if (seq !== state.seq) return; html = customersView(); }
    else if (state.view === 'settings') { await loadSettings(); if (seq !== state.seq) return; html = settingsView(); }
    if (seq !== state.seq) return;
    content.innerHTML = html;
    // Sidebar badges stay in sync without a full shell re-render.
    const counts = navCounts();
    const navLinks = document.querySelectorAll('.admin-nav a');
    for (const a of navLinks) {
      const isOrders = a.getAttribute('href') === '#/orders';
      const isItems = a.getAttribute('href') === '#/items';
      a.querySelector('.nav-count')?.remove();
      const value = isOrders ? counts.orders : isItems ? counts.items : 0;
      if (value) a.insertAdjacentHTML('beforeend', `<span class="nav-count">${value}</span>`);
    }
    document.getElementById('admin-sidebar')?.classList.remove('is-open');
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      state.user = null;
      renderLogin('Your session expired. Please sign in again.');
      return;
    }
    content.innerHTML = `<div class="empty"><h3>Could not load this view</h3><p>${esc(err.message)}</p><button class="btn btn--dark btn--sm" data-action="retry-view">Retry</button></div>`;
  }
}

function currentViewFromHash() {
  const raw = location.hash.replace(/^#\/?/, '').split('?')[0];
  return VIEWS[raw] ? raw : 'dashboard';
}

async function topLevelRoute() {
  const view = currentViewFromHash();
  if (!state.user) return;
  state.view = view;
  await renderView();
}

/* -------------------------------- events --------------------------------- */

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.form;
  if (kind === 'admin-login') return submitLogin(form);
  if (kind === 'item-form') return submitItem(form);
  if (kind === 'settings-form') {
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      await api('/api/admin/settings', { method: 'PATCH', body: data });
      toast('Storefront settings saved.');
      await loadSettings();
      await renderView();
    } catch (err) { failBox(form, err.message); }
    return undefined;
  }
  if (kind === 'password-form') {
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      await api('/api/admin/password', { method: 'POST', body: data });
      form.reset();
      toast('Password updated.');
    } catch (err) { failBox(form, err.message); }
    return undefined;
  }
  return undefined;
});

document.addEventListener('change', async (event) => {
  const el = event.target;
  if (el.dataset.action === 'order-status') {
    await updateStatus(el.dataset.ref, el.value);
  }
  if (el.dataset.action === 'order-filter') {
    state.orderStatus = el.value;
    await loadOrders();
    await renderView();
  }
});

document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  if (action === 'logout') {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    state.user = null;
    location.hash = '';
    renderLogin();
    return;
  }
  if (action === 'admin-menu') { document.getElementById('admin-sidebar')?.classList.toggle('is-open'); return; }
  if (action === 'retry-view') { renderView(); return; }
  if (action === 'new-item') { mountModal(itemForm()); return; }
  if (action === 'edit-item') {
    const item = state.items.find((i) => i.id === Number(target.dataset.id));
    if (item) mountModal(itemForm(item));
    return;
  }
  if (action === 'hide-item') {
    const ok = await confirmDialog({ title: 'Hide item?', message: `“${target.dataset.name}” will be removed from the storefront but kept for existing orders.`, confirmLabel: 'Hide item', danger: true });
    if (!ok) return;
    try {
      await api(`/api/admin/items/${target.dataset.id}`, { method: 'DELETE' });
      toast('Item hidden.');
      await loadItems();
      await renderView();
    } catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'restore-item') {
    try {
      await api(`/api/admin/items/${target.dataset.id}`, { method: 'PATCH', body: { active: true } });
      toast('Item restored.');
      await loadItems();
      await renderView();
    } catch (err) { toast(err.message, 'error'); }
    return;
  }
  if (action === 'view-order') {
    const order = state.orders.find((o) => o.reference === target.dataset.ref)
      || state.stats?.recent.find((o) => o.reference === target.dataset.ref);
    if (order) {
      if (state.view !== 'orders') { state.view = 'orders'; setTitle(); }
      mountModal(orderModal(order));
    }
    return;
  }
  if (action === 'close-modal' || action === 'modal-dismiss') { closeModal(); return; }
  if (action === 'modal-confirm') return;
});

document.addEventListener('input', debounce((event) => {
  const el = event.target;
  if (el.dataset.action === 'item-search') {
    state.itemQuery = el.value.trim();
    loadItems().then(() => { if (state.view === 'items') { const c = document.getElementById('admin-content'); const pos = el.selectionStart; c.innerHTML = itemsView(); document.getElementById('item-search')?.focus(); document.getElementById('item-search')?.setSelectionRange(pos, pos); } }).catch((err) => toast(err.message, 'error'));
  }
  if (el.dataset.action === 'order-search') {
    state.orderQuery = el.value.trim();
    loadOrders().then(() => { if (state.view === 'orders') { const pos = el.selectionStart; document.getElementById('admin-content').innerHTML = ordersView(); document.getElementById('order-search')?.focus(); document.getElementById('order-search')?.setSelectionRange(pos, pos); } }).catch((err) => toast(err.message, 'error'));
  }
}, 300));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeModal();
});

window.addEventListener('hashchange', topLevelRoute);

/* --------------------------------- boot ---------------------------------- */

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    if (['owner', 'admin', 'staff', 'viewer'].includes(user?.role)) {
      state.user = user;
      state.view = currentViewFromHash();
      await renderShell();
      await renderView();
      return;
    }
    renderLogin(user ? 'This account does not have operator access.' : '');
  } catch {
    renderLogin();
  }
}

boot();
