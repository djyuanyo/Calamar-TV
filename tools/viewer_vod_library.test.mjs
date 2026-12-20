import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewerVodLibrary } from '../web/viewer-vod-library.js';

test('private mode never falls back to public records even when signed out or read fails', async () => {
  let session = { enabled: false };
  let legacyReads = 0;
  const legacy = () => { legacyReads++; return 'public'; };
  const vod = createViewerVodLibrary({ owner: () => session, legacy, legacyCached: legacy,
    token: () => 'verified', connect: async () => ({ url: () => '', dispose(){} }),
    read: async () => { throw Error('not available'); } });
  assert.equal(await vod.load(), 'public');
  session = { enabled: true };
  await assert.rejects(vod.load(), /Inicia sesión/);
  assert.equal(vod.cached(), null);
  session.uid = 'a';
  await assert.rejects(vod.load(), /not available/);
  assert.equal(legacyReads, 1);
});

test('account changes discard in-flight data and reject tokens requested by the old worker listener', async () => {
  let uid = 'a', priorToken, disposed = 0, release;
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const vod = createViewerVodLibrary({ owner: () => ({ enabled: true, uid }),
    token: async who => 'token:' + who,
    connect: async getToken => { priorToken ||= getToken; return { url: () => '', dispose: () => { disposed++; } }; },
    read: async ({getToken}) => { const identity = await getToken(); if (identity === 'token:a') { entered(); await pending; } return identity; } });
  const first = vod.load();
  await started;
  uid = 'b';
  assert.equal(vod.cached(), null);
  assert.equal(disposed, 1);
  assert.equal(await priorToken(), null);
  assert.equal(await vod.load(), 'token:b');
  release();
  await assert.rejects(first, /sesión ha cambiado/);
  assert.equal(vod.cached(), 'token:b');
  uid = '';
  assert.equal(vod.cached(), null);
  assert.equal(disposed, 2);
});
