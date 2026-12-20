/** Internal protected media route. This module is not a public stream proxy.
 * authorize(token) returns a verified account or null, never decoded-only claims.
 * serve(ref) resolves only from a server-owned registry and must NOT redirect or
 * emit upstream URLs. Each manifest child and byte range enters this same gate.
 */
const ORIGINS = new Set([
  'https://djyuanyo.github.io', 'https://calamarmenciano.es', 'https://www.calamarmenciano.es',
]);
const MEDIA = /^\/vod-media\/([A-Za-z0-9_-]{20,80})\/(manifest\.m3u8|media|segment\/(?:\d{1,5}\.ts|(?:init|\d{1,9})\.m4s))$/;
const PREVIEW = /^\/vod-media\/([A-Za-z0-9_-]{20,80})\/(preview[.]mp4)$/;
const BEARER = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const BYTE_RANGE = /^bytes=(?:\d{1,16}-\d{0,16}|-\d{1,16})$/;

function json(res, status, error) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify({ error }));
}

export function createVodGate({ authorize, serve, canaryOrigin, adminOnly = false }) {
  if (typeof authorize !== 'function' || typeof serve !== 'function') throw new TypeError('Missing VOD dependencies');
  return async function vodGate(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin, Authorization');
    const origin = req.headers.origin;
    if (origin && !ORIGINS.has(origin) && !(adminOnly && origin === canaryOrigin)) return json(res, 403, 'Origen no permitido.');
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Range');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    }
    const match = MEDIA.exec(req.url || '') || (adminOnly ? PREVIEW.exec(req.url || '') : null);
    // A strict route also rejects URL query tokens and alternate origins.
    if (!match) return json(res, 404, 'Vídeo no disponible.');
    if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, 'Método no permitido.');
    const authorization = req.headers.authorization;
    const token = typeof authorization === 'string' && authorization.length <= 8200
      ? BEARER.exec(authorization)?.[1] : '';
    if (!token) return json(res, 401, 'Inicia sesión en Calamar TV.');
    let member;
    try { member = await authorize(token); }
    catch { return json(res, 503, 'No se pudo comprobar la sesión.'); }
    if (!member) return json(res, 401, 'La sesión ya no es válida.');
    if (typeof member.uid !== 'string' || !member.uid || member.verified !== true
        || member.anonymous !== false || member.blocked !== false || member.deleted !== false || (adminOnly && member.administrator !== true))
      return json(res, 403, 'Tu cuenta no tiene acceso a este vídeo.');
    const range = req.headers.range;
    if (range != null && (typeof range !== 'string' || !BYTE_RANGE.test(range)))
      return json(res, 416, 'Rango de vídeo no válido.');
    // The data callback receives only a validated opaque id and a fixed route variant.
    // It never receives the raw request, authorization headers, or an upstream address.
    try {
      const handled = await serve({ id: match[1], resource: match[2], range, head: req.method === 'HEAD', uid: member.uid }, res);
      if (!handled && !res.headersSent) return json(res, 404, 'Vídeo no disponible.');
    } catch {
      if (res.headersSent) return res.destroy();
      return json(res, 502, 'No se pudo cargar el vídeo.');
    }
  };
}
