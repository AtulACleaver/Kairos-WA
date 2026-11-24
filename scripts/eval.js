// Scores Kairos' sorting and detail extraction on engine/eval/set.js.
//   node scripts/eval.js                      sorting only (rules, and Epsilon if installed)
//   node scripts/eval.js a.gguf b.gguf …      plus extraction/linking with each chat model
const path = require('path');
const { classify } = require('../engine/classify');
const { extract } = require('../engine/extract');
const { createLlm } = require('../engine/llm');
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

function itemsMatch(want, got) {
  if (!want) return got.length === 0 || true; // only scored where expected
  if (want.length !== got.length) return false;
  return want.every((w) => got.some((g) => (w.qty === undefined || g.qty === w.qty)
    && (!w.unit || unitOf(g.unit) === unitOf(w.unit))
    && words(w.name).some((x) => words(g.name).includes(x))));
}
const whenMatch = (want, got) => !want || (!!got && words(want).filter((w) => words(got).includes(w)).length >= Math.ceil(words(want).length / 2));

async function models(files, embed) {
  const bin = path.join(process.env.APPDATA || '', 'Kairos', 'epsilon', 'bin', process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
  for (const [i, file] of files.entries()) {
    const llm = createLlm({ bin, model: file, port: 2800 + i });
    const t0 = Date.now();
    await llm.chat([{ role: 'user', content: 'hi' }], { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }); // load
    const loadS = ((Date.now() - t0) / 1000).toFixed(1);
    const s = { sort: [0, 0], items: [0, 0], amount: [0, 0], when: [0, 0], link: [0, 0], ms: [] };
    const misses = [];
    const run = async (text, context) => { const t = Date.now(); try { return await extract(text, context, llm.chat); } finally { s.ms.push(Date.now() - t); } };
    s.combined = [0, 0];
    for (const c of set.sort) {
      const got = await run(c.text, []).catch(() => ({}));
      s.sort[1]++;
      if (got.kind === c.kind) s.sort[0]++; else misses.push(`  sort ${c.kind} → ${got.kind}: ${c.text}`);
      // Engine policy (engine/index.js applyDetails): the model's kind wins, except it can't drop a message the rules/Epsilon kept.
      const base = (await classify({ body: c.text, type: 'text' }, embed)).kind;
      const final = got.kind === 'noise' && base !== 'noise' ? base : got.kind || base;
      s.combined[1]++;
      if (final === c.kind) s.combined[0]++; else misses.push(`  combined ${c.kind} → ${final}: ${c.text}`);
    }
    for (const c of set.extract) {
      const got = await run(c.text, []).catch((e) => ({ items: [], error: e.message }));
      if (c.items) { s.items[1]++; if (itemsMatch(c.items, got.items)) s.items[0]++; else misses.push(`  items ${JSON.stringify(got.items)} ← ${c.text}`); }
      if (c.amount) { s.amount[1]++; if (got.amount === c.amount) s.amount[0]++; else misses.push(`  amount ${got.amount} ← ${c.text}`); }
      if (c.when) { s.when[1]++; if (whenMatch(c.when, got.when)) s.when[0]++; else misses.push(`  when ${JSON.stringify(got.when)} ← ${c.text}`); }
    }
    for (const c of set.link) {
      const got = await run(c.text, c.context).catch(() => ({ link: 'error' }));
      s.link[1]++;
      if (got.link === c.link && (c.link === null || got.change === c.change)) s.link[0]++;
      else misses.push(`  link ${got.link}/${got.change} (want ${c.link}/${c.change}) ← ${c.text}`);
    }
    llm.stop();
    const avg = Math.round(s.ms.reduce((a, b) => a + b, 0) / s.ms.length);
    console.log(`\n${path.basename(file)} — load ${loadS}s, ${avg} ms/message`);
    for (const k of ['sort', 'combined', 'items', 'amount', 'when', 'link']) console.log(`  ${k.padEnd(7)} ${pct(...s[k])}`);
    if (misses.length) console.log(misses.join('\n'));
  }
}

(async () => {
  await sorting('rules only', null);
  const epsilon = require('../engine/epsilon');
  const embed = epsilon.installed() ? epsilon.embed : null;
  if (embed) await sorting('rules + Epsilon', embed);
  if (process.argv.length > 2) await models(process.argv.slice(2), embed);
  epsilon.stop();
  process.exit(0);
})();
