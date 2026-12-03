'use strict';

const { TIME_ZONE, FLAVOUR_CODES } = require('./config');

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.body = { error: message, ...extra };
  }
}

const bad = (message, extra) => new HttpError(400, message, extra);

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Today's date in India as YYYY-MM-DD. */
function today(now = new Date()) {
  return dayFormat.format(now);
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

function monthRange(month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

/** A whole number from user input, or null when it isn't one. */
function toInt(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isInteger(n) ? n : null;
}

function cleanText(v, max, label) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw bad(`${label} must be text`);
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length > max) throw bad(`${label} is too long (max ${max} characters)`);
  return s || null;
}

function zeroItems() {
  return Object.fromEntries(FLAVOUR_CODES.map((c) => [c, 0]));
}

function sumItems(items) {
  return FLAVOUR_CODES.reduce((t, c) => t + (items[c] || 0), 0);
}

module.exports = {
  HttpError, bad, today, isDate, addDays, daysBetween, monthRange, toInt, cleanText,
  zeroItems, sumItems,
};
