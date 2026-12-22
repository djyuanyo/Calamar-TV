import test from 'node:test';
import assert from 'node:assert/strict';
import { LULU_APIS, luluApi, resetLuluRoute } from '../web/library-lulu.js';

const endpoint = 'https://calamarmenciano.es/calamar-lulu.php';
const key = 'synthetic-key-not-for-production';

test('a failed .es Lulu relay never sends the key to the retired domain', async () => {
  resetLuluRoute();
  const calls = [];
  await assert.rejects(luluApi('folder/list', {}, key, async (address, init) => {
    calls.push(address.split('?')[0]);
    if (init.method !== 'POST') throw new TypeError('simulated CORS failure');
    assert.equal(init.redirect, 'error');
    assert.equal(init.body.get('key'), key);
    return { status: 404, json: async () => null };
  }), /calamarmenciano\.es.*HTTP 404.*No se ha actualizado el catálogo/);
  assert.deepEqual(calls, [...LULU_APIS.map(api => api + 'folder/list'), endpoint]);
});

test('a transient Lulu relay failure retries only the same .es endpoint', async () => {
  resetLuluRoute();
  const posts = [];
  const result = await luluApi('folder/list', {}, key, async (address, init) => {
    if (init.method !== 'POST') throw new TypeError('simulated CORS failure');
    posts.push(address);
    return posts.length === 1
      ? { status: 503, json: async () => null }
      : { status: 200, json: async () => ({ status: 200, result: { files: [] } }) };
  });
  assert.deepEqual(posts, [endpoint, endpoint]);
  assert.deepEqual(result, { files: [] });
});
