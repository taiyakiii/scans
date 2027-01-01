// Pure functions: turn OCR output into readable text and first guesses for the form.
// Everything here is a guess the user can correct. No DOM, so it can be unit-tested.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const AMOUNT = /([$€£]?)\s?(\d{1,3}(?:,\d{3})+|\d+)[.,]\s?(\d{2})(?![\d.,]*\d)/g;

// lines: [{ text, x0, y0, x1, y1, para }] -> text with paragraphs kept (pamphlets, letters)
export function blockText(lines) {
  let out = '', prev = null;
  for (const l of lines) {
    if (prev !== null) out += l.para === prev ? '\n' : '\n\n';
    out += l.text; prev = l.para;
  }
  return out;
}

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

// Words grouped into rows by height on the page: [{ mid, h, parts }]
function toRows(words) {
  const rows = [];
  for (const w of [...words].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const mid = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
    const row = rows.find((r) => Math.abs(r.mid - mid) < Math.max(r.h, h) * 0.5);
    if (row) row.parts.push(w); else rows.push({ mid, h, parts: [w] });
  }
  for (const r of rows) r.parts.sort((a, b) => a.x0 - b.x0);
  return rows;
}
// Widest empty strip across the words on one axis: { size, at }
function widestGap(words, lo, hi) {
  const s = [...words].sort((a, b) => a[lo] - b[lo]);
  let end = s[0][hi], best = { size: 0, at: 0 };
  for (const w of s) {
    if (w[lo] - end > best.size) best = { size: w[lo] - end, at: (w[lo] + end) / 2 };
    end = Math.max(end, w[hi]);
  }
  return best;
}
// Several rows of running text, not a column of prices or bullets.
const isColumn = (words) => { const n = toRows(words).length; return n >= 2 && words.length / n >= 2; };

// True when some row just has an ordinary word space there, e.g. a large heading across both columns.
const cutsThroughRow = (words, at) => toRows(words).some((r) => r.parts.some((p, i) => {
  const next = r.parts[i + 1];
  return next && p.x1 <= at && next.x0 >= at && next.x0 - p.x1 < Math.min(p.y1 - p.y0, next.y1 - next.y0) * 0.8;
}));

// Reading order for pages with columns: split at an empty vertical strip, else at the largest
// blank band (so a full-width heading comes off first), and repeat on each piece.
export function columnText(words, depth = 0) {
  if (!words.length) return '';
  const h = median(words.map((w) => w.y1 - w.y0));
  const split = (axis, gap) => [words.filter((w) => w[axis] < gap.at), words.filter((w) => w[axis] >= gap.at)];
  if (depth < 40) {
    const v = widestGap(words, 'x0', 'x1');
    if (v.size > h * 1.2 && !cutsThroughRow(words, v.at)) {
      const [a, b] = split('x0', v);
      if (isColumn(a) && isColumn(b)) return columnText(a, depth + 1) + '\n\n' + columnText(b, depth + 1);
    }
    const g = widestGap(words, 'y0', 'y1');
    if (g.size > h) { const [a, b] = split('y0', g); return columnText(a, depth + 1) + '\n\n' + columnText(b, depth + 1); }
  }
  return toRows(words).map((r) => r.parts.map((p) => p.text).join(' ')).join('\n');
}
const pageText = (lines) => (lines.length && lines.every((l) => l.words) ? columnText(lines.flatMap((l) => l.words)) : blockText(lines));

// Join pieces at the same height into one row, so "TOTAL" meets the price printed far to its right.
export function rowText(lines) {
  const rows = [];
  for (const l of [...lines].sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1))) {
    const mid = (l.y0 + l.y1) / 2, h = l.y1 - l.y0;
    const row = rows.find((r) => Math.abs(r.mid - mid) < Math.min(r.h, h) * 0.5);
    if (row) row.parts.push(l); else rows.push({ mid, h, parts: [l] });
  }
  return rows.map((r) => r.parts.sort((a, b) => a.x0 - b.x0).map((p) => p.text).join('  ')).join('\n');
}

export function amounts(line) {
  return [...line.matchAll(AMOUNT)].map((m) => ({ sym: m[1], value: Number(m[2].replace(/,/g, '') + '.' + m[3]) }));
}

export function looksLikeReceipt(text) {
  const words = [/\bsub\s?-?total\b/i, /\btotal\b/i, /\b(sales )?tax\b/i, /\b(visa|mastercard|amex|debit|credit)\b/i,
    /\b(cash|change)\b/i, /\b(receipt|invoice)\b/i, /\b(qty|cashier|register)\b/i, /\bamount (due|paid)\b/i];
  return amounts(text).length > 0 && words.filter((w) => w.test(text)).length >= 2;
}

export function guessAmount(text) {
  const lines = text.split('\n');
  let best = null;
  lines.forEach((line, i) => {
    if (!/\b(total|amount due|amount paid|balance due)\b/i.test(line)) return;
    if (/sub\s?-?total|total (tax|savings|saved|items|discount)|tax total|you saved/i.test(line)) return;
    let found = amounts(line);
    if (!found.length && !/\d/.test(line)) found = amounts(lines[i + 1] || '');
    if (!found.length) return;
    const a = found[found.length - 1];
    const score = /grand total|amount due|balance due/i.test(line) ? 2 : 1;
    if (!best || score > best.score || (score === best.score && a.value > best.value)) best = { ...a, score };
  });
  return best ? best.sym + best.value.toFixed(2) : '';
}

function iso(y, m, d, now) {
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (y < 1990 || y > now.getFullYear() + 3 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// First full date (with a year) in the text, as YYYY-MM-DD. mdy: 01/05/26 means Jan 5.
export function guessDate(text, { mdy = true, now = new Date() } = {}) {
  const hits = [];
  const add = (m, y, mo, d) => { const v = iso(+y, +mo, +d, now); if (v) hits.push([m.index, v]); };
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) add(m, m[1], m[2], m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})\b/g)) {
    let [mo, d] = mdy ? [m[1], m[3]] : [m[3], m[1]];
    if (+mo > 12) [mo, d] = [d, mo];
    add(m, m[4], mo, d);
  }
  const mon = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  const idx = (s) => MONTHS.indexOf(s.toLowerCase()) + 1;
  for (const m of text.matchAll(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, 'gi'))) add(m, m[3], idx(m[1]), m[2]);
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${mon},?\\s+(\\d{4})\\b`, 'gi'))) add(m, m[3], idx(m[2]), m[1]);
  hits.sort((a, b) => a[0] - b[0]);
  return hits.length ? hits[0][1] : '';
}

// Receipts: the shop name is the first proper line. Anything else: the biggest lettering.
export function guessTitle(lines, receipt) {
  const good = lines.filter((l) => {
    const letters = (l.text.match(/\p{L}/gu) || []).length;
    return letters >= 3 && letters / l.text.replace(/\s/g, '').length > 0.6;
  });
  if (!good.length) return '';
  const pick = receipt ? good.reduce((a, b) => (b.y0 < a.y0 ? b : a))
    : good.reduce((a, b) => (b.y1 - b.y0 > (a.y1 - a.y0) * 1.1 ? b : a));
  return pick.text.replace(/\s+/g, ' ').trim().slice(0, 80);
}

// pages: [lines, ...]
export function guessAll(pages, opts) {
  const rows = pages.map(rowText).join('\n');
  const receipt = looksLikeReceipt(rows);
  const first = pages.find((p) => p.length) || [];
  return {
    texts: pages.map((p) => (receipt ? rowText(p) : pageText(p))),
    type: receipt ? 'receipt' : 'other',
    title: guessTitle(first, receipt),
    date: guessDate(rows, opts),
    amount: receipt ? guessAmount(rows) : '',
  };
}

export const parseTags = (s) => [...new Set(s.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 20);

export function matches(item, query) {
  const hay = [item.title, item.type, item.date, item.amount, item.notes, item.text, ...item.tags].join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}
