// Plain-code reading of order items, money amounts, the "when" phrase and follow-ups to earlier items.
// No model: rules + Epsilon decide the kind; these only read what the message actually contains.

const UNITS = 'cartons?|ctns?|boxe?s?|kgs?|kilos?|grams?|gms?|g|litres?|liters?|ltrs?|l|pieces?|pcs?|pc|dozens?|darjan|bags?|rolls?|quintals?|qtls?|tons?|tonnes?|units?|packets?|pkts?|packs?|bottles?|meters?|metres?|mtrs?|feet|ft|sets?|pairs?|bundles?|sacks?|bori|peti|cans?|jars?|reams?|sheets?';
// Words that end an item name (verbs, connectors, time words) in English and Hinglish.
const STOP = new Set(('bhej bhejo bhejna bhejdo bhijwa by chahiye chaiye kar karo karna kardo do de dena dedo please pls plz and aur also asap tak till before for to today tomorrow kal aaj parso ' +
  'nahi karte karenge rakhte size separate order urgently urgent jaldi abhi monday tuesday wednesday thursday friday saturday sunday next agle week hafte by is are was the with from on in at sir ji bhai').split(' '));
const SKIP = new Set(['of', 'the', 'more', 'extra', 'aur', 'x', '-', 'nos', 'no']);

// "20 carton blue wala", "12 dozen of the red mugs and 6 dozen white", "3 x A4 paper", "100 t-shirts"
const IS_UNIT = new RegExp(`^(${UNITS})$`, 'i');
const QTY = new RegExp(`^(\\d+(?:\\.\\d+)?)(${UNITS})?$`, 'i'); // "20", "20kg" — but not "2mm", "6pm", "X12"
const NOT_ITEM = /^(baje|am|pm|rs|inr|rupees?|%|percent|days?|hours?|hrs?|mins?|minutes?|lakhs?|k|baj|tarikh|date|th|st|nd|rd)$/i;

function itemsFrom(text) {
  const words = String(text).split(/[\s,;!?:()]+/).map((w) => w.replace(/\.+$/, '')).filter(Boolean);
  const items = [];
  for (let i = 0; i < words.length; i++) {
    const m = QTY.exec(words[i]);
    if (!m || /^(rs|₹|inr)\.?$/i.test(words[i - 1] || '')) continue;
    let j = i + 1;
    let unit = m[2] || null;
    while (j < words.length && SKIP.has(words[j].toLowerCase())) j++; // "x", "more", "of the"
    if (!unit && j < words.length && IS_UNIT.test(words[j])) unit = words[j++];
    if (!unit && NOT_ITEM.test(words[j] || '')) continue; // a time, a price, a duration
    const name = [];
    for (; j < words.length && name.length < 3; j++) {
      const lw = words[j].toLowerCase();
      if (!name.length && SKIP.has(lw)) continue;
      if (!unit && name.length && IS_UNIT.test(words[j])) { unit = words[j]; break; } // '3 x A4 paper box'
      if (STOP.has(lw) || QTY.test(words[j]) || IS_UNIT.test(words[j])) break;
      name.push(words[j]);
    }
    if (!name.length && !unit) continue; // a bare number is not an item
    items.push({ name: name.join(' ') || unit, qty: Number(m[1]), unit: unit ? unit.toLowerCase().replace(/e?s$/, '') : null });
  }
  return items;
}

const SCALE = { k: 1e3, thousand: 1e3, hazar: 1e3, hazaar: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, cr: 1e7, crore: 1e7 };
// The money figure a message is about: the LAST money-looking number ("it should be 7,200",
// "can you do 800?" — the ask or the correction comes last).
function amountFrom(text) {
  const t = String(text).toLowerCase();
  let last = null;
  const re = /(₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaa?r|lakhs?|lac|cr|crore|rupees?|rs|\/-)?/g;
  let m;
  while ((m = re.exec(t))) {
    const raw = m[2].replace(/,/g, '');
    let n = Number(raw);
    if (!Number.isFinite(n)) continue;
    const scale = SCALE[m[3]];
    if (scale) n = Math.round(n * scale);
    const moneyish = m[1] || scale || /^(rupees?|rs|\/-)$/.test(m[3] || '') || m[2].includes(',') || n >= 100;
    const followedByUnit = new RegExp(`^\\s*(${UNITS}|baje|am|pm|%|days?|hours?)\\b`, 'i').test(t.slice(re.lastIndex)) && !m[1];
    if (moneyish && !followedByUnit) last = n;
  }
  return last;
}

const WHEN_WORD = /^(kal|aaj|parso|parson|today|tonight|tomorrow|tmrw|tmr|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun|morning|evening|afternoon|night|subah|shaam|sham|raat|dopahar|next|agle|week|hafte|month|mahine|baje|am|pm|noon|eod|\d{1,2}([:.]\d{2})?(am|pm)?)$/i;
// The words that say when, copied from the message: "kal subah 11 baje", "tomorrow at 6pm".
function whenPhrase(text) {
  const words = String(text).split(/[\s,!?]+/).filter(Boolean);
  let first = -1, last = -1;
  words.forEach((w, i) => {
    const lw = w.toLowerCase().replace(/[.?!]+$/, '');
    const timeWord = WHEN_WORD.test(lw) && !(/^\d+$/.test(lw) && !/^(baje|am|pm)$/i.test(words[i + 1] || '') && !/^(at|by)$/i.test(words[i - 1] || ''));
    if (!timeWord) return;
    if (first < 0) first = i;
    last = i;
  });
  if (first < 0 || words.slice(first, last + 1).every((w) => /^(morning|evening|week|month|next|agle)$/i.test(w))) return null;
  return words.slice(Math.max(0, first - (/^(at|by|on)$/i.test(words[first - 1] || '') ? 1 : 0)), last + 1).join(' ');
}

// --- follow-ups -----------------------------------------------------------------------------
// A message changes an earlier item only when it BOTH uses change words AND names that item (a
// shared product word, or "that order" / "the meeting"). Anything less is filed as new, which is
// the safe mistake: a wrong link would edit someone's order.

const CANCEL = /\b(cancel+e?d?|cancle|mat bhej\w*|nahi chahiye|rehne do|band kar\w*|drop it|call off)\b/i;
const ADD = /\b(add|aur|more|extra|bhi)\b/i;
const REPLACE = /\b(kar do|kar dena|kardo|karna hai|instead|ki jagah|jagah|make it|change|badal\w*|nahi)\b/i;
const SEPARATE = /\b(separate|alag|new order|naya order|another order|dusra order)\b/i;
const MEETING_REF = /\b(meeting|call|baje|time|visit|milte|milna|am|pm)\b|\d\s*(am|pm)\b/i;
const ORDER_REF = /\b(order|that|wo|woh|wala|wali|last|pichla|previous)\b/i;
const FILLER = new Set(('the and for with this that from your please pls kar karo do dena hai tha bhi aur more add order cancel instead jagah make change ' +
  'wala wali wale nahi chahiye mat bhejo meeting call baje time kal aaj new also need same last').split(' '));

const content = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !FILLER.has(w) && !/^\d+$/.test(w));

// context: [{ kind, title }] oldest first. Returns { link: index | null, change: 'add' | 'replace' | 'cancel' | null }.
function followUp(text, context) {
  const none = { link: null, change: null };
  const t = String(text);
  if (!context.length || SEPARATE.test(t)) return none;
  const change = CANCEL.test(t) ? 'cancel' : ADD.test(t) && /\d/.test(t) ? 'add' : REPLACE.test(t) ? 'replace' : null;
  if (!change) return none;
  const words = new Set(content(t));
  // Newest first: a follow-up is almost always about the latest matching item.
  for (let i = context.length - 1; i >= 0; i--) {
    const c = context[i];
    const named = content(c.title).some((w) => words.has(w));
    const referred = c.kind === 'meeting' ? MEETING_REF.test(t) && !itemsFrom(t).length : c.kind === 'order' && ORDER_REF.test(t) && !MEETING_REF.test(t);
    if ((c.kind === 'order' || c.kind === 'meeting') && (named || referred)) return { link: i, change };
  }
  return none;
}

// "20 carton blue; 5 kg sugar"
const itemsText = (items) => items.map((i) => [i.qty, i.unit, i.name].filter((x) => x !== null && x !== undefined).join(' ')).join('; ');

// The newest earlier order whose title shares a product word with the text (a document caption).
function namedOrder(text, context) {
  const words = new Set(content(text));
  for (let i = context.length - 1; i >= 0; i--) if (context[i].kind === 'order' && content(context[i].title).some((w) => words.has(w))) return i;
  return null;
}

module.exports = { itemsFrom, amountFrom, whenPhrase, followUp, itemsText, namedOrder };
