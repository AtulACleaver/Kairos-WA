// Scores Kairos' sorting, detail reading and follow-up linking on engine/eval/set.js.
//   node scripts/eval.js
// Sorting runs with rules only, and with Epsilon too when it is installed.
const { classify } = require('../engine/classify');
const { itemsFrom, amountFrom, whenPhrase, followUp } = require('../engine/details');
const set = require('../engine/eval/set');

const pct = (a, b) => `${a}/${b} (${Math.round((100 * a) / b)}%)`;
const words = (s) => String(s || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const unitOf = (u) => (u ? String(u).toLowerCase().replace(/(e?s)$/, '') : null);

async function sorting(label, embed) {
  let ok = 0;
  const misses = [];
  for (const c of set.sort) {
    const got = (await classify({ body: c.text, type: 'text' }, embed)).kind;
    if (got === c.kind) ok++; else misses.push(`  ${c.kind} → ${got}: ${c.text}`);
  }
  console.log(`Sorting, ${label}: ${pct(ok, set.sort.length)}`);
  if (misses.length) console.log(misses.join('\n'));
}

const itemsMatch = (want, got) => want.length === got.length && want.every((w) => got.some((g) => (w.qty === undefined || g.qty === w.qty)
  && (!w.unit || unitOf(g.unit) === unitOf(w.unit)) && words(w.name).some((x) => words(g.name).includes(x))));
const whenMatch = (want, got) => !!got && words(want).filter((w) => words(got).includes(w)).length >= Math.ceil(words(want).length / 2);

function details(label, cases) {
  const s = { items: [0, 0], amount: [0, 0], when: [0, 0] };
  const misses = [];
  for (const c of cases) {
    if (c.items) { s.items[1]++; const g = itemsFrom(c.text); if (itemsMatch(c.items, g)) s.items[0]++; else misses.push(`  items ${JSON.stringify(g)} ← ${c.text}`); }
    if ('amount' in c) { s.amount[1]++; const g = amountFrom(c.text); if (g === c.amount) s.amount[0]++; else misses.push(`  amount ${g} ← ${c.text}`); }
    if (c.when) { s.when[1]++; const g = whenPhrase(c.text); if (whenMatch(c.when, g)) s.when[0]++; else misses.push(`  when ${JSON.stringify(g)} ← ${c.text}`); }
  }
  console.log(`Details, ${label}: items ${pct(...s.items)} · amount ${pct(...s.amount)} · when ${pct(...s.when)}`);
  if (misses.length) console.log(misses.join('\n'));
}

function links(label, cases) {
  let ok = 0, wrong = 0;
  const misses = [];
  for (const c of cases) {
    const g = followUp(c.text, c.context);
    if (g.link === c.link && (c.link === null || g.change === c.change)) ok++;
    else { if (g.link !== null && g.link !== c.link) wrong++; misses.push(`  got ${g.link}/${g.change} want ${c.link}/${c.change} ← ${c.text}`); }
  }
  console.log(`Follow-ups, ${label}: ${pct(ok, cases.length)} · ${wrong} linked to the wrong item`);
  if (misses.length) console.log(misses.join('\n'));
}

(async () => {
  await sorting('rules only', null);
  const epsilon = require('../engine/epsilon');
  if (epsilon.installed()) { await sorting('rules + Epsilon', epsilon.embed); epsilon.stop(); }
  details('eval set', set.extract);
  details('held out', set.heldoutExtract);
  links('eval set', set.link);
  links('held out', set.heldoutLink);
  process.exit(0);
})();
