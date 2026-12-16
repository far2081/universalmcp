/* Storefront application — vanilla ES modules, no runtime dependencies. */
import {
  escapeHtml as esc, formatMoney, formatDate, statusMeta, initials, clamp, icon,
} from './ui.js';

const config = window.__APP_CONFIG__;
if (!config) throw new Error('App config missing. /app-config.js must load before the app.');

const CURRENCY = config.currency || 'USD';
const LOCALE = config.locale || 'en-US';
const money = (cents) => formatMoney(cents, CURRENCY, LOCALE);
const isCart = config.orderKind === 'cart';
const cartStorageKey = `umb:${config.name}:cart`;

/* ------------------------------- theming -------------------------------- */

const THEME_VARS = {
  accent: '--accent', accentDeep: '--accent-deep', tint: '--tint', ink: '--ink',
  muted: '--muted', surface: '--surface', bg: '--bg', line: '--line',
  display: '--display', radius: '--radius', sans: '--sans',
  onAccent: '--on-accent', onInk: '--on-ink',
};
for (const [key, cssVar] of Object.entries(THEME_VARS)) {
  if (config.theme && config.theme[key]) document.documentElement.style.setProperty(cssVar, config.theme[key]);
}
document.title = `${config.name} — ${config.tagline || config.archetypeLabel}`;

/* -------------------------------- state --------------------------------- */

const state = {
  cart: loadCart(),
  cartOpen: false,
  user: null,
  authTab: 'login',
  route: { path: '/', params: new URLSearchParams() },
  shop: { loadedPages: 1, total: 0, items: [] },
  loading: false,
};

const els = {
  header: document.getElementById('site-header'),
  app: document.getElementById('app'),
  footer: document.getElementById('site-footer'),
  overlay: document.getElementById('overlay-root'),
  demo: document.getElementById('demo-bar'),
  toast: document.getElementById('toast-root'),
};

/* -------------------------------- helpers -------------------------------- */

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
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
  const node = document.createElement('div');
  node.className = `toast toast--${type}`;
  node.innerHTML = `${icon(type === 'error' ? 'alert' : 'check')}<span>${esc(message)}</span>`;
  els.toast.appendChild(node);
  setTimeout(() => { node.style.opacity = '0'; node.style.transform = 'translateY(6px)'; }, 3200);
  setTimeout(() => node.remove(), 3600);
}

function emptyCart() {
  return [];
}

function loadCart() {
  try {
    const raw = JSON.parse(localStorage.getItem(`umb:${config.name}:cart`) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((l) => l && typeof l.slug === 'string' && Number(l.qty) > 0).map((l) => ({
      slug: l.slug, name: String(l.name || ''), priceCents: Number(l.priceCents) || 0,
      image: String(l.image || ''), qty: clamp(Number(l.qty) || 1, 1, 99),
    }));
  } catch {
    return [];
  }
}

function saveCart(lines = state.cart) {
  state.cart = lines;
  try { localStorage.setItem(cartStorageKey, JSON.stringify(lines)); } catch { /* storage full/blocked */ }
  paintCartCount();
  renderDrawer();
}

function cartCount() {
  return state.cart.reduce((n, l) => n + l.qty, 0);
}

function cartSubtotal() {
  return state.cart.reduce((n, l) => n + l.priceCents * l.qty, 0);
}

function shippingFor(subtotal) {
  if (!isCart) return 0;
  const free = Number(config.commerce?.freeShippingCents || 0);
  const fee = Number(config.commerce?.shippingCents || 0);
  return fee > 0 && subtotal < free ? fee : 0;
}

function stockLabel(item) {
  if (!item.inStock) return isCart ? 'Sold out' : 'Fully booked';
  if (item.stock <= 5) return `Only ${item.stock} left`;
  return isCart ? 'In stock' : 'Available';
}

function stockClass(item) {
  if (!item.inStock) return 'stock-chip--out';
  if (item.stock <= 5) return 'stock-chip--low';
  return '';
}

function pageTitle(title) {
  document.title = title ? `${title} · ${config.name}` : `${config.name} — ${config.tagline || config.archetypeLabel}`;
}

function addToCart(item, qty = 1, { silent = false } = {}) {
  if (!item || !item.inStock) { toast(`${config.labels.item} is unavailable.`, 'error'); return; }
  const line = state.cart.find((l) => l.slug === item.slug);
  if (line) line.qty = clamp(line.qty + qty, 1, 99);
  else state.cart.push({ slug: item.slug, name: item.name, priceCents: item.priceCents, image: item.image, qty: clamp(qty, 1, 99) });
  saveCart();
  if (!silent) {
    toast(`${item.name} added to ${isCart ? config.labels.cart.toLowerCase() : 'request'}.`);
    if (isCart) openDrawer();
    else navigate('#/checkout');
  }
}

function updateQty(slug, delta) {
  const line = state.cart.find((l) => l.slug === slug);
  if (!line) return;
  line.qty = clamp(line.qty + delta, 1, 99);
  saveCart();
  rerenderCartSurfaces();
}

function removeLine(slug) {
  saveCart(state.cart.filter((l) => l.slug !== slug));
  rerenderCartSurfaces();
  toast('Removed from your selection.');
}

function rerenderCartSurfaces() {
  const { path } = state.route;
  if (path === '/cart') route();
  if (path === '/checkout') route();
}

/* ------------------------------ chrome ---------------------------------- */

function renderDemoBar() {
  if (!config.demo || !config.demoNotice) return;
  els.demo.hidden = false;
  els.demo.textContent = config.demoNotice;
}

function navLinks() {
  const links = [
    { label: 'Home', href: '#/' },
    { label: config.labels.catalog, href: '#/shop' },
    ...config.categories.slice(0, 3).map((c) => ({ label: c.name, href: `#/shop?category=${encodeURIComponent(c.slug)}` })),
    { label: config.labels.track, href: '#/track' },
  ];
  return links;
}

function renderHeader() {
  const links = navLinks();
  const activeHref = state.route.path === '/' ? '#/' : state.route.path === '/shop'
    ? `#/shop${state.route.params.get('category') ? `?category=${state.route.params.get('category')}` : ''}`
    : null;
  els.header.innerHTML = `
    ${config.notice ? `<div class="announce">${esc(config.notice)}</div>` : ''}
    <div class="container header-inner">
      <a class="brand" href="#/" aria-label="${esc(config.name)} home">
        <img class="brand-mark" src="/images/monogram.svg" alt="" width="38" height="38">
        <span>
          <span class="brand-name">${esc(config.name)}</span>
          <span class="brand-tag">${esc(config.archetypeLabel)}</span>
        </span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        ${links.map((l) => `<a class="nav-link ${activeHref === l.href ? 'is-active' : ''}" href="${l.href}">${esc(l.label)}</a>`).join('')}
      </nav>
      <div class="nav-actions">
        <button class="icon-btn" data-action="search" aria-label="Search">${icon('search')}</button>
        <a class="icon-btn" href="#/account" aria-label="Account">${icon('user')}</a>
        <button class="icon-btn" data-action="cart" aria-label="Open ${esc(config.labels.cart.toLowerCase())}">
          ${icon('cart')}
          <span class="cart-count" id="cart-count" ${cartCount() ? '' : 'hidden'}>${cartCount()}</span>
        </button>
        <button class="icon-btn mobile-toggle" data-action="menu" aria-label="Menu" aria-expanded="false">${icon('menu')}</button>
      </div>
    </div>
    <div class="mobile-nav" id="mobile-nav">
      <div class="container">
        ${links.map((l) => `<a class="nav-link" href="${l.href}">${esc(l.label)}</a>`).join('')}
        <a class="nav-link" href="#/account">Account</a>
        ${['owner', 'admin', 'staff', 'viewer'].includes(state.user?.role) ? '<a class="nav-link" href="/admin">Admin console</a>' : ''}
      </div>
    </div>
    <div class="search-bar" id="search-bar">
      <div class="container">
        <form data-form="search">
          <label class="sr-only" for="site-search">Search</label>
          <input class="input" id="site-search" name="q" type="search" placeholder="${esc(config.labels.itemPlaceholder)}" autocomplete="off">
          <button class="btn btn--dark btn--sm" type="submit">Search</button>
          <button class="icon-btn" type="button" data-action="close-search" aria-label="Close search">${icon('close')}</button>
        </form>
      </div>
    </div>`;
}

function renderFooter() {
  const year = new Date().getFullYear();
  els.footer.innerHTML = `
    <div class="container footer-grid">
      <div class="footer-brand">
        <a class="brand" href="#/">
          <img class="brand-mark" src="/images/monogram.svg" alt="" width="38" height="38">
          <span><span class="brand-name">${esc(config.name)}</span><span class="brand-tag">${esc(config.archetypeLabel)}</span></span>
        </a>
        <p>${esc(config.tagline || config.description)}</p>
        <form class="inline-form" data-form="newsletter">
          <label class="sr-only" for="footer-email">Email address</label>
          <input class="input" id="footer-email" name="email" type="email" placeholder="Your email" required>
          <button class="btn btn--dark btn--sm" type="submit">Join</button>
        </form>
        <p class="small">Occasional notes and new arrivals. No spam.</p>
      </div>
      <div class="footer-col">
        <h4>${esc(config.labels.catalog)}</h4>
        ${config.categories.map((c) => `<a href="#/shop?category=${encodeURIComponent(c.slug)}">${esc(c.name)}</a>`).join('')}
      </div>
      <div class="footer-col">
        <h4>Help</h4>
        <a href="#/track">${esc(config.labels.track)}</a>
        <a href="#/account">Account</a>
        <a href="#/shop">All ${esc(config.labels.items.toLowerCase())}</a>
      </div>
      <div class="footer-col">
        <h4>About</h4>
        <a href="#/">Our story</a>
        <a href="#/">Contact</a>
        <a href="/admin">Operator login</a>
      </div>
    </div>
    <div class="container footer-bottom">
      <span>© ${year} ${esc(config.name)}. All rights reserved.</span>
      <span class="demo-note">${icon('spark')} Demos &amp; sample data · built with Universal MCP Builder</span>
    </div>`;
}

function paintCartCount() {
  const el = document.getElementById('cart-count');
  if (!el) return;
  const count = cartCount();
  el.textContent = String(count);
  el.hidden = count === 0;
}

function renderDrawer() {
  if (!els.overlay) return;
  if (!state.cartOpen) {
    els.overlay.innerHTML = '';
    document.body.style.overflow = '';
    return;
  }
  const subtotal = cartSubtotal();
  const shipping = shippingFor(subtotal);
  els.overlay.innerHTML = `
    <div class="drawer-backdrop is-open" data-action="close-cart"></div>
    <aside class="drawer is-open" role="dialog" aria-modal="true" aria-label="${esc(config.labels.cart)}">
      <div class="drawer-head">
        <h2>${esc(config.labels.cart)} <span class="muted small">(${cartCount()})</span></h2>
        <button class="icon-btn" data-action="close-cart" aria-label="Close">${icon('close')}</button>
      </div>
      <div class="drawer-body">
        ${state.cart.length ? state.cart.map(drawerLine).join('') : `
          <div class="empty" style="margin-top:24px">
            <h3>Your ${esc(config.labels.cart.toLowerCase())} is empty</h3>
            <p>${isCart ? 'Add something you like and it will appear here.' : `Choose a ${esc(config.labels.item.toLowerCase())} to start a request.`}</p>
            <a class="btn btn--dark btn--sm" href="#/shop" data-action="close-cart">Browse ${esc(config.labels.catalog.toLowerCase())}</a>
          </div>`}
      </div>
      ${state.cart.length ? `
        <div class="drawer-foot">
          <div class="summary-row"><span>Subtotal</span><strong>${money(subtotal)}</strong></div>
          ${isCart ? `<div class="summary-row"><span>Shipping</span><span>${shipping === 0 ? 'Free' : money(shipping)}</span></div>` : ''}
          <div class="summary-row summary-row--total"><span>Total</span><span>${money(subtotal + shipping)}</span></div>
          <a class="btn btn--block" href="#/checkout" data-action="close-cart">${esc(config.labels.checkout)} ${icon('arrow')}</a>
          <a class="btn btn--ghost btn--block" href="#/cart" data-action="close-cart">View ${esc(config.labels.cart.toLowerCase())}</a>
        </div>` : ''}
    </aside>`;
  document.body.style.overflow = 'hidden';
  setTimeout(() => els.overlay.querySelector('[data-action="close-cart"]')?.focus(), 60);
}

function drawerLine(line) {
  return `
    <div class="line-item">
      <div class="line-img"><img src="/${esc(line.image)}" alt="" loading="lazy"></div>
      <div class="line-info">
        <h4>${esc(line.name)}</h4>
        <span class="muted">${money(line.priceCents)} each</span>
        <div class="line-qty">
          <button data-action="dec" data-slug="${esc(line.slug)}" aria-label="Decrease quantity">${icon('minus')}</button>
          <span>${line.qty}</span>
          <button data-action="inc" data-slug="${esc(line.slug)}" aria-label="Increase quantity">${icon('plus')}</button>
        </div>
      </div>
      <div class="line-end">
        <strong>${money(line.priceCents * line.qty)}</strong>
        <button class="line-remove" data-action="remove" data-slug="${esc(line.slug)}">Remove</button>
      </div>
    </div>`;
}

function openDrawer() {
  state.cartOpen = true;
  renderDrawer();
}

function closeDrawer() {
  state.cartOpen = false;
  renderDrawer();
  document.querySelector('[data-action="cart"]')?.focus();
}

/* ------------------------------- router --------------------------------- */

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', params: new URLSearchParams(qs || '') };
}

function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function skeleton(kind = 'grid') {
  els.app.innerHTML = `
    <div class="container boot" aria-hidden="true">
      ${kind === 'hero' ? '<div class="skeleton skeleton--hero"></div>' : '<div class="skeleton" style="height:64px;margin-bottom:24px"></div>'}
      <div class="boot-grid">
        <div class="skeleton skeleton--card"></div>
        <div class="skeleton skeleton--card"></div>
        <div class="skeleton skeleton--card"></div>
        <div class="skeleton skeleton--card"></div>
      </div>
    </div>`;
}

function errorState(message) {
  els.app.innerHTML = `
    <div class="container">
      <div class="error-state">
        <span class="success-icon">${icon('alert')}</span>
        <h2>Something went wrong</h2>
        <p class="muted">${esc(message)}</p>
        <button class="btn btn--dark" data-action="retry">Try again</button>
      </div>
    </div>`;
}

let renderSeq = 0;
async function route() {
  const seq = ++renderSeq;
  state.route = parseHash();
  const { path, params } = state.route;
  state.cartOpen = false;
  renderDrawer();
  renderHeader();
  paintCartCount();
  document.getElementById('mobile-nav')?.classList.remove('is-open');
  document.getElementById('search-bar')?.classList.remove('is-open');

  const render = (html) => {
    if (seq !== renderSeq) return;
    els.app.innerHTML = html;
    els.app.focus({ preventScroll: true });
  };

  try {
    if (path === '/') { skeleton('hero'); const res = await homeData(); if (seq !== renderSeq) return; pageTitle(''); render(homeView(res)); return; }
    if (path === '/shop') { skeleton(); const res = await shopData(params); if (seq !== renderSeq) return; pageTitle(config.labels.catalog); render(shopView(res)); return; }
    if (path.startsWith('/product/')) {
      skeleton();
      const slug = path.split('/')[2];
      const res = await api(`/api/items/${encodeURIComponent(slug)}`);
      if (seq !== renderSeq) return;
      pageTitle(res.item.name); render(productView(res));
      return;
    }
    if (path === '/cart') { skeleton(); render(cartView()); return; }
    if (path === '/checkout') { skeleton(); render(checkoutView()); return; }
    if (path.startsWith('/order/')) { const res = await findOrder(path.split('/')[2]); if (seq !== renderSeq) return; pageTitle(`Order ${res.reference}`); render(confirmationView(res)); return; }
    if (path === '/track') { pageTitle(config.labels.track); render(trackView()); return; }
    if (path === '/account') { skeleton(); const res = await accountData(); if (seq !== renderSeq) return; pageTitle('Account'); render(accountView(res)); return; }
    pageTitle('Not found');
    render(`<div class="container"><div class="empty" style="margin-top:40px"><h1>Page not found</h1><p>The page you were looking for does not exist.</p><a class="btn btn--dark btn--sm" href="#/">Back home</a></div></div>`);
  } catch (err) {
    if (seq !== renderSeq) return;
    if (err.status === 404) {
      render(`<div class="container"><div class="empty" style="margin-top:40px"><h1>Not found</h1><p>${esc(err.message)}</p><a class="btn btn--dark btn--sm" href="#/shop">Browse ${esc(config.labels.catalog.toLowerCase())}</a></div></div>`);
      return;
    }
    errorState(err.message || 'Please try again.');
  }
}

/* -------------------------------- home ---------------------------------- */

async function homeData() {
  const [featured, latest] = await Promise.all([
    api('/api/items?featured=1&limit=4'),
    api('/api/items?limit=8'),
  ]);
  return {
    items: (featured.items.length ? featured.items : latest.items).slice(0, 4),
    categories: latest.categories,
    totalItems: latest.total,
  };
}

function homeView({ items, categories, totalItems }) {
  const featuredCats = config.categories.slice(0, 4);
  const counts = Object.fromEntries(categories.map((c) => [c.slug, c.count]));
  const note = config.features[0];
  return `
  <div class="page">
    <section class="hero">
      <div class="container hero-grid">
        <div class="hero-copy">
          <span class="eyebrow">${esc(config.hero.eyebrow)}</span>
          <h1>${esc(config.hero.title).replace(/\.$/, '')}<em>.</em></h1>
          <p class="lede">${esc(config.hero.subtitle)}</p>
          <div class="hero-actions">
            <a class="btn" href="#/shop">${esc(config.hero.cta)} ${icon('arrow')}</a>
            <a class="btn btn--ghost" href="#/shop">${esc(config.hero.secondaryCta)}</a>
          </div>
          <div class="hero-meta">
            <div><strong>${totalItems} ${esc(config.labels.items.toLowerCase())}</strong>currently available</div>
            <div><strong>${config.categories.length} collections</strong>carefully edited</div>
            <div><strong>Direct support</strong>real people, fast replies</div>
          </div>
        </div>
        <div class="hero-visual">
          <div class="hero-art"><img src="/images/hero.svg" alt="${esc(config.name)} editorial illustration" width="1600" height="1000" fetchpriority="high"></div>
          ${note ? `<div class="hero-note">${icon('shield')}<div><strong>${esc(note.title)}</strong><span>${esc(note.body)}</span></div></div>` : ''}
        </div>
      </div>
    </section>

    <div class="trust-strip">
      <div class="container trust-inner">
        ${[['truck', 'Fast, tracked delivery', 'Dispatched within one working day'],
           ['shield', 'Secure by default', 'Encrypted sessions and validated checkout'],
           ['refresh', 'Easy returns', 'Simple, no-drama return policy'],
           ['clock', 'Human support', 'Replies within one working day']]
          .map(([ic, title, sub]) => `<div class="trust-item">${icon(ic)}<div><strong>${title}</strong><span>${sub}</span></div></div>`).join('')}
      </div>
    </div>

    <section class="section">
      <div class="container">
        <div class="section-head">
          <div class="stack"><span class="eyebrow">Shop by collection</span><h2 class="section-title">Start with a category</h2></div>
          <a class="section-link" href="#/shop">All ${esc(config.labels.items.toLowerCase())} ${icon('arrow')}</a>
        </div>
        <div class="cat-grid">
          ${featuredCats.map((c) => `
            <a class="cat-card" href="#/shop?category=${encodeURIComponent(c.slug)}">
              <img src="/images/categories/${encodeURIComponent(c.slug)}.svg" alt="" loading="lazy" width="800" height="800">
              <div class="cat-body">
                <span class="count">${counts[c.slug] || 0} ${esc(config.labels.items.toLowerCase())}</span>
                <h3>${esc(c.name)}</h3>
                <p>${esc(c.blurb)}</p>
              </div>
            </a>`).join('')}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-head">
          <div class="stack"><span class="eyebrow">${isCart ? 'Selected for you' : 'Popular right now'}</span><h2 class="section-title">${isCart ? 'This season’s essentials' : 'Most requested'}</h2></div>
          <a class="section-link" href="#/shop">View all ${icon('arrow')}</a>
        </div>
        <div class="product-grid">${items.map(productCard).join('')}</div>
      </div>
    </section>

    <section class="container">
      <div class="promo">
        <div class="promo-copy">
          <span class="eyebrow">${esc(config.banner.eyebrow)}</span>
          <h2>${esc(config.banner.title)}</h2>
          <p>${esc(config.banner.subtitle)}</p>
          <a class="btn" href="#/shop">${esc(config.banner.cta)} ${icon('arrow')}</a>
        </div>
        <div class="promo-art"><img src="/images/banner.svg" alt="" loading="lazy" width="1600" height="1000"></div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <div class="section-head"><div class="stack"><span class="eyebrow">Why ${esc(config.name)}</span><h2 class="section-title">Built around the details</h2></div></div>
        <div class="values">
          ${config.features.map((f, i) => `<div class="value">${icon(['spark', 'shield', 'clock'][i % 3])}<h3>${esc(f.title)}</h3><p>${esc(f.body)}</p></div>`).join('')}
        </div>
      </div>
    </section>

    <section class="container">
      <div class="newsletter">
        <div><span class="eyebrow">Keep in touch</span><h2>Be first to know</h2><p>New arrivals, restocks and occasional notes. One email a month, at most.</p></div>
        <form class="newsletter-form" data-form="newsletter">
          <div class="field"><label for="home-email">Email address</label><input class="input" id="home-email" name="email" type="email" placeholder="you@example.com" required></div>
          <button class="btn btn--dark" type="submit">Subscribe</button>
          <p class="form-msg" data-msg></p>
        </form>
      </div>
    </section>
  </div>`;
}

function productCard(item) {
  return `
    <article class="product-card">
      <div class="product-media">
        <a href="#/product/${encodeURIComponent(item.slug)}" aria-label="View ${esc(item.name)}">
          <img src="/${esc(item.image)}" alt="${esc(item.name)}" loading="lazy" width="800" height="800">
        </a>
        ${item.featured ? '<span class="product-tag">Featured</span>' : ''}
        <button class="quick-add" data-action="add" data-slug="${esc(item.slug)}" aria-label="${esc(config.labels.addToCart)}: ${esc(item.name)}" ${item.inStock ? '' : 'disabled'}>${icon(item.inStock ? 'plus' : 'close')}</button>
      </div>
      <div class="product-info">
        <span class="product-cat">${esc(item.categoryName)}</span>
        <h3 class="product-name"><a href="#/product/${encodeURIComponent(item.slug)}">${esc(item.name)}</a></h3>
        <div class="product-foot">
          <span class="price">${money(item.priceCents)}</span>
          <span class="stock-chip ${stockClass(item)}">${esc(stockLabel(item))}</span>
        </div>
      </div>
    </article>`;
}

/* --------------------------------- shop --------------------------------- */

async function shopData(params) {
  const qs = new URLSearchParams();
  for (const key of ['q', 'category', 'sort', 'min', 'max']) {
    const value = params.get(key);
    if (value) qs.set(key, value);
  }
  qs.set('limit', '12');
  qs.set('page', String(params.get('page') || 1));
  const res = await api(`/api/items?${qs}`);
  state.shop = { loadedPages: res.page, total: res.total, items: res.items };
  return res;
}

function shopView(res) {
  const p = state.route.params;
  const activeCat = p.get('category') || '';
  const q = p.get('q') || '';
  const sort = p.get('sort') || 'featured';
  const min = p.get('min') || '';
  const max = p.get('max') || '';
  const chips = [];
  if (q) chips.push(chip('q', `Search: “${q}”`));
  if (activeCat) chips.push(chip('category', res.categories.find((c) => c.slug === activeCat)?.name || activeCat));
  if (min) chips.push(chip('min', `Min ${money(Number(min) * 100)}`));
  if (max) chips.push(chip('max', `Max ${money(Number(max) * 100)}`));
  if (sort !== 'featured') chips.push(chip('sort', `Sort: ${sortLabel(sort)}`));

  return `
  <div class="page">
    <div class="container shop-head">
      <nav class="breadcrumb" aria-label="Breadcrumb"><a href="#/">Home</a><span>/</span><span>${esc(config.labels.catalog)}</span>${activeCat ? `<span>/</span><span>${esc(res.categories.find((c) => c.slug === activeCat)?.name || activeCat)}</span>` : ''}</nav>
      <div class="shop-title-row">
        <div><span class="eyebrow">${q ? 'Search results' : 'The collection'}</span><h1 style="font-size:clamp(2rem,4vw,3.2rem);margin-top:6px">${q ? `Results for “${esc(q)}”` : esc(activeCat ? res.categories.find((c) => c.slug === activeCat)?.name || config.labels.catalog : config.labels.catalog)}</h1></div>
        <p class="muted small" style="max-width:34ch">${esc(config.hero.subtitle)}</p>
      </div>
    </div>
    <div class="container shop-layout">
      <aside>
        <div class="admin-toolbar" style="margin:0 0 12px">
          <button class="chip filter-toggle" data-action="toggle-filters">${icon('settings')} Filters</button>
        </div>
        <form class="filters" id="filters" data-form="filters">
          <div class="filter-group">
            <span class="filter-title">Category</span>
            <div class="filter-list">
              <a class="filter-option ${!activeCat ? 'is-active' : ''}" href="${shopHref({ category: null })}">All ${esc(config.labels.items.toLowerCase())} <span class="filter-count">${res.total}</span></a>
              ${res.categories.map((c) => `<a class="filter-option ${activeCat === c.slug ? 'is-active' : ''}" href="${shopHref({ category: c.slug })}">${esc(c.name)} <span class="filter-count">${c.count}</span></a>`).join('')}
            </div>
          </div>
          <div class="filter-group">
            <span class="filter-title">Price (${CURRENCY})</span>
            <div class="price-range">
              <label class="sr-only" for="min-price">Minimum price</label>
              <input class="input" id="min-price" name="min" type="number" min="0" step="1" placeholder="Min" value="${esc(min)}">
              <span class="muted">–</span>
              <label class="sr-only" for="max-price">Maximum price</label>
              <input class="input" id="max-price" name="max" type="number" min="0" step="1" placeholder="Max" value="${esc(max)}">
            </div>
            <button class="btn btn--ghost btn--sm" type="submit">Apply price</button>
          </div>
          <div class="filter-group">
            <span class="filter-title">Sort by</span>
            <select class="select" name="sort" aria-label="Sort items" data-action="sort">
              ${[['featured', 'Featured'], ['newest', 'Newest'], ['price-asc', 'Price: low to high'], ['price-desc', 'Price: high to low'], ['name', 'Name A–Z']].map(([v, l]) => `<option value="${v}" ${sort === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          ${chips.length ? `<a class="btn btn--ghost btn--sm" href="#/shop">Clear all filters</a>` : ''}
        </form>
      </aside>
      <div>
        <div class="sort-row">
          <span class="result-meta">${res.total} ${res.total === 1 ? config.labels.item.toLowerCase() : config.labels.items.toLowerCase()} ${q ? 'found' : 'available'}</span>
          <label class="row small">Sort
            <select class="sort-select" data-action="sort" aria-label="Sort items">
              ${[['featured', 'Featured'], ['newest', 'Newest'], ['price-asc', 'Price ↑'], ['price-desc', 'Price ↓'], ['name', 'A–Z']].map(([v, l]) => `<option value="${v}" ${sort === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </label>
        </div>
        ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
        <div class="product-grid" id="shop-grid">
          ${res.items.length ? res.items.map(productCard).join('') : ''}
        </div>
        ${!res.items.length ? `
          <div class="empty">
            <h3>No matches yet</h3>
            <p>Try a different search, widen the price range or browse another collection.</p>
            <a class="btn btn--dark btn--sm" href="#/shop">Reset filters</a>
          </div>` : ''}
        <div class="load-more">
          ${res.page < res.pages ? `<button class="btn btn--ghost" data-action="load-more">Load more</button>` : (res.items.length ? '<span class="muted small">You have reached the end of this collection.</span>' : '')}
        </div>
      </div>
    </div>
  </div>`;
}

function chip(key, label) {
  return `<a class="chip chip--active" href="${shopHref({ [key]: null })}">${esc(label)} <span class="chip-remove" aria-hidden="true">×</span></a>`;
}

function shopHref(overrides) {
  const p = new URLSearchParams(state.route.params);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null || value === '') p.delete(key);
    else p.set(key, String(value));
  }
  p.delete('page');
  const qs = p.toString();
  return `#/shop${qs ? `?${qs}` : ''}`;
}

function sortLabel(value) {
  return ({ featured: 'Featured', newest: 'Newest', 'price-asc': 'Price ↑', 'price-desc': 'Price ↓', name: 'A–Z' })[value] || value;
}

async function loadMore() {
  if (state.loading) return;
  state.loading = true;
  const btn = document.querySelector('[data-action="load-more"]');
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try {
    const next = state.shop.loadedPages + 1;
    const p = new URLSearchParams(state.route.params);
    p.set('page', String(next));
    p.set('limit', '12');
    const res = await api(`/api/items?${p}`);
    state.shop.loadedPages = res.page;
    const grid = document.getElementById('shop-grid');
    if (grid) grid.insertAdjacentHTML('beforeend', res.items.map(productCard).join(''));
    state.shop.items.push(...res.items);
    if (btn) {
      if (res.page >= res.pages) { btn.remove(); document.querySelector('.load-more')?.insertAdjacentHTML('beforeend', '<span class="muted small">You have reached the end of this collection.</span>'); }
      else { btn.disabled = false; btn.textContent = 'Load more'; }
    }
  } catch (err) {
    toast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Load more'; }
  } finally {
    state.loading = false;
  }
}

/* -------------------------------- product -------------------------------- */

function productView({ item, related }) {
  const qtyId = 'pdp-qty';
  return `
  <div class="page">
    <div class="container">
      <nav class="breadcrumb" aria-label="Breadcrumb" style="padding-top:22px">
        <a href="#/">Home</a><span>/</span><a href="#/shop">${esc(config.labels.catalog)}</a><span>/</span>
        <a href="${shopHref({ category: item.category, q: null })}">${esc(item.categoryName)}</a><span>/</span><span>${esc(item.name)}</span>
      </nav>
      <div class="pdp">
        <div class="pdp-media">
          <img src="/${esc(item.image)}" alt="${esc(item.name)}" width="800" height="800">
          <span class="pill demo-tag">${icon('spark')} Illustrative artwork</span>
        </div>
        <div class="pdp-body">
          <span class="eyebrow">${esc(item.categoryName)}</span>
          <h1 class="pdp-title">${esc(item.name)}</h1>
          <div class="pdp-price-row">
            <span class="price--lg">${money(item.priceCents)}</span>
            <span class="stock-chip ${stockClass(item)}">${esc(stockLabel(item))}</span>
          </div>
          <p class="pdp-desc">${esc(item.description)}</p>
          <div class="pdp-actions">
            <div class="qty" data-qty-widget>
              <button data-action="pdp-dec" aria-label="Decrease quantity">${icon('minus')}</button>
              <label class="sr-only" for="${qtyId}">Quantity</label>
              <input id="${qtyId}" type="number" value="1" min="1" max="${Math.max(1, Math.min(99, item.stock))}" inputmode="numeric">
              <button data-action="pdp-inc" aria-label="Increase quantity">${icon('plus')}</button>
            </div>
            <button class="btn" data-action="add-qty" data-slug="${esc(item.slug)}" ${item.inStock ? '' : 'disabled'}>
              ${esc(config.labels.addToCart)} ${icon('arrow')}
            </button>
          </div>
          <p class="pdp-note">${isCart ? 'Taxes calculated at checkout. Free shipping over ' + money(Number(config.commerce?.freeShippingCents || 7500)) + '.' : 'No payment is taken online. The team confirms availability before anything is charged.'}</p>
          <div class="accordion">
            <details open>
              <summary>Details ${icon('chevron')}</summary>
              <div class="acc-body">${esc(item.details || item.description)}</div>
            </details>
            ${Object.keys(item.attributes || {}).length ? `
            <details>
              <summary>Specifications ${icon('chevron')}</summary>
              <div class="acc-body">
                ${Object.entries(item.attributes).map(([k, v]) => `<div class="row" style="justify-content:space-between;gap:20px;padding:5px 0"><span>${esc(labelFor(k))}</span><strong style="font-weight:600">${esc(v)}</strong></div>`).join('')}
              </div>
            </details>` : ''}
            <details>
              <summary>${isCart ? 'Shipping & returns' : 'Before you book'} ${icon('chevron')}</summary>
              <div class="acc-body">${isCart
                ? 'Dispatched within one working day. Delivery in 2–5 working days. Unused items can be returned within 30 days.'
                : 'This is a request, not a confirmed booking. The team will contact you to confirm the time and any preparation needed.'}</div>
            </details>
          </div>
          <div class="pdp-meta">
            <div><span>Reference</span><dd>${esc(item.sku || item.slug)}</dd></div>
            <div><span>Collection</span><dd>${esc(item.categoryName)}</dd></div>
            <div><span>Availability</span><dd>${item.inStock ? `${item.stock} available` : 'Unavailable'}</dd></div>
          </div>
          <p class="pdp-note">${esc(config.demoNotice || '')}</p>
        </div>
      </div>
      ${related.length ? `
      <section class="section">
        <div class="section-head"><div class="stack"><span class="eyebrow">You may also like</span><h2 class="section-title">From the same collection</h2></div><a class="section-link" href="${shopHref({ category: item.category, q: null })}">See all ${icon('arrow')}</a></div>
        <div class="product-grid">${related.map(productCard).join('')}</div>
      </section>` : ''}
    </div>
  </div>`;
}

function labelFor(key) {
  const field = (config.fields || []).find((f) => f.key === key);
  if (field) return field.label;
  return key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

/* --------------------------------- cart ---------------------------------- */

function cartView() {
  if (!state.cart.length) {
    return `<div class="container"><div class="empty" style="margin-top:48px">
      <h1>Your ${esc(config.labels.cart.toLowerCase())} is empty</h1>
      <p>${isCart ? 'Add a few things you like and they will show up here.' : `Choose a ${esc(config.labels.item.toLowerCase())} and start a request.`}</p>
      <a class="btn btn--dark" href="#/shop">Browse ${esc(config.labels.catalog.toLowerCase())}</a>
    </div></div>`;
  }
  const subtotal = cartSubtotal();
  const shipping = shippingFor(subtotal);
  return `
  <div class="page">
    <div class="container">
      <nav class="breadcrumb" style="padding-top:22px"><a href="#/">Home</a><span>/</span><span>${esc(config.labels.cart)}</span></nav>
      <div class="shop-title-row" style="margin-bottom:24px"><h1 style="font-size:clamp(2rem,4vw,3rem)">Your ${esc(config.labels.cart.toLowerCase())}</h1><span class="muted">${cartCount()} ${cartCount() === 1 ? 'item' : 'items'}</span></div>
      <div class="cart-layout">
        <div class="cart-lines">
          ${state.cart.map((line) => `
            <div class="line-item">
              <div class="line-img"><img src="/${esc(line.image)}" alt="" width="96" height="112"></div>
              <div class="line-info">
                <h4><a href="#/product/${encodeURIComponent(line.slug)}">${esc(line.name)}</a></h4>
                <span class="muted">${money(line.priceCents)} each</span>
                <div class="line-qty">
                  <button data-action="dec" data-slug="${esc(line.slug)}" aria-label="Decrease quantity">${icon('minus')}</button>
                  <span>${line.qty}</span>
                  <button data-action="inc" data-slug="${esc(line.slug)}" aria-label="Increase quantity">${icon('plus')}</button>
                </div>
              </div>
              <div class="line-end">
                <strong>${money(line.priceCents * line.qty)}</strong>
                <button class="line-remove" data-action="remove" data-slug="${esc(line.slug)}">Remove</button>
              </div>
            </div>`).join('')}
        </div>
        <aside class="summary-card">
          <h3>Summary</h3>
          <div class="summary-row"><span>Subtotal</span><strong>${money(subtotal)}</strong></div>
          ${isCart ? `<div class="summary-row"><span>Shipping</span><span>${shipping === 0 ? 'Free' : money(shipping)}</span></div>` : '<div class="summary-row"><span>Payment</span><span>On confirmation</span></div>'}
          <div class="summary-row summary-row--total"><span>Total</span><span>${money(subtotal + shipping)}</span></div>
          <a class="btn btn--block" href="#/checkout">${esc(isCart ? 'Continue to checkout' : config.labels.checkout)} ${icon('arrow')}</a>
          <a class="btn btn--ghost btn--block btn--sm" href="#/shop">Continue browsing</a>
          <p class="help">${isCart ? 'Secure checkout · demo payment mode' : 'No payment taken online'}</p>
        </aside>
      </div>
    </div>
  </div>`;
}

/* ------------------------------- checkout -------------------------------- */

function checkoutView() {
  if (!state.cart.length) {
    return `<div class="container"><div class="empty" style="margin-top:48px"><h1>Nothing to check out</h1><p>Your ${esc(config.labels.cart.toLowerCase())} is empty.</p><a class="btn btn--dark" href="#/shop">Browse ${esc(config.labels.catalog.toLowerCase())}</a></div></div>`;
  }
  const subtotal = cartSubtotal();
  const shipping = shippingFor(subtotal);
  const fieldLabel = isCart ? 'Delivery address' : 'Preferred date or location';
  return `
  <div class="page">
    <div class="container">
      <nav class="breadcrumb" style="padding-top:22px"><a href="#/">Home</a><span>/</span><a href="#/cart">${esc(config.labels.cart)}</a><span>/</span><span>${esc(config.labels.checkout)}</span></nav>
      <div class="checkout-grid">
        <form class="form-card" data-form="checkout" novalidate>
          <div class="row" style="justify-content:space-between">
            <h1 style="font-size:clamp(1.8rem,3.4vw,2.4rem)">${esc(config.labels.checkout)}</h1>
            ${state.user ? `<span class="pill pill--ok">${icon('check')} ${esc(state.user.name)}</span>` : '<a class="text-link small" href="#/account">Sign in</a>'}
          </div>
          <div class="form-error" data-form-error role="alert" hidden></div>
          <div>
            <div class="form-section-title" style="margin-bottom:14px"><span>1</span> Contact</div>
            <div class="form-grid">
              <div class="field"><label for="co-name">Full name</label><input class="input" id="co-name" name="customerName" autocomplete="name" required value="${esc(state.user?.name || '')}"></div>
              <div class="field"><label for="co-email">Email</label><input class="input" id="co-email" name="email" type="email" autocomplete="email" required value="${esc(state.user?.email || '')}"></div>
              <div class="field field--full"><label for="co-phone">Phone <span class="muted small">(optional)</span></label><input class="input" id="co-phone" name="phone" type="tel" autocomplete="tel"></div>
            </div>
          </div>
          <div>
            <div class="form-section-title" style="margin-bottom:14px"><span>2</span> ${isCart ? 'Delivery' : 'Request details'}</div>
            <div class="form-grid">
              <div class="field field--full"><label for="co-address">${fieldLabel} ${isCart ? '' : '<span class="muted small">(optional)</span>'}</label>
                ${isCart
                  ? '<textarea class="textarea" id="co-address" name="address" autocomplete="street-address" required placeholder="Street, city, postcode, country"></textarea>'
                  : '<input class="input" id="co-address" name="address" placeholder="e.g. Tuesday afternoon, or main clinic">'}
              </div>
              <div class="field field--full"><label for="co-notes">${esc(config.requestNote)}</label><textarea class="textarea" id="co-notes" name="notes" maxlength="1000" placeholder="Anything we should know?"></textarea></div>
            </div>
          </div>
          <div>
            <div class="form-section-title" style="margin-bottom:14px"><span>3</span> ${isCart ? 'Payment' : 'Confirmation'}</div>
            <div class="pay-note">${icon(isCart ? 'shield' : 'clock')}<div>${esc(config.payment.note)} ${isCart ? 'No card details are collected in this demo.' : 'The team will confirm your slot by email.'}</div></div>
          </div>
          <button class="btn btn--block" type="submit" data-submit>${esc(isCart ? 'Place order' : 'Send request')} · ${money(subtotal + shipping)}</button>
          <p class="help" style="text-align:center">By continuing you agree to the demo terms. No charge will be made.</p>
        </form>
        <aside class="summary-card">
          <div class="row" style="justify-content:space-between"><h3>${esc(isCart ? 'Your order' : 'Your request')}</h3><a class="small muted" href="#/cart">Edit</a></div>
          <div class="summary-items">
            ${state.cart.map((line) => `<div class="summary-item"><img src="/${esc(line.image)}" alt=""><div class="grow"><strong>${esc(line.name)}</strong><span>${line.qty} × ${money(line.priceCents)}</span></div><strong>${money(line.qty * line.priceCents)}</strong></div>`).join('')}
          </div>
          <hr class="hr">
          <div class="summary-row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
          ${isCart ? `<div class="summary-row"><span>Shipping</span><span>${shipping === 0 ? 'Free' : money(shipping)}</span></div>` : ''}
          <div class="summary-row summary-row--total"><span>${isCart ? 'Total' : 'Estimated total'}</span><span>${money(subtotal + shipping)}</span></div>
          <div class="notice small">${icon('shield')} Demo mode: orders are recorded in the local database. Connect your own payment provider to take real payments.</div>
        </aside>
      </div>
    </div>
  </div>`;
}

/* ------------------------------ confirmation ----------------------------- */

async function findOrder(reference) {
  const stored = sessionStorage.getItem(`umb-order:${reference}`);
  if (stored) { try { return JSON.parse(stored); } catch { /* ignore */ } }
  if (state.user) {
    try {
      const { orders } = await api('/api/account/orders');
      const hit = orders.find((o) => o.reference === reference);
      if (hit) return hit;
    } catch { /* ignore */ }
  }
  const err = new Error('Order not found in this session. Use “Track” with the email used at checkout.');
  err.status = 404;
  throw err;
}

function confirmationView(order) {
  return `
  <div class="page">
    <div class="container success">
      <span class="success-icon">${icon('check')}</span>
      <div>
        <span class="eyebrow">${isCart ? 'Order received' : 'Request received'}</span>
        <h1 style="font-size:clamp(2rem,4vw,3rem);margin-top:6px">Thank you, ${esc(order.customerName.split(' ')[0])}.</h1>
        <p class="lede" style="margin-inline:auto">${isCart ? 'We have recorded your order. A confirmation is shown below for your records.' : 'Your request is in. The team will be in touch to confirm the details.'}</p>
      </div>
      ${orderCard(order)}
      <div class="row" style="flex-wrap:wrap;justify-content:center">
        <a class="btn btn--ghost" href="#/shop">Continue browsing</a>
        <a class="btn btn--dark" href="#/track">${esc(config.labels.track)}</a>
      </div>
    </div>
  </div>`;
}

function orderCard(order) {
  return `
    <div class="order-card">
      <div class="order-row-head">
        <div><span class="eyebrow">Reference</span><h3 style="margin-top:2px">${esc(order.reference)}</h3></div>
        <span class="pill pill--${statusMeta(config.statuses, order.status).tone}">${esc(statusMeta(config.statuses, order.status).label)}</span>
      </div>
      <dl class="kvs">
        <div class="kv"><dt>Placed</dt><dd>${formatDate(order.createdAt, LOCALE)}</dd></div>
        <div class="kv"><dt>Email</dt><dd style="font-weight:500;word-break:break-all">${esc(order.email)}</dd></div>
        <div class="kv"><dt>Total</dt><dd>${money(order.totalCents)}</dd></div>
        <div class="kv"><dt>${isCart ? 'Ship to' : 'Notes'}</dt><dd style="font-weight:500">${esc((isCart ? order.address : order.notes) || '—')}</dd></div>
      </dl>
      <hr class="hr">
      <div class="stack">
        ${order.items.map((i) => `<div class="summary-row"><span>${esc(i.name)} <span class="muted">× ${i.qty}</span></span><span>${money(i.unitPriceCents * i.qty)}</span></div>`).join('')}
        <div class="summary-row"><span>Subtotal</span><span>${money(order.subtotalCents)}</span></div>
        ${order.shippingCents ? `<div class="summary-row"><span>Shipping</span><span>${money(order.shippingCents)}</span></div>` : ''}
        <div class="summary-row summary-row--total"><span>Total</span><span>${money(order.totalCents)}</span></div>
      </div>
      <hr class="hr">
      <div>
        <span class="eyebrow">Progress</span>
        <div class="timeline" style="margin-top:12px">${timelineFor(order)}</div>
      </div>
    </div>`;
}

function timelineFor(order) {
  const bad = ['cancelled', 'refunded', 'declined', 'lost', 'no-show'];
  if (bad.includes(order.status)) {
    return `<div class="timeline-step is-current"><span class="timeline-dot">${icon('close')}</span><div><strong>${esc(statusMeta(config.statuses, order.status).label)}</strong><span>Updated ${formatDate(order.updatedAt, LOCALE)}. Contact support if you need help.</span></div></div>`;
  }
  const steps = config.statuses.filter((s) => !bad.includes(s.id));
  const currentIndex = Math.max(0, steps.findIndex((s) => s.id === order.status));
  return steps.map((s, i) => {
    const done = i < currentIndex;
    const current = i === currentIndex;
    return `<div class="timeline-step ${done ? 'is-done' : ''} ${current ? 'is-current' : ''}">
      <span class="timeline-dot">${done ? icon('check') : ''}</span>
      <div><strong>${esc(s.label)}</strong><span>${current ? 'Current status' : done ? 'Complete' : 'Pending'}</span></div>
    </div>`;
  }).join('');
}

/* --------------------------------- track --------------------------------- */

function trackView() {
  return `
  <div class="page">
    <div class="container" style="max-width:720px">
      <div class="account-wrap">
        <span class="eyebrow">Status</span>
        <h1 style="margin:6px 0 10px">${esc(config.labels.track)}</h1>
        <p class="lede">Enter your reference and the email used when the request was made.</p>
        <form class="form-card" data-form="track" style="margin-top:24px" novalidate>
          <div class="form-error" data-form-error role="alert" hidden></div>
          <div class="form-grid">
            <div class="field"><label for="track-ref">Reference</label><input class="input" id="track-ref" name="reference" placeholder="e.g. ${esc(config.orderPrefix)}-XXXXXX" required autocomplete="off"></div>
            <div class="field"><label for="track-email">Email</label><input class="input" id="track-email" name="email" type="email" required autocomplete="email"></div>
          </div>
          <button class="btn" type="submit">Find ${esc(config.labels.order.toLowerCase())} ${icon('arrow')}</button>
        </form>
        <div id="track-result" style="margin-top:26px"></div>
      </div>
    </div>
  </div>`;
}

function renderTrackResult(order) {
  const el = document.getElementById('track-result');
  if (!el) return;
  el.innerHTML = orderCard(order);
}

/* -------------------------------- account -------------------------------- */

async function accountData() {
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
  } catch {
    state.user = null;
  }
  if (!state.user) return { user: null, orders: [] };
  const { orders } = await api('/api/account/orders');
  for (const order of orders.slice(0, 10)) {
    sessionStorage.setItem(`umb-order:${order.reference}`, JSON.stringify(order));
  }
  return { user: state.user, orders };
}

function accountView({ user, orders }) {
  if (!user) {
    return `
    <div class="page"><div class="container account-wrap">
      <span class="eyebrow">Your account</span>
      <h1 style="margin-top:6px">${state.authTab === 'register' ? 'Create an account' : 'Welcome back'}</h1>
      <div class="tabs" style="margin-top:20px" role="tablist">
        <button class="tab ${state.authTab === 'login' ? 'is-active' : ''}" data-action="auth-tab" data-tab="login" role="tab" aria-selected="${state.authTab === 'login'}">Sign in</button>
        <button class="tab ${state.authTab === 'register' ? 'is-active' : ''}" data-action="auth-tab" data-tab="register" role="tab" aria-selected="${state.authTab === 'register'}">Create account</button>
      </div>
      <form class="auth-card" data-form="${state.authTab}" novalidate>
        <div class="form-error" data-form-error role="alert" hidden></div>
        ${state.authTab === 'register' ? '<div class="field"><label for="ac-name">Full name</label><input class="input" id="ac-name" name="name" autocomplete="name" required></div>' : ''}
        <div class="field"><label for="ac-email">Email</label><input class="input" id="ac-email" name="email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="ac-password">Password</label><input class="input" id="ac-password" name="password" type="password" autocomplete="${state.authTab === 'register' ? 'new-password' : 'current-password'}" required minlength="${state.authTab === 'register' ? 8 : 1}">
          <span class="help">${state.authTab === 'register' ? 'At least 8 characters.' : ''}</span>
        </div>
        <button class="btn btn--block" type="submit">${state.authTab === 'register' ? 'Create account' : 'Sign in'} ${icon('arrow')}</button>
        <p class="help" style="text-align:center">${state.authTab === 'login' ? 'New here? Choose “Create account” above.' : 'Already have an account? Sign in above.'}</p>
      </form>
    </div></div>`;
  }
  return `
  <div class="page"><div class="container account-wrap">
    <div class="account-head">
      <div class="row" style="gap:14px">
        <span class="avatar">${esc(initials(user.name))}</span>
        <div><span class="eyebrow">Signed in</span><h1 style="font-size:clamp(1.7rem,3vw,2.3rem);margin-top:2px">${esc(user.name)}</h1><span class="muted small">${esc(user.email)}</span></div>
      </div>
      <div class="row">
        ${['owner', 'admin', 'staff', 'viewer'].includes(user.role) ? '<a class="btn btn--ghost btn--sm" href="/admin">Admin console</a>' : ''}
        <button class="btn btn--ghost btn--sm" data-action="logout">${icon('logout')} Sign out</button>
      </div>
    </div>
    <div class="section-head" style="margin-bottom:16px"><div class="stack"><span class="eyebrow">History</span><h2 class="section-title" style="font-size:1.7rem">Your ${esc(config.labels.orders.toLowerCase())}</h2></div><span class="muted small">${orders.length} total</span></div>
    <div class="stack" style="gap:12px">
      ${orders.length ? orders.map((o) => `
        <div class="order-row">
          <div class="order-row-head">
            <div><strong>${esc(o.reference)}</strong> <span class="muted small">· ${formatDate(o.createdAt, LOCALE)}</span></div>
            <div class="row"><span class="pill pill--${statusMeta(config.statuses, o.status).tone}">${esc(statusMeta(config.statuses, o.status).label)}</span><strong>${money(o.totalCents)}</strong></div>
          </div>
          <div class="order-row-items">${o.items.map((i) => `${esc(i.name)} × ${i.qty}`).join(' · ')}</div>
          <div><a class="text-link small" href="#/order/${encodeURIComponent(o.reference)}">View ${esc(config.labels.order.toLowerCase())} ${icon('arrow')}</a></div>
        </div>`).join('') : `
        <div class="empty"><h3>No ${esc(config.labels.orders.toLowerCase())} yet</h3><p>When you place a request it will appear here.</p><a class="btn btn--dark btn--sm" href="#/shop">Start browsing</a></div>`}
    </div>
  </div></div>`;
}

/* ------------------------------ interactions ----------------------------- */

async function submitNewsletter(form) {
  const msg = form.querySelector('[data-msg]');
  const email = form.querySelector('[name="email"]')?.value || '';
  try {
    await api('/api/newsletter', { method: 'POST', body: { email } });
    if (msg) msg.textContent = 'You are on the list. Thank you.';
    form.reset();
    toast('Subscribed. Welcome aboard.');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    else toast(err.message, 'error');
  }
}

async function submitCheckout(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  const button = form.querySelector('[data-submit]');
  const errorBox = form.querySelector('[data-form-error]');
  const fail = (message) => {
    if (errorBox) { errorBox.hidden = false; errorBox.textContent = message; errorBox.className = 'form-error notice'; errorBox.focus(); }
    else toast(message, 'error');
  };
  if (!String(data.customerName || '').trim() || String(data.customerName).trim().length < 2) return fail('Please enter your full name.');
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(data.email || ''))) return fail('Please enter a valid email address.');
  if (isCart && String(data.address || '').trim().length < 5) return fail('Please enter a delivery address.');
  if (!state.cart.length) return fail('Your selection is empty.');

  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const { order } = await api('/api/orders', {
      method: 'POST',
      body: {
        customerName: data.customerName,
        email: data.email,
        phone: data.phone || '',
        address: data.address || '',
        notes: data.notes || '',
        items: state.cart.map((l) => ({ slug: l.slug, qty: l.qty })),
      },
    });
    sessionStorage.setItem(`umb-order:${order.reference}`, JSON.stringify(order));
    saveCart([]);
    state.cartOpen = false;
    renderDrawer();
    navigate(`#/order/${encodeURIComponent(order.reference)}`);
  } catch (err) {
    fail(err.message);
    button.disabled = false;
    button.textContent = `${isCart ? 'Place order' : 'Send request'} · ${money(cartSubtotal() + shippingFor(cartSubtotal()))}`;
  }
}

async function submitTrack(form) {
  const data = Object.fromEntries(new FormData(form).entries());
  const errorBox = form.querySelector('[data-form-error]');
  const result = document.getElementById('track-result');
  try {
    const { order } = await api(`/api/orders/lookup?reference=${encodeURIComponent(data.reference || '')}&email=${encodeURIComponent(data.email || '')}`);
    sessionStorage.setItem(`umb-order:${order.reference}`, JSON.stringify(order));
    if (errorBox) errorBox.hidden = true;
    renderTrackResult(order);
  } catch (err) {
    if (result) result.innerHTML = '';
    if (errorBox) { errorBox.hidden = false; errorBox.textContent = err.message; errorBox.className = 'form-error notice'; }
  }
}

async function submitAuth(form, mode) {
  const data = Object.fromEntries(new FormData(form).entries());
  const errorBox = form.querySelector('[data-form-error]');
  try {
    const body = mode === 'register'
      ? { name: data.name, email: data.email, password: data.password }
      : { email: data.email, password: data.password };
    const res = await api(`/api/auth/${mode}`, { method: 'POST', body });
    state.user = res.user;
    toast(mode === 'register' ? 'Account created. Welcome.' : `Welcome back, ${res.user.name.split(' ')[0]}.`);
    route();
  } catch (err) {
    if (errorBox) { errorBox.hidden = false; errorBox.textContent = err.message; errorBox.className = 'form-error notice'; }
    else toast(err.message, 'error');
  }
}

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.form;
  if (kind === 'search') {
    const q = new FormData(form).get('q');
    navigate(q ? `#/shop?q=${encodeURIComponent(q)}` : '#/shop');
    return;
  }
  if (kind === 'newsletter') return submitNewsletter(form);
  if (kind === 'checkout') return submitCheckout(form);
  if (kind === 'track') return submitTrack(form);
  if (kind === 'login' || kind === 'register') return submitAuth(form, kind);
  if (kind === 'filters') {
    const data = Object.fromEntries(new FormData(form).entries());
    const p = new URLSearchParams(state.route.params);
    for (const key of ['min', 'max']) {
      if (String(data[key] || '').trim()) p.set(key, String(data[key]).trim());
      else p.delete(key);
    }
    p.delete('page');
    navigate(`#/shop?${p}`);
    return;
  }
  return undefined;
});

document.addEventListener('change', (event) => {
  const el = event.target;
  if (el.matches('[data-action="sort"]')) {
    const p = new URLSearchParams(state.route.params);
    if (el.value && el.value !== 'featured') p.set('sort', el.value); else p.delete('sort');
    p.delete('page');
    navigate(`#/shop?${p}`);
  }
});

document.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  const slug = target.dataset.slug;

  if (action === 'menu') {
    const nav = document.getElementById('mobile-nav');
    const open = nav?.classList.toggle('is-open');
    target.setAttribute('aria-expanded', String(Boolean(open)));
    return;
  }
  if (action === 'search') {
    const bar = document.getElementById('search-bar');
    const open = bar?.classList.toggle('is-open');
    if (open) document.getElementById('site-search')?.focus();
    return;
  }
  if (action === 'close-search') { document.getElementById('search-bar')?.classList.remove('is-open'); return; }
  if (action === 'cart') { openDrawer(); return; }
  if (action === 'close-cart') { closeDrawer(); return; }
  if (action === 'toggle-filters') { document.getElementById('filters')?.classList.toggle('is-open'); return; }
  if (action === 'retry') { route(); return; }
  if (action === 'load-more') { loadMore(); return; }
  if (action === 'add') {
    const product = await fetchItem(slug);
    if (product) addToCart(product);
    return;
  }
  if (action === 'add-qty') {
    const input = document.querySelector('[data-qty-widget] input');
    const qty = clamp(Number(input?.value) || 1, 1, 99);
    const product = await fetchItem(slug);
    if (product) addToCart(product, qty);
    return;
  }
  if (action === 'pdp-inc' || action === 'pdp-dec') {
    const input = document.querySelector('[data-qty-widget] input');
    if (!input) return;
    const max = Number(input.max) || 99;
    input.value = String(clamp((Number(input.value) || 1) + (action === 'pdp-inc' ? 1 : -1), 1, max));
    return;
  }
  if (action === 'inc' || action === 'dec') { updateQty(slug, action === 'inc' ? 1 : -1); return; }
  if (action === 'remove') { removeLine(slug); return; }
  if (action === 'auth-tab') { state.authTab = target.dataset.tab; route(); return; }
  if (action === 'logout') {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    state.user = null;
    toast('Signed out.');
    route();
    return;
  }
});

async function fetchItem(slug) {
  try {
    const { item } = await api(`/api/items/${encodeURIComponent(slug)}`);
    return item;
  } catch (err) {
    toast(err.message, 'error');
    return null;
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (state.cartOpen) { closeDrawer(); return; }
  document.getElementById('search-bar')?.classList.remove('is-open');
  document.getElementById('mobile-nav')?.classList.remove('is-open');
  document.getElementById('filters')?.classList.remove('is-open');
});

/* --------------------------------- boot ---------------------------------- */

async function boot() {
  renderDemoBar();
  renderHeader();
  renderFooter();
  paintCartCount();
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    renderHeader();
  } catch { /* anonymous */ }
  window.addEventListener('hashchange', route);
  await route();
  if (!location.hash) history.replaceState(null, '', '#/');
}

boot();
