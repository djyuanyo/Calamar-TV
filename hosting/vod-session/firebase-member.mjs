/** Adapter for a Firebase Admin Auth and Firestore bound to the same project.
 * Instantiating either client with server credentials is the deployer's job.
 */
const BAD_CREDENTIAL = new Set([
  'auth/argument-error', 'auth/invalid-id-token', 'auth/id-token-expired',
  'auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found',
]);
const PROVIDERS = new Set(['google.com', 'password']);

export function vodFirebaseMember({ auth, db, projectId }) {
  if (!projectId || !auth?.verifyIdToken || !db?.collection) throw new TypeError('Missing Firebase Admin configuration');
  return async token => {
    let claim;
    try { claim = await auth.verifyIdToken(token, true); }
    catch (error) {
      if (BAD_CREDENTIAL.has(error?.code)) return null;
      throw error; // Missing IAM or transient errors must never grant access.
    }
    const uid = claim?.uid;
    if (typeof uid !== 'string' || !uid || uid.length > 128 || /[/\u0000-\u001f]/u.test(uid)
      || claim.sub !== uid || claim.aud !== projectId || claim.iss !== `https://securetoken.google.com/${projectId}`) return null;
    const provider = claim.firebase?.sign_in_provider;
    const verified = claim.email_verified === true;
    const anonymous = !PROVIDERS.has(provider);
    if (!verified || anonymous) return { uid, verified, anonymous, blocked: true, deleted: false };
    const snap = await db.collection('calamarUserAccess').doc(uid).get();
    const status = snap.exists ? snap.data() : {};
    if (!status || typeof status !== 'object') throw new Error('Invalid Calamar TV access status');
    return { uid, verified, anonymous, blocked: status.blocked === true, deleted: status.deleted === true };
  };
}
