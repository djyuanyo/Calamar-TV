const MEDIA = /^vod-media\/([A-Za-z0-9_-]{20,80})\/(manifest\.m3u8|media|segment\/(?:[0-9]{1,5}\.ts|(?:init|[0-9]{1,9})\.m4s))$/;
const SERVER = 'https://video.calamarmenciano.es/';
const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

export function protectedVodPath(url, scope) {
  const request = new URL(url), root = new URL(scope);
  if (root.protocol !== 'https:' || !root.pathname.endsWith('/') || request.origin !== root.origin
      || request.search || request.hash || request.username || request.password
      || !request.pathname.startsWith(root.pathname)) return '';
  const path = request.pathname.slice(root.pathname.length);
  return MEDIA.test(path) ? path : '';
}
export function protectedVodUrl(id, scope) {
  const url = new URL(`vod-media/${id}/manifest.m3u8`, scope);
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(id) || !protectedVodPath(url.href, scope)) throw Error('Vídeo no válido.');
  return url.href;
}

function denied(status) { return new Response(null, { status, headers: PRIVATE_HEADERS }); }

/** Use only within a controlled Calamar TV origin; it never becomes a general proxy. */
export async function forwardProtectedVod(request, { scope, getToken, fetcher = globalThis.fetch }) {
  const path = protectedVodPath(request.url, scope);
  if (!path) return denied(404);
  if (request.method !== 'GET' && request.method !== 'HEAD') return denied(405);
  let token;
  try { token = await getToken(); } catch { return denied(503); }
  if (typeof token !== 'string' || token.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))
    return denied(401);
  const headers = { Authorization: 'Bearer ' + token };
  const range = request.headers.get('range');
  if (range) headers.Range = range;
  try {
    const result = await fetcher(new URL(path, SERVER).href, {
      method: request.method, headers, cache: 'no-store', credentials: 'omit',
      redirect: 'error', referrerPolicy: 'no-referrer', signal: request.signal,
    });
    if (result.status !== 200 && result.status !== 206) return denied(result.status >= 400 && result.status <= 599 ? result.status : 502);
    const safeHeaders = new Headers(PRIVATE_HEADERS);
    for (const name of ['Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges']) {
      if (result.headers.has(name)) safeHeaders.set(name, result.headers.get(name));
    }
    // A new Response deliberately drops the upstream URL and its response headers.
    return new Response(request.method === 'HEAD' ? null : result.body, { status: result.status, headers: safeHeaders });
  } catch { return denied(502); }
}
