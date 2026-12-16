/**
 * Phase 2B — original theme library.
 *
 * 24 original design directions (3 per archetype). Every direction changes not
 * only the palette but also typography, header/hero/card layout, spacing
 * density, button shape and the admin console treatment. No third-party theme
 * code, fonts, images or trademarks are used: stacks are local system fonts
 * and all previews are rendered from the generated app's own data.
 */
import { ARCHETYPES, ARCHETYPE_ORDER } from './archetypes.mjs';

/* ------------------------------- font stacks ------------------------------ */

const SANS_DEFAULT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';
const SANS_GROTESK = '"Segoe UI Variable", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
const SANS_HUMANIST = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';
const SANS_GEOMETRIC = '"Century Gothic", "Avenir Next", "Trebuchet MS", "Segoe UI", sans-serif';
const SANS_INDUSTRIAL = '"Arial Narrow", "Roboto Condensed", "Segoe UI", Arial, sans-serif';

const DISPLAY_SERIF = '"Iowan Old Style", "Palatino Linotype", Georgia, serif';
const DISPLAY_LITERARY = 'Georgia, "Times New Roman", "Palatino Linotype", serif';
const DISPLAY_EDITORIAL = '"Bodoni MT", "Didot", "Palatino Linotype", Georgia, serif';
const DISPLAY_GROTESK = '"Segoe UI Variable Display", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
const DISPLAY_GEOMETRIC = '"Century Gothic", "Trebuchet MS", "Segoe UI", sans-serif';
const DISPLAY_HUMANIST = '"Trebuchet MS", "Segoe UI", Verdana, sans-serif';
const DISPLAY_INDUSTRIAL = '"Arial Narrow", "Roboto Condensed", "Segoe UI", Arial, sans-serif';
const DISPLAY_CLASSIC_SANS = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

/* --------------------------------- schema --------------------------------- */

export const BASE_THEME_KEYS = Object.freeze([
  'accent', 'accentDeep', 'tint', 'ink', 'muted', 'surface', 'bg', 'line', 'display', 'radius',
]);

export const LAYOUT_OPTIONS = Object.freeze({
  hero: ['split', 'overlay', 'centered', 'compact', 'showcase', 'editorial'],
  header: ['classic', 'centered', 'minimal', 'utility', 'bold'],
  cards: ['editorial', 'borderless', 'elevated', 'framed', 'compact', 'list'],
  categories: ['tiles', 'strip', 'round', 'cards', 'mosaic'],
  promo: ['split', 'inset', 'band', 'quote'],
  density: ['balanced', 'airy', 'compact', 'dense'],
  buttons: ['pill', 'rounded', 'square'],
  type: ['classic', 'literary', 'modern', 'geometric', 'industrial', 'editorial'],
  admin: ['sidebar-dark', 'sidebar-light', 'topbar', 'rail', 'console'],
  adminDensity: ['comfortable', 'compact'],
});

export const BASE_LAYOUT = Object.freeze({
  hero: 'split',
  header: 'classic',
  cards: 'editorial',
  categories: 'tiles',
  promo: 'split',
  density: 'balanced',
  buttons: 'pill',
  type: 'classic',
  admin: 'sidebar-dark',
  adminDensity: 'comfortable',
  maxWidth: 1240,
});

/* -------------------------------- definitions ------------------------------ */

function defineTheme(def) {
  const schema = def.scheme || 'light';
  const tokens = {
    accent: def.accent,
    accentDeep: def.accentDeep,
    tint: def.tint,
    ink: def.ink,
    muted: def.muted,
    surface: def.surface,
    bg: def.bg,
    line: def.line,
    display: def.display,
    sans: def.sans || SANS_DEFAULT,
    radius: def.radius,
    onAccent: def.onAccent || '#ffffff',
    onInk: def.onInk || '#ffffff',
  };
  const layout = { ...BASE_LAYOUT, ...(def.layout || {}) };
  return Object.freeze({
    id: def.id,
    archetype: def.archetype,
    name: def.name,
    tagline: def.tagline,
    description: def.description,
    isDefault: Boolean(def.isDefault),
    scheme: schema,
    tokens: Object.freeze(tokens),
    layout: Object.freeze(layout),
    design: Object.freeze({
      reference: def.design?.reference || `${def.name} (original)`,
      mode: def.design?.mode || 'original',
      notes: def.design?.notes || def.description,
    }),
  });
}

const rawThemes = [
  /* ------------------------------- ecommerce ------------------------------ */
  {
    id: 'ecommerce-atelier', archetype: 'ecommerce', name: 'Atelier Warm', isDefault: true,
    tagline: 'Warm editorial storefront with serif display type and terracotta accents.',
    description: 'The signature direction: sun-warmed paper neutrals, a classic split hero, gallery-led product cards, a dark ink promo band and pill controls. Built for considered catalogs and conversion-focused browsing.',
    accent: ARCHETYPES.ecommerce.theme.accent,
    accentDeep: ARCHETYPES.ecommerce.theme.accentDeep,
    tint: ARCHETYPES.ecommerce.theme.tint,
    ink: ARCHETYPES.ecommerce.theme.ink,
    muted: ARCHETYPES.ecommerce.theme.muted,
    surface: ARCHETYPES.ecommerce.theme.surface,
    bg: ARCHETYPES.ecommerce.theme.bg,
    line: ARCHETYPES.ecommerce.theme.line,
    display: ARCHETYPES.ecommerce.theme.display,
    radius: ARCHETYPES.ecommerce.theme.radius,
    design: { ...ARCHETYPES.ecommerce.design },
  },
  {
    id: 'ecommerce-gallery', archetype: 'ecommerce', name: 'Gallery Mono',
    tagline: 'Crisp monochrome gallery with centered masthead, full-bleed hero and squared controls.',
    description: 'A fashion-gallery direction: bright paper white, black ink and a single carmine red accent. A centered two-row masthead sits over a cinematic image hero; products lose their frames, category links become a slim strip and the promo expands into a full-width band.',
    accent: '#c0263f', accentDeep: '#8f172b', tint: '#f5e6e9', ink: '#111111',
    muted: '#5f5f5f', surface: '#ffffff', bg: '#f5f4f0', line: '#dedbd4',
    display: DISPLAY_GROTESK, sans: SANS_GROTESK, radius: '0px',
    layout: {
      hero: 'overlay', header: 'centered', cards: 'borderless', categories: 'strip',
      promo: 'band', density: 'airy', buttons: 'square', type: 'modern',
      admin: 'topbar', adminDensity: 'compact', maxWidth: 1320,
    },
  },
  {
    id: 'ecommerce-market', archetype: 'ecommerce', name: 'Market Pop',
    tagline: 'Playful color-block boutique with rounded typography, elevated cards and circular collections.',
    description: 'A lively independent-market direction: butter-cream canvas, burnt orange and chunky geometric type. The hero becomes a framed showcase, products float on soft elevated cards, collections turn into circular portraits and the promo sits inside a tinted panel.',
    accent: '#c2410c', accentDeep: '#8f2d08', tint: '#ffedd5', ink: '#1c1917',
    muted: '#62564b', surface: '#fffdf8', bg: '#fff7e8', line: '#ecdcc3',
    display: DISPLAY_HUMANIST, sans: SANS_HUMANIST, radius: '22px',
    layout: {
      hero: 'showcase', header: 'minimal', cards: 'elevated', categories: 'round',
      promo: 'inset', density: 'compact', buttons: 'rounded', type: 'geometric',
      admin: 'sidebar-light', adminDensity: 'comfortable', maxWidth: 1220,
    },
  },

  /* --------------------------------- school ------------------------------- */
  {
    id: 'school-campus', archetype: 'school', name: 'Campus Classic', isDefault: true,
    tagline: 'Calm academic blue with clear programme cards and an institutional rhythm.',
    description: 'The signature school direction: bright blue accents on a cool near-white canvas, a balanced split hero, image-led category tiles and familiar pill controls. Calm, legible and trustworthy for admissions teams and families.',
    accent: ARCHETYPES.school.theme.accent,
    accentDeep: ARCHETYPES.school.theme.accentDeep,
    tint: ARCHETYPES.school.theme.tint,
    ink: ARCHETYPES.school.theme.ink,
    muted: ARCHETYPES.school.theme.muted,
    surface: ARCHETYPES.school.theme.surface,
    bg: ARCHETYPES.school.theme.bg,
    line: ARCHETYPES.school.theme.line,
    display: ARCHETYPES.school.theme.display,
    radius: ARCHETYPES.school.theme.radius,
    design: { ...ARCHETYPES.school.design },
  },
  {
    id: 'school-oxford', archetype: 'school', name: 'Oxford Review',
    tagline: 'Collegiate journal with bottle-green utility bar, serif display and mosaic programme grid.',
    description: 'A traditional collegiate direction: ivory paper, oxblood and ink, Bodoni-style headlines and generous air. A dark utility masthead anchors the page, the hero is an editorial spread, programme imagery becomes a mosaic and the promo is a quiet pull-quote.',
    accent: '#8a2b2f', accentDeep: '#611c20', tint: '#f2e4e1', ink: '#1b2230',
    muted: '#5f5b53', surface: '#fffdf8', bg: '#f6f1e7', line: '#dcd1bf',
    display: DISPLAY_EDITORIAL, sans: SANS_DEFAULT, radius: '4px',
    layout: {
      hero: 'editorial', header: 'utility', cards: 'borderless', categories: 'mosaic',
      promo: 'quote', density: 'airy', buttons: 'square', type: 'editorial',
      admin: 'rail', adminDensity: 'compact', maxWidth: 1280,
    },
  },
  {
    id: 'school-lab', archetype: 'school', name: 'Bright Lab',
    tagline: 'Optimistic STEM academy with teal accents, rounded geometry and bold framed programme cards.',
    description: 'A modern STEM and arts direction: mint-white space, deep teal and chunky rounded type. A bold masthead leads to a centered hero, programmes sit in tactile framed cards with horizontal reading tiles, and the promo becomes a confident accent band.',
    accent: '#0f766e', accentDeep: '#115e59', tint: '#dcf3ed', ink: '#102a2a',
    muted: '#506462', surface: '#f9fefc', bg: '#f2fbf8', line: '#d2e7e1',
    display: DISPLAY_GEOMETRIC, sans: SANS_GEOMETRIC, radius: '18px',
    layout: {
      hero: 'centered', header: 'bold', cards: 'framed', categories: 'cards',
      promo: 'band', density: 'compact', buttons: 'rounded', type: 'geometric',
      admin: 'sidebar-light', adminDensity: 'comfortable', maxWidth: 1240,
    },
  },

  /* -------------------------------- hospital ------------------------------ */
  {
    id: 'hospital-clinic', archetype: 'hospital', name: 'Clinic Calm', isDefault: true,
    tagline: 'Reassuring clinical teal, spacious split hero and clear service cards.',
    description: 'The signature healthcare direction: clean teal accents on a soft aqua-white canvas, a calm split hero, straightforward service tiles and crisp pill actions. Designed for low cognitive load and clear appointment paths.',
    accent: ARCHETYPES.hospital.theme.accent,
    accentDeep: ARCHETYPES.hospital.theme.accentDeep,
    tint: ARCHETYPES.hospital.theme.tint,
    ink: ARCHETYPES.hospital.theme.ink,
    muted: ARCHETYPES.hospital.theme.muted,
    surface: ARCHETYPES.hospital.theme.surface,
    bg: ARCHETYPES.hospital.theme.bg,
    line: ARCHETYPES.hospital.theme.line,
    display: ARCHETYPES.hospital.theme.display,
    radius: ARCHETYPES.hospital.theme.radius,
    design: { ...ARCHETYPES.hospital.design },
  },
  {
    id: 'hospital-meridian', archetype: 'hospital', name: 'Meridian Private',
    tagline: 'Private-clinic calm with sage neutrals, literary serif headings and airy elevated cards.',
    description: 'A premium private-clinic direction: warm stone, sage and deep forest green with a literary serif voice. The compact hero keeps booking above the fold, services become soft elevated cards, departments run as a strip and the promo sits in a quiet sage panel.',
    accent: '#2f5d50', accentDeep: '#214237', tint: '#e7f0eb', ink: '#1d2a25',
    muted: '#5e6b64', surface: '#fbfdfb', bg: '#f4f5f0', line: '#d6ded8',
    display: DISPLAY_LITERARY, sans: SANS_DEFAULT, radius: '6px',
    layout: {
      hero: 'compact', header: 'minimal', cards: 'elevated', categories: 'strip',
      promo: 'inset', density: 'airy', buttons: 'square', type: 'literary',
      admin: 'sidebar-light', adminDensity: 'comfortable', maxWidth: 1360,
    },
  },
  {
    id: 'hospital-pulse', archetype: 'hospital', name: 'Pulse Community',
    tagline: 'Warm community-health direction with berry accents, bold masthead and approachable round collections.',
    description: 'A friendly community-health direction: blush canvas, berry magenta and humanist type. A bold masthead and centered hero put the appointment action first, care services sit in framed cards, collections become round portraits and the promo is a strong berry band.',
    accent: '#b4235a', accentDeep: '#851740', tint: '#fae3eb', ink: '#2b1e26',
    muted: '#6b5962', surface: '#fffbfa', bg: '#fdf6f4', line: '#ecd7df',
    display: DISPLAY_HUMANIST, sans: SANS_HUMANIST, radius: '16px',
    layout: {
      hero: 'centered', header: 'bold', cards: 'framed', categories: 'round',
      promo: 'band', density: 'compact', buttons: 'rounded', type: 'modern',
      admin: 'topbar', adminDensity: 'compact', maxWidth: 1200,
    },
  },

  /* ------------------------------- restaurant ----------------------------- */
  {
    id: 'restaurant-ember', archetype: 'restaurant', name: 'Ember Editorial', isDefault: true,
    tagline: 'Warm paper, ember accents and a menu-first editorial rhythm.',
    description: 'The signature dining direction: warm paper neutrals, rust-red ember accents, a classic split hero and generous editorial typography. Menu imagery stays centre stage with a dark ink promo panel and rounded controls.',
    accent: ARCHETYPES.restaurant.theme.accent,
    accentDeep: ARCHETYPES.restaurant.theme.accentDeep,
    tint: ARCHETYPES.restaurant.theme.tint,
    ink: ARCHETYPES.restaurant.theme.ink,
    muted: ARCHETYPES.restaurant.theme.muted,
    surface: ARCHETYPES.restaurant.theme.surface,
    bg: ARCHETYPES.restaurant.theme.bg,
    line: ARCHETYPES.restaurant.theme.line,
    display: ARCHETYPES.restaurant.theme.display,
    radius: ARCHETYPES.restaurant.theme.radius,
    design: { ...ARCHETYPES.restaurant.design },
  },
  {
    id: 'restaurant-nocturne', archetype: 'restaurant', name: 'Nocturne Dining',
    tagline: 'Moody after-dark dining room with brass accents, cinematic hero and tall editorial type.',
    description: 'An after-dark fine-dining direction: espresso-black surfaces, candlelight cream text and brushed-brass accents. A cinematic full-bleed hero opens the page, menu cards lose their frames, the promo reads as a quiet quote panel and controls are sharply tailored.',
    accent: '#d9a566', accentDeep: '#c08a4a', tint: '#2b221a', ink: '#f4ecdf',
    muted: '#b5a898', surface: '#1d1916', bg: '#12100e', line: '#352e27',
    display: DISPLAY_EDITORIAL, sans: SANS_DEFAULT, radius: '2px',
    scheme: 'dark', onAccent: '#1a130b', onInk: '#1a140f',
    layout: {
      hero: 'overlay', header: 'centered', cards: 'borderless', categories: 'strip',
      promo: 'quote', density: 'airy', buttons: 'square', type: 'editorial',
      admin: 'console', adminDensity: 'compact', maxWidth: 1280,
    },
  },
  {
    id: 'restaurant-sunroom', archetype: 'restaurant', name: 'Sunroom Cafe',
    tagline: 'Daylight cafe with sage and cream, centered hero, soft cards and circular collections.',
    description: 'A bright all-day cafe direction: cream canvas, leafy sage and rounded humanist type. A centered hero with a wide image keeps things open, menu cards float on soft surfaces, collections turn into circles and the promo is a softly tinted inset panel.',
    accent: '#3f6b4f', accentDeep: '#2d5039', tint: '#e8f1e3', ink: '#202b24',
    muted: '#5f6b62', surface: '#ffffff', bg: '#fcfaf3', line: '#dbe6d9',
    display: DISPLAY_GEOMETRIC, sans: SANS_HUMANIST, radius: '20px',
    layout: {
      hero: 'centered', header: 'minimal', cards: 'elevated', categories: 'round',
      promo: 'inset', density: 'compact', buttons: 'rounded', type: 'geometric',
      admin: 'rail', adminDensity: 'comfortable', maxWidth: 1180,
    },
  },

  /* ---------------------------------- crm --------------------------------- */
  {
    id: 'crm-indigo', archetype: 'crm', name: 'Indigo Desk', isDefault: true,
    tagline: 'Calm productivity palette with indigo accents and straightforward data-first cards.',
    description: 'The signature CRM direction: soft indigo on a cool neutral canvas, a split hero, clean category tiles and crisp pill controls. Restrained colour keeps the focus on pipeline stages and next actions.',
    accent: ARCHETYPES.crm.theme.accent,
    accentDeep: ARCHETYPES.crm.theme.accentDeep,
    tint: ARCHETYPES.crm.theme.tint,
    ink: ARCHETYPES.crm.theme.ink,
    muted: ARCHETYPES.crm.theme.muted,
    surface: ARCHETYPES.crm.theme.surface,
    bg: ARCHETYPES.crm.theme.bg,
    line: ARCHETYPES.crm.theme.line,
    display: ARCHETYPES.crm.theme.display,
    radius: ARCHETYPES.crm.theme.radius,
    design: { ...ARCHETYPES.crm.design },
  },
  {
    id: 'crm-command', archetype: 'crm', name: 'Slate Command',
    tagline: 'Dense operations cockpit with slate surfaces, burnt-orange accents and utility navigation.',
    description: 'A high-efficiency sales-operations direction: cool slate grey, burnt orange and compact grotesk type. A dark utility masthead and compact hero get straight to the work, products collapse into tight rows and the promo becomes a full-width band.',
    accent: '#b4400f', accentDeep: '#8b2f0a', tint: '#fdeee4', ink: '#151c26',
    muted: '#5a6574', surface: '#fbfcfd', bg: '#f3f5f7', line: '#d9e0e8',
    display: DISPLAY_GROTESK, sans: SANS_GROTESK, radius: '4px',
    layout: {
      hero: 'compact', header: 'utility', cards: 'compact', categories: 'strip',
      promo: 'band', density: 'dense', buttons: 'square', type: 'modern',
      admin: 'console', adminDensity: 'compact', maxWidth: 1360,
    },
  },
  {
    id: 'crm-aurora', archetype: 'crm', name: 'Aurora Flow',
    tagline: 'Modern violet flow with a framed hero, soft elevated cards and bold rounded type.',
    description: 'A contemporary revenue-team direction: violet accents over a lavender-tinted canvas with bold geometric headlines. The hero sits in a crisp framed panel, cards float with soft elevation, collections become circular portraits and the promo is a tinted inset.',
    accent: '#6d28d9', accentDeep: '#4c1d95', tint: '#ede8fe', ink: '#1d1833',
    muted: '#635d7a', surface: '#fdfbff', bg: '#f7f5ff', line: '#e3dbf6',
    display: DISPLAY_GEOMETRIC, sans: SANS_GEOMETRIC, radius: '18px',
    layout: {
      hero: 'showcase', header: 'bold', cards: 'elevated', categories: 'round',
      promo: 'inset', density: 'compact', buttons: 'rounded', type: 'geometric',
      admin: 'topbar', adminDensity: 'comfortable', maxWidth: 1240,
    },
  },

  /* ---------------------------------- erp --------------------------------- */
  {
    id: 'erp-operations', archetype: 'erp', name: 'Operations Teal', isDefault: true,
    tagline: 'Restrained cyan-teal operations palette with table-first clarity.',
    description: 'The signature ERP direction: deep cyan-teal accents, cool white surfaces, a split hero, clean category tiles and familiar pill actions. Restrained colour and steady hierarchy keep dense business data readable.',
    accent: ARCHETYPES.erp.theme.accent,
    accentDeep: ARCHETYPES.erp.theme.accentDeep,
    tint: ARCHETYPES.erp.theme.tint,
    ink: ARCHETYPES.erp.theme.ink,
    muted: ARCHETYPES.erp.theme.muted,
    surface: ARCHETYPES.erp.theme.surface,
    bg: ARCHETYPES.erp.theme.bg,
    line: ARCHETYPES.erp.theme.line,
    display: ARCHETYPES.erp.theme.display,
    radius: ARCHETYPES.erp.theme.radius,
    design: { ...ARCHETYPES.erp.design },
  },
  {
    id: 'erp-ledger', archetype: 'erp', name: 'Ledger Monolith',
    tagline: 'Stark accounting-green console with list rows, dense spacing and squared controls.',
    description: 'A no-nonsense finance and operations direction: ink black, paper grey and accounting green. A compact hero and utility masthead save vertical space, catalog entries become horizontal list rows, and the console admin puts dense numbers first.',
    accent: '#1f6f4a', accentDeep: '#165236', tint: '#e2f0e8', ink: '#171b18',
    muted: '#5a625c', surface: '#fafbf9', bg: '#f2f2ef', line: '#d7dcd6',
    display: DISPLAY_GROTESK, sans: SANS_GROTESK, radius: '3px',
    layout: {
      hero: 'compact', header: 'utility', cards: 'list', categories: 'strip',
      promo: 'band', density: 'dense', buttons: 'square', type: 'modern',
      admin: 'console', adminDensity: 'compact', maxWidth: 1360,
    },
  },
  {
    id: 'erp-field', archetype: 'erp', name: 'Field Ledger',
    tagline: 'Warm olive-and-paper ledger with literary serif display, centered masthead and airy spacing.',
    description: 'An approachable back-office direction: warm sand paper, deep olive and literary serif headings. The hero becomes an editorial spread, catalog items sit in framed cards, categories are horizontal cards and the promo reads as a pull-quote.',
    accent: '#4d6b2f', accentDeep: '#364d20', tint: '#edf2e4', ink: '#22261e',
    muted: '#66685d', surface: '#fffdf9', bg: '#faf7f0', line: '#e1dccf',
    display: DISPLAY_LITERARY, sans: SANS_DEFAULT, radius: '10px',
    layout: {
      hero: 'editorial', header: 'centered', cards: 'framed', categories: 'cards',
      promo: 'quote', density: 'airy', buttons: 'rounded', type: 'literary',
      admin: 'rail', adminDensity: 'comfortable', maxWidth: 1260,
    },
  },

  /* ------------------------------- inventory ------------------------------ */
  {
    id: 'inventory-warehouse', archetype: 'inventory', name: 'Warehouse Amber', isDefault: true,
    tagline: 'Practical amber-brown operations look with scan-friendly tiles and numeric clarity.',
    description: 'The signature inventory direction: warm amber on a light neutral ground, a balanced split hero, clear category tiles and steady pill actions. Friendly enough for a showroom, structured enough for a stockroom.',
    accent: ARCHETYPES.inventory.theme.accent,
    accentDeep: ARCHETYPES.inventory.theme.accentDeep,
    tint: ARCHETYPES.inventory.theme.tint,
    ink: ARCHETYPES.inventory.theme.ink,
    muted: ARCHETYPES.inventory.theme.muted,
    surface: ARCHETYPES.inventory.theme.surface,
    bg: ARCHETYPES.inventory.theme.bg,
    line: ARCHETYPES.inventory.theme.line,
    display: ARCHETYPES.inventory.theme.display,
    radius: ARCHETYPES.inventory.theme.radius,
    design: { ...ARCHETYPES.inventory.design },
  },
  {
    id: 'inventory-scanline', archetype: 'inventory', name: 'Scanline Industrial',
    tagline: 'High-contrast industrial stock control with condensed uppercase headings and dense rows.',
    description: 'A rugged warehouse direction: galvanised grey, safety-brass ochre and condensed uppercase type. The compact hero and dark utility header favour speed, catalog cards tighten up, categories run as a strip and the admin runs as a dense console.',
    accent: '#8a5a0b', accentDeep: '#654008', tint: '#fbf0d5', ink: '#15181b',
    muted: '#5a5f5e', surface: '#fcfcfa', bg: '#f4f4f0', line: '#dcdcd3',
    display: DISPLAY_INDUSTRIAL, sans: SANS_INDUSTRIAL, radius: '2px',
    layout: {
      hero: 'compact', header: 'utility', cards: 'compact', categories: 'strip',
      promo: 'band', density: 'dense', buttons: 'square', type: 'industrial',
      admin: 'console', adminDensity: 'compact', maxWidth: 1380,
    },
  },
  {
    id: 'inventory-stockroom', archetype: 'inventory', name: 'Stockroom Mint',
    tagline: 'Airy mint showroom with centered hero, floating cards, circular collections and rounded controls.',
    description: 'A clean modern stockroom direction: mint-tinted whites, deep teal-green and humanist rounded type. The centered hero breathes, products float on elevated cards, collections are circular and the admin uses a light, calm sidebar.',
    accent: '#0e7c66', accentDeep: '#0a5c4c', tint: '#dff4ee', ink: '#14251f',
    muted: '#566b63', surface: '#ffffff', bg: '#f3fbf8', line: '#d3e6df',
    display: DISPLAY_HUMANIST, sans: SANS_HUMANIST, radius: '16px',
    layout: {
      hero: 'centered', header: 'minimal', cards: 'elevated', categories: 'round',
      promo: 'inset', density: 'airy', buttons: 'rounded', type: 'geometric',
      admin: 'sidebar-light', adminDensity: 'comfortable', maxWidth: 1220,
    },
  },

  /* -------------------------------- generic ------------------------------- */
  {
    id: 'generic-studio', archetype: 'generic', name: 'Studio Blue', isDefault: true,
    tagline: 'Neutral, content-led layout with confident blue accents and clear calls to action.',
    description: 'The signature general-business direction: clean white and cool grey with a confident blue accent, balanced split hero, simple category tiles and pill controls. Flexible enough for services, portfolios and request-driven businesses.',
    accent: ARCHETYPES.generic.theme.accent,
    accentDeep: ARCHETYPES.generic.theme.accentDeep,
    tint: ARCHETYPES.generic.theme.tint,
    ink: ARCHETYPES.generic.theme.ink,
    muted: ARCHETYPES.generic.theme.muted,
    surface: ARCHETYPES.generic.theme.surface,
    bg: ARCHETYPES.generic.theme.bg,
    line: ARCHETYPES.generic.theme.line,
    display: ARCHETYPES.generic.theme.display,
    radius: ARCHETYPES.generic.theme.radius,
    design: { ...ARCHETYPES.generic.design },
  },
  {
    id: 'generic-atelier', archetype: 'generic', name: 'Atelier Ink',
    tagline: 'Monochrome editorial paper look with charcoal ink, literary serif type and unframed cards.',
    description: 'A quiet editorial direction: warm paper, soft black ink and a single charcoal accent. The hero is a large-format spread, the masthead is centered, cards lose their frames, categories become a slim strip and the promo reads as a pull-quote.',
    accent: '#343a40', accentDeep: '#1f2326', tint: '#ece9e2', ink: '#1b1917',
    muted: '#68625a', surface: '#fffdf8', bg: '#f6f3ec', line: '#dfd9cd',
    display: DISPLAY_LITERARY, sans: SANS_DEFAULT, radius: '0px',
    layout: {
      hero: 'editorial', header: 'centered', cards: 'borderless', categories: 'strip',
      promo: 'quote', density: 'airy', buttons: 'square', type: 'literary',
      admin: 'rail', adminDensity: 'comfortable', maxWidth: 1200,
    },
  },
  {
    id: 'generic-northstar', archetype: 'generic', name: 'Northstar Bold',
    tagline: 'Confident cyan-teal direction with framed hero, elevated cards and rounded geometric type.',
    description: 'A contemporary service-brand direction: cool ice white, deep cyan-teal and bold geometric type. The hero is a framed showcase, cards float with soft elevation, categories turn circular and the admin switches to a clean horizontal top bar.',
    accent: '#0e7490', accentDeep: '#155e75', tint: '#dff1f6', ink: '#10181d',
    muted: '#55656e', surface: '#fbfdfe', bg: '#f4f8fa', line: '#d6e2e8',
    display: DISPLAY_GEOMETRIC, sans: SANS_GEOMETRIC, radius: '20px',
    layout: {
      hero: 'showcase', header: 'bold', cards: 'elevated', categories: 'round',
      promo: 'inset', density: 'compact', buttons: 'rounded', type: 'geometric',
      admin: 'topbar', adminDensity: 'compact', maxWidth: 1280,
    },
  },
];

/* --------------------------------- exports -------------------------------- */

export const THEME_LIST = Object.freeze(rawThemes.map(defineTheme));
export const THEMES = Object.freeze(Object.fromEntries(THEME_LIST.map((theme) => [theme.id, theme])));
export const THEME_ARCHETYPE_ORDER = Object.freeze([
  ...ARCHETYPE_ORDER,
  ...Object.keys(ARCHETYPES).filter((id) => !ARCHETYPE_ORDER.includes(id)),
]);
export const THEMES_BY_ARCHETYPE = Object.freeze(Object.fromEntries(
  THEME_ARCHETYPE_ORDER.map((archetype) => [
    archetype,
    Object.freeze(THEME_LIST.filter((theme) => theme.archetype === archetype)),
  ]),
));

export function getTheme(id) {
  if (!id) return null;
  return THEMES[String(id).trim().toLowerCase()] || null;
}

export function defaultThemeFor(archetypeId) {
  const id = ARCHETYPES[archetypeId] ? archetypeId : 'generic';
  const list = THEMES_BY_ARCHETYPE[id] || [];
  return list.find((theme) => theme.isDefault) || list[0] || null;
}

/**
 * Resolve an explicit theme id, falling back to the archetype's signature
 * default. `default` / `signature` are accepted aliases; mismatched themes
 * raise a descriptive error rather than silently producing the wrong design.
 */
export function resolveTheme(archetypeId, themeId) {
  const id = ARCHETYPES[archetypeId] ? archetypeId : 'generic';
  const fallback = defaultThemeFor(id);
  if (themeId === undefined || themeId === null || String(themeId).trim() === ''
    || /^(default|signature|auto)$/i.test(String(themeId).trim())) {
    return fallback;
  }
  const theme = getTheme(themeId);
  if (!theme) {
    const valid = (THEMES_BY_ARCHETYPE[id] || []).map((t) => t.id).join(', ');
    throw new Error(`Unknown theme "${themeId}". Themes for ${id}: ${valid}.`);
  }
  if (theme.archetype !== id) {
    const valid = (THEMES_BY_ARCHETYPE[id] || []).map((t) => t.id).join(', ');
    throw new Error(`Theme "${theme.id}" belongs to ${theme.archetype}, not ${id}. Choose one of: ${valid}.`);
  }
  return theme;
}

/** The legacy config.theme shape (palette, display font and radius). */
export function configTheme(theme) {
  const out = {};
  for (const key of BASE_THEME_KEYS) out[key] = theme.tokens[key];
  out.sans = theme.tokens.sans;
  out.onAccent = theme.tokens.onAccent;
  out.onInk = theme.tokens.onInk;
  return out;
}

export function designForTheme(theme) {
  return {
    reference: theme.design.reference,
    mode: theme.design.mode,
    notes: theme.design.notes,
    themeId: theme.id,
    themeName: theme.name,
    scheme: theme.scheme,
    layout: { ...theme.layout },
  };
}

export function themeSummary(theme) {
  return {
    id: theme.id,
    name: theme.name,
    archetype: theme.archetype,
    tagline: theme.tagline,
    description: theme.description,
    isDefault: theme.isDefault,
    scheme: theme.scheme,
    theme: configTheme(theme),
    layout: { ...theme.layout },
  };
}

/* ------------------------------ validation -------------------------------- */

const HEX = /^#[0-9a-f]{6}$/i;

function hexToRgb(hex) {
  const value = String(hex).replace('#', '');
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
}

function luminance(hex) {
  return hexToRgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0);
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Validate all theme definitions. Returns { ok, errors, count }. */
export function validateThemes() {
  const errors = [];
  const ids = new Set();
  const names = new Set();
  const countByArchetype = Object.fromEntries(THEME_ARCHETYPE_ORDER.map((a) => [a, 0]));

  for (const theme of THEME_LIST) {
    const where = theme.id || '(missing id)';
    if (ids.has(theme.id)) errors.push(`${where}: duplicate id`);
    ids.add(theme.id);
    if (names.has(theme.name)) errors.push(`${where}: duplicate name "${theme.name}"`);
    names.add(theme.name);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(theme.id || '')) errors.push(`${where}: id must be a kebab-case slug`);
    if (!THEMES_BY_ARCHETYPE[theme.archetype]) errors.push(`${where}: unknown archetype ${theme.archetype}`);
    else countByArchetype[theme.archetype] += 1;
    if (!theme.name || !theme.tagline || !theme.description) errors.push(`${where}: missing name/tagline/description`);
    if (!['light', 'dark'].includes(theme.scheme)) errors.push(`${where}: scheme must be light or dark`);

    for (const key of ['accent', 'accentDeep', 'tint', 'ink', 'muted', 'surface', 'bg', 'line']) {
      if (!HEX.test(theme.tokens[key])) errors.push(`${where}: token ${key} must be a 6-digit hex color`);
    }
    if (!theme.tokens.display || !theme.tokens.sans) errors.push(`${where}: display and sans font stacks are required`);
    if (!/^\d+(?:\.\d+)?px$/.test(theme.tokens.radius)) errors.push(`${where}: radius must be a px value`);
    if (!HEX.test(theme.tokens.onAccent)) errors.push(`${where}: onAccent must be a hex color`);
    if (!HEX.test(theme.tokens.onInk)) errors.push(`${where}: onInk must be a hex color`);

    for (const [key, allowed] of Object.entries(LAYOUT_OPTIONS)) {
      if (!allowed.includes(theme.layout[key])) errors.push(`${where}: layout.${key} has invalid value "${theme.layout[key]}"`);
    }
    if (!Number.isFinite(theme.layout.maxWidth) || theme.layout.maxWidth < 1080 || theme.layout.maxWidth > 1440) {
      errors.push(`${where}: maxWidth must be between 1080 and 1440`);
    }
    if (HEX.test(theme.tokens.accent) && HEX.test(theme.tokens.onAccent)
      && contrastRatio(theme.tokens.accent, theme.tokens.onAccent) < 4.5) {
      errors.push(`${where}: accent button contrast is below 4.5:1`);
    }
    if (HEX.test(theme.tokens.ink) && HEX.test(theme.tokens.surface)
      && contrastRatio(theme.tokens.ink, theme.tokens.surface) < 7) {
      errors.push(`${where}: body text contrast on surface is below 7:1`);
    }
    if (HEX.test(theme.tokens.muted) && HEX.test(theme.tokens.surface)
      && contrastRatio(theme.tokens.muted, theme.tokens.surface) < 4.5) {
      errors.push(`${where}: muted text contrast on surface is below 4.5:1`);
    }
  }

  for (const archetype of THEME_ARCHETYPE_ORDER) {
    if (countByArchetype[archetype] !== 3) errors.push(`${archetype}: expected 3 themes, found ${countByArchetype[archetype]}`);
    const defaults = (THEMES_BY_ARCHETYPE[archetype] || []).filter((theme) => theme.isDefault);
    if (defaults.length !== 1) errors.push(`${archetype}: expected exactly one default theme`);
    const list = THEMES_BY_ARCHETYPE[archetype] || [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        for (const key of ['hero', 'header', 'cards', 'categories', 'promo', 'density', 'buttons', 'type', 'admin']) {
          if (a.layout[key] === b.layout[key]) errors.push(`${a.id} / ${b.id}: layout.${key} should differ within ${archetype}`);
        }
        if (a.tokens.accent.toLowerCase() === b.tokens.accent.toLowerCase()) errors.push(`${a.id} / ${b.id}: accents are identical`);
        if (a.tokens.display === b.tokens.display) errors.push(`${a.id} / ${b.id}: display typography is identical`);
        if (a.tokens.bg === b.tokens.bg || a.tokens.surface === b.tokens.surface) errors.push(`${a.id} / ${b.id}: surfaces are identical`);
      }
    }
  }
  if (THEME_LIST.length !== 24) errors.push(`expected 24 themes, found ${THEME_LIST.length}`);
  return { ok: errors.length === 0, errors, count: THEME_LIST.length };
}

/* ------------------------------ generated CSS ----------------------------- */

function buttonRadius(theme) {
  const l = theme.layout;
  if (l.buttons === 'pill') return '999px';
  if (l.buttons === 'square') return '2px';
  const radius = parseFloat(theme.tokens.radius) || 8;
  return `${Math.max(6, Math.round(radius * 0.72))}px`;
}

function headerHeight(name) {
  return ({ classic: 74, centered: 112, minimal: 64, utility: 66, bold: 80 })[name] || 74;
}

const DARK_VARS = {
  promoBg: '#0b0907', promoTitle: '#fff8ee', promoText: '#cbbeb0', promoFg: '#f4ebdf',
  sidebarBg: '#0d0b09', sidebarFg: '#cdbfb0', sidebarStrong: '#fff8ee', sidebarMuted: '#b3a696',
  sidebarHover: 'rgba(255,255,255,.07)', sidebarActive: 'rgba(255,255,255,.12)',
  sidebarLine: 'rgba(255,255,255,.12)', sidebarBadge: 'rgba(255,255,255,.14)',
  adminBg: '#110e0c', surface2: '#241e1a', rowHover: '#26201c', toastBg: '#f2e9dd', toastFg: '#1a1410',
};

/** Deterministic stylesheet written to public/assets/theme.css in generated apps. */
export function themeCss(themeOrId) {
  const theme = typeof themeOrId === 'string' ? getTheme(themeOrId) : themeOrId;
  if (!theme) throw new Error(`Unknown theme: ${themeOrId}`);
  const t = theme.tokens;
  const l = theme.layout;
  const lines = [
    `/* ${theme.name} (${theme.id}) — original theme generated by Universal MCP Builder. */`,
    ':root {',
    `  --accent: ${t.accent};`,
    `  --accent-deep: ${t.accentDeep};`,
    `  --tint: ${t.tint};`,
    `  --ink: ${t.ink};`,
    `  --muted: ${t.muted};`,
    `  --surface: ${t.surface};`,
    `  --bg: ${t.bg};`,
    `  --line: ${t.line};`,
    `  --display: ${t.display};`,
    `  --sans: ${t.sans};`,
    `  --radius: ${t.radius};`,
    `  --on-accent: ${t.onAccent};`,
    `  --on-ink: ${t.onInk};`,
    `  --max: ${l.maxWidth}px;`,
    `  --header-h: ${headerHeight(l.header)}px;`,
    `  --btn-radius: ${buttonRadius(theme)};`,
  ];
  if (theme.scheme === 'dark') {
    const v = DARK_VARS;
    lines.push(
      `  --promo-bg: ${v.promoBg};`, `  --promo-title: ${v.promoTitle};`,
      `  --promo-text: ${v.promoText};`, `  --promo-fg: ${v.promoFg};`,
      `  --sidebar-bg: ${v.sidebarBg};`, `  --sidebar-fg: ${v.sidebarFg};`,
      `  --sidebar-strong: ${v.sidebarStrong};`, `  --sidebar-muted: ${v.sidebarMuted};`,
      `  --sidebar-hover: ${v.sidebarHover};`, `  --sidebar-active: ${v.sidebarActive};`,
      `  --sidebar-line: ${v.sidebarLine};`, `  --sidebar-badge: ${v.sidebarBadge};`,
      `  --admin-bg: ${v.adminBg};`, `  --surface-2: ${v.surface2};`,
      `  --row-hover: ${v.rowHover};`, `  --toast-bg: ${v.toastBg};`, `  --toast-fg: ${v.toastFg};`,
    );
  } else if (!theme.isDefault) {
    lines.push(
      '  --surface-2: color-mix(in srgb, var(--surface) 84%, var(--tint));',
      '  --row-hover: color-mix(in srgb, var(--surface) 74%, var(--tint));',
      '  --admin-bg: color-mix(in srgb, var(--bg) 80%, var(--surface));',
    );
  }
  lines.push('}', '');
  return lines.join('\n');
}

/* ---------------------- desktop live preview tokens ---------------------- */

/** CSS custom-property map used to render live desktop previews for a theme. */
export function previewThemeVars(themeOrId) {
  const theme = typeof themeOrId === 'string' ? getTheme(themeOrId) : themeOrId;
  if (!theme) throw new Error(`Unknown theme: ${themeOrId}`);
  const t = theme.tokens;
  const l = theme.layout;
  const vars = {
    accent: t.accent, 'accent-deep': t.accentDeep, tint: t.tint, ink: t.ink,
    muted: t.muted, surface: t.surface, bg: t.bg, line: t.line,
    display: t.display, sans: t.sans, radius: t.radius,
    'on-accent': t.onAccent, 'on-ink': t.onInk, 'btn-radius': buttonRadius(theme),
    'promo-bg': t.ink, 'promo-title': '#fffbf6', 'promo-text': '#cfc4b8', 'promo-fg': '#f7f1e9',
    'sidebar-bg': t.ink, 'sidebar-fg': '#bdb4aa', 'sidebar-strong': '#ffffff',
    'sidebar-hover': 'rgba(255,255,255,.06)', 'sidebar-active': 'rgba(255,255,255,.1)',
    'sidebar-line': 'rgba(255,255,255,.1)', 'sidebar-badge': 'rgba(255,255,255,.12)',
    'admin-bg': '#f4f2ef', 'surface-2': '#fbf9f6', 'row-hover': '#fcfaf7',
    'toast-bg': t.ink, 'toast-fg': '#ffffff',
  };
  if (theme.scheme === 'dark') {
    const v = DARK_VARS;
    Object.assign(vars, {
      'promo-bg': v.promoBg, 'promo-title': v.promoTitle, 'promo-text': v.promoText, 'promo-fg': v.promoFg,
      'sidebar-bg': v.sidebarBg, 'sidebar-fg': v.sidebarFg, 'sidebar-strong': v.sidebarStrong,
      'sidebar-hover': v.sidebarHover, 'sidebar-active': v.sidebarActive,
      'sidebar-line': v.sidebarLine, 'sidebar-badge': v.sidebarBadge,
      'admin-bg': v.adminBg, 'surface-2': v.surface2, 'row-hover': v.rowHover,
      'toast-bg': v.toastBg, 'toast-fg': v.toastFg,
    });
  } else if (!theme.isDefault) {
    vars['surface-2'] = 'color-mix(in srgb, var(--tp-surface) 84%, var(--tp-tint))';
    vars['row-hover'] = 'color-mix(in srgb, var(--tp-surface) 74%, var(--tp-tint))';
    vars['admin-bg'] = 'color-mix(in srgb, var(--tp-bg) 80%, var(--tp-surface))';
  }
  return vars;
}

/** Deterministic stylesheet with per-theme preview tokens (desktop theme-catalog.css). */
export function buildThemeCatalogCss() {
  const lines = ['/* Generated by src/themes.mjs ? tokens for the desktop live theme previews. */'];
  for (const theme of THEME_LIST) {
    const vars = previewThemeVars(theme);
    lines.push(`.theme-card[data-theme-id="${theme.id}"] {`);
    for (const [key, value] of Object.entries(vars)) lines.push(`  --tp-${key}: ${value};`);
    lines.push('}');
  }
  lines.push('');
  return lines.join('\n');
}

/* ----------------------- desktop preview/theme catalog -------------------- */

const previewCache = new Map();

function moneyLabel(value) {
  const n = Number(value) || 0;
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function previewFor(archetypeId) {
  if (previewCache.has(archetypeId)) return previewCache.get(archetypeId);
  const a = ARCHETYPES[archetypeId] || ARCHETYPES.generic;
  const categoryName = Object.fromEntries(a.categories.map((c) => [c.slug, c.name]));
  const counts = {};
  for (const item of a.seedItems) counts[item.category] = (counts[item.category] || 0) + 1;
  const items = a.seedItems.slice(0, 4).map((item, index) => ({
    name: item.name,
    category: categoryName[item.category] || item.category,
    price: `${moneyLabel(item.price)}${index === 0 ? '' : ''}`,
    tag: index === 0 ? 'Featured' : '',
  }));
  const customerNames = ['Maya Chen', 'Jon Bell', 'Priya Nair', 'Tomás Silva'];
  const refParts = ['8F2K1', '7Q4M9', '6L9A2', '5R1C7'];
  const rows = customerNames.map((name, index) => {
    const status = a.statuses[(index + 1) % a.statuses.length] || a.statuses[0];
    const pair = a.seedItems.slice(index, index + 2);
    const total = pair.reduce((sum, it) => sum + Number(it.price || 0), 0);
    return {
      reference: `${a.orderPrefix}-${refParts[index]}`,
      customer: name,
      date: ['Today', 'Today', 'Yesterday', '12 Mar'][index],
      status: status.label,
      tone: status.tone || 'info',
      total: moneyLabel(total || 0),
    };
  });
  const admin = {
    brand: a.brandNames[0],
    title: 'Dashboard',
    subtitle: 'Business at a glance',
    nav: ['Dashboard', a.labels.items, a.labels.orders, 'Customers', 'Settings'],
    kpis: [
      { label: 'Revenue', value: '$12,480', note: 'Excludes cancelled & refunded' },
      { label: a.labels.orders, value: '38', note: '7 open' },
      { label: a.labels.items, value: String(a.seedItems.length), note: `${counts[a.categories[0]?.slug] || 2} need attention` },
      { label: 'Customers', value: '86', note: '12 newsletter subscribers' },
    ],
    rows,
    topTitle: `Top ${a.labels.items.toLowerCase()}`,
    rank: a.seedItems.slice(0, 3).map((item) => ({ name: item.name, value: moneyLabel(item.price) })),
  };
  const preview = {
    archetype: a.id,
    brand: a.brandNames[0],
    eyebrow: a.hero.eyebrow,
    title: a.hero.title,
    subtitle: a.hero.subtitle,
    cta: a.hero.cta,
    secondaryCta: a.hero.secondaryCta,
    notice: a.id === 'ecommerce' ? 'Free shipping over $75 · 30-day returns' : `${a.label} · demo workspace with sample data`,
    nav: [
      { label: 'Home', active: true },
      { label: a.labels.catalog },
      { label: a.labels.track },
      { label: 'Account' },
    ],
    categories: a.categories.slice(0, 4).map((c) => ({ name: c.name, count: counts[c.slug] || 0, blurb: c.blurb })),
    items,
    admin,
    promo: {
      eyebrow: a.id === 'ecommerce' ? 'Seasonal edit' : 'Ready when you are',
      title: a.hero.cta,
      cta: a.hero.secondaryCta || a.hero.cta,
    },
  };
  previewCache.set(archetypeId, preview);
  return preview;
}

/** Full catalog consumed by the desktop gallery (generated into renderer/theme-catalog.mjs). */
export function buildThemeCatalog() {
  return THEME_LIST.map((theme) => ({
    id: theme.id,
    archetype: theme.archetype,
    name: theme.name,
    tagline: theme.tagline,
    description: theme.description,
    isDefault: theme.isDefault,
    scheme: theme.scheme,
    tokens: { ...theme.tokens },
    layout: { ...theme.layout },
    preview: previewFor(theme.archetype),
  }));
}
