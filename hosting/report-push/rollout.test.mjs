import assert from 'node:assert/strict';
import test from 'node:test';
import {rolloutId, latestRelease, eligiblePhone, message, deliverRollout, startupCursor} from './rollout.mjs';

const id = '1c40a6b0-2a7f-4d33-98f2-4c12a058a7a3';
const manifest = {
  applicationId: 'es.yuanyo.calamartv', versionName: '2.21.99', versionCode: 299,
  bytes: 42_000_000, sha256: 'b'.repeat(64),
  apkUrl: 'https://github.com/djyuanyo/Calamar-TV/releases/download/v2.21.99/Calamar-TV-2.21.99.apk',
};
const settings = audience => JSON.stringify({appUpdates: audience, appUpdateRollout: id});
const phone = {uid: 'viewer', installation: id, token: 'example-fcm-token', versionCode: 298};

test('only an explicit public rollout can be sent', () => {
  assert.equal(rolloutId(settings('all')), id);
  assert.equal(rolloutId(settings('admin')), null);
  assert.equal(rolloutId('{"appUpdates":"all"}'), null);
  assert.equal(rolloutId('invalid JSON'), null);
});

test('accepts only the already released valid Calamar APK and flags stale registrations', () => {
  assert.deepEqual(latestRelease(manifest), {versionName: '2.21.99', versionCode: 299});
  assert.throws(() => latestRelease({...manifest, apkUrl: 'https://example.com/anything.apk'}));
  assert.throws(() => latestRelease({...manifest, sha256: 'invalid'}));
  assert.equal(eligiblePhone(phone, 299), true);
  assert.equal(eligiblePhone({...phone, versionCode: 299}, 299), false);
  assert.equal(eligiblePhone({...phone, versionCode: 300}, 299), false);
});

test('push opens only the application, not an APK, and has short TTL', () => {
  const payload = message(phone, id, latestRelease(manifest));
  assert.equal(payload.topic, undefined);
  assert.equal(payload.notification, undefined);
  assert.deepEqual(payload.data, {type: 'apk-release', rollout: id, uid: 'viewer',
    installation: id, code: '299', version: '2.21.99'});
  assert.equal(payload.android.ttl, 3_600_000);
});

test('the delivery loop skips blocked and already-current devices and stops on withdrawal', async () => {
  let page = 0, current = 'all';
  const query = {where: () => query, orderBy: () => query, limit: () => query, startAfter: () => query,
    get: async () => ({docs: page++ ? [] : [phone, {...phone, uid: 'blocked'}, {...phone, uid: 'current', versionCode: 299}]
      .map(data => ({data: () => data}))})};
  const db = {collection: () => query, doc: path => path.split('/').pop(),
    getAll: async (...ids) => ids.map(uid => ({id: uid, get: () => uid === 'blocked'}))};
  const catalog = {get: async () => ({get: () => settings(current)})};
  const sent = [];
  const messaging = {sendEach: async batch => { sent.push(...batch); return {responses: batch.map(() => ({success: true}))}; }};
  assert.equal(await deliverRollout(db, catalog, messaging, id, latestRelease(manifest)), true);
  assert.deepEqual(sent.map(item => item.data.uid), ['viewer']);
  page = 0; current = 'admin'; sent.length = 0;
  assert.equal(await deliverRollout(db, catalog, messaging, id, latestRelease(manifest)), false);
  assert.equal(sent.length, 0);
});

test('a new activation never sends an already present marker, restarts preserve the cursor', () => {
  const marker = '616702bb-ee88-4aad-b442-b9cd8135f62b';
  assert.deepEqual(startupCursor(null, 'first', marker), {activation: 'first', id: marker});
  const saved = {activation: 'first', id};
  assert.equal(startupCursor(saved, 'first', marker), saved);
  assert.deepEqual(startupCursor(saved, 'second', marker), {activation: 'second', id: marker});
});

test('a later signed release triggers a notice even when the public marker stays unchanged', async () => {
  const {releaseCursor, isNewRelease} = await import('./rollout.mjs');
  const baseline = releaseCursor(null, 'first', id, 299);
  assert.equal(isNewRelease(baseline, id, 299), false);
  assert.equal(isNewRelease(baseline, id, 300), true);
  assert.equal(isNewRelease(baseline, null, 300), false);
  assert.equal(releaseCursor(baseline, 'first', id, 300), baseline);
  assert.equal(isNewRelease(releaseCursor({activation:'first', id}, 'first', id, 299), id, 299), false);
});
