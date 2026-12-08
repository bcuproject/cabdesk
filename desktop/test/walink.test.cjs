'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseWaLink, makeLinkSender } = require('../walink.cjs');

test('reads wa.me and api.whatsapp.com send links', () => {
  assert.deepStrictEqual(parseWaLink('https://wa.me/447700900001?text=Hello%20there'), { to: '447700900001', text: 'Hello there' });
  assert.deepStrictEqual(parseWaLink('https://wa.me/+44%207700%20900001?text=Hi'), { to: '447700900001', text: 'Hi' });
  assert.deepStrictEqual(parseWaLink('https://api.whatsapp.com/send?phone=%2B447700900001&text=Hi'), { to: '447700900001', text: 'Hi' });
});

test('leaves other links alone', () => {
  assert.strictEqual(parseWaLink('https://wa.me/?text=Hi'), null);                 // no number: pick a contact
  assert.strictEqual(parseWaLink('https://wa.me/447700900001'), null);             // nothing to send
  assert.strictEqual(parseWaLink('https://example.com/447700900001?text=Hi'), null);
  assert.strictEqual(parseWaLink('http://wa.me/447700900001?text=Hi'), null);
  assert.strictEqual(parseWaLink('not a url'), null);
});

function fakeWa(ready = true, result = { state: 'sent', providerId: 'x' }) {
  const sent = [];
  return { sent, ready: async () => ({ ready }), send: async (to, b) => { sent.push([to, b]); if (result instanceof Error) throw result; return result; } };
}

test('sends through WhatsApp Web, once per double click', async () => {
  const wa = fakeWa(); let t = 0;
  const send = makeLinkSender(wa, () => t);
  assert.strictEqual((await send({ to: '447700900001', text: 'Hi' })).state, 'sent');
  assert.strictEqual((await send({ to: '447700900001', text: 'Hi' })).state, 'duplicate');
  t = 31_000;
  assert.strictEqual((await send({ to: '447700900001', text: 'Hi' })).state, 'sent');
  assert.strictEqual(wa.sent.length, 2);
});

test('says offline when WhatsApp Web is not signed in, and sends nothing', async () => {
  const wa = fakeWa(false);
  assert.strictEqual((await makeLinkSender(wa)({ to: '447700900001', text: 'Hi' })).state, 'offline');
  assert.strictEqual(wa.sent.length, 0);
});

test('an error while sending is reported as uncertain, never retried', async () => {
  const wa = fakeWa(true, new Error('boom'));
  const send = makeLinkSender(wa);
  assert.strictEqual((await send({ to: '447700900001', text: 'Hi' })).state, 'unknown');
  assert.strictEqual((await send({ to: '447700900001', text: 'Hi' })).state, 'duplicate');
});
