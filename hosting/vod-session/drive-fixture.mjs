import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { privateDriveDirect } from './drive-direct.mjs';
import { makeBrowserPreview } from './preview-transcode.mjs';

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
  const direct = privateDriveDirect({
    lookup: async ({id}) => id === mediaId ? {file,mime:'application/octet-stream'} : null,
    getDriveToken, request,
  });
  const fetchDrive = request || globalThis.fetch;
  let rendering = false;
  return async (query,res) => {
    if (query.resource !== 'preview.mp4') return direct(query,res);
    if (query.id !== mediaId || query.range || query.head || rendering) return false;
    rendering = true;
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once('close', close);
    try {
      const credential = await getDriveToken();
      if (typeof credential !== 'string' || !/^[A-Za-z0-9._~+\/-]{20,8192}$/.test(credential))
        throw Error('Private Drive authorization unavailable');
      const source = await fetchDrive(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file)}?alt=media&supportsAllDrives=true`,{
        headers:{Authorization:'Bearer '+credential,Range:'bytes=0-33554431'}, redirect:'error',
        cache:'no-store', credentials:'omit', signal:AbortSignal.any([controller.signal,AbortSignal.timeout(24000)]),
      });
      const range = /^bytes 0-(\d{1,8})\/\d{1,16}$/.exec(source.headers.get('content-range') || '');
      if (source.status !== 206 || !range || Number(range[1]) > 33554431) {
        await source.body?.cancel(); throw Error('Drive refused the bounded preview range');
      }
      const preview = await makeBrowserPreview(source.body,{signal:controller.signal});
      res.statusCode = 200;
      res.setHeader('content-type','video/mp4');
      res.setHeader('content-length',preview.length);
      res.end(preview);
      return true;
    } finally { rendering=false; res.off('close',close); }
  };
}
