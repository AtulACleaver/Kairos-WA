// Evaluation set: realistic English / Hindi / Hinglish small-business DMs. Nothing here is in
// examples.js, so classification scores are honest. Run: node scripts/eval.js
//
// sort:    { text, kind }                                  what classify() should decide
// extract: { text, kind, items?, amount?, when? }          fields the extractor should pull out
// link:    { context: [{ kind, title }], text, link, change }  which earlier item (0-based) a
//          follow-up refers to (null = new), and how it changes an order

const sort = [
  // meetings
  ['Can we connect on a call tomorrow evening?', 'meeting'],
  ['kal subah 11 baje office aa jaun?', 'meeting'],
  ['Are you around for a quick sync on Thursday', 'meeting'],
  ['meeting postpone kar dete hai, monday rakhte hai', 'meeting'],
  ['I will drop by your shop around 6 today', 'meeting'],
  ['ek baar video call pe baat kar lete hai', 'meeting'],
  ['Please block 30 mins on your calendar for the review', 'meeting'],
  ['can we discuss the samples in person next week', 'meeting'],
  ['aap kab free ho? baat karni thi', 'meeting'],
  ['Lets do the site visit on saturday morning', 'meeting'],
  // orders
  ['bhai 20 carton blue wala bhej do friday tak', 'order'],
  ['Need 5 more rolls of the 2mm wire', 'order'],
  ['please pack 12 dozen of the red mugs', 'order'],
  ['mera maal kab dispatch hoga?', 'order'],
  ['cancel the last order please, client backed out', 'order'],
  ['Add 3 more of the large size to my order', 'order'],
  ['2 quintal chawal chahiye agle hafte', 'order'],
  ['tracking number bhej do parcel ka', 'order'],
  ['I would like to place an order for 100 t-shirts, size L', 'order'],
  ['same as last month, 40 bags cement', 'order'],
  // important
  ['payment of 45,000 sent via NEFT, please confirm', 'important'],
  ['GST number galat hai bill mein', 'important'],
  ['your rate is higher than market, can you do 10% less?', 'important'],
  ['The machine stopped working after two days', 'important'],
  ['Please send the quotation for 500 units', 'important'],
  ['advance kitna dena hoga?', 'important'],
  ['Kindly share your bank details for the transfer', 'important'],
  ['the colour is different from the sample you showed', 'important'],
  ['When will the balance amount be cleared?', 'important'],
  ['Contract renewal is due next month, please review', 'important'],
  // noise
  ['Good morning ji, have a blessed day 🙏', 'noise'],
  ['hahaha ye dekh kya hua', 'noise'],
  ['Happy Holi to you and family!', 'noise'],
  ['bhai cricket match dekha kal?', 'noise'],
  ['Thank you so much ji 🙏🙏', 'noise'],
  ['Forwarded as received: this temple is 1000 years old', 'noise'],
  ['sab badhiya? ghar pe sab kaise hai', 'noise'],
  ['nice dp bro', 'noise'],
  ['Congratulations on the new office!', 'noise'],
  ['Did you see the rain today? crazy', 'noise'],
  ['jai shree krishna', 'noise'],
  ['will reach home soon', 'noise'],
].map(([text, kind]) => ({ text, kind }));

const extract = [
  { text: 'bhai 20 carton blue wala bhej do friday tak', kind: 'order', items: [{ name: 'blue', qty: 20, unit: 'carton' }], when: 'friday' },
  { text: 'Need 5 more rolls of the 2mm wire', kind: 'order', items: [{ name: '2mm wire', qty: 5, unit: 'roll' }] },
  { text: 'please pack 12 dozen of the red mugs and 6 dozen white', kind: 'order', items: [{ name: 'red mugs', qty: 12, unit: 'dozen' }, { name: 'white', qty: 6, unit: 'dozen' }] },
  { text: '2 quintal chawal chahiye agle hafte', kind: 'order', items: [{ name: 'chawal', qty: 2, unit: 'quintal' }], when: 'agle hafte' },
  { text: 'I would like to place an order for 100 t-shirts, size L', kind: 'order', items: [{ name: 't-shirts', qty: 100 }] },
  { text: 'same as last month, 40 bags cement', kind: 'order', items: [{ name: 'cement', qty: 40, unit: 'bag' }] },
  { text: 'send 50 kg sugar and 25 kg dal by monday', kind: 'order', items: [{ name: 'sugar', qty: 50, unit: 'kg' }, { name: 'dal', qty: 25, unit: 'kg' }], when: 'monday' },
  { text: 'Order: 3 x A4 paper box, 10 x blue pens', kind: 'order', items: [{ name: 'A4 paper', qty: 3 }, { name: 'blue pens', qty: 10 }] },
  { text: 'mujhe 15 piece steel glass chahiye', kind: 'order', items: [{ name: 'steel glass', qty: 15, unit: 'piece' }] },
  { text: 'Please dispatch 200 units of model X12 asap', kind: 'order', items: [{ name: 'X12', qty: 200, unit: 'unit' }] },
  { text: 'payment of 45,000 sent via NEFT, please confirm', kind: 'important', amount: 45000 },
  { text: 'Rs 12500 transferred, check karo', kind: 'important', amount: 12500 },
  { text: 'your rate is 850 per piece, can you do 800?', kind: 'important', amount: 800 },
  { text: 'balance 1.2 lakh kab tak doge?', kind: 'important', amount: 120000 },
  { text: 'invoice of ₹7,800 is wrong, it should be 7,200', kind: 'important', amount: 7200 },
  { text: 'kal subah 11 baje office aa jaun?', kind: 'meeting', when: 'kal subah 11 baje' },
  { text: 'Lets do the site visit on saturday morning', kind: 'meeting', when: 'saturday morning' },
  { text: 'Can we connect on a call tomorrow at 6pm?', kind: 'meeting', when: 'tomorrow at 6pm' },
  { text: 'meeting monday 3 baje rakhte hai', kind: 'meeting', when: 'monday 3 baje' },
  { text: 'Are you free next week to discuss pricing?', kind: 'meeting', when: 'next week' },
];

const link = [
  { context: [{ kind: 'order', title: '20 carton blue wala bhej do' }], text: 'blue ki jagah 30 kar do', link: 0, change: 'replace' },
  { context: [{ kind: 'order', title: 'Need 5 rolls of 2mm wire' }], text: 'add 2 more rolls to that', link: 0, change: 'add' },
  { context: [{ kind: 'order', title: '40 bags cement' }], text: 'cancel the cement order, site work stopped', link: 0, change: 'cancel' },
  { context: [{ kind: 'meeting', title: 'site visit saturday morning' }, { kind: 'order', title: '100 t-shirts size L' }], text: 't-shirt wala order 120 kar do', link: 1, change: 'replace' },
  { context: [{ kind: 'order', title: '12 dozen red mugs' }], text: 'also need 50 plates, separate order', link: null, change: null },
  { context: [{ kind: 'meeting', title: 'call tomorrow 6pm' }], text: '6 nahi 7 baje karte hai', link: 0, change: 'replace' },
  { context: [{ kind: 'order', title: '15 piece steel glass' }, { kind: 'important', title: 'payment 45,000 sent' }], text: 'glass wala order cancel', link: 0, change: 'cancel' },
  { context: [{ kind: 'order', title: '50 kg sugar and 25 kg dal' }], text: 'dal 40 kg kar dena', link: 0, change: 'replace' },
  { context: [{ kind: 'order', title: '200 units X12' }], text: 'what is the price of X15?', link: null, change: null },
  { context: [{ kind: 'meeting', title: 'monday 3 baje meeting' }, { kind: 'order', title: '3 A4 paper boxes' }], text: 'monday wali meeting cancel karo', link: 0, change: 'cancel' },
  { context: [{ kind: 'order', title: '2 quintal chawal' }], text: '1 quintal aur add kar do', link: 0, change: 'add' },
  { context: [{ kind: 'order', title: '10 blue pens' }], text: 'Happy new year!', link: null, change: null },
];

// Held out: written AFTER the rules in details.js, to check they generalise. Don't tune against these;
// when you change the rules, add a fresh batch here instead.
const heldoutExtract = [
  { text: 'bhaiya 10 peti aam bhej dena kal tak', items: [{ name: 'aam', qty: 10, unit: 'peti' }], when: 'kal' },
  { text: 'need 2 tons of steel rods by next friday', items: [{ name: 'steel', qty: 2, unit: 'ton' }], when: 'friday' },
  { text: '30 pcs LED bulb 9W chahiye', items: [{ name: 'LED', qty: 30, unit: 'pc' }] },
  { text: 'send 4 boxes tissue and 2 boxes napkins', items: [{ name: 'tissue', qty: 4, unit: 'box' }, { name: 'napkins', qty: 2, unit: 'box' }] },
  { text: 'order 25 notebooks and 25 pens for school', items: [{ name: 'notebooks', qty: 25 }, { name: 'pens', qty: 25 }] },
  { text: 'received 18,500 in account, thanks', amount: 18500 },
  { text: 'bill 2.5k ka hai, discount do', amount: 2500 },
  { text: 'quote was 1200/kg, final 1100/kg kar do', amount: 1100 },
  { text: '3 lakh advance de diya hai', amount: 300000 },
  { text: 'parso shaam 5 baje call karte hai', when: 'parso shaam 5 baje' },
  { text: 'meet on 12th at 3pm?', when: 'at 3pm' },
  { text: 'can you come by this saturday evening', when: 'saturday evening' },
  { text: 'aaj raat 9 baje baat karte', when: 'aaj raat 9 baje' },
];

const heldoutLink = [
  { context: [{ kind: 'order', title: '10 peti aam' }], text: 'aam 15 peti kar do', link: 0, change: 'replace' },
  { context: [{ kind: 'order', title: '4 boxes tissue' }], text: 'tissue wala cancel kar do', link: 0, change: 'cancel' },
  { context: [{ kind: 'order', title: '25 notebooks' }], text: '10 aur notebooks bhej dena', link: 0, change: 'add' },
  { context: [{ kind: 'meeting', title: 'call parso 5 baje' }], text: '5 nahi 6 baje', link: 0, change: 'replace' },
  { context: [{ kind: 'order', title: '30 pcs LED bulb' }], text: 'thanks bhai, received the LED bulbs', link: null, change: null },
  { context: [{ kind: 'order', title: '2 tons steel' }], text: 'Can you also quote for cement?', link: null, change: null },
  { context: [{ kind: 'order', title: '2 tons steel' }, { kind: 'meeting', title: 'site visit saturday' }], text: 'saturday visit cancel, monday karte hai', link: 1, change: 'cancel' },
  { context: [{ kind: 'order', title: '25 pens' }], text: 'good night', link: null, change: null },
];

module.exports = { sort, extract, link, heldoutExtract, heldoutLink };
