import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registryServer } from '../hosting/acestream/registry.mjs';
import { resolveAceStreams } from '../web/acestream.js';

test('migrated registry retains admin authentication and returns canonical host', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ace-registry-test-'));
  const file = join(dir, 'channels.json');
  await writeFile(file, '{}');
  const server = registryServer(file, async token => token === 'test.admin.token', () => ({}));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/ace-register`;
  const origin = 'https://calamartv.com';
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { Origin: origin } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  const post = (origin, token) => fetch(url, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ contentId: 'a'.repeat(40) }),
  });
  assert.equal((await post(origin)).status, 401);
  assert.equal((await post('https://unrelated.example', 'test.admin.token')).status, 403);
  assert.equal((await post(origin, 'invalid.admin.token')).status, 401);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), {});
  const response = await post(origin, 'test.admin.token');
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.match(result.url, /^https:\/\/video\.calamarmenciano\.es\/ace-hls\/[a-f0-9]{32}\/index\.m3u8$/);
  const records = JSON.parse(await readFile(file, 'utf8'));
  assert.deepEqual(Object.values(records), ['a'.repeat(40)]);
});

test('admin client uses migrated registration endpoint without relaxing host validation', async () => {
  const id = 'b'.repeat(40);
  const hls = `https://video.calamarmenciano.es/ace-hls/${'c'.repeat(32)}/index.m3u8`;
  const result = await resolveAceStreams([`acestream://${id}`], async () => 'test-token', async (url, options) => {
    assert.equal(url, 'https://video.calamarmenciano.es/ace-register');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    return new Response(JSON.stringify({ url: hls }));
  });
  assert.deepEqual(result, [hls]);
  await assert.rejects(() => resolveAceStreams([`acestream://${id}`], async () => 'test-token', async () => new Response(JSON.stringify({ url: 'https://unrelated.example/ace-hls/' + 'c'.repeat(32) + '/index.m3u8' }))), /IONOS no pudo/);
});
