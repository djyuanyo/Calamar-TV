import { madridInstant, localDateTime } from './sports.js';
export const TDT_EPG = 'https://www.tdtchannels.com/epg/TV.xml.gz';
const LIMIT_IN = 8 * 1024 * 1024;
const LIMIT_OUT = 48 * 1024 * 1024;
const GUIDE_TTL = 5 * 60 * 1000;
const ERROR_TTL = 2 * 60 * 1000;

export function epgSource(value) {
  if (typeof value !== 'string' || value.length > 700) return '';
  try {
    const url = new URL(value.trim());
    // Saved in the shared catalog: public URLs only, never provider passwords or tokens.
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port
      || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(url.hostname)
      || /\.(?:local|localhost|test|internal|onion|example|invalid)$/i.test(url.hostname)) return '';
    return url.href;
  } catch { return ''; }
}
export const epgId = value => typeof value === 'string' && /^[^<>&"'\u0000-\u001f\u007f]{1,120}$/u.test(value.trim()) ? value.trim() : '';

export function xmltvTime(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\s*([+-])(\d{2})(\d{2})|\s*Z)?$/.exec(value?.trim() || '');
  if (!match) return NaN;
  const [, yr, mo, dy, hh, mm, ss = '0', sign, oh = '0', om = '0'] = match;
  const date = new Date(Date.UTC(+yr, +mo - 1, +dy, +hh, +mm, +ss));
  if (date.getUTCFullYear() !== +yr || date.getUTCMonth() !== +mo - 1 || date.getUTCDate() !== +dy
    || +hh > 23 || +mm > 59 || +ss > 59 || +oh > 23 || +om > 59) return NaN;
  return +date - (sign === '-' ? -1 : 1) * (+oh * 60 + +om) * 60000;
}

/** Calendar days in Madrid (23/25-hour DST days are represented accurately). */
export function dayWindow(now = Date.now(), offset = 0) {
  const date = localDateTime(new Date(now).toISOString()).slice(0, 10);
  const midnight = delta => {
    const day = new Date(Date.parse(date + 'T00:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
    return Date.parse(madridInstant(day + 'T00:00'));
  };
  return [midnight(offset), midnight(offset + 1)];
}

export function parseProgrammes(text, now = Date.now(), Parser = globalThis.DOMParser) {
  if (!Parser || /<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(text)) throw new Error('Guía XMLTV no válida');
  const xml = new Parser().parseFromString(text, 'application/xml');
  if (xml.documentElement?.localName !== 'tv') throw new Error('Guía XMLTV no válida');
  const programmes = new Map(), [begin] = dayWindow(now), [, horizon] = dayWindow(now, 1);
  for (const p of xml.getElementsByTagName('programme')) {
    const id = epgId(p.getAttribute('channel'));
    const start = xmltvTime(p.getAttribute('start')), stop = xmltvTime(p.getAttribute('stop'));
    if (!id || !Number.isFinite(start) || !Number.isFinite(stop) || stop <= start || stop <= begin || start >= horizon) continue;
    const title = p.getElementsByTagName('title')[0]?.textContent?.trim().slice(0, 180);
    if (!title) continue;
    const subtitle = p.getElementsByTagName('sub-title')[0]?.textContent?.trim().slice(0, 150) || '';
    if (!programmes.has(id)) programmes.set(id, []);
    programmes.get(id).push({ start, stop, title, subtitle });
  }
  for (const list of programmes.values()) list.sort((a, b) => b.start - a.start);
  return programmes;
}

/** Real programme overlapping the chosen day, including broadcasts spanning midnight. */
export function programmeOverlaps(programme, start, end) {
  return programme.stop > programme.start && programme.start < end && programme.stop > start;
}

export function onAir(programmes, id, now = Date.now()) {
  const item = programmes?.get(id)?.find(p => p.start <= now && p.stop > now);
  if (!item) return null;
  return { ...item, percent: Math.min(100, Math.max(0, Math.floor(100 * (now - item.start) / (item.stop - item.start)))) };
}

async function bytes(stream, max, compressedMax = max) {
  if (!stream) throw new Error('Flujo EPG no disponible');
  const reader = stream.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
      if (size === 0 && value[0] === 31 && value[1] === 139) max = compressedMax;
      size += value.byteLength;
      if (size > max) throw new Error('La guía EPG supera el tamaño admitido');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
}

const cache = new Map(), queue = [];
let downloading = 0;
function queued(work) {
  return new Promise((resolve, reject) => {
    const run = () => {
      downloading++;
      work().then(resolve, reject).finally(() => { downloading--; queue.shift()?.(); });
    };
    if (downloading < 3) run(); else queue.push(run);
  });
}
async function download(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-cache' });
    if (!response.ok) throw new Error('No se pudo leer la guía EPG');
    let body = await bytes(response.body, LIMIT_OUT, LIMIT_IN);
    if (body[0] === 31 && body[1] === 139) {
      if (!globalThis.DecompressionStream) throw new Error('Este navegador no admite guías comprimidas');
      body = await bytes(new Blob([body]).stream().pipeThrough(new DecompressionStream('gzip')), LIMIT_OUT);
    }
    return parseProgrammes(new TextDecoder().decode(body));
  } finally { clearTimeout(timer); }
}
export function loadGuide(value) {
  const url = epgSource(value);
  if (!url) return Promise.reject(new Error('Guía EPG no válida'));
  const current = cache.get(url);
  if (current && current.expires > Date.now()) return current.promise;
  if (cache.size >= 24) {
    for (const [key, entry] of cache) if (entry.expires <= Date.now()) cache.delete(key);
    if (cache.size >= 24 && !cache.has(url)) return Promise.reject(new Error('Demasiadas guías EPG'));
  }
  const state = { expires: Infinity, promise: null };
  state.promise = queued(() => download(url)).then(
    data => { state.expires = Date.now() + GUIDE_TTL; return data; },
    error => { state.expires = Date.now() + ERROR_TTL; throw error; },
  );
  cache.set(url, state);
  return state.promise;
}
