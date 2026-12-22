import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { registryServer } from '../hosting/acestream/registry.mjs';

test('new public domains allow only administrator metrics preflight, not registration', async t => {
  const server = registryServer('/unused-fixture-file', async () => { throw Error('no real authorization permitted'); }, () => { throw Error('no metrics read permitted'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, method, origin) => fetch(base + path, { method, headers: { Origin: origin } });
  for (const origin of ['https://calamartv.com', 'https://www.calamartv.com']) {
    const preflight = await request('/ace-metrics', 'OPTIONS', origin);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal((await request('/ace-metrics', 'GET', origin)).status, 401);
    assert.equal((await request('/ace-metrics', 'POST', origin)).status, 403);
    assert.equal((await request('/ace-register', 'OPTIONS', origin)).status, 403);
  }
  assert.equal((await request('/ace-metrics', 'OPTIONS', 'https://calamartv.com.example.org')).status, 403);
  assert.equal((await request('/ace-metrics', 'OPTIONS', 'https://djyuanyo.github.io')).status, 204);
});
