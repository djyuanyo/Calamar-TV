import assert from 'node:assert/strict';
import test from 'node:test';
import { previewPrivateDrive, PRIVATE_DRIVE_PREVIEW } from '../web/drive-private-preview.js';

const url = 'https://drive.google.com/drive/folders/SyntheticFolder';
test('uses the administrator session for an isolated, read-only preview', async () => {
  let calls = 0;
  const result = await previewPrivateDrive(url, async () => 'synthetic.admin.token', async (destination, options) => {
    calls++;
    assert.equal(destination, PRIVATE_DRIVE_PREVIEW);
    assert.equal(options.headers.Authorization, 'Bearer synthetic.admin.token');
    assert.equal(options.body.toString(), 'id=SyntheticFolder');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    return Response.json({ name: 'Series', folders: 3, videos: 1, more: false, junk: 'not returned' });
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { name: 'Series', folders: 3, videos: 1, more: false });
});
test('rejects unknown origins and missing sessions before calling the VPS', async () => {
  const never = () => assert.fail('requested the bridge');
  await assert.rejects(previewPrivateDrive('https://example.com/drive/folders/X', () => 'token', never), /carpeta/);
  await assert.rejects(previewPrivateDrive(url, () => undefined, never), /administrador/);
});
test('does not turn a rejected or invalid response into an empty preview', async () => {
  await assert.rejects(previewPrivateDrive(url, () => 'token', () => Response.json({ error: 'Sin acceso.' }, { status: 403 })), /Sin acceso/);
  await assert.rejects(previewPrivateDrive(url, () => 'token', () => Response.json({ name: 'Series', folders: 0, videos: -1, more: false })), /válida/);
});
