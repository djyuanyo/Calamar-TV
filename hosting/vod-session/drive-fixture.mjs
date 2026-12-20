import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { privateDriveDirect } from './drive-direct.mjs';

const exec = promisify(execFile);
const DRIVE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const OPAQUE = /^[A-Za-z0-9_-]{20,80}$/;
const helper = fileURLToPath(new URL('./drive-fixture-token.php', import.meta.url));

/** Loopback canary for one operator-approved video in a restricted Drive folder.
 * This is not a catalogue import mode. Run under the existing Drive service user.
 */
export function driveFixture({ file, folder, mediaId, run = exec, request }) {
  if (!DRIVE_ID.test(file || '') || !DRIVE_ID.test(folder || '') || !OPAQUE.test(mediaId || '') || file === folder)
    throw Error('Invalid isolated Drive test configuration');
  let pending;
  async function getDriveToken() {
    // At most one metadata/authorization check in flight. Do not retain tokens between media requests.
    if (!pending) pending = (async () => {
      try {
        const { stdout } = await run('/usr/bin/php', [helper, folder, file], {
          timeout: 15000, maxBuffer: 32768, encoding: 'utf8',
          env: { PATH:'/usr/bin:/bin', CALAMAR_DRIVE_VPS:'1' },
        });
        return JSON.parse(stdout).token;
      } catch {
        // Child-process errors can include credentials in stdout. Never surface them.
        throw Error('Could not authorize the isolated Drive test clip');
      }
    })().finally(() => { pending = null; });
    return pending;
  }
  return privateDriveDirect({
    lookup: async ({id}) => id === mediaId ? {file,mime:'application/octet-stream'} : null,
    getDriveToken, request,
  });
}
