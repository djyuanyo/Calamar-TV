import { DRIVE_PLAYBACK_ENDPOINT, signedDriveLink } from './catalog.js';

const ownVideo = raw => {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    const signed = signedDriveLink(url);
    return signed && !url.hash && url.searchParams.getAll('id').length === 1 && url.searchParams.getAll('v').length === 1
      && [...url.searchParams.keys()].every(param => ['id', 'v', 'hls'].includes(param))
      && (url.searchParams.getAll('hls').length === 0 || (url.searchParams.getAll('hls').length === 1 && url.searchParams.get('hls') === '1'))
      ? { id: signed.id, hls: url.searchParams.has('hls') } : null;
  } catch { return null; }
};

/** Validate the shape and origin of the privately provided URLs, not their server-side signature. */
export function parseDriveRenewalPlan(plan) {
  if (!plan || plan.version !== 1 || !Array.isArray(plan.replacements) || plan.replacements.length > 20000)
    throw Error('El plan de Drive no tiene el formato esperado (versión 1).');
  const replacements = new Map();
  for (const entry of plan.replacements) {
    const link = ownVideo(entry?.url);
    if (!link || link.id !== entry.id || link.hls || !entry.url.startsWith(DRIVE_PLAYBACK_ENDPOINT + '?')
      || !/^\?((id=[A-Za-z0-9_-]+&v=[A-Za-z0-9_-]+)|(v=[A-Za-z0-9_-]+&id=[A-Za-z0-9_-]+))$/.test(entry.url.slice(DRIVE_PLAYBACK_ENDPOINT.length))
      || replacements.has(link.id)) throw Error('El plan tiene una entrada duplicada o un enlace de Drive no válido.');
    replacements.set(link.id, entry.url);
  }
  return replacements;
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;

export function libraryPartNames(index) {
  if (!object(index) || !object(index.sections) || typeof index.updatedAt !== 'string' || !index.updatedAt)
    throw Error('No se pudo leer la versión del catálogo publicado.');
  const names = [];
  for (const [section, count] of Object.entries(index.sections)) {
    if (!/^[a-z]{3,20}$/.test(section) || !Number.isInteger(count) || count < 0 || count > 499 || names.length + count > 499)
      throw Error('El índice del catálogo no tiene un formato válido.');
    for (let n = 0; n < count; n++) names.push(`${section}-${n}`);
  }
  return names;
}

/** Patch only public playback fields; no rescans, reordering or provider normalization. */
export function previewDriveRenewal(snapshot, replacements) {
  const { index, parts } = snapshot;
  const ids = new Set(), missing = new Set(), changedIds = new Set();
  let total = 0, changed = 0, unsupported = 0;
  const patched = {}, originals = {};
  const renew = value => {
    const link = ownVideo(value);
    if (!link) {
      // Block a full renewal rather than silently skipping a Calamar signed URL with unknown options.
      if (typeof value === 'string') try { if (signedDriveLink(new URL(value))) unsupported++; } catch {}
      return value;
    }
    total++;
    ids.add(link.id);
    if (!replacements.has(link.id)) { missing.add(link.id); return value; }
    const next = replacements.get(link.id) + (link.hls ? '&hls=1' : '');
    if (next !== value) { changed++; changedIds.add(link.id); }
    return next;
  };
  const video = record => {
    if (!object(record)) return record;
    const updated = { ...record };
    if (own(record, 'url')) updated.url = renew(record.url);
    if (Array.isArray(record.mirrors)) updated.mirrors = record.mirrors.map(renew);
    return updated;
  };
  const names = libraryPartNames(index);
  if (!object(parts) || Object.keys(parts).length !== names.length) throw Error('No se descargó el catálogo completo.');
  for (const name of names) {
    const part = parts[name];
    if (!Array.isArray(part?.items)) throw Error('No se descargó el catálogo completo.');
    const before = changed;
    const items = part.items.map(item => {
      const next = video(item);
      if (Array.isArray(item?.episodes)) next.episodes = item.episodes.map(video);
      return next;
    });
    if (changed !== before) {
      const nextPart = { ...part, items };
      if (bytes(nextPart) > 875000) throw Error('Una parte supera el tamaño seguro. No se puede publicar este plan sin preparar una migración por lotes.');
      patched[name] = nextPart;
      originals[name] = part;
    }
  }
  if (bytes({ index, patched }) > 8000000) throw Error('El plan supera el tamaño seguro de una publicación. No se han cambiado enlaces.');
  const unused = [...replacements.keys()].filter(id => !ids.has(id)).length;
  return { ids: [...ids].sort(), total, changed, missing: missing.size, matched: replacements.size - unused, changedIds: changedIds.size, unsupported, unused, patched, originals };
}

export function driveRenewalPublication(snapshot, preview, now = Date.now(), expectedPartial = null) {
  const validPartial = expectedPartial !== null && Number.isSafeInteger(expectedPartial)
    && expectedPartial > 0 && preview.missing > 0 && expectedPartial === preview.matched
    && preview.changedIds === expectedPartial;
  if (!preview.changed || preview.unsupported || preview.unused
      || (expectedPartial === null ? preview.missing : !validPartial))
    throw Error('No se puede publicar un plan vacío, incompleto o que no corresponda al catálogo leído.');
  const beforeUpdatedAt = snapshot.index.updatedAt;
  const updatedAt = new Date(Math.max(now, (Date.parse(beforeUpdatedAt) || 0) + 1)).toISOString();
  return { index: { ...snapshot.index, updatedAt }, parts: preview.patched, beforeParts: preview.originals, beforeUpdatedAt, patchOnly: true };
}

export const DRIVE_ADMIN_PLAN_ENDPOINT = 'https://video.calamarmenciano.es/calamar-drive-admin-plan.php';
const MAX_PLAN_BYTES = 20000000;

/** Only contact the configured owned endpoint with a current administrator session. */
export async function fetchDriveRenewalPlan(getToken, request = globalThis.fetch) {
  const token = await getToken();
  if (!token) throw Error('Entra con la cuenta de administrador para solicitar el plan.');
  let response;
  try {
    response = await request(DRIVE_ADMIN_PLAN_ENDPOINT, {
      method: 'GET', headers: { Authorization: `Bearer ${token}` }, mode: 'cors', credentials: 'omit',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000),
    });
  } catch { throw Error('No se pudo conectar con el servidor privado de planes Drive.'); }
  if ([401, 403].includes(response.status)) throw Error('La sesión de administrador no está autorizada para solicitar el plan.');
  if (!response.ok || !response.body?.getReader) throw Error('El servidor no pudo preparar el plan privado de Drive.');
  if (Number(response.headers.get('Content-Length')) > MAX_PLAN_BYTES) throw Error('El plan de Drive supera el tamaño permitido.');
  const reader = response.body.getReader(), chunks = [], decoder = new TextDecoder();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PLAN_BYTES) throw Error('El plan de Drive supera el tamaño permitido.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } finally { await reader.cancel().catch(() => {}); }
  try { return JSON.parse(chunks.join('')); }
  catch { throw Error('El servidor no devolvió un plan JSON válido.'); }
}
