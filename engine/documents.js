'use strict';

let pdfjsPromise;

async function pdfText(filePath) {
  pdfjsPromise ||= import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfjs = await pdfjsPromise;
  const data = new Uint8Array(require('fs').readFileSync(filePath));
  if (data.byteLength > 25 * 1024 * 1024) throw new Error('PDF is too large for local text extraction');
  const pdf = await pdfjs.getDocument({ data, useSystemFonts: true, isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  for (let pageNo = 1; pageNo <= Math.min(pdf.numPages, 30); pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    pages.push(content.items.map((item) => item.str || '').join(' '));
  }
  await pdf.destroy();
  return pages.join('\n').replace(/[\t\u00a0 ]+/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, 100_000);
}

const amount = (s) => {
  const n = Number(String(s || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

function capture(text, expression, parse = (x) => x.trim()) {
  const match = expression.exec(text);
  return match?.[1] ? parse(match[1]) : null;
}

function isoDate(raw) {
  if (!raw) return null;
  if (/^20\d{2}-\d{2}-\d{2}$/.test(raw)) return raw;
  const [a, b, c] = raw.split(/[\/-]/).map(Number);
  const year = c < 100 ? (c < 70 ? 2000 + c : 1900 + c) : c;
  const month = b > 12 ? a : a > 12 ? b : b; // Prefer day/month for ambiguous local formats.
  const day = b > 12 ? b : a > 12 ? a : a;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function invoiceCandidates(text) {
  const source = String(text || '');
  const flat = source.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ');
  const invoiceLike = /\b(invoice|bill|receipt|quotation|quote|tax invoice|payment due|amount due)\b/i.test(flat);
  const fields = {};
  const add = (key, value, confidence) => { if (value !== null && value !== undefined && value !== '') fields[key] = { value, confidence }; };

  add('invoiceNumber', capture(flat, /\b(?:invoice|bill|receipt|quotation|quote)\s*(?:number|no\.?|#|id)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\/-]{2,})\b/i), 0.96);
  const dateRaw = capture(flat, /\b(?:(?:invoice|bill|quote|quotation)\s+date|date)\s*[:#-]?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|20\d{2}-\d{2}-\d{2})\b/i);
  if (dateRaw) add('invoiceDate', isoDate(dateRaw), dateRaw.includes('-') && /^20\d{2}-/.test(dateRaw) ? 0.94 : 0.72);

  const money = '(?:₹|Rs\\.?|INR)?\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)';
  add('total', capture(flat, new RegExp(`\\b(?:grand\\s+total|invoice\\s+total|quote\\s+total|offered\\s+price|quoted\\s+price|amount\\s+due|total\\s+due|net\\s+payable|total)\\s*[:=-]?\\s*${money}`, 'i'), amount), 0.96);
  add('subtotal', capture(flat, new RegExp(`\\b(?:sub\\s*total|taxable\\s+amount)\\s*[:=-]?\\s*${money}`, 'i'), amount), 0.92);
  add('tax', capture(flat, new RegExp(`\\b(?:total\\s+tax|gst|vat|tax)\\s*[:=-]?\\s*${money}`, 'i'), amount), 0.88);
  const dueRaw = capture(flat, /\b(?:due\s+date|payment\s+due|pay\s+by)\s*[:#-]?\s*(\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|20\d{2}-\d{2}-\d{2})\b/i);
  if (dueRaw) add('due', isoDate(dueRaw), dueRaw.includes('-') && /^20\d{2}-/.test(dueRaw) ? 0.94 : 0.72);
  add('supplier', capture(flat, /\b(?:supplier|seller|vendor|bill\s+from|quote\s+from|from)\s*[:#-]?\s*([A-Z][A-Z0-9 &.,'-]{2,50}?)(?=\s+(?:invoice|bill|quote|gst|tax|date|phone|email|address)\b|\s{2,}|$)/i), 0.78);

  const found = Object.values(fields);
  const confidence = found.length ? Math.min(...found.map((x) => x.confidence)) : 0;
  const needsReview = !fields.total || !fields.supplier || found.some((x) => x.confidence < 0.8);
  return { fields, confidence, needsReview, invoiceLike, textAvailable: source.trim().length >= 40 };
}

async function extractInvoice(file) {
  if (file.mimetype !== 'application/pdf') return { supported: false, fields: {}, confidence: 0, needsReview: true, invoiceLike: true, textAvailable: false };
  const text = await pdfText(file.localPath);
  return { supported: true, ...invoiceCandidates(text) };
}

module.exports = { pdfText, invoiceCandidates, extractInvoice };
