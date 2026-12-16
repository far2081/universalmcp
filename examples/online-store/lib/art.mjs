/**
 * Original, deterministic SVG artwork generator.
 *
 * All output is generated from geometry and hashed seeds: no third-party
 * images, fonts or paid assets. Every file written by scripts/images.mjs is
 * recorded in public/images/manifest.json with its license.
 */

export const MOTIFS = ['bottle', 'mug', 'lamp', 'chair', 'bag', 'shoe', 'phone', 'plant', 'box', 'book', 'gear', 'pill', 'dish', 'laptop', 'tool'];

export function hashSeed(text) {
  let h = 2166136261 >>> 0;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function rng(seed) {
  let a = hashSeed(seed);
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function motifFor(seed, allowed = MOTIFS) {
  const list = allowed && allowed.length ? allowed.filter((m) => MOTIFS.includes(m)) : MOTIFS;
  return list[hashSeed(seed) % list.length] || 'box';
}

/* ---------------------------- colour utils ---------------------------- */

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

export function hexToHsl(hex) {
  const m = /^#?([a-f0-9]{6})$/i.exec(hex || '');
  if (!m) return { h: 20, s: 55, l: 40 };
  const int = parseInt(m[1], 16);
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100 };
}

export function hsl(h, s, l) {
  return `hsl(${((h % 360) + 360) % 360} ${clamp(s, 0, 100).toFixed(1)}% ${clamp(l, 0, 100).toFixed(1)}%)`;
}

function palette(theme, rand) {
  const base = hexToHsl(theme?.accent || '#b4451f');
  const shift = (rand() * 44) - 22;
  const h = base.h + shift;
  const s = clamp(base.s * (0.75 + rand() * 0.35), 22, 78);
  return {
    h,
    bg1: hsl(h + 12, clamp(s * 0.42, 12, 38), 94),
    bg2: hsl(h - 6, clamp(s * 0.52, 14, 45), 88),
    shape: hsl(h, s, 33 + rand() * 10),
    shapeDark: hsl(h - 8, s, 22 + rand() * 6),
    shapeLight: hsl(h + 10, s * 0.85, 55 + rand() * 10),
    accent: hsl(h + (rand() > 0.5 ? 14 : -18), Math.min(82, s + 18), 46),
    cream: hsl(h + 24, 26, 96),
    ink: hsl(h + 16, 16, 18),
    shadow: hsl(h, 34, 22),
  };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rr = (x, y, w, h, r, fill, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" ${extra}/>`;

/* ------------------------------- motifs ------------------------------- */

function drawBottle(p) {
  return `
    ${circle(400, 250, 120, p.shapeLight, 'opacity="0.22"')}
    ${rr(368, 196, 64, 34, 10, p.shapeDark)}
    ${rr(374, 224, 52, 58, 12, p.shapeLight)}
    <path d="M336 288c0-26 18-40 42-44h44c24 4 42 18 42 44v216c0 44-28 58-64 58s-64-14-64-58Z" fill="${p.shape}"/>
    <path d="M350 302c0-14 10-24 24-26h22c-6 60-6 210 2 262-28-6-48-20-48-34Z" fill="${p.cream}" opacity="0.28"/>
    ${rr(330, 372, 140, 106, 8, p.cream)}
    ${rr(352, 398, 96, 8, 4, p.ink, 'opacity="0.75"')}
    ${rr(352, 418, 62, 6, 3, p.ink, 'opacity="0.35"')}
    ${rr(352, 436, 78, 6, 3, p.ink, 'opacity="0.2"')}
    <path d="M354 300c6-10 16-16 28-18" stroke="${p.cream}" stroke-width="10" stroke-linecap="round" opacity="0.5" fill="none"/>`;
}

function drawMug(p) {
  return `
    ${circle(430, 330, 140, p.shapeLight, 'opacity="0.2"')}
    <path d="M496 340h34c30 0 54 24 54 54v22c0 30-24 54-54 54h-38" fill="none" stroke="${p.shape}" stroke-width="34" stroke-linecap="round"/>
    <path d="M288 306h218v168c0 40-30 66-74 66h-70c-44 0-74-26-74-66Z" fill="${p.shape}"/>
    <ellipse cx="397" cy="306" rx="109" ry="26" fill="${p.shapeLight}"/>
    <ellipse cx="397" cy="306" rx="92" ry="18" fill="${p.shapeDark}" opacity="0.55"/>
    <path d="M288 330c0 70 0 120 2 148 20 18 52 24 84 24" fill="none" stroke="${p.cream}" stroke-width="14" opacity="0.22"/>
    <path d="M330 250c-18-24 14-38 4-64" stroke="${p.cream}" stroke-width="9" fill="none" stroke-linecap="round" opacity="0.65"/>
    <path d="M392 238c-18-24 14-38 4-64" stroke="${p.cream}" stroke-width="9" fill="none" stroke-linecap="round" opacity="0.5"/>
    <path d="M452 254c-16-22 12-34 4-58" stroke="${p.cream}" stroke-width="8" fill="none" stroke-linecap="round" opacity="0.4"/>`;
}

function drawLamp(p) {
  return `
    ${circle(400, 330, 205, p.accent, 'opacity="0.16"')}
    ${rr(392, 330, 16, 218, 8, p.shapeDark)}
    <ellipse cx="400" cy="566" rx="120" ry="22" fill="${p.shapeDark}"/>
    <ellipse cx="400" cy="556" rx="104" ry="16" fill="${p.shape}"/>
    <path d="M300 214h200l54 168c-58 22-250 22-308 0Z" fill="${p.shape}"/>
    <path d="M300 214h200l16 50H284Z" fill="${p.cream}" opacity="0.2"/>
    <path d="M318 380c46 10 118 10 164 0l-6 18c-46 12-106 12-152 0Z" fill="${p.cream}" opacity="0.55"/>
    ${circle(400, 300, 12, p.accent)}`;
}

function drawChair(p) {
  return `
    ${circle(410, 320, 160, p.shapeLight, 'opacity="0.18"')}
    <path d="M292 250c0-26 18-44 44-44h128c26 0 44 18 44 44v150H292Z" fill="${p.shape}"/>
    <path d="M318 246h164v118H318Z" fill="${p.cream}" opacity="0.22"/>
    ${rr(276, 400, 248, 44, 18, p.shapeLight)}
    <path d="M300 444h12l-14 130h-10Z" fill="${p.shapeDark}"/>
    <path d="M488 444h12l14 130h-10Z" fill="${p.shapeDark}"/>
    <path d="M344 444h10l-6 118h-10Z" fill="${p.shapeDark}" opacity="0.8"/>
    <path d="M446 444h10l6 118h-10Z" fill="${p.shapeDark}" opacity="0.8"/>
    <path d="M300 332h192" stroke="${p.shapeDark}" stroke-width="10" opacity="0.35"/>`;
}

function drawBag(p) {
  return `
    ${circle(400, 340, 170, p.shapeLight, 'opacity="0.16"')}
    <path d="M312 330h176l30 262H282Z" fill="${p.shape}"/>
    <path d="M312 330h176l6 52H306Z" fill="${p.shapeDark}" opacity="0.45"/>
    <path d="M346 340v-34c0-36 24-62 54-62s54 26 54 62v34" fill="none" stroke="${p.shapeDark}" stroke-width="18" stroke-linecap="round"/>
    <path d="M300 420h200" stroke="${p.cream}" stroke-width="4" opacity="0.3"/>
    ${rr(466, 402, 26, 34, 6, p.accent)}
    <path d="M310 500c60 14 122 14 180 0" stroke="${p.cream}" stroke-width="6" opacity="0.16" fill="none"/>`;
}

function drawShoe(p) {
  return `
    ${circle(420, 350, 175, p.shapeLight, 'opacity="0.16"')}
    <path d="M250 470c0-42 24-60 66-72l86-24c34-10 46-42 82-42 44 0 62 40 86 70l44 54c22 28 6 70-32 74l-268 14c-42 2-64-30-64-74Z" fill="${p.shape}"/>
    <path d="M246 476h352c6 26-14 46-44 48l-258 12c-36 2-52-24-50-60Z" fill="${p.cream}"/>
    <path d="M262 492h320" stroke="${p.shapeDark}" stroke-width="8" opacity="0.25"/>
    <path d="M380 360l-22 66M426 346l-20 70M470 354l-14 62" stroke="${p.cream}" stroke-width="9" stroke-linecap="round" opacity="0.75"/>
    <path d="M330 452c70 20 172 20 250 4" stroke="${p.shapeDark}" stroke-width="7" fill="none" opacity="0.25"/>`;
}

function drawPhone(p) {
  return `
    ${circle(400, 380, 170, p.shapeLight, 'opacity="0.16"')}
    ${rr(314, 186, 172, 412, 30, p.shapeDark)}
    ${rr(326, 210, 148, 358, 20, p.shape)}
    ${circle(400, 202, 5, p.cream, 'opacity="0.5"')}
    ${rr(352, 240, 96, 12, 6, p.cream, 'opacity="0.4"')}
    ${rr(352, 268, 58, 8, 4, p.cream, 'opacity="0.25"')}
    <path d="M348 470c30 18 74 18 104 0" stroke="${p.cream}" stroke-width="10" fill="none" stroke-linecap="round" opacity="0.35"/>
    ${rr(504, 270, 8, 54, 4, p.shapeDark)}`;
}

function drawPlant(p) {
  return `
    ${circle(410, 300, 170, p.shapeLight, 'opacity="0.14"')}
    <path d="M400 470V300" stroke="${p.shapeDark}" stroke-width="10"/>
    <ellipse cx="330" cy="320" rx="64" ry="34" fill="${p.shape}" transform="rotate(-28 330 320)"/>
    <ellipse cx="474" cy="290" rx="70" ry="36" fill="${p.shapeLight}" transform="rotate(26 474 290)"/>
    <ellipse cx="360" cy="240" rx="60" ry="32" fill="${p.shape}" transform="rotate(-48 360 240)"/>
    <ellipse cx="450" cy="356" rx="58" ry="30" fill="${p.shapeLight}" transform="rotate(40 450 356)"/>
    <path d="M300 470h208l-24 128H324Z" fill="${p.shapeDark}"/>
    <path d="M310 502h188" stroke="${p.cream}" stroke-width="6" opacity="0.3"/>`;
}

function drawBox(p) {
  return `
    ${circle(400, 360, 180, p.shapeLight, 'opacity="0.14"')}
    <path d="M400 250l164 82-164 82-164-82Z" fill="${p.shapeLight}"/>
    <path d="M236 332l164 82v158l-164-82Z" fill="${p.shape}"/>
    <path d="M564 332l-164 82v158l164-82Z" fill="${p.shapeDark}"/>
    <path d="M400 250l30 15v152l-30 15-30-15V265Z" fill="${p.cream}" opacity="0.45"/>
    <path d="M236 332l30 15v158l-30-15Z" fill="${p.cream}" opacity="0.14"/>
    <path d="M330 420l70 35v44l-70-35Z" fill="${p.accent}" opacity="0.8"/>`;
}

function drawBook(p) {
  return `
    ${circle(400, 340, 170, p.shapeLight, 'opacity="0.14"')}
    ${rr(268, 442, 268, 54, 8, p.shapeDark)}
    ${rr(286, 384, 244, 52, 8, p.shape)}
    ${rr(258, 294, 280, 88, 10, p.shapeDark)}
    ${rr(272, 306, 252, 64, 8, p.cream)}
    <path d="M400 306v64" stroke="${p.shape}" stroke-width="6" opacity="0.35"/>
    <path d="M300 330h70M300 348h48" stroke="${p.shape}" stroke-width="6" stroke-linecap="round" opacity="0.4"/>
    <path d="M470 294v-44l-14 18-14-18v44" fill="${p.accent}"/>`;
}

function drawGear(p) {
  let teeth = '';
  for (let i = 0; i < 8; i++) {
    teeth += `<rect x="386" y="206" width="28" height="52" rx="8" fill="${p.shape}" transform="rotate(${i * 45} 400 400)"/>`;
  }
  return `
    ${circle(400, 400, 180, p.shapeLight, 'opacity="0.14"')}
    ${teeth}
    ${circle(400, 400, 128, p.shape)}
    ${circle(400, 400, 104, p.cream)}
    ${circle(400, 400, 62, p.shapeDark)}
    ${circle(400, 400, 34, p.bg1)}
    ${circle(352, 352, 18, p.cream, 'opacity="0.5"')}`;
}

function drawPill(p) {
  return `
    ${circle(400, 360, 170, p.shapeLight, 'opacity="0.14"')}
    <g transform="rotate(-32 400 400)">
      ${rr(300, 330, 200, 140, 70, p.shape)}
      <path d="M400 330h30a70 70 0 0 1 0 140h-30Z" fill="${p.cream}"/>
      <path d="M400 330h30a70 70 0 0 0-30-70Z" fill="${p.cream}" opacity="0"/>
      ${rr(320, 352, 64, 18, 9, p.cream, 'opacity="0.32"')}
    </g>
    ${circle(520, 250, 14, p.accent)}
    ${circle(280, 500, 9, p.accent, 'opacity="0.6"')}`;
}

function drawDish(p) {
  return `
    ${circle(400, 400, 190, p.shapeLight, 'opacity="0.16"')}
    <ellipse cx="400" cy="420" rx="200" ry="128" fill="${p.shapeDark}"/>
    <ellipse cx="400" cy="408" rx="188" ry="118" fill="${p.cream}"/>
    <ellipse cx="400" cy="404" rx="142" ry="86" fill="${p.bg1}"/>
    <ellipse cx="376" cy="392" rx="62" ry="42" fill="${p.shape}" transform="rotate(-14 376 392)"/>
    <ellipse cx="432" cy="414" rx="44" ry="30" fill="${p.accent}" transform="rotate(18 432 414)"/>
    <path d="M330 372c28-24 58-30 88-18" stroke="${p.cream}" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.7"/>
    ${circle(452, 362, 10, p.shapeLight)}
    <path d="M300 470c64 26 138 26 200 4" stroke="${p.shape}" stroke-width="6" fill="none" opacity="0.35"/>`;
}

function drawLaptop(p) {
  return `
    ${circle(400, 340, 180, p.shapeLight, 'opacity="0.14"')}
    ${rr(286, 196, 228, 156, 12, p.shapeDark)}
    ${rr(300, 210, 200, 128, 6, p.shape)}
    ${rr(318, 226, 164, 96, 4, p.cream, 'opacity="0.82"')}
    <path d="M318 300c28-26 50-8 72-28s40 2 60-14" stroke="${p.accent}" stroke-width="7" fill="none" stroke-linecap="round"/>
    <path d="M246 360h308l34 150H212Z" fill="${p.shapeDark}"/>
    <path d="M256 372h288l10 44H246Z" fill="${p.shapeLight}"/>
    ${rr(352, 486, 96, 10, 5, p.cream, 'opacity="0.35"')}`;
}

function drawTool(p) {
  return `
    ${circle(400, 360, 175, p.shapeLight, 'opacity="0.14"')}
    <g transform="rotate(-38 400 400)">
      ${rr(382, 300, 36, 300, 18, p.shape)}
      <path d="M400 250c-44 0-78 34-78 78 0 26 12 48 32 62l-10 34 56 0 56 0-10-34c20-14 32-36 32-62 0-44-34-78-78-78Z" fill="${p.shapeDark}"/>
      <path d="M400 250c22 0 42 8 56 24l-56 56-56-56c14-16 34-24 56-24Z" fill="${p.cream}" opacity="0.2"/>
      ${circle(400, 322, 26, p.bg1)}
    </g>
    ${circle(320, 540, 12, p.accent)}`;
}

const MOTIF_FNS = {
  bottle: drawBottle, mug: drawMug, lamp: drawLamp, chair: drawChair, bag: drawBag,
  shoe: drawShoe, phone: drawPhone, plant: drawPlant, box: drawBox, book: drawBook,
  gear: drawGear, pill: drawPill, dish: drawDish, laptop: drawLaptop, tool: drawTool,
};

/* ------------------------------- scenes ------------------------------- */

function backdrop(size, p, rand, variant) {
  const w = size;
  const h = size;
  const arch = variant === 'arch';
  return `
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    ${circle(w * (0.18 + rand() * 0.1), h * 0.16, w * 0.2, p.cream, 'opacity="0.5"')}
    ${circle(w * (0.82 + rand() * 0.06), h * 0.2, w * 0.09, p.accent, 'opacity="0.18"')}
    ${arch
      ? `<path d="M${w * 0.16} ${h * 0.88}V${h * 0.42}c0-${h * 0.22} ${w * 0.12}-${h * 0.3} ${w * 0.34}-${h * 0.3}s${w * 0.34} ${h * 0.08} ${w * 0.34} ${h * 0.3}v${h * 0.46}Z" fill="${p.cream}" opacity="0.55"/>`
      : `${circle(w * 0.5, h * 0.62, w * 0.31, p.cream, 'opacity="0.5"')}`}
    <ellipse cx="${w * 0.5}" cy="${h * 0.78}" rx="${w * 0.3}" ry="${w * 0.045}" fill="${p.shadow}" opacity="0.14"/>
    <ellipse cx="${w * 0.5}" cy="${h * 0.775}" rx="${w * 0.22}" ry="${w * 0.03}" fill="${p.shadow}" opacity="0.12"/>`;
}

export function renderItemArt({ seed = 'item', motif = 'box', theme = {}, size = 800, title = '' } = {}) {
  const rand = rng(`${seed}:${motif}`);
  const p = palette(theme, rand);
  const variant = rand() > 0.45 ? 'arch' : 'circle';
  const draw = MOTIF_FNS[motif] || MOTIF_FNS.box;
  const scale = 0.9 + rand() * 0.12;
  const rotate = (rand() - 0.5) * 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(title || motif)}">
  <title>${esc(title || `${motif} illustration`)}</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.bg1}"/>
      <stop offset="1" stop-color="${p.bg2}"/>
    </linearGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.28"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="${p.shadow}" flood-opacity="0.2"/>
    </filter>
  </defs>
  ${backdrop(size, p, rand, variant)}
  <g filter="url(#soft)" transform="translate(${size * 0.5} ${size * 0.52}) scale(${scale}) rotate(${rotate}) translate(-400 -400)">
    ${draw(p)}
    <rect width="800" height="800" fill="url(#sheen)" opacity="0.35"/>
  </g>
</svg>`;
}

/** Wider editorial artwork for hero/banner sections. */
export function renderBannerArt({ seed = 'banner', theme = {}, motif = 'lamp', width = 1600, height = 1000, label = 'Editorial illustration' } = {}) {
  const rand = rng(`${seed}:banner`);
  const p = palette(theme, rand);
  const draw = MOTIF_FNS[motif] || MOTIF_FNS.lamp;
  const second = drawGear(p);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(label)}">
  <title>${esc(label)}</title>
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.bg2}"/>
      <stop offset="0.65" stop-color="${p.bg1}"/>
      <stop offset="1" stop-color="${p.cream}"/>
    </linearGradient>
    <filter id="soft" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="24" stdDeviation="28" flood-color="${p.shadow}" flood-opacity="0.22"/>
    </filter>
    <clipPath id="frame"><rect width="${width}" height="${height}" rx="0"/></clipPath>
  </defs>
  <g clip-path="url(#frame)">
    <rect width="${width}" height="${height}" fill="url(#bg)"/>
    <circle cx="${width * 0.82}" cy="${height * 0.2}" r="${height * 0.34}" fill="${p.cream}" opacity="0.7"/>
    <circle cx="${width * 0.12}" cy="${height * 0.84}" r="${height * 0.3}" fill="${p.shapeLight}" opacity="0.16"/>
    <path d="M0 ${height * 0.78}C${width * 0.24} ${height * 0.62} ${width * 0.42} ${height * 0.94} ${width} ${height * 0.7}V${height}H0Z" fill="${p.cream}" opacity="0.5"/>
    <g filter="url(#soft)" transform="translate(${width * 0.63} ${height * 0.5}) scale(0.72) translate(-400 -400)">
      ${draw(p)}
    </g>
    <g opacity="0.9" transform="translate(${width * 0.17} ${height * 0.56}) scale(0.28) translate(-400 -400)">
      ${second}
    </g>
    <g fill="none" stroke="${p.shapeDark}" stroke-width="3" opacity="0.2">
      <path d="M${width * 0.09} ${height * 0.2}h${width * 0.12}"/>
      <path d="M${width * 0.09} ${height * 0.24}h${width * 0.07}"/>
    </g>
    ${circle(width * 0.1, height * 0.32, 8, p.accent)}
    ${circle(width * 0.93, height * 0.76, 14, p.accent, 'opacity="0.55"')}
  </g>
</svg>`;
}

export function renderMonogram({ seed = 'brand', theme = {}, letter = 'A', size = 128 } = {}) {
  const rand = rng(seed);
  const p = palette(theme, rand);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(letter)} monogram">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.shape}"/>
      <stop offset="1" stop-color="${p.shapeDark}"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${size * 0.22}" fill="url(#g)"/>
  <circle cx="${size * 0.78}" cy="${size * 0.22}" r="${size * 0.16}" fill="${p.cream}" opacity="0.16"/>
  <text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" font-family="Georgia, 'Times New Roman', serif" font-size="${size * 0.5}" fill="${p.cream}">${esc(letter)}</text>
</svg>`;
}
