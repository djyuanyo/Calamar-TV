import {applicationDefault, initializeApp} from 'firebase-admin/app';
import {FieldPath, Timestamp, getFirestore} from 'firebase-admin/firestore';
import {getMessaging} from 'firebase-admin/messaging';
import {readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {waitForReport, deliver} from './worker.mjs';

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

run().catch(error => {
  // Avoid logging FCM registration tokens, report text or credentials.
  console.error('Error del servicio de avisos:', error.code ?? error.name);
  process.exit(1); // systemd retries from the last successful delivery.
});
