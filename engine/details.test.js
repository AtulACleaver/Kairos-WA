const test = require('node:test');
const assert = require('node:assert');
const { itemsFrom, amountFrom, whenPhrase } = require('./details');

const names = (t) => itemsFrom(t).map((i) => `${i.qty}|${i.unit || ''}|${i.name}`);

test('order items', () => {
  assert.deepEqual(names('bhai 20 carton blue wala bhej do friday tak'), ['20|carton|blue wala']);
  assert.deepEqual(names('please pack 12 dozen of the red mugs and 6 dozen white'), ['12|dozen|red mugs', '6|dozen|white']);
  assert.deepEqual(names('Need 5 more rolls of the 2mm wire'), ['5|roll|2mm wire']);
  assert.deepEqual(names('send 50 kg sugar and 25 kg dal by monday'), ['50|kg|sugar', '25|kg|dal']);
  assert.deepEqual(names('Order: 3 x A4 paper box, 10 x blue pens'), ['3|box|A4 paper', '10||blue pens']);
  assert.deepEqual(names('I would like to place an order for 100 t-shirts, size L'), ['100||t-shirts']);
  assert.deepEqual(names('meeting at 4 baje'), []);
});

test('amounts: the last money figure', () => {
  assert.equal(amountFrom('payment of 45,000 sent via NEFT, please confirm'), 45000);
  assert.equal(amountFrom('Rs 12500 transferred, check karo'), 12500);
  assert.equal(amountFrom('your rate is 850 per piece, can you do 800?'), 800);
  assert.equal(amountFrom('balance 1.2 lakh kab tak doge?'), 120000);
  assert.equal(amountFrom('invoice of ₹7,800 is wrong, it should be 7,200'), 7200);
  assert.equal(amountFrom('send 50 kg sugar'), null);
  assert.equal(amountFrom('kal 4 baje'), null);
});

test('when phrase is copied from the message', () => {
  assert.equal(whenPhrase('kal subah 11 baje office aa jaun?'), 'kal subah 11 baje');
  assert.equal(whenPhrase('Can we connect on a call tomorrow at 6pm?'), 'tomorrow at 6pm');
  assert.equal(whenPhrase('Lets do the site visit on saturday morning'), 'on saturday morning');
  assert.equal(whenPhrase('please send 20 boxes'), null);
});
