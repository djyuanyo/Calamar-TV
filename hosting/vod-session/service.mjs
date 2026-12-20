import { createServer } from 'node:http';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createVodGate } from './gate.mjs';
import { privateDriveRelay } from './drive-relay.mjs';
import { vodFirebaseMember } from './firebase-member.mjs';
import { vodFirebaseMemberRest } from './firebase-member-rest.mjs';
import { privateRegistry } from './registry.mjs';
import { driveFixture } from './drive-fixture.mjs';

if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST)
  throw Error('A deployed VOD service must not use Firebase emulators.');
const projectId = process.env.CALAMAR_FIREBASE_PROJECT;
const port = Number(process.env.CALAMAR_VOD_PORT ?? '9108');
if (!projectId || !/^[a-z][a-z0-9-]{4,29}$/.test(projectId)
  || !Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error('Invalid Calamar private VOD configuration');
function authorizer() {
  const apiKey = process.env.CALAMAR_FIREBASE_WEB_API_KEY;
  if (apiKey) return vodFirebaseMemberRest({ projectId, apiKey });
  const app = initializeApp({ projectId, credential: applicationDefault() });
  return vodFirebaseMember({ auth: getAuth(app), db: getFirestore(app), projectId });
}
const authorize = authorizer();
function mediaProvider() {
  const file = process.env.CALAMAR_DRIVE_FIXTURE_FILE;
  const folder = process.env.CALAMAR_DRIVE_FIXTURE_FOLDER;
  const mediaId = process.env.CALAMAR_DRIVE_FIXTURE_MEDIA_ID;
  if (file || folder || mediaId) {
    if (process.env.CALAMAR_PRIVATE_VOD_REGISTRY || process.env.CALAMAR_INTERNAL_DRIVE_SOCKET)
      throw Error('Do not mix the isolated Drive test and the private catalogue');
    return driveFixture({ file, folder, mediaId });
  }
  const lookup = privateRegistry(process.env.CALAMAR_PRIVATE_VOD_REGISTRY);
  return privateDriveRelay({ socketPath: process.env.CALAMAR_INTERNAL_DRIVE_SOCKET, lookup });
}
const serve = mediaProvider();
const server = createServer({ headersTimeout: 8000, requestTimeout: 10000, maxHeaderSize: 16384 }, createVodGate({ authorize, serve }));
// Direct access remains loopback-only; a separate Nginx route supplies TLS.
server.listen(port, '127.0.0.1');
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => server.close());
