// Reads a message with a small local chat model: what kind it is, order items, amounts, the
// "when" phrase, and which earlier item a follow-up refers to. The model proposes; this code
// checks every field against the message text and drops anything it can't back up, so a confused
// model can only make Kairos fall back to the plain behaviour, never invent data.

const KINDS = ['meeting', 'order', 'important', 'noise'];
const SCHEMA = {
  type: 'object',
  properties: {
    kind: { enum: KINDS },
    items: {
      type: 'array', maxItems: 8,
      items: { type: 'object', properties: { name: { type: 'string' }, qty: { type: ['number', 'null'] }, unit: { type: ['string', 'null'] } }, required: ['name', 'qty', 'unit'] },
    },
    amount: { type: ['number', 'null'] },
    when: { type: ['string', 'null'] },
    link: { type: ['integer', 'null'] },
    change: { enum: ['add', 'replace', 'cancel', null] },
  },
  required: ['kind', 'items', 'amount', 'when', 'link', 'change'],
};

const SYSTEM = `You read WhatsApp messages sent to a small business (English, Hindi, Hinglish) and fill a JSON form.
- kind: "meeting" = wants to meet, call, visit or reschedule. "order" = buying, quantities, dispatch, delivery, order status or changes to an order. "important" = money, prices, quotes, invoices, payments, complaints, problems, contracts or other real business questions. "noise" = greetings, wishes, thanks, chit-chat, jokes, forwards, personal talk.
- items: products ordered or changed in THIS message. name = the product words, qty = the number, unit = carton/kg/piece/dozen/bag/roll/box/unit/quintal or null. Empty list if no product.
- amount: money mentioned (rupees), as a plain number ("1.2 lakh" = 120000, "45,000" = 45000). null if none.
- when: copy the exact words that say when (e.g. "kal 4 baje", "friday", "next week"). null if none.
- link: if the message changes or follows up one of the EARLIER items, its number; otherwise null.
- change: for a linked item, "add" (more of it), "replace" (new quantity/time), or "cancel". null if not linked.
Copy words from the message; never guess.`;

function prompt(text, context) {
  const earlier = context.length ? context.map((c, i) => `${i + 1}. [${c.kind}] ${c.title}`).join('\n') : '(none)';
  return `Earlier items:\n${earlier}\n\nMessage: "${String(text).replace(/\s+/g, ' ').slice(0, 600)}"`;
}

const SHOTS = [
  [prompt('send 50 kg sugar and 2 dozen soap by monday', []),
    { kind: 'order', items: [{ name: 'sugar', qty: 50, unit: 'kg' }, { name: 'soap', qty: 2, unit: 'dozen' }], amount: null, when: 'by monday', link: null, change: null }],
  [prompt('5 nahi 6 baje karte hai', [{ kind: 'order', title: '10 boxes tiles' }, { kind: 'meeting', title: 'call tomorrow 5pm' }]),
    { kind: 'meeting', items: [], amount: null, when: '6 baje', link: 2, change: 'replace' }],
  [prompt('happy diwali bhai, sab ko meri taraf se wishes', []),
    { kind: 'noise', items: [], amount: null, when: null, link: null, change: null }],
];

function messages(text, context) {
  return [
    { role: 'system', content: SYSTEM },
    ...SHOTS.flatMap(([u, a]) => [{ role: 'user', content: u }, { role: 'assistant', content: JSON.stringify(a) }]),
    { role: 'user', content: prompt(text, context) },
  ];
}

// --- validation ---------------------------------------------------------------------------------

const WORD_NUM = { ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, das: 10, ten: 10, dozen: 12, darjan: 12 };
const SCALE = { k: 1e3, thousand: 1e3, hazar: 1e3, hazaar: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, cr: 1e7, crore: 1e7 };

// Every number the text actually contains, including "1.2 lakh", "45k", "ek", "45,000".
function numbersIn(text) {
  const out = new Set();
  const t = String(text).toLowerCase();
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|hazaa?r|lakhs?|lac|cr|crore)?\b/g)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    out.add(n);
    if (m[2]) out.add(Math.round(n * SCALE[m[2]]));
  }
  for (const w of t.split(/[^\p{L}]+/u)) if (WORD_NUM[w]) out.add(WORD_NUM[w]);
  return out;
}

// Small models write placeholders as text ("null", "none", "N/A"): those mean empty.
const clean = (s, max) => {
  const v = typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').slice(0, max) : '';
  return v && !/^(null|none|n\/?a|nil|-|unknown|undefined)$/i.test(v) ? v : null;
};

function validate(raw, text, context) {
  const nums = numbersIn(text);
  const lower = String(text).toLowerCase();
  const out = { kind: KINDS.includes(raw?.kind) ? raw.kind : null, items: [], amount: null, when: null, link: null, change: null };

  for (const it of Array.isArray(raw?.items) ? raw.items : []) {
    const name = clean(it?.name, 60);
    if (!name) continue;
    const qty = Number.isFinite(it.qty) && it.qty > 0 && it.qty < 1e6 && nums.has(it.qty) ? it.qty : null; // the number must be in the message
    out.items.push({ name, qty, unit: clean(it.unit, 15) });
  }
  if (Number.isFinite(raw?.amount) && raw.amount > 0 && nums.has(raw.amount)) out.amount = raw.amount;
  const when = clean(raw?.when, 60);
  if (when && lower.includes(when.toLowerCase())) out.when = when; // copied words only
  if (Number.isInteger(raw?.link) && raw.link >= 1 && raw.link <= context.length) {
    out.link = raw.link - 1; // the model counts from 1
    out.change = ['add', 'replace', 'cancel'].includes(raw.change) ? raw.change : 'replace';
  }
  return out;
}

// chat: async (messages, schema) => parsed JSON object. context: recent items for this chat.
async function extract(text, context, chat) {
  const raw = await chat(messages(text, context), SCHEMA);
  return validate(raw, text, context);
}

// "20 carton blue; 5 kg sugar"
const itemsText = (items) => items.map((i) => [i.qty, i.unit, i.name].filter((x) => x !== null && x !== undefined).join(' ')).join('; ');

module.exports = { extract, validate, numbersIn, itemsText, SCHEMA, messages };
