import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { createVodGate } from '../hosting/vod-session/gate.mjs';

const member = { uid: 'member', verified: true, blocked: false, deleted: false, anonymous: false };
const token = 'dummy.valid.token';
const id = 'SyntheticTitle12345678';
const path = `/vod-media/${id}/`;
const origin = 'https://djyuanyo.github.io';

async function fixture(t) {
  const calls = [];
  const server = createServer(createVodGate({
    async authorize(t) {
      if (t === 'dummy.backend.down') throw Error('Temporary service error.');
      if (t === 'dummy.not.verified') return { ...member, verified: false };
      if (t === 'dummy.is.blocked') return { ...member, blocked: true };
      if (t === 'dummy.is.deleted') return { ...member, deleted: true };
      if (t === 'dummy.is.anonymous') return { ...member, anonymous: true };
      return t === token ? member : null;
    },
    async serve(request, res) {
      calls.push(request);
      if (request.id !== id) return false;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(request.head ? '' : 'synthetic data');
      return true;
    },
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const get = (resource, options) => fetch(`http://127.0.0.1:${server.address().port}${resource}`, options);
  return { calls, get };
}

test('no URL alone opens a file, HLS manifest or segment', async t => {
  const { calls, get } = await fixture(t);
  for (const resource of ['media', 'manifest.m3u8', 'segment/3.m4s']) {
    assert.equal((await get(path + resource)).status, 401);
  }
  assert.equal((await get(path + 'media?token=' + token)).status, 404);
  assert.equal(calls.length, 0);
});

test('rejects invalid and ineligible accounts and fails closed on identity service outage', async t => {
  const { calls, get } = await fixture(t);
  const variants = [['dummy.is.expired',401], ['dummy.is.blocked',403], ['dummy.is.deleted',403],
    ['dummy.not.verified',403], ['dummy.is.anonymous',403], ['dummy.backend.down',503]];
  for (const [value,status] of variants)
    assert.equal((await get(path + 'media', { headers: { Authorization: 'Bearer ' + value } })).status, status);
  assert.equal(calls.length, 0);
});

test('supports valid signed-in requests but passes no credential to the data callback', async t => {
  const { calls, get } = await fixture(t);
  const headers = { Authorization: 'Bearer ' + token, Origin: origin, Range: 'bytes=0-127' };
  const response = await get(path + 'media', { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(await response.text(), 'synthetic data');
  assert.deepEqual(calls, [{ id, resource: 'media', uid: 'member', range: 'bytes=0-127', head: false }]);
  assert.equal((await get(path + 'media', { method: 'HEAD', headers })).status, 200);
  assert.equal((await get(path + 'media', { headers: {...headers, Range: 'bytes=0-2,4-6'} })).status, 416);
  assert.equal((await get('/vod-media/UnknownTitle123456789/media', { headers })).status, 404);
});

test('allows an approved browser preflight but CORS is not authentication', async t => {
  const { calls, get } = await fixture(t);
  assert.equal((await get(path + 'media', { method: 'OPTIONS', headers: { Origin: origin } })).status, 204);
  assert.equal((await get(path + 'media', { headers: { Origin: origin } })).status, 401);
  assert.equal((await get(path + 'media', { headers: { Origin: 'https://unrelated.example', Authorization: 'Bearer ' + token } })).status, 403);
  assert.equal(calls.length, 0);
});

import { vodFirebaseMember } from '../hosting/vod-session/firebase-member.mjs';

test('Firebase adapter checks revocation and Calamar TV access using verified claims', async () => {
  const calls = [];
  const projectId = 'demo-calamar-tv';
  const uid = 'member';
  const claim = { uid, sub: uid, aud: projectId, iss: `https://securetoken.google.com/${projectId}`,
    email_verified: true, firebase: { sign_in_provider: 'password' } };
  const make = ({ value = claim, state = { blocked: true }, credentialError, dbError } = {}) => vodFirebaseMember({
    projectId,
    auth: { verifyIdToken: async (id, revoke) => {
      assert.equal(id, token);
      assert.equal(revoke, true);
      if (credentialError) throw Object.assign(Error(), { code: credentialError });
      return value;
    } },
    db: { collection: name => ({ doc: key => ({ get: async () => {
      calls.push([name, key]);
      if (dbError) throw Error('Read failed');
      return { exists: true, data: () => state };
    } }) }) },
  });
  assert.equal((await make()(token)).blocked, true);
  assert.deepEqual(calls, [['calamarUserAccess',uid]]);
  assert.equal(await make({ value: {...claim, aud: 'wrong'} })(token), null);
  assert.equal(await make({ credentialError: 'auth/id-token-revoked' })(token), null);
  assert.equal((await make({ value: {...claim, email_verified: false} })(token)).verified, false);
  assert.deepEqual(calls, [['calamarUserAccess',uid]]);
  await assert.rejects(make({ credentialError: 'auth/insufficient-permission' })(token));
  await assert.rejects(make({ dbError: true })(token));
});

import { rewriteDriveManifest } from '../hosting/vod-session/drive-manifest.mjs';

test('rewrites an internal Drive playlist to authenticated segment paths without exposing its signed token', () => {
  const bridgeEndpoint = 'https://video.calamarmenciano.es/calamar-drive.php';
  const registryLink = bridgeEndpoint + '?id=syntheticDriveId&v=SYNTHETIC_TOKEN';
  const manifest = `#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:2.000,\n${registryLink}&hls=1&seg=0\n#EXT-X-ENDLIST\n`;
  assert.equal(rewriteDriveManifest(manifest, { id, bridgeEndpoint, registryLink }),
    `#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:2.000,\nsegment/0.ts\n#EXT-X-ENDLIST\n`);
  for (const tampered of [
    manifest.replace(bridgeEndpoint, 'https://elsewhere.example/test'),
    manifest.replace('SYNTHETIC_TOKEN','OTHER_TOKEN'),
    manifest.replace('seg=0','seg=1'),
    manifest.replace('#EXT-X-VERSION:3', '#EXT-X-KEY:URI="https://elsewhere.example/key"'),
  ]) assert.throws(() => rewriteDriveManifest(tampered, { id, bridgeEndpoint, registryLink }));
});

test('the rewritten TS segment also requires valid session', async t => {
  const { get } = await fixture(t);
  assert.equal((await get(path + 'segment/0.ts')).status, 401);
  assert.equal((await get(path + 'segment/0.ts', {headers:{Authorization:'Bearer '+token}})).status, 200);
});

import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { privateDriveRelay } from '../hosting/vod-session/drive-relay.mjs';

test('private Drive relay mediates the internal stream without returning a source address', async t => {
  const home = await mkdtemp(join(tmpdir(), 'calamar-protected-fixture-'));
  const socketPath = join(home, 'drive.sock');
  const bridge = 'https://video.calamarmenciano.es/calamar-drive.php';
  const upstreamLink = bridge + '?id=syntheticDriveId&v=SYNTHETIC_TOKEN';
  const upstreamRequests = [];
  const upstream = createServer((req, res) => {
    upstreamRequests.push([req.method, req.url, req.headers]);
    const u = new URL(req.url, bridge);
    if (u.searchParams.get('hls') === '1' && !u.searchParams.has('seg')) {
      res.setHeader('Content-Type','application/vnd.apple.mpegurl');
      res.end(`#EXTM3U\n#EXTINF:2.000,\n${upstreamLink}&hls=1&seg=0\n#EXT-X-ENDLIST\n`);
    } else {
      res.setHeader('Content-Type','video/mp2t');
      res.setHeader('Accept-Ranges','bytes');
      res.setHeader('Content-Length', '3');
      if (req.headers.range) {
        res.statusCode = 206; res.setHeader('Content-Range', 'bytes 1-3/10');
      }
      res.end('ABC');
    }
  });
  let connect;
  try {
    upstream.listen(socketPath);
    await once(upstream, 'listening');
  } catch (error) {
    // Managed development sandboxes may block Unix listeners. Exercise the same
    // relay behavior through a private loopback fixture in that case.
    if (error.code !== 'EPERM') throw error;
    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    connect = (_socket, path, head, range) => new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: upstream.address().port, path,
        method: head ? 'HEAD' : 'GET', headers: range ? { Range: range } : {} }, resolve);
      req.once('error', reject); req.end();
    });
  }
  const server = createServer(createVodGate({
    authorize: async value => value === token ? member : null,
    serve: privateDriveRelay({ socketPath, connect, lookup: async ref => ref.id === id ? upstreamLink : null }),
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await Promise.all([server, upstream].map(s => new Promise(resolve => s.close(resolve))));
    await rm(home, { force: true, recursive: true });
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url + path + 'manifest.m3u8')).status, 401);
  assert.equal(upstreamRequests.length, 0);
  const headers = { Authorization: 'Bearer ' + token };
  const playlist = await (await fetch(url + path + 'manifest.m3u8', { headers })).text();
  assert.ok(playlist.includes('segment/0.ts'));
  assert.doesNotMatch(playlist, /SYNTHETIC_TOKEN|calamar-drive\.php/);
  const segment = await fetch(url + path + 'segment/0.ts', { headers });
  assert.equal(await segment.text(), 'ABC');
  const range = await fetch(url + path + 'media', { headers: {...headers, Range:'bytes=1-3'} });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-range'), 'bytes 1-3/10');
  assert.equal(await range.text(), 'ABC');
  const head = await fetch(url + path + 'media', { method:'HEAD', headers });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(upstreamRequests.length, 4);
  assert.ok(upstreamRequests.every(([,target,headers]) => target.startsWith('/calamar-drive.php?') && !headers.authorization));
});

import { forwardProtectedVod, protectedVodPath, protectedVodUrl } from '../web/protected-vod-proxy.js';

test('web transport attaches a session only to its own protected media, ignores redirects and never exposes upstream response URL', async () => {
  const scope = 'https://djyuanyo.github.io/Calamar-TV/';
  const source = protectedVodUrl(id, scope);
  assert.equal(source, scope + `vod-media/${id}/manifest.m3u8`);
  assert.equal(protectedVodPath(scope + 'unrelated', scope), '');
  assert.equal(protectedVodPath(source + '?accessToken=ignored', scope), '');
  assert.equal(protectedVodPath(source.replace('djyuanyo.github.io', 'other.example'), scope), '');
  const res = await forwardProtectedVod(new Request(new URL('segment/0.ts', source), {headers:{Range:'bytes=0-1'}}), {
    scope, getToken: async () => token, async fetcher(url, options) {
      assert.equal(url, `https://video.calamarmenciano.es/vod-media/${id}/segment/0.ts`);
      assert.equal(options.headers.Authorization, 'Bearer ' + token);
      assert.equal(options.headers.Range, 'bytes=0-1');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      return new Response('OK', { status: 206, headers: {'Content-Range':'bytes 0-1/14', 'Link':'private'} });
    }
  });
  assert.equal(res.url, '');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Link'), null);
  assert.equal(res.headers.get('Content-Range'), 'bytes 0-1/14');
  assert.equal(await res.text(), 'OK');
  const getToken = () => assert.fail('requested credential for an unrelated URL');
  assert.equal((await forwardProtectedVod(new Request(scope + 'another-path'), {scope, getToken})).status, 404);
  assert.equal((await forwardProtectedVod(new Request(source), {scope, getToken: async () => null})).status, 401);
});

import { chmod, rename, symlink, writeFile } from 'node:fs/promises';
import { privateRegistry } from '../hosting/vod-session/registry.mjs';

test('private playback registry fails closed on a malformed, world-readable or symlinked update', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'calamar-registry-fixture-'));
  t.after(() => rm(temp, { recursive:true, force:true }));
  const file = join(temp, 'registry.json'), next = join(temp, 'next.json'), alias = join(temp, 'alias.json');
  const lookup = privateRegistry(file);
  const payload = JSON.stringify({ version:1, drive:{ [id]:'synthetic source' } });
  await writeFile(file, payload, {mode:0o600});
  assert.equal(await lookup({id}), 'synthetic source');
  await chmod(file, 0o644);
  await assert.rejects(lookup({id}), /Unprotected/);
  await chmod(file, 0o600);
  await writeFile(next, 'invalid', {mode:0o600});
  await rename(next, file);
  await assert.rejects(lookup({id}));
  await writeFile(next, payload, {mode:0o600});
  await symlink(next, alias);
  await assert.rejects(privateRegistry(alias)({id}));
  await rename(next, file);
  assert.equal(await lookup({id}), 'synthetic source');
});
