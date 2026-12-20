import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, collection, setDoc, deleteDoc, serverTimestamp, increment, query, where, writeBatch } from 'firebase/firestore';
let env;
const path = 'calamarCatalog/custom';
const data = { json: '{"channels":[],"featured":[],"hidden":[]}', revision: 1 };
const value = (overrides = {}) => ({ ...data, updatedAt: serverTimestamp(), ...overrides });
const claims = (overrides = {}) => ({ email: 'juanjocarrillo7@gmail.com', email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...overrides });
const admin = () => env.authenticatedContext('admin', claims()).firestore();
before(async () => { env = await initializeTestEnvironment({ projectId: 'demo-calamar-tv', firestore: { rules: readFileSync('firestore.rules', 'utf8') } }); });
beforeEach(async () => env.clearFirestore());
after(async () => env?.cleanup());
test('public can read only the catalog document', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(getDoc(doc(db, path)));
  await assertFails(getDoc(doc(db, 'private/secret')));
  await assertFails(getDocs(collection(db, 'calamarCatalog')));
});
test('anonymous and other Google accounts cannot write', async () => {
  await assertFails(setDoc(doc(env.unauthenticatedContext().firestore(), path), value()));
  await assertFails(setDoc(doc(env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore(), path), value()));
});
test('unverified and non-Google credentials are rejected', async () => {
  for (const overrides of [{ email_verified: false }, { firebase: { sign_in_provider: 'password' } }]) {
    await assertFails(setDoc(doc(env.authenticatedContext('admin', claims(overrides)).firestore(), path), value()));
  }
});
test('verified Google admin creates and updates with sequential revisions', async () => {
  const ref = doc(admin(), path);
  await assertSucceeds(setDoc(ref, value()));
  await assertSucceeds(setDoc(ref, value({ revision: 2 })));
  await assertFails(setDoc(ref, value({ revision: 2 })));
  await assertFails(deleteDoc(ref));
});
test('reject extra fields, oversized data, forged timestamps and invalid revision', async () => {
  const ref = doc(admin(), path);
  for (const invalid of [{ extra: true }, { json: 'x'.repeat(500001) }, { updatedAt: new Date(0) }, { revision: 2 }, { json: {} }]) {
    await assertFails(setDoc(ref, value(invalid)));
  }
  await assertFails(setDoc(doc(admin(), 'calamarCatalog/other'), value()));
});

const session = 'A'.repeat(24);
const minute = () => Math.floor(Date.now() / 60000);
const beat = (overrides = {}) => {
  const target = overrides.target ?? 'c:la-1', m = overrides.minute ?? minute();
  return { target, minute: m, beat: `${target}|${m}`, updatedAt: serverTimestamp(), ...overrides };
};
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(new Date());
test('anyone can report and count viewers without personal data', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertSucceeds(setDoc(doc(db, 'calamarAudience', session), beat()));
  await assertSucceeds(setDoc(doc(db, 'calamarAudience', session), beat({ target: 'e:evento-1' })));
  await assertSucceeds(setDoc(doc(db, 'calamarAudience', session), beat({ target: 'l:mavatar' })));
  await assertSucceeds(getDocs(query(collection(db, 'calamarAudience'), where('beat', 'in', [`e:evento-1|${minute()}`]))));
  await assertSucceeds(deleteDoc(doc(db, 'calamarAudience', session)));
});
test('presence rejects extra fields, bad ids, forged beats and distant minutes', async () => {
  const db = env.unauthenticatedContext().firestore();
  for (const invalid of [{ email: 'x@example.com' }, { target: 'x:la-1' }, { target: 'v:la-1' }, { beat: 'c:other|1' }, { minute: minute() - 10 }, { minute: '1' }, { updatedAt: new Date(0) }]) {
    await assertFails(setDoc(doc(db, 'calamarAudience', session), beat(invalid)));
  }
  await assertFails(setDoc(doc(db, 'calamarAudience', 'short'), beat()));
});
test('visits add one to one key of today and only the admin reads them', async () => {
  const db = env.unauthenticatedContext().firestore();
  const ref = doc(db, 'calamarVisits', today());
  const visit = (key, extra = {}) => ({ last: key, [key]: increment(1), ...extra });
  await assertSucceeds(setDoc(ref, visit('c_la-1'), { merge: true }));
  await assertSucceeds(setDoc(ref, visit('c_la-1'), { merge: true }));
  await assertSucceeds(setDoc(ref, visit('l_mavatar'), { merge: true }));
  await assertSucceeds(setDoc(ref, visit('e_evento-1'), { merge: true }));
  await assertFails(setDoc(ref, visit('c_la-1', { 'c_la-1': increment(5) }), { merge: true }));
  await assertFails(setDoc(ref, visit('c_la-1', { 'c_la-2': increment(1) }), { merge: true }));
  await assertFails(setDoc(ref, visit('e_evento-1', { last: 'c_la-1' }), { merge: true }));
  await assertFails(setDoc(ref, visit('bad key'), { merge: true }));
  await assertFails(setDoc(ref, { last: 'c_la-1', 'c_la-1': 1 }));
  await assertFails(setDoc(doc(db, 'calamarVisits', '2001-01-01'), visit('c_la-1'), { merge: true }));
  await assertFails(setDoc(doc(db, 'calamarVisits', 'today'), visit('c_la-1'), { merge: true }));
  await assertFails(getDoc(ref));
  await assertFails(deleteDoc(ref));
  const stats = await assertSucceeds(getDoc(doc(admin(), 'calamarVisits', today())));
  assert.deepEqual(stats.data(), { last: 'e_evento-1', 'c_la-1': 2, 'l_mavatar': 1, 'e_evento-1': 1 });
});

test('library parts: public read, admin writes valid parts only; settings are private to the admin', async () => {
  const anyone = env.unauthenticatedContext().firestore();
  const part = (overrides = {}) => ({ json: '{"items":[]}', updatedAt: serverTimestamp(), ...overrides });
  await assertSucceeds(setDoc(doc(admin(), 'calamarLibrary/index'), part()));
  await assertSucceeds(setDoc(doc(admin(), 'calamarLibrary/series-0'), part()));
  await assertSucceeds(getDoc(doc(anyone, 'calamarLibrary/series-0')));
  await assertFails(getDocs(collection(anyone, 'calamarLibrary')));
  await assertFails(setDoc(doc(anyone, 'calamarLibrary/index'), part()));
  await assertFails(setDoc(doc(env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore(), 'calamarLibrary/index'), part()));
  for (const [name, invalid] of [['index', { json: 'x'.repeat(900001) }], ['index', { extra: 1 }], ['index', { updatedAt: new Date(0) }], ['catalog', {}], ['Series-0', {}]]) {
    await assertFails(setDoc(doc(admin(), `calamarLibrary/${name}`), part(invalid)));
  }
  await assertSucceeds(deleteDoc(doc(admin(), 'calamarLibrary/series-0')));
  await assertSucceeds(setDoc(doc(admin(), 'calamarPrivate/library'), { tmdb: 'k', folders: {} }));
  await assertSucceeds(getDoc(doc(admin(), 'calamarPrivate/library')));
  await assertFails(getDoc(doc(anyone, 'calamarPrivate/library')));
  await assertFails(setDoc(doc(anyone, 'calamarPrivate/library'), { tmdb: 'x' }));
});

test('phone sign-in for the app: only the admin hands it over; read with key and code; deleted once used', async () => {
  const anyone = env.unauthenticatedContext().firestore();
  const login = (overrides = {}) => ({ idToken: 'google-id-token', createdAt: serverTimestamp(), ...overrides });
  await assertSucceeds(setDoc(doc(admin(), 'calamarDeviceLogins/K7Q2AB3D'), login()));
  await assertSucceeds(getDoc(doc(anyone, 'calamarDeviceLogins/K7Q2AB3D')));
  await assertFails(getDocs(collection(anyone, 'calamarDeviceLogins')));
  await assertFails(setDoc(doc(anyone, 'calamarDeviceLogins/K7Q2AB3E'), login()));
  // Any Google account may sign its own app in from the phone; an email and password account has no Google token.
  await assertSucceeds(setDoc(doc(env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore(), 'calamarDeviceLogins/K7Q2AB3F'), login()));
  await assertFails(setDoc(doc(env.authenticatedContext('pw', claims({ email: 'pw@example.com', firebase: { sign_in_provider: 'password' } })).firestore(), 'calamarDeviceLogins/K7Q2AB3K'), login()));
  for (const [id, invalid] of [['K7Q2AB3G', { extra: 1 }], ['K7Q2AB3H', { createdAt: new Date(0) }], ['K7Q2AB3J', { idToken: 'x'.repeat(4096) }], ['K7Q2AB', {}], ['K7Q2AB0O', {}], ['k7q2ab3d', {}]]) {
    await assertFails(setDoc(doc(admin(), `calamarDeviceLogins/${id}`), login(invalid)));
  }
  await assertFails(setDoc(doc(anyone, 'calamarDeviceLogins/K7Q2AB3D'), { idToken: 'other', createdAt: serverTimestamp() }));
  await assertSucceeds(deleteDoc(doc(anyone, 'calamarDeviceLogins/K7Q2AB3D')));
  await assertFails(getDoc(doc(anyone, 'calamarDeviceLogins/K7Q2AB3D')));
  // An old one (written past the rules) cannot be read any more.
  await env.withSecurityRulesDisabled(async (context) => setDoc(doc(context.firestore(), 'calamarDeviceLogins/K7Q2OLD2'), { idToken: 't', createdAt: new Date(Date.now() - 6 * 60000) }));
  await assertFails(getDoc(doc(anyone, 'calamarDeviceLogins/K7Q2OLD2')));
});
test('each account reads and writes only its own «Continuar viendo»', async () => {
  const mine = env.authenticatedContext('user-a', claims({ email: 'a@example.com' })).firestore();
  const other = env.authenticatedContext('user-b', claims({ email: 'b@example.com' })).firestore();
  const progress = (overrides = {}) => ({ json: '{"entries":{},"removed":{}}', updatedAt: serverTimestamp(), ...overrides });
  await assertSucceeds(setDoc(doc(mine, 'calamarProgress/user-a'), progress()));
  await assertSucceeds(getDoc(doc(mine, 'calamarProgress/user-a')));
  await assertFails(getDoc(doc(other, 'calamarProgress/user-a')));
  await assertFails(setDoc(doc(other, 'calamarProgress/user-a'), progress()));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'calamarProgress/user-a')));
  await assertFails(setDoc(doc(mine, 'calamarProgress/user-a'), progress({ extra: 1 })));
  await assertFails(setDoc(doc(mine, 'calamarProgress/user-a'), progress({ json: 'x'.repeat(200001) })));
  await assertFails(getDocs(collection(mine, 'calamarProgress')));
});
test('each account reads and writes only its own profiles, their data and their «Continuar viendo»', async () => {
  const mine = env.authenticatedContext('user-a', { email: 'a@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } }).firestore();
  const other = env.authenticatedContext('user-b', claims({ email: 'b@example.com' })).firestore();
  const value = (overrides = {}) => ({ json: '{}', updatedAt: serverTimestamp(), ...overrides });
  for (const path of ['calamarUsers/user-a', 'calamarUsers/user-a/profiles/p2', 'calamarUsers/user-a/progress/p2']) {
    await assertSucceeds(setDoc(doc(mine, path), value()));
    await assertSucceeds(getDoc(doc(mine, path)));
    await assertFails(getDoc(doc(other, path)));
    await assertFails(setDoc(doc(other, path), value()));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), path)));
    await assertFails(setDoc(doc(mine, path), value({ extra: 1 })));
    await assertFails(setDoc(doc(mine, path), value({ updatedAt: new Date(0) })));
  }
  await assertFails(setDoc(doc(mine, 'calamarUsers/user-a'), value({ json: 'x'.repeat(20001) })));
  await assertFails(setDoc(doc(mine, 'calamarUsers/user-a/profiles/Bad-Id'), value()));
  await assertFails(getDocs(collection(mine, 'calamarUsers')));
  await assertFails(getDocs(collection(mine, 'calamarUsers/user-a/profiles')));
  await assertSucceeds(deleteDoc(doc(mine, 'calamarUsers/user-a/profiles/p2')));
});

test('web admission settings are public to read and only the verified Google administrator may change them',async()=>{
  const guest=env.unauthenticatedContext().firestore(),other=env.authenticatedContext('u',claims({email:'u@example.com'})).firestore();
  await assertSucceeds(getDoc(doc(guest,'calamarWeb/access')));
  const value={requireLogin:true,updatedAt:serverTimestamp()};
  await assertFails(setDoc(doc(guest,'calamarWeb/access'),value));await assertFails(setDoc(doc(other,'calamarWeb/access'),value));
  await assertSucceeds(setDoc(doc(admin(),'calamarWeb/access'),value));
  await assertFails(setDoc(doc(admin(),'calamarWeb/access'),{...value,requireLogin:'yes'}));
});
test('the users directory is private; owners can report identity but cannot forge another account or moderation',async()=>{
  const mine=env.authenticatedContext('member',claims({email:'member@example.com'})).firestore(), other=env.authenticatedContext('other',claims({email:'other@example.com'})).firestore(),guest=env.unauthenticatedContext().firestore();
  const member={name:'Member',email:'member@example.com',photo:'',verified:true,provider:'google.com',createdAt:serverTimestamp(),lastSeen:serverTimestamp()};
  await assertSucceeds(setDoc(doc(mine,'calamarMembers/member'),member));await assertFails(getDoc(doc(guest,'calamarMembers/member')));await assertFails(getDoc(doc(other,'calamarMembers/member')));await assertFails(getDocs(collection(mine,'calamarMembers')));
  await assertSucceeds(getDocs(collection(admin(),'calamarMembers')));await assertSucceeds(getDocs(collection(admin(),'calamarUsers')));
  await assertFails(setDoc(doc(mine,'calamarMembers/other'),member));await assertFails(setDoc(doc(mine,'calamarMembers/member'),{email:'juanjocarrillo7@gmail.com',lastSeen:serverTimestamp()},{merge:true}));
  await assertFails(setDoc(doc(mine,'calamarMembers/member'),{blocked:false,lastSeen:serverTimestamp()},{merge:true}));
});
test('only the administrator can suspend web access; owners cannot remove the block by editing profiles',async()=>{
  const mine=env.authenticatedContext('member',claims({email:'member@example.com'})).firestore(),guest=env.unauthenticatedContext().firestore();
  const status={blocked:true,updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(doc(admin(),'calamarUserAccess/member'),status));await assertSucceeds(getDoc(doc(mine,'calamarUserAccess/member')));
  await assertFails(getDoc(doc(guest,'calamarUserAccess/member')));await assertFails(setDoc(doc(mine,'calamarUserAccess/member'),{...status,blocked:false}));await assertFails(deleteDoc(doc(mine,'calamarUserAccess/member')));
  await assertFails(setDoc(doc(admin(),'calamarUserAccess/admin'),status));
  await assertSucceeds(setDoc(doc(admin(),'calamarUserAccess/member'),{...status,blocked:false}));
});

test('unverified email/password registrations can register their own directory identity',async()=>{
  const email=env.authenticatedContext('email-member',claims({email:'email@example.com',email_verified:false,firebase:{sign_in_provider:'password'}})).firestore();
  await assertSucceeds(setDoc(doc(email,'calamarMembers/email-member'),{name:'Email',email:'email@example.com',photo:'',verified:false,provider:'password',createdAt:serverTimestamp(),lastSeen:serverTimestamp()}));
});

test('unverified and deleted accounts cannot access private playback or profile data', async () => {
  const uid = 'member';
  const identity = { email: 'member@example.com', firebase: { sign_in_provider: 'password' } };
  const pending = env.authenticatedContext(uid, { ...identity, email_verified: false }).firestore();
  const verified = env.authenticatedContext(uid, { ...identity, email_verified: true }).firestore();
  const access = doc(admin(), 'calamarUserAccess', uid);
  const data = { json: '{}', updatedAt: serverTimestamp() };
  for (const path of ['calamarProgress/member', 'calamarUsers/member', 'calamarUsers/member/profiles/main']) {
    await assertFails(setDoc(doc(pending, path), data));
    await assertSucceeds(setDoc(doc(verified, path), data));
    await assertFails(getDoc(doc(pending, path)));
  }
  await assertFails(setDoc(doc(verified, access.path), { blocked: true, deleted: true, updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(pending, access.path)));
  await assertFails(setDoc(access, { blocked: false, deleted: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(access, { blocked: true, deleted: true, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(access, { blocked: false, updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(access));
  await assertFails(getDoc(doc(verified, 'calamarProgress/member')));
  await assertFails(setDoc(doc(verified, 'calamarUsers/member/profiles/main'), data));
  await assertSucceeds(getDoc(doc(verified, access.path)));
});

test('only the owner and administrator can read the private history; only the owner can record it', async () => {
  const owner = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const other = env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore();
  const guest = env.unauthenticatedContext().firestore();
  const anonymous = env.authenticatedContext('viewer', claims({ firebase: { sign_in_provider: 'anonymous' } })).firestore();
  const id = 'ABCDEF0123456789ABCDEF0123';
  const path = `calamarViewing/viewer/sessions/${id}`;
  const details = { target: 'l:film', title: 'Película de prueba', profile: 'Principal', device: 'tv' };
  const entry = { ...details, startedAt: serverTimestamp() };
  await assertFails(setDoc(doc(other, path), entry));
  await assertFails(setDoc(doc(anonymous, path), entry));
  await assertFails(setDoc(doc(owner, path), { ...entry, startedAt: new Date(0) }));
  await assertSucceeds(setDoc(doc(owner, path), entry));
  await assertSucceeds(getDocs(collection(admin(), 'calamarViewing/viewer/sessions')));
  const byTarget = db => query(collection(db, 'calamarViewing/viewer/sessions'), where('target', 'in', ['l:film', 'e:game']));
  assert.deepEqual((await assertSucceeds(getDocs(byTarget(admin())))).docs.map(item => item.data().target), ['l:film']);
  await assertFails(getDocs(byTarget(other)));
  await assertFails(getDocs(byTarget(guest)));
  await assertSucceeds(getDoc(doc(owner, path)));
  await assertFails(getDocs(collection(guest, 'calamarViewing/viewer/sessions')));
  await assertFails(getDoc(doc(other, path)));
  await assertFails(setDoc(doc(admin(), path), { endedAt: serverTimestamp() }, { merge: true }));
  await assertFails(setDoc(doc(owner, path), { title: 'Otro título', endedAt: serverTimestamp() }, { merge: true }));
  await assertSucceeds(setDoc(doc(owner, path), { endedAt: serverTimestamp() }, { merge: true }));
  await assertFails(setDoc(doc(owner, path), { endedAt: serverTimestamp() }, { merge: true }));
});

test('live viewer identity is admin-only and cannot be claimed by a different account', async () => {
  const owner = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const other = env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore();
  const guest = env.unauthenticatedContext().firestore();
  const path = 'calamarLiveViewers/ABCDEF0123456789ABCDEF0123';
  const data = { uid: 'viewer', target: 'e:game', title: 'Partido', profile: 'Principal', device: 'android', updatedAt: serverTimestamp() };
  await assertFails(setDoc(doc(other, path), data));
  await assertFails(setDoc(doc(guest, path), data));
  await assertSucceeds(setDoc(doc(owner, path), data));
  await assertSucceeds(getDocs(collection(admin(), 'calamarLiveViewers')));
  await assertFails(getDocs(collection(guest, 'calamarLiveViewers')));
  await assertFails(getDoc(doc(other, path)));
  await assertFails(setDoc(doc(other, path), { ...data, uid: 'other' }));
  await assertFails(deleteDoc(doc(other, path)));
  await assertSucceeds(deleteDoc(doc(owner, path)));
});

test('the administrator can read profile favourites without editing them or reading progress', async () => {
  const owner = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const other = env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore();
  const path = 'calamarUsers/viewer/profiles/main';
  const data = { json: '{"favorites":{"la-1":{"at":123}}}', updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(owner, path), data));
  await assertSucceeds(getDoc(doc(admin(), path)));
  await assertFails(getDoc(doc(other, path)));
  await assertFails(setDoc(doc(admin(), path), data));
  await assertFails(getDoc(doc(admin(), 'calamarUsers/viewer/progress/main')));
});

test('IPTV lists: the hosting reads one by its password, only the administrator manages them', async () => {
  const guest = env.unauthenticatedContext().firestore();
  const member = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const path = 'calamarIptvLists/AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const list = { uid: 'viewer', expires: new Date('2030-01-01T00:00:00Z'), updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(admin(), path), list));
  await assertSucceeds(setDoc(doc(admin(), path), { ...list, expires: null }));
  await assertFails(setDoc(doc(admin(), path), { ...list, expires: 'mañana' }));
  await assertFails(setDoc(doc(admin(), path), { ...list, extra: 1 }));
  await assertFails(setDoc(doc(admin(), 'calamarIptvLists/corta'), list));
  await assertSucceeds(setDoc(doc(admin(), 'calamarIptvLists/abcd2345xy'), list));
  await assertSucceeds(getDoc(doc(guest, 'calamarIptvLists/abcd2345xy')));
  await assertSucceeds(getDoc(doc(guest, path)));
  await assertFails(getDocs(collection(guest, 'calamarIptvLists')));
  await assertFails(getDocs(query(collection(member, 'calamarIptvLists'), where('uid', '==', 'viewer'))));
  await assertSucceeds(getDocs(query(collection(admin(), 'calamarIptvLists'), where('uid', '==', 'viewer'))));
  await assertFails(setDoc(doc(member, path), list));
  await assertFails(deleteDoc(doc(member, path)));
  await assertSucceeds(deleteDoc(doc(admin(), path)));
});

test('IPTV folder icons: public to read, only the administrator saves them', async () => {
  const guest = env.unauthenticatedContext().firestore();
  const member = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const path = 'calamarIptv/settings';
  const data = { json: '{"icons":{"Series":"https://example.com/s.png"}}', updatedAt: serverTimestamp() };
  await assertSucceeds(setDoc(doc(admin(), path), data));
  await assertSucceeds(getDoc(doc(guest, path)));
  await assertFails(setDoc(doc(member, path), data));
  await assertFails(setDoc(doc(admin(), path), { ...data, extra: true }));
  await assertFails(getDocs(collection(guest, 'calamarIptv')));
  await assertFails(deleteDoc(doc(admin(), path)));
});

test('verified viewers can report a channel, only the administrator can read it or clear its unread state', async () => {
  const member = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const ref = db => doc(db, 'calamarChannelReports', 'A'.repeat(20));
  const report = {
    target: 'c:channel-1', title: 'Canal 1', device: 'tv',
    createdAt: serverTimestamp(), readAt: null,
  };
  const inbox = db => query(collection(db, 'calamarChannelReports'), where('readAt', '==', null));
  for (const db of [
    env.unauthenticatedContext().firestore(),
    env.authenticatedContext('unverified', claims({ email_verified: false })).firestore(),
    env.authenticatedContext('anonymous', claims({ firebase: { sign_in_provider: 'anonymous' } })).firestore(),
  ]) await assertFails(setDoc(ref(db), report));

  const access = doc(admin(), 'calamarUserAccess/viewer');
  await assertSucceeds(setDoc(access, { blocked: true, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(ref(member), report));
  await assertSucceeds(setDoc(access, { blocked: false, updatedAt: serverTimestamp() }));

  for (const invalid of [{ url: 'https://example.test/live' }, { readAt: serverTimestamp() },
    { target: 'v:film' }, { target: 'l:../film' }, { device: 'unknown' }, { title: '' }, { createdAt: new Date(0) }]) {
    await assertFails(setDoc(ref(member), { ...report, ...invalid }));
  }
  await assertSucceeds(setDoc(ref(member), report));
  await assertFails(getDoc(ref(member)));
  await assertFails(getDocs(inbox(member)));
  await assertFails(setDoc(ref(member), { readAt: serverTimestamp() }, { merge: true }));
  assert.equal((await assertSucceeds(getDocs(inbox(admin())))).size, 1);
  await assertFails(setDoc(ref(admin()), { title: 'Changed', readAt: serverTimestamp() }, { merge: true }));
  await assertSucceeds(setDoc(ref(admin()), { readAt: serverTimestamp() }, { merge: true }));
  assert.equal((await assertSucceeds(getDocs(inbox(admin())))).size, 0);
  assert.equal((await assertSucceeds(getDoc(ref(admin())))).data().title, 'Canal 1');
  await assertSucceeds(setDoc(ref(admin()), { correctedAt: serverTimestamp() }, { merge: true }));
});

test('film reports use the same private inbox', async () => {
  const viewer = env.authenticatedContext('filmViewer', claims({ email: 'film@example.com' })).firestore();
  const ref = db => doc(db, 'calamarChannelReports', 'F'.repeat(20));
  await assertSucceeds(setDoc(ref(viewer), {
    target: 'l:m1234', title: 'Película de prueba', device: 'android',
    reporterUid: 'filmViewer', reporterEmail: 'film@example.com',
    createdAt: serverTimestamp(), readAt: null,
  }));
  await assertFails(getDoc(ref(viewer)));
  assert.equal((await assertSucceeds(getDoc(ref(admin())))).data().target, 'l:m1234');
});

test('a report correction privately notifies its verified author exactly once', async () => {
  const member = env.authenticatedContext('viewer', claims({ email: 'viewer@example.com' })).firestore();
  const other = env.authenticatedContext('other', claims({ email: 'other@example.com' })).firestore();
  const operator = admin();
  const id = 'B'.repeat(20);
  const report = db => doc(db, 'calamarChannelReports', id);
  const inbox = (db, uid) => collection(db, 'calamarUsers', uid, 'channelCorrections');
  const notice = (db, uid = 'viewer') => doc(inbox(db, uid), id);
  const title = 'Canal 2';
  const fields = { title, target: 'c:channel-2', device: 'android', createdAt: serverTimestamp(), readAt: null };
  await assertFails(setDoc(report(member), { ...fields, reporterUid: 'other', reporterEmail: 'viewer@example.com' }));
  await assertFails(setDoc(report(member), { ...fields, reporterUid: 'viewer', reporterEmail: 'other@example.com' }));
  await assertFails(setDoc(report(member), { ...fields, reporterUid: 'viewer' }));
  await assertSucceeds(setDoc(report(member), { ...fields, reporterUid: 'viewer', reporterEmail: 'viewer@example.com' }));
  assert.equal((await getDoc(report(operator))).data().reporterEmail, 'viewer@example.com');
  await assertFails(getDoc(report(member)));
  const corrected = { correctedAt: serverTimestamp(), readAt: serverTimestamp() };
  const available = { title, correctedAt: serverTimestamp(), readAt: null };
  await assertFails(setDoc(report(member), corrected, { merge: true }));
  await assertFails(setDoc(notice(member), available));
  await assertFails(setDoc(notice(operator), available));
  await assertFails(setDoc(report(operator), corrected, { merge: true }));
  const send = (uid, notification = available) => {
    const batch = writeBatch(operator);
    batch.update(report(operator), corrected);
    batch.set(notice(operator, uid), notification);
    return batch.commit();
  };
  await assertFails(send('other'));
  await assertFails(send('viewer', { ...available, title: 'Otro canal' }));
  await assertSucceeds(send('viewer'));
  await assertFails(send('viewer'));
  await assertFails(getDoc(notice(other)));
  await assertFails(getDocs(inbox(other, 'viewer')));
  const unread = query(inbox(member, 'viewer'), where('readAt', '==', null));
  assert.equal((await assertSucceeds(getDocs(unread))).docs[0].data().title, title);
  await assertFails(setDoc(notice(other), { readAt: serverTimestamp() }, { merge: true }));
  await assertFails(setDoc(notice(member), { title: 'Otro', readAt: serverTimestamp() }, { merge: true }));
  await assertSucceeds(setDoc(notice(member), { readAt: serverTimestamp() }, { merge: true }));
  assert.equal((await getDocs(unread)).size, 0);
});

test('only the verified Google admin manages the report phone', async () => {
  const path = 'calamarPrivate/reportPhone';
  const registration = { installation: '11111111-2222-4333-8444-555555555555',
    token: 'test-push-token', updatedAt: serverTimestamp() };
  const ref = doc(admin(), path);
  await assertSucceeds(setDoc(ref, registration));
  for (const other of [env.unauthenticatedContext(), env.authenticatedContext('viewer', claims({email: 'viewer@example.org'})),
      env.authenticatedContext('admin', claims({firebase: {sign_in_provider: 'password'}}))]) {
    const hidden = doc(other.firestore(), path);
    await assertFails(getDoc(hidden));
    await assertFails(setDoc(hidden, registration));
    await assertFails(deleteDoc(hidden));
  }
  await assertFails(setDoc(ref, {...registration, token: ''}));
  await assertSucceeds(deleteDoc(ref));
});

test('APK registrations require verified owner consent, hide tokens, allow removal and reject blocked accounts', async () => {
  const installation = '1c40a6b0-2a7f-4d33-98f2-4c12a058a7a3';
  const registration = {uid: 'viewer', installation, token: 'test-device-token', versionCode: 299};
  const phone = 'calamarUpdatePhones/viewer_' + installation;
  const owner = env.authenticatedContext('viewer', claims({email: 'viewer@example.com'})).firestore();
  const other = env.authenticatedContext('other', claims({email: 'other@example.com'})).firestore();
  const unverified = env.authenticatedContext('viewer', claims({email: 'viewer@example.com', email_verified: false})).firestore();
  const update = (db, extra = {}) => setDoc(doc(db, phone), {...registration, updatedAt: serverTimestamp(), ...extra});
  await assertFails(update(other));
  await assertFails(update(unverified));
  await assertFails(update(owner, {extra: 'unexpected'}));
  await assertSucceeds(update(owner));
  await assertSucceeds(update(owner, {versionCode: 300}));
  await assertSucceeds(update(owner, {catalogNotices: true}));
  await assertSucceeds(update(owner, {catalogNotices: false}));
  await assertFails(update(owner, {catalogNotices: 'yes'}));
  await assertFails(update(other, {catalogNotices: true}));
  await assertFails(getDoc(doc(owner, phone)));
  await assertFails(getDoc(doc(admin(), phone)));
  await assertFails(getDocs(collection(other, 'calamarUpdatePhones')));
  await assertFails(deleteDoc(doc(other, phone)));
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'calamarUserAccess/viewer'), {blocked: true});
  });
  await assertFails(update(owner));
  await assertSucceeds(deleteDoc(doc(owner, phone)));
});

test('staged VOD catalogue only allows eligible signed-in accounts to read exact parts', async () => {
  const part = 'calamarPrivateLibrary/series-0';
  const value = { json: '{"items":[]}', updatedAt: serverTimestamp() };
  const db = (uid, overrides = {}) => env.authenticatedContext(uid, claims({ email: 'member@example.test', ...overrides })).firestore();
  await assertSucceeds(setDoc(doc(admin(), part), value));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), part)));
  for (const [uid, token] of [
    ['anonymous', { firebase: { sign_in_provider: 'anonymous' } }],
    ['unverified', { email_verified: false }],
  ]) await assertFails(getDoc(doc(db(uid, token), part)));
  for (const [uid, flags] of [['blocked', { blocked: true }], ['deleted', { blocked: true, deleted: true }]]) {
    await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'calamarUserAccess/' + uid), flags));
    await assertFails(getDoc(doc(db(uid), part)));
  }
  for (const method of ['google.com', 'password'])
    await assertSucceeds(getDoc(doc(db('member', { firebase: { sign_in_provider: method } }), part)));
  await assertFails(getDocs(collection(db('member'), 'calamarPrivateLibrary')));
  await assertFails(setDoc(doc(db('member'), part), value));
  await assertSucceeds(setDoc(doc(admin(), 'calamarLibrary/series-0'), value));
  await assertSucceeds(getDoc(doc(env.unauthenticatedContext().firestore(), 'calamarLibrary/series-0')));
});
