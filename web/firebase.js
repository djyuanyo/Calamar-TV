import { preparePrivateLibraryWrite, publishPreparedPrivateLibrary } from './private-library-publish.js';
import { libraryPartNames } from './drive-renewal.js';
import { playbackReportTarget } from './channel-reports.js';
import { externalizeImages, imageRequest } from './github-images.js';
import { firebaseConfig } from './firebase-config.js';
import { ADMIN_EMAIL, CATALOG_PATH, validateCatalog } from './shared-catalog.js';
import { AUDIENCE_PATH, VISITS_PATH, presence, liveBeats, liveFrom, minuteOf, viewingSummary } from './audience.js';
import { DEVICE_LOGIN_PATH } from './device-login.js';
import { REMINDER_ENDPOINT, verificationCode, verificationDraft } from './verification-reminder.js';
import { iptvManagement, activeIptvViewers } from './iptv-vps.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithCredential, signInWithPopup, reauthenticateWithPopup, signOut, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendEmailVerification, sendPasswordResetEmail, updateProfile } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js';
import { getFirestore, doc, getDocFromServer, onSnapshot, runTransaction, serverTimestamp, setDoc, updateDoc, deleteDoc, increment, collection, query, where, documentId, getDocs, getCountFromServer, writeBatch, orderBy, limit, startAfter } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const db = getFirestore(app);
const catalog = doc(db, CATALOG_PATH);
export const ready = auth.authStateReady();
export const administrator = (user = auth.currentUser) => !!user && user.email === ADMIN_EMAIL && user.emailVerified && user.providerData.some((p) => p.providerId === 'google.com');
const verifiedUser = user => user?.emailVerified === true ? user : null;
export const currentUser = () => verifiedUser(auth.currentUser);
export const watchAuth = (changed) => {
  let previous;
  return onAuthStateChanged(auth, user => {
    const next = verifiedUser(user);
    if (next !== previous) { previous = next; changed(next); }
  });
};
// «Continuar viendo» of the signed-in account (calamarProgress/<uid>), the same document the app uses.
export const PROGRESS_PATH = 'calamarProgress';
// The main profile keeps it there (the app reads it); every other profile in calamarUsers/<uid>/progress/<profile>.
export const USERS_PATH = 'calamarUsers';
const progressDoc = (user, profile) => (!profile || profile === 'main' ? doc(db, PROGRESS_PATH, user.uid) : doc(db, USERS_PATH, user.uid, 'progress', profile));
const readJson = async (ref, fallback) => {
  const snapshot = await getDocFromServer(ref);
  if (!snapshot.exists()) return fallback;
  try { return JSON.parse(snapshot.data().json); } catch { return fallback; }
};
export async function readCloudProgress(profile = 'main') {
  const user = currentUser();
  if (!user) return null;
  return readJson(progressDoc(user, profile), { entries: {}, removed: {} });
}
export async function writeCloudProgress(data, profile = 'main') {
  const user = currentUser();
  if (!user) return;
  await setDoc(progressDoc(user, profile), { json: JSON.stringify(data), updatedAt: serverTimestamp() });
}

// ---- Accounts and profiles: calamarUsers/<uid> (the profiles) and .../profiles/<id> (My list, likes, favourites) ----
/** Any Google account (the admin page asks for the administrator's own). */
export function loginGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}
export async function registerEmail(email, password, name) {
  auth.languageCode = 'es';
  const { user } = await createUserWithEmailAndPassword(auth, email, password);
  try {
    if (name) await updateProfile(user, { displayName: name }).catch(() => {});
    // Start recording the pending member while their temporary sign-in is still valid.
    const member = recordMember().catch(() => {});
    const sent = await sendEmailVerification(user).then(() => true, () => false);
    await member;
    return { verification: true, sent };
  } finally {
    if (auth.currentUser?.uid === user.uid) await signOut(auth);
  }
}
export async function loginEmail(email, password, resend = false) {
  auth.languageCode = 'es';
  const { user } = await signInWithEmailAndPassword(auth, email, password);
  if (verifiedUser(user)) return { verification: false };
  try {
    if (resend) await sendEmailVerification(user);
    return { verification: true, sent: resend };
  } finally {
    if (auth.currentUser?.uid === user.uid) await signOut(auth);
  }
}
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);
export async function readAccount() {
  const user = currentUser();
  return user ? readJson(doc(db, USERS_PATH, user.uid), null) : null;
}
export async function writeAccount(data) {
  const user = currentUser();
  if (user) await setDoc(doc(db, USERS_PATH, user.uid), { json: JSON.stringify(data), updatedAt: serverTimestamp() });
}
// Episode history lives per title and profile so older app versions can still write their progress.
export async function syncEpisodeHistory(context, local, merge) {
  const user = currentUser();
  if (!user || user.uid !== context.uid || !context.profile) return local;
  const bytes = new TextEncoder().encode(JSON.stringify([context.profile, context.page, context.item]));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), value => value.toString(16).padStart(2, '0')).join('');
  const ref = doc(db, USERS_PATH, user.uid, 'progress', 'eh' + hash.slice(0, 18));
  if (!local.recent) return readJson(ref, local);
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    let remote = null;
    try { if (snapshot.exists()) remote = JSON.parse(snapshot.data().json); } catch {}
    const combined = merge(local, remote);
    if (JSON.stringify(combined) !== JSON.stringify(remote)) {
      transaction.set(ref, { json: JSON.stringify(combined), updatedAt: serverTimestamp() });
    }
    return combined;
  });
}
export async function readProfileData(profile) {
  const user = currentUser();
  return user ? readJson(doc(db, USERS_PATH, user.uid, 'profiles', profile), null) : null;
}
export async function writeProfileData(profile, data) {
  const user = currentUser();
  if (user) await setDoc(doc(db, USERS_PATH, user.uid, 'profiles', profile), { json: JSON.stringify(data), updatedAt: serverTimestamp() });
}
export async function deleteProfileData(profile) {
  const user = currentUser();
  if (!user) return;
  await deleteDoc(doc(db, USERS_PATH, user.uid, 'profiles', profile)).catch(() => {});
  await deleteDoc(doc(db, USERS_PATH, user.uid, 'progress', profile)).catch(() => {});
}
export const logout = () => signOut(auth);
/**
 * Signs in with Google again to hand the session to an app: the Google ID token goes to
 * calamarDeviceLogins/<key><code>, which the app reads once the code is typed there.
 */
export async function publishDeviceLogin(id) {
  // Any Google account: the app signs in with it (its profiles, its list…), the administrator's too.
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  const idToken = GoogleAuthProvider.credentialFromResult(result)?.idToken;
  if (!idToken) throw new Error('Google no ha devuelto la sesión. Vuelve a intentarlo.');
  await setDoc(doc(db, DEVICE_LOGIN_PATH, id), { idToken, createdAt: serverTimestamp() });
}
/** Calls back with false once the app has used (deleted) the sign-in. */
export const watchDeviceLogin = (id, changed) => onSnapshot(doc(db, DEVICE_LOGIN_PATH, id), (s) => changed(s.exists()), () => changed(null));
export const cancelDeviceLogin = (id) => deleteDoc(doc(db, DEVICE_LOGIN_PATH, id)).catch(() => {});
export async function acceptDeviceLogin(id, signal) {
  const ref = doc(db, DEVICE_LOGIN_PATH, id);
  const snapshot = await getDocFromServer(ref);
  const token = snapshot.data()?.idToken;
  if (!token || signal.aborted) return false;
  await signInWithCredential(auth, GoogleAuthProvider.credential(token));
  await cancelDeviceLogin(id);
  return true;
}
export function login() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account', login_hint: ADMIN_EMAIL });
  return signInWithPopup(auth, provider);
}
function unpack(snapshot, fallback) {
  if (!snapshot.exists()) return { data: structuredClone(fallback), revision: 0 };
  const value = snapshot.data();
  if (!Number.isSafeInteger(value.revision) || value.revision < 1) throw new Error('Revisión del catálogo no válida.');
  return { data: validateCatalog(JSON.parse(value.json)), revision: value.revision };
}
let migratedImages;
async function imageManifest() {
  if (!migratedImages) migratedImages = fetch(new URL('./images/manifest.json', document.baseURI), { cache: 'no-store' })
    .then(r => { if (!r.ok) throw Error(); return r.json(); }).catch(() => ({}));
  return migratedImages;
}
export async function readCatalog(fallback) {
  const result = unpack(await getDocFromServer(catalog), fallback);
  result.data = await externalizeImages(result.data, { known: await imageManifest() });
  return result;
}
export async function imageService() { return imageRequest(); }
export async function connectImageService(githubToken) {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador.');
  return imageRequest({ action: 'configure', token: githubToken }, await auth.currentUser.getIdToken());
}
export function watchCatalog(fallback, changed, failed) {
  return onSnapshot(catalog, (snapshot) => {
    if (snapshot.metadata.hasPendingWrites) return;
    try { changed(unpack(snapshot, fallback)); } catch (error) { failed(error); }
  }, failed);
}
export async function publishCatalog(data, expectedRevision) {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador de Google.');
  validateCatalog(data, { checkSize: false });
  const prepared = await externalizeImages(data, { known: await imageManifest(),
    upload: async image => imageRequest({ action: 'upload', image }, await auth.currentUser.getIdToken()) });
  const json = JSON.stringify(validateCatalog(prepared));
  await runTransaction(db, async (tx) => {
    const current = await tx.get(catalog);
    const revision = current.exists() ? current.data().revision : 0;
    if (revision !== expectedRevision) throw Object.assign(
      new Error('El catálogo cambió en otro dispositivo. Se ha recargado; vuelve a aplicar el cambio.'), { code: 'catalog-conflict' });
    tx.set(catalog, { json, revision: revision + 1, updatedAt: serverTimestamp() });
  });
  Object.assign(data, prepared);
  return expectedRevision + 1;
}

// ---- Films, series and documentaries ----------------------------------------------------------------
// Settings (TMDB key, Drive folders) are private to the administrator; the library is public, in parts.
const librarySettings = doc(db, 'calamarPrivate', 'library');
export async function readLibrarySettings() {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador.');
  const snapshot = await getDocFromServer(librarySettings);
  return snapshot.exists() ? snapshot.data() : {};
}
export async function saveLibrarySettings(settings) {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador.');
  await setDoc(librarySettings, settings, { merge: true });
}
/** Read the real stored parts without playback normalization or any setting writes. */
export async function readPublishedLibrarySnapshot() {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador.');
  const indexRef = doc(db, 'calamarLibrary', 'index');
  const read = async ref => {
    const snapshot = await getDocFromServer(ref);
    if (!snapshot.exists()) throw new Error('No se descargó el catálogo publicado completo.');
    return snapshot.data().json;
  };
  const rawIndex = await read(indexRef);
  const index = JSON.parse(rawIndex);
  const names = libraryPartNames(index);
  const parts = {};
  for (let i = 0; i < names.length; i += 8)
    await Promise.all(names.slice(i, i + 8).map(async name => {
      parts[name] = JSON.parse(await read(doc(db, 'calamarLibrary', name)));
    }));
  if (rawIndex !== await read(indexRef)) throw new Error('El catálogo cambió durante la lectura. Vuelve a preparar la vista previa.');
  return { index, parts };
}

/** Publish the index, catalog parts and private import state together. */
export async function publishLibraryParts({ index, parts, importState, beforeUpdatedAt, patchOnly = false, beforeParts = {} }) {
  if (!administrator()) throw new Error('Entra con la cuenta de administrador.');
  const indexRef = doc(db, 'calamarLibrary', 'index');
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(indexRef);
    const before = snapshot.exists() ? JSON.parse(snapshot.data().json) : null;
    if ((before?.updatedAt || '') !== beforeUpdatedAt) throw new Error('El catálogo ha cambiado. Recarga la página antes de guardar.');
    if (patchOnly) {
      const names = new Set(libraryPartNames(before));
      if (importState !== undefined || JSON.stringify(before.sections) !== JSON.stringify(index.sections)
          || Object.keys(parts).some(name => !names.has(name)))
        throw new Error('La renovación no puede cambiar la estructura ni los ajustes privados del catálogo.');
      // Detect edits to a part even if a separate administrator tool didn't update the index.
      await Promise.all(Object.keys(parts).map(async name => {
        const part = await transaction.get(doc(db, 'calamarLibrary', name));
        if (!part.exists() || JSON.stringify(JSON.parse(part.data().json)) !== JSON.stringify(beforeParts[name]))
          throw new Error('Una parte del catálogo cambió después de la vista previa. Vuelve a prepararla.');
      }));
    }
    for (const [name, part] of Object.entries(parts)) transaction.set(doc(db, 'calamarLibrary', name), { json: JSON.stringify(part), updatedAt: serverTimestamp() });
    transaction.set(indexRef, { json: JSON.stringify(index), updatedAt: serverTimestamp() });
    if (patchOnly) return;
    transaction.set(librarySettings, { importState }, { merge: true });
    for (const [section, count] of Object.entries(before?.sections || {})) {
      for (let n = index.sections[section] ?? 0; n < count; n++) transaction.delete(doc(db, 'calamarLibrary', `${section}-${n}`));
    }
  });
}

/** Staged admin-only commit. Never writes the public catalogue or changes the playback setting. */
export async function publishPrivateLibrary(plan) {
  requireAdministrator();
  const prepared = preparePrivateLibraryWrite({
    sections: plan.sections, baseRevision: plan.baseRevision, revision: crypto.randomUUID(),
  });
  const docRef = name => doc(db, 'calamarPrivateLibrary', name);
  return publishPreparedPrivateLibrary(prepared, { transact: apply => runTransaction(db, async tx => {
    requireAdministrator();
    return apply({
      readRevision: async () => {
        const snap = await tx.get(docRef('index'));
        return snap.exists() ? JSON.parse(snap.data().json).revision : '';
      },
      set: (name, json) => { tx.set(docRef(name), { json, updatedAt: serverTimestamp() }); },
    });
  }) });
}

// ---- Audience ---------------------------------------------------------------------------------
export const beat = (session, target) => setDoc(doc(db, AUDIENCE_PATH, session), { ...presence(target), updatedAt: serverTimestamp() });
export const leave = (session) => deleteDoc(doc(db, AUDIENCE_PATH, session));
export async function viewers(target) {
  const snapshot = await getCountFromServer(query(collection(db, AUDIENCE_PATH), where('beat', 'in', liveBeats(target))));
  return snapshot.data().count;
}
/** Viewers of several channels or events: one count each (one read), never every presence document. */
export async function viewersOf(targets) {
  const counts = await Promise.all(targets.map((target) => viewers(target)));
  return new Map(targets.map((target, i) => [target, counts[i]]));
}
/** Every presence seen in the last minutes (one read each); only the admin panel groups them all. */
export async function audience() {
  const snapshot = await getDocs(query(collection(db, AUDIENCE_PATH), where('minute', '>=', liveFrom())));
  return snapshot.docs.map((d) => d.data());
}
/** Presence left behind by closed tabs; removing it keeps the collection small. */
export async function purgeAudience() {
  const snapshot = await getDocs(query(collection(db, AUDIENCE_PATH), where('minute', '<', minuteOf() - 10)));
  await Promise.all(snapshot.docs.map((d) => deleteDoc(d.ref)));
  if (administrator()) {
    const expired = await getDocs(query(collection(db, 'calamarLiveViewers'),
      where('updatedAt', '<', new Date(Date.now() - 15 * 60000)), limit(100)));
    await Promise.all(expired.docs.map(d => deleteDoc(d.ref)));
  }
}
export const recordVisit = (day, key) => setDoc(doc(db, VISITS_PATH, day), { last: key, [key]: increment(1) }, { merge: true });
/** Daily visit documents between two YYYY-MM-DD days, both included. */
export async function visits(from, to) {
  const snapshot = await getDocs(query(collection(db, VISITS_PATH), where(documentId(), '>=', from), where(documentId(), '<=', to)));
  return snapshot.docs.map((d) => ({ id: d.id, data: d.data() }));
}

export function explain(error) {
  const messages = {
    'auth/popup-closed-by-user': 'Has cerrado la ventana de Google. Puedes volver a entrar.',
    'auth/popup-blocked': 'Permite las ventanas emergentes para acceder con Google.',
    'auth/unauthorized-domain': 'Este dominio todavía no está autorizado para acceder con Google.',
    'auth/invalid-email': 'Ese correo no es válido.',
    'auth/invalid-credential': 'El correo o la contraseña no son correctos.',
    'auth/wrong-password': 'El correo o la contraseña no son correctos.',
    'auth/user-not-found': 'No hay ninguna cuenta con ese correo.',
    'auth/email-already-in-use': 'Ya hay una cuenta con ese correo. Entra con él o recupera la contraseña.',
    'auth/weak-password': 'La contraseña tiene que tener al menos 6 caracteres.',
    'auth/too-many-requests': 'Demasiados intentos. Espera un momento y vuelve a probar.',
    'auth/operation-not-allowed': 'El acceso con correo y contraseña todavía no está activado en Firebase.',
    'auth/missing-password': 'Escribe la contraseña.',
    'permission-denied': 'Esta cuenta no tiene permiso para administrar los canales.',
    'unavailable': 'No se pudo conectar con el catálogo. Comprueba la conexión y vuelve a intentarlo.',
  };
  return messages[error.code] || error.message || 'No se pudo completar la operación.';
}

// ---- Optional website sign-in and administrator's user directory -------------------------------
const webAccessDoc = doc(db, 'calamarWeb', 'access');
const policy = data => ({ requireLogin: data?.requireLogin !== false });
export async function readWebAccess() {
  const s = await getDocFromServer(webAccessDoc); return policy(s.exists() ? s.data() : null);
}
export const watchWebAccess = (next, failed) => onSnapshot(webAccessDoc, { includeMetadataChanges: true }, s => {
  if (!s.metadata.fromCache && !s.metadata.hasPendingWrites) next(policy(s.exists() ? s.data() : null));
}, failed);
export async function saveWebAccess(value) {
  if (!administrator()) throw Error('Entra con la cuenta de administración.');
  await setDoc(webAccessDoc, { requireLogin: value.requireLogin === true, updatedAt: serverTimestamp() });
}
export const watchUserAccess = (uid, next, failed) => onSnapshot(doc(db, 'calamarUserAccess', uid), { includeMetadataChanges: true }, s => {
  if (!s.metadata.fromCache && !s.metadata.hasPendingWrites) next(s.exists() && s.data().blocked === true);
}, failed);
export async function recordMember() {
  const user = auth.currentUser; if (!user || user.isAnonymous) return;
  const token = await user.getIdTokenResult();
  if (auth.currentUser?.uid !== user.uid) return;
  const claims = token.claims, ref = doc(db, 'calamarMembers', user.uid);
  await runTransaction(db, async tx => {
    const before = await tx.get(ref);
    const data = { name: String(user.displayName || '').slice(0, 80), email: String(claims.email || ''), photo: String(user.photoURL || '').slice(0, 2048),
      verified: claims.email_verified === true, provider: String(claims.firebase?.sign_in_provider || ''), lastSeen: serverTimestamp() };
    const registered = Date.parse(user.metadata?.creationTime || '');
    if (Number.isFinite(registered)) data.registeredAt = new Date(registered);
    if (!before.exists()) data.createdAt = serverTimestamp();
    tx.set(ref, data, { merge: true });
  });
}
export async function readUserDirectory() {
  if (!administrator()) throw Error('Entra con la cuenta de administración.');
  const [members, profiles, access] = await Promise.all(['calamarMembers', USERS_PATH, 'calamarUserAccess'].map(path => getDocs(collection(db, path))));
  return { members: members.docs.map(s => ({ ...s.data(), uid: s.id })), profiles: profiles.docs.map(s => ({ ...s.data(), uid: s.id })), access: access.docs.map(s => ({ ...s.data(), uid: s.id })) };
}
export async function setUserBlocked(uid, blocked) {
  if (!administrator() || uid === auth.currentUser.uid) throw Error('No puedes bloquear tu propia cuenta de administración.');
  await setDoc(doc(db, 'calamarUserAccess', uid), { blocked: blocked === true, updatedAt: serverTimestamp() });
}

async function adminIdentityToken(admin) {
  // Google checks IAM on the project. Its OAuth token is sent only to Google.
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/identitytoolkit');
  provider.setCustomParameters({ login_hint: ADMIN_EMAIL });
  const result = await reauthenticateWithPopup(admin, provider);
  return GoogleAuthProvider.credentialFromResult(result)?.accessToken;
}

export async function deleteUserAccount(uid) {
  requireAdministrator();
  const admin = currentUser();
  if (!uid || uid === admin.uid) throw Error('No puedes eliminar tu propia cuenta de administración.');
  const token = await adminIdentityToken(admin);
  if (!token) throw Error('Google no ha autorizado la eliminación. Vuelve a intentarlo.');
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${firebaseConfig.projectId}/accounts:delete`;
  const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ localId: uid }) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) throw Error('Tu cuenta de Google necesita permiso para eliminar usuarios en el proyecto de Firebase.');
    if (body?.error?.message !== 'USER_NOT_FOUND') throw Error('Firebase no pudo eliminar la cuenta. Vuelve a intentarlo.');
  }
  try {
    await setDoc(doc(db, 'calamarUserAccess', uid), { blocked: true, deleted: true, updatedAt: serverTimestamp() });
  } catch {
    await setUserBlocked(uid, true).catch(() => {});
    throw Error('Firebase eliminó la cuenta, pero el directorio no se actualizó. Publica las reglas de Firestore y vuelve a pulsar «Eliminar cuenta».');
  }
}

export async function resendVerificationReminder(uid) {
  requireAdministrator();
  const admin = currentUser();
  const access = await adminIdentityToken(admin);
  if (!access) throw Error('Google no ha autorizado el recordatorio.');
  const base = `https://identitytoolkit.googleapis.com/v1/projects/${firebaseConfig.projectId}/accounts:`;
  const authRequest = async (method, payload) => {
    const response = await fetch(base + method, {
      method: 'POST', headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.status === 401 || response.status === 403) throw Error('La cuenta de Google necesita permiso para gestionar usuarios y generar enlaces de verificación en Firebase.');
    if (!response.ok) throw Error('Firebase no pudo preparar el recordatorio. Vuelve a intentarlo.');
    return response.json();
  };
  const { users } = await authRequest('lookup', { localId: [uid] });
  const account = users?.find(user => user.localId === uid);
  if (!account?.email || !account.providerUserInfo?.some(provider => provider.providerId === 'password'))
    throw Error('Esta cuenta no tiene un registro por correo y contraseña.');
  if (account.emailVerified) return { verified: true };
  const { oobLink } = await authRequest('sendOobCode', { requestType: 'VERIFY_EMAIL', email: account.email, returnOobLink: true });
  const code = verificationCode(oobLink, firebaseConfig);
  requireAdministrator();
  if (currentUser()?.uid !== admin.uid) throw Error('La sesión de administración ha cambiado.');
  const available = await fetch(REMINDER_ENDPOINT, { cache: 'no-store', signal: AbortSignal.timeout(7000) })
    .then(response => response.ok ? response.json() : null).catch(() => null);
  if (available?.ready !== true) return { draft: verificationDraft(account.email, oobLink) };
  const response = await fetch(REMINDER_ENDPOINT, {
    method: 'POST', headers: { Authorization: `Bearer ${await admin.getIdToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, email: account.email }), signal: AbortSignal.timeout(25000),
  }).catch(() => { throw Error('No se pudo confirmar el envío. Comprueba si llegó antes de repetirlo.'); });
  const status = await response.json().catch(() => null);
  if (!response.ok || !status?.sent) throw Error(status?.error || 'No se pudo enviar el recordatorio.');
  return { sent: true };
}

// ---- Private viewing history and administrator live viewers -----------------------------------
const viewingDoc = (uid, id) => doc(db, 'calamarViewing', uid, 'sessions', id);
const liveViewerDoc = id => doc(db, 'calamarLiveViewers', id);
const ownsViewing = uid => currentUser()?.uid === uid;

export async function showViewing({ uid, id, ...details }, first) {
  if (!ownsViewing(uid)) return false;
  const live = { ...details, uid, updatedAt: serverTimestamp() };
  if (first) {
    const batch = writeBatch(db);
    batch.set(viewingDoc(uid, id), { ...details, startedAt: serverTimestamp() });
    batch.set(liveViewerDoc(id), live);
    await batch.commit();
  } else await setDoc(liveViewerDoc(id), live);
  return true;
}

export async function hideViewing({ uid, id }, finished) {
  if (!ownsViewing(uid)) return;
  await Promise.all([deleteDoc(liveViewerDoc(id)), ...(finished ? [
    setDoc(viewingDoc(uid, id), { endedAt: serverTimestamp() }, { merge: true }),
  ] : [])]);
}

// ---- Private IPTV list of each account (web/iptv-lists.js) ------------------------------------
const iptvLists = () => collection(db, 'calamarIptvLists');
const iptvList = s => ({ token: s.id, uid: s.data().uid, expires: s.data().expires?.toDate?.() || null });
export async function readIptvList(uid) {
  requireAdministrator();
  const found = await getDocs(query(iptvLists(), where('uid', '==', uid)));
  return found.empty ? null : iptvList(found.docs[0]);
}
/** A new password: the account's earlier list stops working at once. */
export async function createIptvList(uid, token, expires) {
  requireAdministrator();
  const before = await getDocs(query(iptvLists(), where('uid', '==', uid)));
  const batch = writeBatch(db);
  for (const old of before.docs) batch.delete(old.ref);
  batch.set(doc(iptvLists(), token), { uid, expires: expires || null, updatedAt: serverTimestamp() });
  await batch.commit();
  return { token, uid, expires: expires || null };
}
export async function saveIptvExpiry(token, uid, expires) {
  requireAdministrator();
  await setDoc(doc(iptvLists(), token), { uid, expires: expires || null, updatedAt: serverTimestamp() });
  return { token, uid, expires: expires || null };
}
export async function deleteIptvList(uid) {
  requireAdministrator();
  const found = await getDocs(query(iptvLists(), where('uid', '==', uid)));
  await Promise.all(found.docs.map(d => deleteDoc(d.ref)));
}

const iptvSettingsDoc = () => doc(db, 'calamarIptv', 'settings');
/** Icons of the IPTV list's folders: { icons: { «Deportes»: url, «Series»: url… } }. */
export async function readIptvSettings() {
  requireAdministrator();
  const s = await getDocFromServer(iptvSettingsDoc());
  try { return s.exists() ? JSON.parse(s.data().json) : { icons: {} }; } catch { return { icons: {} }; }
}
export async function saveIptvSettings(settings) {
  requireAdministrator();
  await setDoc(iptvSettingsDoc(), { json: JSON.stringify(settings), updatedAt: serverTimestamp() });
}
/** An icon chosen from a file goes to GitHub like the catalog's images; its address is kept. */
export async function uploadIptvIcon(image) {
  requireAdministrator();
  return (await imageRequest({ action: 'upload', image }, await auth.currentUser.getIdToken())).url;
}

function requireAdministrator() {
  if (!administrator()) throw Error('Entra con la cuenta de administración.');
}

export async function readUserDetails(uid) {
  requireAdministrator();
  const [member, account, access] = await Promise.all([
    getDocFromServer(doc(db, 'calamarMembers', uid)),
    readJson(doc(db, USERS_PATH, uid), null),
    getDocFromServer(doc(db, 'calamarUserAccess', uid)),
  ]);
  const profiles = (Array.isArray(account?.profiles) ? account.profiles : [])
    .filter(p => /^[a-z0-9]{1,20}$/.test(p?.id)).slice(0, 5);
  if (access.data()?.deleted === true || (!member.exists() && !account && !access.exists())) return null;
  const favorites = await Promise.all(profiles.map(async profile => ({
    ...profile,
    data: await readJson(doc(db, USERS_PATH, uid, 'profiles', profile.id), null),
  })));
  return { ...member.data(), uid, blocked: access.data()?.blocked === true, profiles: favorites };
}

export async function readViewingHistory(uid, cursor) {
  requireAdministrator();
  const items = collection(db, 'calamarViewing', uid, 'sessions');
  const [snapshot, iptv] = await Promise.all([
    cursor?.firebase === null ? null
      : getDocs(query(items, orderBy('startedAt', 'desc'), ...(cursor?.firebase ? [startAfter(cursor.firebase)] : []), limit(31))),
    cursor?.iptv === null ? null : readIptvActivity('history', { uid, cursor: cursor?.iptv ?? null }),
  ]);
  const page = snapshot?.docs.slice(0, 30) || [];
  const next = { firebase: snapshot?.size > 30 ? page.at(-1) : null, iptv: iptv?.next ?? null };
  return { entries: [...page.map(d => d.data()), ...(iptv?.entries || [])], cursor: next.firebase || next.iptv ? next : null };
}

export async function readIptvActivity(action, params) {
  requireAdministrator();
  try { return await iptvManagement(action, params, await auth.currentUser.getIdToken()); }
  catch { return null; }
}

export async function readContentViewers(users, targets, from, to) {
  requireAdministrator();
  const iptv = readIptvActivity('report', { targets, from, to });
  // Query the existing private subcollections by target, using the single-field index.
  const groups = [];
  for (let i = 0; i < targets.length; i += 30) groups.push(targets.slice(i, i + 30));
  const people = [];
  for (let i = 0; i < users.length; i += 10) {
    const batch = await Promise.all(users.slice(i, i + 10).map(async user => {
      const sessions = collection(db, 'calamarViewing', user.uid, 'sessions');
      const entries = [];
      for (const group of groups) {
        const snapshot = await getDocs(query(sessions, where('target', 'in', group)));
        entries.push(...snapshot.docs.map(doc => doc.data()));
      }
      const summary = viewingSummary(entries, from, to);
      return summary && { uid: user.uid, name: user.name || summary.latest.profile || 'Usuario registrado', ...summary };
    }));
    people.push(...batch.filter(Boolean));
  }
  const byUid = new Map(people.map(person => [person.uid, person]));
  const openings = (await iptv)?.people || {};
  for (const user of users) {
    if (!Object.hasOwn(openings, user.uid)) continue;
    const entry = openings[user.uid];
    const person = byUid.get(user.uid) || { uid: user.uid, name: user.name || 'Usuario registrado', count: 0, at: 0 };
    person.iptvCount = entry.count;
    if (entry.at > person.at) { person.at = entry.at; person.latest = entry.latest; }
    byUid.set(user.uid, person);
  }
  return [...byUid.values()].sort((a, b) => b.at - a.at || a.name.localeCompare(b.name, 'es'));
}

export async function readLiveViewers() {
  requireAdministrator();
  const [live, iptv] = await Promise.all([
    getDocs(query(collection(db, 'calamarLiveViewers'), where('updatedAt', '>=', new Date(Date.now() - 5 * 60000)))),
    auth.currentUser.getIdToken().then(token => activeIptvViewers(token)).catch(() => []),
  ]);
  const entries = [...live.docs.map(d => d.data()), ...iptv];
  const uids = [...new Set(entries.map(entry => entry.uid))];
  const names = new Map(await Promise.all(uids.map(async uid => {
    const member = await getDocFromServer(doc(db, 'calamarMembers', uid)).catch(() => null);
    if (member?.data()?.name) return [uid, member.data().name];
    const account = await readJson(doc(db, USERS_PATH, uid), null).catch(() => null);
    return [uid, account?.profiles?.[0]?.name || ''];
  })));
  return entries.map(entry => ({ ...entry, name: names.get(entry.uid) || entry.profile || 'Usuario registrado' }));
}

const channelReports = collection(db, 'calamarChannelReports');
export async function sendChannelReport(channel) {
  const user = currentUser();
  if (!user || user.isAnonymous) {
    throw Object.assign(Error('Inicia sesión para enviar el aviso.'), { code: 'report-signin' });
  }
  const target = playbackReportTarget(channel);
  if (!target) throw new Error('El contenido no admite avisos de reproducción.');
  await setDoc(doc(channelReports), {
    target,
    reporterUid: user.uid, reporterEmail: user.email,
    title: channel.name.slice(0, 250), device: 'web', createdAt: serverTimestamp(), readAt: null,
  });
}
export const watchUnreadChannelReports = (next, failed) =>
  onSnapshot(query(channelReports, where('readAt', '==', null), limit(1)),
    snapshot => next(!snapshot.empty), failed);
export const watchChannelReports = (size, next, failed) =>
  onSnapshot(query(channelReports, orderBy('createdAt', 'desc'), limit(size)),
    snapshot => next(snapshot.docs.map(item => ({ ...item.data(), id: item.id }))), failed);
export const markChannelReportRead = id =>
  updateDoc(doc(channelReports, id), { readAt: serverTimestamp() });

const channelCorrections = uid => collection(db, USERS_PATH, uid, 'channelCorrections');
export function correctChannelReport(id) {
  requireAdministrator();
  const ref = doc(channelReports, id);
  return runTransaction(db, async transaction => {
    const report = (await transaction.get(ref)).data();
    if (!report || report.correctedAt) return;
    transaction.update(ref, { correctedAt: serverTimestamp(), ...(report.readAt ? {} : { readAt: serverTimestamp() }) });
    if (report.reporterUid) transaction.set(doc(channelCorrections(report.reporterUid), id), {
      title: report.title, correctedAt: serverTimestamp(), readAt: null,
    });
  });
}
export const watchChannelCorrection = (uid, next, failed) =>
  onSnapshot(query(channelCorrections(uid), where('readAt', '==', null), limit(1)), snapshot => {
    const notice = snapshot.docs[0];
    next(notice ? { id: notice.id, title: notice.data().title } : null);
  }, failed);
export const acknowledgeChannelCorrection = (uid, id) =>
  updateDoc(doc(channelCorrections(uid), id), { readAt: serverTimestamp() });
