import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const OAUTH = /^[A-Za-z0-9._~+\/-]{20,8192}$/;
const MEDIA_TYPES = new Set(['video/mp4','video/x-matroska','video/matroska','application/x-matroska','application/octet-stream']);
const RANGE = /^bytes (\d{1,16})-(\d{1,16})\/(\d{1,16})$/;

/** Direct private video canary. Only use after the gate has admitted a member.
 * Credentials come from a server-side provider, and only registered opaque media
 * IDs can resolve to an approved Drive file. There is no public token or fallback.
 */
export function privateDriveDirect({ lookup, getDriveToken, request = globalThis.fetch }) {
  if (typeof lookup !== 'function' || typeof getDriveToken !== 'function') throw Error('Missing private Drive setup');
  return async ({ id, resource, head, range, uid }, res) => {
    if (resource !== 'media') return false;
    const item = await lookup({id,uid});
    if (!item || typeof item.file !== 'string' || !ID.test(item.file) || !['video/mp4','application/octet-stream'].includes(item.mime)
      || (item.key && (typeof item.key !== 'string' || !ID.test(item.key)))) return false;
    const token = await getDriveToken();
    if (typeof token !== 'string' || !OAUTH.test(token)) throw Error('Private Drive authorization unavailable');
    const headers = { Authorization:'Bearer '+token, Accept:'video/*, application/octet-stream, application/x-matroska' };
    if (range) headers.Range = range;
    if (item.key) headers['X-Goog-Drive-Resource-Keys'] = item.file+'/'+item.key;
    const abort = new AbortController();
    const closed = () => abort.abort();
    res.once('close', closed);
    const timer = setTimeout(closed, 12000);
    try {
      const upstream = await request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.file)}?alt=media&supportsAllDrives=true`, {
        method:head?'HEAD':'GET', headers, redirect:'error', credentials:'omit', cache:'no-store',
        signal:abort.signal,
      });
      clearTimeout(timer);
      const reject = async reason => {
        await upstream.body?.cancel();
        throw Error(reason);
      };
      if (upstream.status !== (range ? 206 : 200))
        return await reject('Drive rejected the private media request');
      const type = (upstream.headers.get('content-type') || '').toLowerCase().split(';')[0];
      if (!MEDIA_TYPES.has(type) || (item.mime === 'video/mp4' && !['video/mp4','application/octet-stream'].includes(type))) return await reject('Unexpected Drive media type');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength != null && !/^\d{1,16}$/.test(contentLength)) return await reject('Invalid Drive media size');
      if (range) {
        const match = RANGE.exec(upstream.headers.get('content-range') || '');
        if (!match) return await reject('Invalid Drive byte range');
        const [start,end,total] = match.slice(1).map(BigInt);
        const requestRange = /^bytes=(?:(\d{1,16})-(\d{0,16})|-(\d{1,16}))$/.exec(range);
        if (!requestRange || start > end || end >= total || (contentLength != null && BigInt(contentLength) !== end-start+1n))
          return await reject('Inconsistent Drive byte range');
        const wantedStart = requestRange[3] ? (total > BigInt(requestRange[3]) ? total-BigInt(requestRange[3]) : 0n) : BigInt(requestRange[1]);
        const wantedEnd = requestRange[2] && BigInt(requestRange[2]) < total ? BigInt(requestRange[2]) : total-1n;
        if (start !== wantedStart || end !== wantedEnd) return await reject('Drive byte range mismatch');
        res.setHeader('content-range',match[0]);
      }
      if (!head && !upstream.body) throw Error('Missing Drive media body');
      res.statusCode = upstream.status;
      res.setHeader('content-type',item.mime);
      res.setHeader('accept-ranges','bytes');
      if (contentLength != null) res.setHeader('content-length',contentLength);
      if (head) res.end();
      else await pipeline(Readable.fromWeb(upstream.body),res);
      return true;
    } finally { clearTimeout(timer); res.off('close',closed); }
  };
}
