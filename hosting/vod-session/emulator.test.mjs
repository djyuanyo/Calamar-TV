import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createVodGate } from './gate.mjs';
import { vodFirebaseMember } from './firebase-member.mjs';

const projectId = 'demo-calamar-tv';
const authEmulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreEmulator = process.env.FIRESTORE_EMULATOR_HOST;
const local = /^(127\.0\.0\.1|localhost):[0-9]{2,5}$/;
if (!local.test(authEmulator || '') || !local.test(firestoreEmulator || ''))
  throw Error('This test requires Auth and Firestore emulators on loopback; never use production.');

async function accountApi(action, body) {
  const request = await fetch(`http://${authEmulator}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=fake-emulator-key`, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body), redirect:'error',
  });
  assert.equal(request.status,200);
  return request.json();
}

test('verified Firebase emulator account can access a private clip; blocked and copied links cannot', async t => {
  const app = initializeApp({ projectId });
  t.after(() => deleteApp(app));
  const auth = getAuth(app), db = getFirestore(app);
  const credentials = {email:'fixture@example.test', password:'fixture-only-123',returnSecureToken:true};
  const account = await accountApi('signUp',credentials);
  await auth.updateUser(account.localId,{emailVerified:true});
  const session = await accountApi('signInWithPassword',credentials);
  // Emulator ID tokens are unsigned. The transport requires a signed token shape in
  // production, so only this loopback fixture maps the dummy transport token to Auth's test session.
  const fixtureToken = 'fixture.transport.only';
  const testAuth = { verifyIdToken(value, checkRevoked) {
    assert.equal(value, fixtureToken);
    assert.equal(checkRevoked, true);
    return auth.verifyIdToken(session.idToken, checkRevoked);
  } };
  const id = 'FixturePrivateClip000001';
  const base = `/vod-media/${id}/`;
  const server = createServer(createVodGate({
    authorize: vodFirebaseMember({ auth: testAuth, db, projectId }),
    serve: async ({id: picked, resource, head, range}, res) => {
      if (picked !== id) return false;
      if (resource === 'manifest.m3u8') {
        res.setHeader('content-type','application/vnd.apple.mpegurl');
        res.end(head ? '' : '#EXTM3U\n#EXTINF:2,\nsegment/0.ts\n');
      } else {
        const sample = 'synthetic fixture bytes';
        res.setHeader('content-type','video/mp2t');
        if (range) { res.statusCode = 206; res.setHeader('content-range',`bytes 0-3/${sample.length}`); }
        res.end(head ? '' : range ? sample.slice(0,4) : sample);
      }
      return true;
    },
  }));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const get = (resource, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}${base}${resource}`, {headers});
  const signedIn = { Authorization:'Bearer '+fixtureToken };
  assert.equal((await get('manifest.m3u8')).status,401);
  assert.equal((await get('segment/0.ts')).status,401);
  const manifest = await get('manifest.m3u8', signedIn);
  assert.equal(manifest.status,200);
  assert.match(await manifest.text(),/^#EXTM3U[\s\S]+segment\/0\.ts/);
  const clip = await get('segment/0.ts',{...signedIn,Range:'bytes=0-3'});
  assert.equal(clip.status,206);
  assert.equal(await clip.text(),'synt');
  const access = db.doc(`calamarUserAccess/${account.localId}`);
  await access.set({blocked:true});
  assert.equal((await get('segment/0.ts',signedIn)).status,403);
  await access.delete();
  await auth.updateUser(account.localId,{disabled:true});
  assert.equal((await get('media',signedIn)).status,401);
});
