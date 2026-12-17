import {applicationDefault, initializeApp} from 'firebase-admin/app';
import {FieldPath, Timestamp, getFirestore} from 'firebase-admin/firestore';
import {getMessaging} from 'firebase-admin/messaging';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {waitForReport, deliver} from './worker.mjs';
import {rolloutId, fetchLatest, deliverRollout, startupCursor} from './rollout.mjs';

const app = initializeApp({projectId: 'menciamedia', credential: applicationDefault()});
const db = getFirestore(app);
const messaging = getMessaging(app);
const phone = db.doc('calamarPrivate/reportPhone');
const reports = db.collection('calamarChannelReports').orderBy('createdAt').orderBy(FieldPath.documentId());
const file = join(process.env.STATE_DIRECTORY, 'cursor.json');

async function persist(time, id) {
  const value = {seconds: time.seconds, nanos: time.nanoseconds, id};
  await writeFile(file + '.new', JSON.stringify(value), {mode: 0o600});
  await rename(file + '.new', file);
  return value;
}

async function startCursor() {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // Firestore's clock establishes the first installation boundary, including in an empty inbox.
    return persist((await phone.get()).readTime, null);
  }
}

async function run() {
  let cursor = await startCursor();
  console.info('Servicio de avisos conectado a Firestore.');
  while (true) {
    const time = new Timestamp(cursor.seconds, cursor.nanos);
    const next = cursor.id ? reports.startAfter(time, cursor.id) : reports.startAt(time);
    const report = await waitForReport(next);
    await deliver(report, (await phone.get()).data(), messaging);
    cursor = await persist(report.get('createdAt'), report.id);
  }
}

// Separate from the reception of private playback reports. Installation alone cannot broadcast.
const activation = process.env.APK_ROLLOUT_ACTIVATION;
if (process.env.ENABLE_APK_ROLLOUT_PUSH === '1' && activation) {
  const catalog = db.doc('calamarCatalog/custom');
  const versionFile = join(process.env.STATE_DIRECTORY, 'apk-rollout.json');
  let announced, busy = false, queued = false, retry;
  async function persistRollout(cursor) {
    await writeFile(versionFile + '.new', JSON.stringify(cursor), {mode: 0o600});
    await rename(versionFile + '.new', versionFile);
  }
  async function checkRollout() {
    if (busy) { queued = true; return; }
    busy = true;
    try {
      const id = rolloutId((await catalog.get()).get('json'));
      if (announced === undefined) {
        let saved;
        try { saved = JSON.parse(await readFile(versionFile, 'utf8')); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        const baseline = startupCursor(saved, activation, id);
        if (saved !== baseline) await persistRollout(baseline);
        announced = baseline.id;
      }
      if (!id || id === announced) return;
      if (!await deliverRollout(db, catalog, messaging, id, await fetchLatest())) return;
      await persistRollout({activation, id});
      announced = id;
    } catch (error) {
      console.warn('Aviso de APK pendiente:', error.code ?? error.name);
      clearTimeout(retry);
      retry = setTimeout(checkRollout, 60000);
      return;
    } finally {
      busy = false;
      if (queued) { queued = false; queueMicrotask(checkRollout); }
    }
  }
  function watchRollout() {
    catalog.onSnapshot(() => { void checkRollout(); }, error => {
      // Registration/delivery service problems must not interrupt private playback reports.
      console.warn('Se volverá a seguir la publicación de APK:', error.code ?? error.name);
      setTimeout(watchRollout, 60000);
    });
  }
  watchRollout();
}
run().catch(error => {
  // Avoid logging FCM registration tokens, report text or credentials.
  console.error('Error del servicio de avisos:', error.code ?? error.name);
  process.exit(1); // systemd retries from the last successful delivery.
});
