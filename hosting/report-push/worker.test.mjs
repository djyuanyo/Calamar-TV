import assert from 'node:assert/strict';
import test from 'node:test';
import {deliver, waitForReport} from './worker.mjs';

const phone = {installation: 'device-id', token: 'fcm-token'};
const report = (target, corrected = false) => ({id: '01234567890123456789', data: () => ({target, title: 'Prueba'}),
  get: field => field === 'correctedAt' && corrected});

test('one private data message targets the registered phone and opens the exact report', async () => {
  for (const [prefix, label] of [['c', 'Canal'], ['e', 'Evento'], ['l', 'Película']]) {
    const sent = [];
    await deliver(report(prefix + ':id'), phone, {send: async message => sent.push(message)});
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].data, {reportId: '01234567890123456789', installation: 'device-id',
      body: label + ' · Prueba no se reproduce'});
    assert.equal(sent[0].token, phone.token);
    assert.equal(sent[0].notification, undefined);
  }
});

test('skip absent phones and corrected reports, retry transient delivery failures', async () => {
  const failed = code => ({send: async () => { throw Object.assign(new Error(), {code}); }});
  await deliver(report('c:id'), null, failed('unexpected'));
  await deliver(report('c:id', true), phone, failed('unexpected'));
  await deliver(report('c:id'), phone, failed('messaging/registration-token-not-registered'));
  await assert.rejects(deliver(report('c:id'), phone, failed('messaging/server-unavailable')),
      {code: 'messaging/server-unavailable'});
});

test('an empty inbox stays subscribed until one new report arrives', async () => {
  let receive, closed = 0;
  const query = {limit: n => { assert.equal(n, 1); return {onSnapshot: fn => {
    receive = fn;
    return () => { closed++; };
  }}; }};
  const pending = waitForReport(query);
  receive({empty: true});
  assert.equal(closed, 0);
  receive({empty: false, docs: ['new']});
  assert.equal(await pending, 'new');
  assert.equal(closed, 1);
});
