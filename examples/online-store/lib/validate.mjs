import { HttpError } from './http.mjs';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export function text(value, { field = 'value', min = 1, max = 500, optional = false } = {}) {
  if (value == null || value === '') {
    if (optional) return '';
    throw new HttpError(400, `${field} is required.`);
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new HttpError(400, `${field} must be text.`);
  }
  const out = String(value).trim();
  if (out.length < min) {
    throw new HttpError(400, optional && out.length === 0 ? `${field} is invalid.` : `${field} must be at least ${min} characters.`);
  }
  if (out.length > max) throw new HttpError(400, `${field} must be ${max} characters or fewer.`);
  return out;
}

export function email(value, { field = 'Email', optional = false } = {}) {
  if (value == null || value === '') {
    if (optional) return '';
    throw new HttpError(400, `${field} is required.`);
  }
  const out = String(value).trim().toLowerCase();
  if (out.length > 254 || !EMAIL_RE.test(out)) throw new HttpError(400, `Enter a valid email address.`);
  return out;
}

export function int(value, { field = 'value', min = 0, max = 1_000_000, fallback = undefined } = {}) {
  if (value == null || value === '') {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, `${field} is required.`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new HttpError(400, `${field} must be a whole number.`);
  if (n < min || n > max) throw new HttpError(400, `${field} must be between ${min} and ${max}.`);
  return n;
}

export function money(value, { field = 'Price' } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${field} must be a positive number.`);
  if (n > 10_000_000) throw new HttpError(400, `${field} is unrealistically high.`);
  return Math.round(n * 100);
}

export function oneOf(value, allowed, { field = 'Status' } = {}) {
  if (!allowed.includes(value)) throw new HttpError(400, `${field} is invalid.`);
  return value;
}

export function slugify(textValue) {
  return String(textValue).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
