const root = 'https://github.com/djyuanyo/Calamar-TV/releases/';
const idPattern = /^[a-f0-9-]{36}$/;

export function rolloutId(raw) {
  try {
    const data = JSON.parse(raw);
    return data.appUpdates === 'all' && idPattern.test(data.appUpdateRollout ?? '') ? data.appUpdateRollout : null;
  } catch { return null; }
}

// A fresh activation deliberately skips an already-existing public marker.
export function startupCursor(saved, activation, current) {
  return saved?.activation === activation ? saved : {activation, id: current};
}

// Upgrade the older marker-only cursor without re-announcing an already published APK.
export function releaseCursor(saved, activation, id, code) {
  if (saved?.activation !== activation) return {activation, id, code};
  if (Number.isInteger(saved.code)) return saved;
  return {...saved, code};
}
export function isNewRelease(cursor, id, code) {
  return !!id && (cursor.id !== id || code > cursor.code);
}

export function eligiblePhone(phone, versionCode) {
  return typeof phone.uid === 'string' && phone.uid.length > 0 && !phone.uid.includes('/')
    && idPattern.test(phone.installation ?? '') && typeof phone.token === 'string' && phone.token.length > 0
    && Number.isInteger(phone.versionCode) && phone.versionCode > 0 && phone.versionCode < versionCode;
}

export function latestRelease(manifest) {
  const {applicationId, versionName, versionCode, apkUrl, bytes, sha256} = manifest;
  if (applicationId !== 'es.yuanyo.calamartv' || !/^\d+\.\d+\.\d+$/.test(versionName ?? '')
      || !Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2147483647
      || !Number.isSafeInteger(bytes) || bytes < 1000000 || bytes > 200 * 1024 * 1024
      || !/^[a-f0-9]{64}$/i.test(sha256 ?? '')
      || apkUrl !== root + 'download/v' + versionName + '/Calamar-TV-' + versionName + '.apk')
    throw new Error('Manifiesto de la APK no válido');
  return {versionName, versionCode};
}

export async function fetchLatest(fetchManifest = fetch) {
  const response = await fetchManifest(root + 'latest/download/Calamar-TV-update.json', {
    cache: 'no-store', signal: AbortSignal.timeout(10000), headers: {'cache-control': 'no-cache'},
  });
  if (!response.ok) throw new Error('Manifiesto no disponible');
  return latestRelease(await response.json());
}

export function message(phone, rollout, release) {
  return {
    token: phone.token,
    data: {type: 'apk-release', rollout, uid: phone.uid, installation: phone.installation,
      code: String(release.versionCode), version: release.versionName},
    android: {priority: 'high', ttl: 60 * 60 * 1000, collapseKey: 'calamar-apk-release'},
  };
}

export async function deliverRollout(db, catalog, messaging, id, release) {
  const queue = db.collection('calamarUpdatePhones').where('versionCode', '<', release.versionCode)
    .orderBy('versionCode').limit(200);
  let previous;
  for (;;) {
    if (rolloutId((await catalog.get()).get('json')) !== id) return false;
    const entries = (await (previous ? queue.startAfter(previous) : queue).get()).docs;
    if (!entries.length) return true;
    const targets = entries.map(doc => doc.data()).filter(phone => eligiblePhone(phone, release.versionCode));
    if (targets.length) {
      const byUid = new Map(Array.from(new Set(targets.map(phone => phone.uid)), uid =>
        [uid, db.doc('calamarUserAccess/' + uid)]));
      const access = await db.getAll(...byUid.values());
      const blocked = new Set(access.filter(doc => doc.get('blocked') === true || doc.get('deleted') === true).map(doc => doc.id));
      const messages = targets.filter(phone => !blocked.has(phone.uid)).map(phone => message(phone, id, release));
      if (messages.length) {
        const batch = await messaging.sendEach(messages);
        if (batch.responses.some(result => !result.success && ![
          'messaging/invalid-registration-token', 'messaging/registration-token-not-registered',
        ].includes(result.error?.code))) throw new Error('No se pudo completar el envío');
      }
    }
    previous = entries.at(-1);
  }
}
