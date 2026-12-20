/** Uses Google's account lookup and the caller's own Firestore read permission.
 * The JWT payload is an identity constraint, not proof: access is granted only
 * after Google accepts the exact bearer and confirms the same verified account.
 */
const JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/;
const UID = /^[A-Za-z0-9_-]{1,128}$/;
const PROVIDERS = new Set(['google.com','password']);
const INVALID = new Set(['INVALID_ID_TOKEN','TOKEN_EXPIRED','USER_DISABLED','USER_NOT_FOUND','INVALID_LOGIN_CREDENTIALS']);
async function googleJson(response) {
  const size = Number(response.headers.get('content-length') || 0);
  if (size > 65536) throw Error('Oversized Firebase response');
  // Do not keep profiles in memory or pass provider response bodies to clients.
  const reader = response.body?.getReader();
  if (!reader) throw Error('Missing Firebase response');
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const row = await reader.read();
      if (row.done) break;
      length += row.value.length;
      if (length > 65536) { await reader.cancel(); throw Error('Oversized Firebase response'); }
      chunks.push(row.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { reader.releaseLock(); }
}
export function vodFirebaseMemberRest({ projectId, apiKey, canaryAdminEmail, request = globalThis.fetch, seconds = () => Math.floor(Date.now()/1000) }) {
  if (!/^[a-z][a-z0-9-]{4,29}$/.test(projectId || '') || !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey || ''))
    throw Error('Invalid Firebase web configuration');
  const identity = 'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+apiKey;
  const members = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/calamarUserAccess/`;
  return async token => {
    if (typeof token !== 'string' || token.length > 8192 || !JWT.test(token)) return null;
    let claim;
    try { claim = JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')); } catch { return null; }
    const now = seconds(), uid = claim?.sub;
    if (!UID.test(uid || '') || claim.aud !== projectId || claim.iss !== `https://securetoken.google.com/${projectId}`
      || !Number.isInteger(claim.exp) || claim.exp <= now
      || !Number.isInteger(claim.auth_time) || claim.auth_time > now + 30
      || !Number.isInteger(claim.iat) || claim.iat > now + 30 || claim.auth_time > claim.iat + 30
      || claim.email_verified !== true || !PROVIDERS.has(claim.firebase?.sign_in_provider)) return null;
    const dest = await request(identity, {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({idToken: token}),
      redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(6000),
    });
    const data = await googleJson(dest);
    if (!dest.ok) {
      if (INVALID.has(String(data?.error?.message || '').split(':')[0])) return null;
      throw Error('Firebase account lookup unavailable');
    }
    const acct = data?.users?.length === 1 ? data.users[0] : null;
    if (!acct || acct.localId !== uid || acct.emailVerified !== true || acct.disabled === true) return null;
    // validSince is Firebase's revocation boundary. Unexpected responses fail closed.
    if (!/^\d{1,12}$/.test(String(acct.validSince ?? ''))) throw Error('Missing Firebase revocation boundary');
    if (claim.auth_time < Number(acct.validSince)) return null;
    const administrator = typeof canaryAdminEmail === 'string' && canaryAdminEmail.length > 3
      && acct.email === canaryAdminEmail && claim.email === canaryAdminEmail
      && claim.firebase.sign_in_provider === 'google.com';
    const read = await request(members+encodeURIComponent(uid)+'?mask.fieldPaths=blocked&mask.fieldPaths=deleted', {
      headers:{ Authorization:'Bearer '+token }, redirect:'error', credentials:'omit', cache:'no-store',
      signal:AbortSignal.timeout(6000),
    });
    if (read.status === 404) {
      const missing = await googleJson(read);
      if (missing?.error?.status !== 'NOT_FOUND') throw Error('Unexpected missing membership response');
      return {uid, verified:true, anonymous:false, blocked:false, deleted:false, administrator};
    }
    if (!read.ok) { await read.body?.cancel(); throw Error('Calamar TV membership lookup unavailable'); }
    const fields = (await googleJson(read))?.fields || {};
    const flag = name => {
      if (!Object.hasOwn(fields,name)) return false;
      if (typeof fields[name]?.booleanValue !== 'boolean') throw Error('Invalid membership status');
      return fields[name].booleanValue;
    };
    return {uid, verified:true, anonymous:false, blocked:flag('blocked'), deleted:flag('deleted'), administrator};
  };
}
