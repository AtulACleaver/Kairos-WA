const test = require('node:test');
const assert = require('node:assert');
const { validate, numbersIn, itemsText } = require('./extract');

test('numbers the message really contains', () => {
  const n = numbersIn('balance 1.2 lakh, earlier 45,000 and ek box, 45k');
  for (const x of [1.2, 120000, 45000, 1, 45]) assert.ok(n.has(x), String(x));
  assert.ok(!n.has(7));
});

test('validation drops anything the text does not back up', () => {
  const ctx = [{ kind: 'order', title: '20 carton blue' }];
  const v = validate({
    items: [{ name: 'blue', qty: 30, unit: 'carton' }, { name: 'red', qty: 99, unit: null }, { name: '', qty: 1, unit: null }],
    amount: 5000, when: 'next tuesday', link: 1, change: 'weird',
  }, 'blue ki jagah 30 kar do', ctx);
  assert.deepEqual(v.items, [{ name: 'blue', qty: 30, unit: 'carton' }, { name: 'red', qty: null, unit: null }]); // 99 isn't in the text
  assert.equal(v.amount, null); // 5000 isn't either
  assert.equal(v.when, null); // not copied from the message
  assert.equal(v.link, 0);
  assert.equal(v.change, 'replace');
  assert.equal(validate({ link: 5 }, 'x', ctx).link, null); // out of range
  assert.equal(validate(null, 'x', ctx).items.length, 0); // garbage in, plain behaviour out
});

test('items read back as text', () => {
  assert.equal(itemsText([{ name: 'blue', qty: 20, unit: 'carton' }, { name: 'pens', qty: null, unit: null }]), '20 carton blue; pens');
});

test('placeholder words count as empty', () => {
  const v = validate({ kind: 'important', items: [{ name: 'payment', qty: null, unit: 'null' }], amount: 45000, when: 'N/A', link: null, change: null }, 'payment of 45,000 sent', []);
  assert.deepEqual(v.items, [{ name: 'payment', qty: null, unit: null }]);
  assert.equal(v.when, null);
  assert.equal(v.amount, 45000);
});
