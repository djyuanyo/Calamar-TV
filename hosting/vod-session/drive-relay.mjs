import { request } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { rewriteDriveManifest } from './drive-manifest.mjs';

const BRIDGE = 'https://video.calamarmenciano.es/calamar-drive.php';
const isId = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(x);
const isCapability = x => typeof x === 'string' && /^[A-Za-z0-9_-]{10,4096}$/.test(x);

function driveReference(value) {
  let link;
  try { link = new URL(value); } catch { return null; }
  const id = link.searchParams.get('id'), signed = link.searchParams.get('v');
  if (link.origin + link.pathname !== BRIDGE || link.username || link.password || link.hash
    || [...link.searchParams.keys()].length !== 2 || !isId(id) || !isCapability(signed)) return null;
  return { link, id, signed };
}
function callBridge(socketPath, path, head, range, downstream) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: head ? 'HEAD' : 'GET',
      headers: range ? { Range: range } : {} }, resolve);
    req.once('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Internal Drive bridge timeout')));
    downstream.once('close', () => req.destroy());
    req.end();
  });
}

async function bodyUtf8(stream) {
  const buffers = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Error('Internal manifest exceeded limit');
    buffers.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(buffers));
}

/** The server-specific registry resolves only authorized catalogue IDs. Its signed
 * Drive links must stay server-side; the bridge listens on a local Unix socket.
 */
export function privateDriveRelay({ socketPath, lookup, connect = callBridge }) {
  if (typeof lookup !== 'function' || typeof connect !== 'function' || typeof socketPath !== 'string'
      || !/^\/[A-Za-z0-9._/-]+\.sock$/.test(socketPath)) throw TypeError('Missing private Drive bridge');
  return async function serve({ id, resource, head, range, uid }, res) {
    const registered = driveReference(await lookup({ id, uid }));
    if (!registered) return false;
    const manifest = resource === 'manifest.m3u8';
    const segment = /^segment\/(0|[1-9]\d{0,4})\.ts$/.exec(resource)?.[1];
    if (!manifest && segment == null && resource !== 'media') return false;
    if (manifest && range) return false;
    const params = new URLSearchParams({ id: registered.id, v: registered.signed });
    if (manifest || segment != null) params.set('hls', '1');
    if (segment != null) params.set('seg', segment);
    const upstream = await connect(socketPath, '/calamar-drive.php?' + params, head, range, res);
    if (upstream.statusCode !== 200 && !(upstream.statusCode === 206 && !manifest && range)) {
      upstream.destroy();
      throw Error('Internal Drive bridge rejected media');
    }
    const type = String(upstream.headers['content-type'] || '').split(';', 1)[0].toLowerCase();
    if (manifest) {
      if (!['application/vnd.apple.mpegurl','application/x-mpegurl'].includes(type)) {
        upstream.destroy(); throw Error('Unexpected manifest response');
      }
      const rewritten = head ? '' : rewriteDriveManifest(await bodyUtf8(upstream),
        { id, bridgeEndpoint: BRIDGE, registryLink: registered.link });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      if (head) upstream.resume();
      res.end(rewritten);
      return true;
    }
    if (!/^video\/[a-z\d.+-]+$|^application\/octet-stream$/.test(type)) {
      upstream.destroy(); throw Error('Unexpected media response');
    }
    const contentRange = upstream.headers['content-range'];
    if (upstream.statusCode === 206 && (typeof contentRange !== 'string'
        || !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(contentRange))) {
      upstream.destroy(); throw Error('Invalid internal Content-Range');
    }
    res.statusCode = upstream.statusCode;
    res.setHeader('Content-Type', type);
    if (upstream.statusCode === 206) res.setHeader('Content-Range', contentRange);
    const length = upstream.headers['content-length'];
    if (typeof length === 'string' && /^\d+$/.test(length)) res.setHeader('Content-Length', length);
    if (upstream.headers['accept-ranges'] === 'bytes') res.setHeader('Accept-Ranges', 'bytes');
    if (head) { upstream.resume(); res.end(); }
    else await pipeline(upstream, res);
    return true;
  };
}
