import { epgSource, epgId } from './epg.js';
import { madridDay } from './audience.js';
import { dailymotionEmbed, vidaraPlayback } from './provider-players.js';
import { zicoEventApi } from './event-sources.js';
import { renewablePage, zicoChannelPlayer, zicoHost, zicoPublicIframe, officialAgendaTarget } from './zico-channel.js';
export { renewablePage } from './zico-channel.js';
import { isZicoAgendaEvent, usesZicoAgenda, manualEventStreams } from './zico-agenda.js';
import { matchExpired } from './match-scores.js';
import { eventOrder, eventMeta } from './sports.js';
import { fixtureEvent, weekFixtures, madridWeek, MATCH_SPAN_MS } from './competitions.js';
import { httpTsSource } from './http-stream.js';
import { isIptvOverflow, webIptvLink } from './iptv-vps.js';
import { youtubeVideo } from './trailer.js';
// Containers whose sound (often AC3/DTS) browsers cannot play: only the app plays them.
const VIDEO_FILE = /\.(mkv|avi|mov|wmv|flv|m4v|mpg|mpeg|m2ts|vob)$/i;
// Same rules as app/src/main/java/es/yuanyo/calamartv/Catalog.java so web and app match.
export const OWN_GROUP = 'Calamar TV';
export const GROUP_ORDER = [OWN_GROUP, 'Generalistas', 'Deportes', 'Informativos', 'Infantiles', 'Música', 'Autonómicos'];
const channelNames = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
export const byChannelName = (a, b) => channelNames.compare(a.name, b.name);
/** Card background of each category until the administrator picks another one. */
export const CATEGORY_COLORS = { [OWN_GROUP]: '#5a6b12', Generalistas: '#1f4f8f', Deportes: '#1d7a40', Informativos: '#8f2c2c', Infantiles: '#b35c14', 'Música': '#6a2f8f', 'Autonómicos': '#1c7373' };
const EXTRA_COLORS = ['#7a5418', '#2d5a8a', '#8a2d63', '#4a6b2a', '#5c3d8a', '#8a4a2d', '#2d7a6b', '#6b6b2d'];
export function defaultColor(name) {
  if (CATEGORY_COLORS[name]) return CATEGORY_COLORS[name];
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) % 360;
  return EXTRA_COLORS[h % EXTRA_COLORS.length];
}

/**
 * Categories in the administrator's order: `categories` ([{ id, name, color }]) when saved, otherwise
 * the older `groupOrder` and the defaults. `id` is the category a channel stores; `name` is shown.
 */
export function categoryList(custom) {
  if (Array.isArray(custom?.categories)) return custom.categories.map((c) => ({ id: c.id, name: c.name, color: c.color }));
  const order = Array.isArray(custom?.groupOrder) ? custom.groupOrder : [];
  return [...new Set([...order, ...GROUP_ORDER])].map((g) => ({ id: g, name: g, color: defaultColor(g) }));
}

/** The category of a stored group: by id, else by shown name, else a new one with its default colour. */
export function resolveCategory(group, list) {
  return list.find((c) => c.id === group) || list.find((c) => c.name === group) || { id: group, name: group, color: defaultColor(group) };
}

function validUrl(value) {
  try {
    const url = new URL(String(value).trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? zicoChannelPlayer(url.href) || webIptvLink(url.href) : null;
  } catch {
    return null;
  }
}

const https = (value) => (typeof value === 'string' && value.startsWith('https://') ? value : '');

/**
 * Copies of logos on this web (tools/logo_mirror.py, data/logos.json): some logo sites are blocked by
 * Spanish operators or refuse other webs, so the copy is shown when there is one.
 */
let logoCopies = {};
export function setLogoCopies(map) { logoCopies = map && typeof map === 'object' ? map : {}; }
export const mirrorLogo = (url) => (typeof logoCopies[url] === 'string' && /^logos\/[0-9a-f]{24}\.png$/.test(logoCopies[url]) ? logoCopies[url] : url);

/** Readable, URL-safe form of a name: "Canal Sur Andalucía" -> "canal-sur-andalucia". */
export function slugify(text) {
  return String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'canal';
}

function channel(o, own) {
  const streams = [];
  for (const s of Array.isArray(o.streams) ? o.streams : []) {
    const url = validUrl(s);
    if (url && !streams.includes(url)) streams.push(url);
  }
  const group = String(o.group || '').trim() || (own ? OWN_GROUP : 'Otros');
  return {
    id: String(o.id || ''),
    slug: '',
    name: String(o.name || 'Canal'),
    group,
    region: String(o.region || ''),
    logo: mirrorLogo(https(o.logo)),
    web: https(o.web),
    streams,
    geo: !!o.geo,
    epgId: epgId(o.epgId),
    epgUrl: epgSource(o.epgUrl),
    own,
    get playable() {
      return this.streams.length > 0;
    },
  };
}

export function merge(tdt, custom) {
  const hidden = new Set((custom && custom.hidden) || []);
  const out = [];
  const ids = new Set();
  const tdtIds = new Set(((tdt && tdt.channels) || []).map((o) => o && String(o.id || '')));
  for (const o of (custom && custom.channels) || []) {
    if (!o || o.hidden) continue;
    // A copy of a TDT channel kept for an event (syncTdtCopies): the TDT list, always current, wins.
    if (o.tdt && tdtIds.has(String(o.id || ''))) continue;
    const c = channel(o, !o.tdt);
    if (c.id && c.playable && !ids.has(c.id)) {
      ids.add(c.id);
      out.push(c);
    }
  }
  for (const o of (tdt && tdt.channels) || []) {
    if (!o) continue;
    const c = channel(o, false);
    if (c.epgId && custom?.tdtEpgEnabled === true) c.epgUrl = epgSource(custom.tdtEpgUrl);
    if (!c.id || hidden.has(c.id) || ids.has(c.id)) continue;
    ids.add(c.id);
    if (c.playable || c.web) out.push(c);
  }
  // Shown category name and card colour follow the administrator's categories.
  const categories = categoryList(custom);
  for (const c of out) {
    const category = resolveCategory(c.group, categories);
    c.category = c.group;
    c.group = category.name;
    c.color = category.color;
  }
  // The link of every channel comes from its name; repeated names get -2, -3…
  const used = new Set();
  for (const c of out) {
    const base = slugify(c.name);
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    c.slug = slug;
  }
  return out;
}

/** Finds a channel by the slug of its link; old links that used the internal id still work. */
export function findChannel(channels, key) {
  return channels.find((c) => c.slug === key) || channels.find((c) => c.id === key) || null;
}

export function featured(channels, custom, limit) {
  const out = [];
  for (const id of (custom && custom.featured) || []) {
    if (out.length >= limit) break;
    const c = channels.find((x) => x.id === id && x.playable);
    if (c && !out.includes(c)) out.push(c);
  }
  for (const c of channels) {
    if (out.length >= limit) break;
    if (c.playable && !out.includes(c)) out.push(c);
  }
  return out;
}

/**
 * Categories in display order: the order saved by the administrator (catalog `groupOrder`), then the
 * default categories, then any other category alphabetically.
 */
export function groups(channels, order = []) {
  const map = new Map([...(Array.isArray(order) ? order : []), ...GROUP_ORDER].map((g) => [g, []]));
  const extra = new Map();
  for (const c of channels) (map.get(c.group) || extra.get(c.group) || extra.set(c.group, []).get(c.group)).push(c);
  for (const g of [...extra.keys()].sort()) map.set(g, extra.get(g));
  for (const [g, list] of map) {
    if (!list.length) map.delete(g);
    else list.sort(byChannelName);
  }
  return map;
}

/**
 * When a signed link stops working, in ms since the epoch, or null when the link says nothing.
 * Reads ?e= or ?expires= and a 10-digit time inside ?token= (the same hints as VideoResolver.java).
 */
export function streamExpiry(url) {
  let params;
  try {
    params = new URL(url).searchParams;
  } catch {
    return null;
  }
  const epoch = (text) => {
    const seconds = Number(text);
    return Number.isInteger(seconds) && seconds >= 1e9 && seconds < 1e10 ? seconds * 1000 : null;
  };
  for (const key of ['e', 'expires']) {
    const value = params.get(key);
    if (value !== null && epoch(value) !== null) return epoch(value);
  }
  const token = params.get('token');
  const match = token && /(?:^|-)(\d{10})(?:-|$)/.exec(token);
  return match ? epoch(match[1]) : null;
}

/** A plain-language reason for a fatal hls.js error. `code` is the HTTP status, 0 or missing when the request never got an answer. */
/** A Drive throttle is not a codec failure: do not retry or select another route. */
export function driveThrottleMessage(address, status) {
  if (Number(status) !== 429) return null;
  try {
    const u = new URL(address);
    const api = u.origin === 'https://www.googleapis.com' && /^\/drive\/v3\/files\/[A-Za-z0-9_-]+$/.test(u.pathname) && u.searchParams.get('alt') === 'media';
    if (signedDriveLink(u) || api) return 'Google Drive ha limitado temporalmente el acceso a este vídeo. Inténtalo más tarde.';
  } catch { /* Invalid addresses are not evidence of a Drive quota. */ }
  return null;
}

export function explainStreamError({ details = '', code = 0, expiry = null, now = Date.now() } = {}) {
  if (code === 401 || code === 403) {
    if (expiry && expiry > now) return `El servidor rechaza la solicitud (HTTP ${code}), aunque el token todavía no ha caducado.`;
    if (expiry && expiry <= now) return `El enlace ha caducado y el servidor rechaza la solicitud (HTTP ${code}).`;
    return 'El servidor rechaza este enlace: no está autorizado o ya caducó.';
  }
  if ((code === 404 || code === 410) && /^frag/i.test(details)) return 'El servidor ha dejado de entregar un fragmento de vídeo. Pulsa Reintentar para volver al directo.';
  if (code === 404 || code === 410) return 'El enlace ya no existe en el servidor.';
  if (details === 'liveStartupTimeout') return 'La emisión no ha enviado vídeo reproducible a tiempo. Pulsa Reintentar para volver a conectar.';
  if (code >= 500) return 'El servidor del canal o el puente HTTPS ha devuelto un error. Pulsa Reintentar para volver a conectar.';
  if (/mediaNetwork/i.test(details)) return 'La conexión del vídeo se ha interrumpido después de conectar.';
  if (/load/i.test(details)) return 'El servidor del canal no permite cargarlo desde otra web (CORS), no responde o está bloqueado en tu red.';
  if (/parsing/i.test(details)) return 'La emisión no tiene un formato que el navegador entienda.';
  if (/codec|buffer|decode/i.test(details)) return 'El navegador no admite el vídeo de esta emisión.';
  return 'No se pudo reproducir esta emisión en el navegador.';
}

/** Only non-secret fields are returned; response text and URL queries may contain tokens. */
export function streamFailureReport({ details = '', code = 0, url = '', expiry = null, mediaCode = 0 } = {}) {
  const stage = /^manifest/i.test(details) ? 'Lista principal'
    : /^level|^audioTrack|^subtitleTrack/i.test(details) ? 'Lista de vídeo o audio'
    : /^frag/i.test(details) ? 'Fragmento de vídeo'
    : /^key/i.test(details) ? 'Clave de la emisión' : 'Reproducción';
  let host = '';
  try { host = new URL(url).hostname; } catch { /* No URL is safer than a raw invalid address. */ }
  return { stage, mediaCode: [1, 2, 3, 4].includes(mediaCode) ? mediaCode : null, code: Number.isInteger(code) && code > 0 ? code : null, host,
    expiresAt: Number.isFinite(expiry) && expiry > 0 ? new Date(expiry).toISOString() : null };
}

/** How the browser can play a URL: 'hls', 'video', or a reason it needs the app. */
// LuluStream links (the video page, /d/ or /e/) play in LuluStream's own player, embedded in ours.
// LuluStream serves the same videos under several names (lulustream.com, luluvdo.com, luluvido.com, lulu.st…).
export const LULU_PUBLIC_ORIGIN = 'https://luplaylu.com';
const LULU_EMBED_ORIGIN = 'https://luplaylu.com';
export const LULU_HOST = /^(?:www\.)?(?:(?:lplaygo|luplaylu)\.com|(?:lulustream|luluvdoo?|luluvido|luluvid|lulu)\.(?:com|st|to|net|org|io|live|pw))$/;
export function lulustreamEmbed(url) {
  try {
    const u = new URL(String(url).trim());
    const code = u.pathname.match(/^\/(?:e\/|d\/|v\/)?([A-Za-z0-9]{8,20})(?:\.html)?\/?$/)?.[1];
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && LULU_HOST.test(u.hostname) && code && code !== 'api' ? `${LULU_EMBED_ORIGIN}/e/${code}` : null;
  } catch { return null; }
}

/** The public video-page URL; preserve the video identity, query and fragment. */
export function luluCatalogLink(address) {
  const embed = lulustreamEmbed(address);
  if (!embed) return address;
  const source = new URL(String(address).trim());
  return `${LULU_PUBLIC_ORIGIN}/d/${embed.split('/').pop()}${source.search}${source.hash}`;
}

export const LULU_ENDPOINT = 'https://calamarmenciano.es/calamar-lulu.php';

/**
 * Player pages (a web with the video inside): the app reads them itself; browsers cannot reach their
 * video (CORS), so the hosting reads the page and relays its HLS list (calamar-player.php).
 */
export const PLAYER_ENDPOINT = 'https://calamarmenciano.com/calamar-player.php';
export const PLAYER_ALTERNATE_ENDPOINT = 'https://www.calamarmenciano.com/calamar-player.php';
export function playerEndpoint(address) {
  try {
    const u = new URL(address);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port
      && ['calamarmenciano.com','www.calamarmenciano.com'].includes(u.hostname) && u.pathname === '/calamar-player.php'
      ? u.origin + u.pathname : null;
  } catch { return null; }
}
export const playerPageRelay = (url) => `${PLAYER_ENDPOINT}?page=${encodeURIComponent(String(url).trim())}&hls=1`;

/** The published RFAF source authorizes the hosting to serve its playlist and segments. */
export function rfafHostedAddress(url) {
  return /^https:\/\/cdnlive\.codev8\.net\/rfaf20live\/smil:channel11\.smil\/(?:playlist|chunklist_b1500000)\.m3u8$/.test(url)
    ? playerPageRelay(url) : null;
}

// AnonMP4 (anonmp4.art, anonmp4.to…): its API gives each video an embed page (embed_url) for other sites.
// The video plays in that page, with AnonMP4's own player, inside ours.
const ANON_HOST = /^(?:www\.)?anonmp4\.[a-z]{2,10}$/;
export function anonmp4Embed(url) {
  try {
    const u = new URL(String(url).trim());
    const code = (u.pathname.match(/^\/(?:v|e|embed)\/([A-Za-z0-9]{8,24})\/?$/) || [])[1];
    return u.protocol === 'https:' && ANON_HOST.test(u.hostname) && !u.username && !u.password && code ? `https://${u.hostname}/embed/${code}` : null;
  } catch { return null; }
}

/** `pages`: player pages play through the hosting (channels) or in a frame; otherwise they need the app. */
export const DRIVE_PLAYBACK_ENDPOINT = 'https://video.calamarmenciano.es/calamar-drive.php';

export function signedDriveLink(u) {
  if (!['https://calamarmenciano.com', 'https://www.calamarmenciano.com', 'https://video.calamarmenciano.com',
    'https://calamarmenciano.es', 'https://www.calamarmenciano.es', 'https://video.calamarmenciano.es'].includes(u.origin)
      || u.username || u.password || u.pathname !== '/calamar-drive.php') return null;
  const id = u.searchParams.get('id') || '';
  const v = u.searchParams.get('v') || '';
  return /^[A-Za-z0-9_-]{1,200}$/.test(id) && /^[A-Za-z0-9_-]{40,2048}$/.test(v) ? { id, v } : null;
}

/** Move only existing, signed Calamar Drive links; do not touch unrelated providers or the token. */
export function canonicalDriveLink(address) {
  try {
    const url = new URL(address);
    if (signedDriveLink(url)) return DRIVE_PLAYBACK_ENDPOINT + url.search + url.hash;
  } catch {}
  return address;
}

export function webPlayback(url, { pages = false } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: 'Enlace no válido' };
  }
  const path = u.pathname.toLowerCase();
  if (officialAgendaTarget(url)) return { ok: false, reason: 'Fuente de agenda retirada' };
  const youtube = youtubeVideo(url);
  if (youtube) return { ok: true, kind: 'frame', address: youtube.embed, youtube: youtube.watch };
  if (pages && playerEndpoint(url)
      && !u.username && !u.password && renewablePage(u.searchParams.get('page')) && u.searchParams.get('cast') === '1')
    return { ok: true, kind: 'hls', page: true, renewable: true };
  const dm = pages && dailymotionEmbed(url);
  if (dm) return { ok: true, kind: 'frame', page: true, address: dm };
  const vidara = vidaraPlayback(url);
  if (vidara) return { ok: true, kind: 'hls', address: vidara };
  const anon = anonmp4Embed(url);
  if (anon) return { ok: true, kind: 'frame', address: anon };
  const embed = lulustreamEmbed(url);
  // LuluStream only serves the video to whoever opened its player page, so the hosting reads the page and
  // passes the HLS list and its pieces on (calamar-lulu.php); the video plays in our own player.
  if (embed) return { ok: true, kind: 'hls', address: `${LULU_ENDPOINT}?code=${embed.split('/').pop()}&hls=1` };
  // Preserve old signed catalogue links without needing to contact the former .com domain.
  const drive = signedDriveLink(u);
  if (drive) {
    const endpoint = DRIVE_PLAYBACK_ENDPOINT;
    const raw = `${endpoint}?${new URLSearchParams(drive)}`;
    const address = `${raw}&hls=1`;
    return u.searchParams.get('hls') === '1' ? { ok: true, kind: 'hls', address }
      : { ok: true, kind: 'video', address: raw, compatibility: address };
  }
  // Films and series from Google Drive play straight from the Drive API (it allows browser video).
  if (u.protocol === 'https:' && u.hostname === 'www.googleapis.com' && /^\/drive\/v3\/files\/[A-Za-z0-9_-]+$/.test(u.pathname) && u.searchParams.get('alt') === 'media') return { ok: true, kind: 'video' };
  if (VIDEO_FILE.test(path)) return { ok: false, reason: 'Los vídeos MKV, AVI y similares se ven en la app Calamar TV; en el navegador usa MP4' };
  if (httpTsSource(url)) return { ok: true, kind: 'ts', relay: true };
  if (u.protocol === 'http:') return { ok: false, reason: 'Este enlace HTTP no es un flujo TS/IPTV compatible con el puente' };
  if (u.protocol !== 'https:') return { ok: false, reason: 'Este enlace usa http:// y el navegador lo bloquea en una web segura' };
  if (path.endsWith('.m3u8')) {
    const migrated = webIptvLink(url);
    const address = rfafHostedAddress(url) || (migrated !== url ? migrated : null);
    return address ? { ok: true, kind: 'hls', address } : { ok: true, kind: 'hls' };
  }
  if (/\.(mp4|webm)$/.test(path)) return { ok: true, kind: 'video' };
  if (path.endsWith('.ts') || isIptvOverflow(url)) return { ok: true, kind: 'ts', relay: false };
  if (/\.(mpd|m3u)$/.test(path)) return { ok: false, reason: 'Formato no compatible con el navegador' };
  const iframe = pages && zicoPublicIframe(url);
  if (iframe) return { ok: true, kind: 'frame', page: true, address: iframe };
  if (pages && zicoEventApi(url)) return { ok: true, kind: 'event', page: true };
  if (pages && renewablePage(url)) return { ok: true, kind: 'hls', page: true, renewable: true };
  if (pages && zicoHost(u.hostname)) return { ok: false, reason: 'Usa el enlace de canal o evento de Zico TV' };
  if (pages) return { ok: true, kind: 'hls', address: playerPageRelay(url), page: true };
  return { ok: false, reason: 'Es la página de un reproductor; se resuelve en la app' };
}

/** Events and imported matches (as events), as the catalog keeps them. */
export function catalogEvents(custom) {
  return [...(custom?.events || []), ...(custom?.fixtures || []).map((f) => fixtureEvent(f, custom))];
}

/**
 * Link name of every event, from its name like channels ("local-vs-visitante"). A name that repeats (the
 * same teams in several competitions) is numbered in every event that has it: -1, -2, -3… in date order.
 * tools/event_pages.py and SportsCatalog.slugs() apply the same rule. Imported matches come after the
 * events, so they never change an event's number.
 */
export function eventSlugs(custom) {
  const out = new Map(), used = new Set();
  const all = catalogEvents(custom);
  const list = [...all.filter((e) => !e.imported).sort(eventOrder), ...all.filter((e) => e.imported).sort(eventOrder)];
  const times = new Map();
  for (const event of list) times.set(slugify(event.name), (times.get(slugify(event.name)) || 0) + 1);
  for (const event of list) {
    const base = slugify(event.name), repeated = times.get(base) > 1;
    let n = repeated ? 1 : 2, slug = repeated ? `${base}-1` : base;
    while (used.has(slug)) slug = `${base}-${++n}`;
    used.add(slug);
    out.set(event.id, slug);
  }
  return out;
}

/** Link name of every league, from its name ("laliga"); repeated names get -2, -3… in the catalog's order. tools/event_pages.py and SportsCatalog.leagueSlugs() do the same. */
export function leagueSlugs(custom) {
  const out = new Map(), used = new Set();
  for (const league of custom?.leagues || []) {
    const base = slugify(league.name);
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    out.set(league.id, slug);
  }
  return out;
}

/** A league's page: every linked match in the current Monday-to-Sunday week in Madrid, in date order. */
export function leagueEvents(channels, custom, leagueId, now = Date.now()) {
  const week = madridWeek(new Date(now).toISOString());
  return events(channels, custom, now, { allWeeks: true, finished: true }).filter((e) => e.leagueId === leagueId && e.playable && !e.pending
    && Number.isFinite(Date.parse(e.startAt || '')) && madridWeek(e.startAt) === week);
}

/** The event of a link name: its own, or for an old link without number («local-vs-visitante») the first of that name («…-1»). */
export function findBySlug(list, slug) {
  return list.find((e) => e.slug === slug) || list.find((e) => e.slug === `${slug}-1`) || null;
}

/** Card art of an event without a cover: the league's background with both crests on top. */
export function eventArt(event, custom) {
  const find = (list, id) => (custom?.[list] || []).find((x) => x.id === id);
  const image = (v) => (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('data:image/')) ? v : '');
  const league = find('leagues', event.leagueId);
  const logo = (v) => mirrorLogo(image(v));
  return { background: image(league?.background), leagueLogo: logo(league?.logo), homeLogo: logo(find('teams', event.homeTeamId)?.logo), awayLogo: logo(find('teams', event.awayTeamId)?.logo) };
}

function isZicoPlayerLink(address) {
  try {
    const {hostname, pathname} = new URL(address);
    return (zicoHost(hostname) || ['zicotvgo.sbs', 'zicotv.gcorecdn.com', 'zicotv24.cfd'].includes(hostname))
      && /^\/(?:channels|api\/player|(?:api\/v1\/)?events)\//.test(pathname);
  } catch { return false; }
}

/**
 * Each event has a stable identity and resolves the current channel sources. Imported matches show
 * only the week of their league's next match; until they have a channel they say «Canal por confirmar».
 * A finished match leaves the home page and the lists but stays in the catalog: with `finished` (its
 * own link) it is still found, with its channel or, without one, with the match alone.
 */
export const FINISHED = 'Partido finalizado';
export function events(channels, custom, now = Date.now(), { allWeeks = false, finished = false } = {}) {
  const slugs = eventSlugs(custom);
  const ended = (event) => !!event.matchUrl && matchExpired(event.matchId, now);
  const all = catalogEvents(custom).filter(event => finished || !ended(event));
  const imported = new Set(weekFixtures(all.filter((e) => e.imported), now));
  return all.filter((e) => !e.imported || allWeeks || imported.has(e)).sort(eventOrder).flatMap((event) => {
    const target = channels.find((c) => c.id === event.channelId && c.playable);
    const shared = { ...event, id: event.id, eventId: event.id, slug: slugs.get(event.id), event: true, ...eventArt(event, custom) };
    // Imported listings use only the assigned channel, even with a pre-update catalog.
    const extra = isZicoAgendaEvent(event) ? [] : manualEventStreams(event).map(webIptvLink);
    const streams = [...new Set([...(target?.streams || []), ...extra])].filter(url =>
      !officialAgendaTarget(url) && (!usesZicoAgenda(event) || !isZicoPlayerLink(url)));
    if (isZicoAgendaEvent(event) && !streams.length) return [];
    if (streams.length) return [{ logo: '', group: '', region: '', web: '', own: true, ...target, ...shared, channelId: target?.id || '', channelName: target?.name || 'Fuentes del evento', meta: eventMeta(event, custom),
      streams, playable: true }];
    if (ended(event)) return [{ ...shared, logo: '', group: '', region: '', web: '', own: true, streams: [], playable: false, pending: true,
      channelName: FINISHED, meta: [eventMeta(event, custom), FINISHED].filter(Boolean).join(' · ') }];
    return event.imported ? [{ ...shared, logo: '', group: '', region: '', web: '', own: true, streams: [], playable: false, pending: true,
      channelName: PENDING, meta: [eventMeta(event, custom), PENDING].filter(Boolean).join(' · ') }] : [];
  });
}
export const PENDING = 'Canal por confirmar';

/**
 * Events may play a TDT channel. App versions before 2.20.22 only accept events whose channel is in the
 * catalog's own list, so each TDT channel used by an event or an imported match is kept there too, as a
 * copy marked `tdt: true` (merge() prefers the current TDT list). Copies follow the TDT data at each save
 * and go away when nothing uses them. Returns the new list of channels.
 */
export function syncTdtCopies(data, tdt) {
  const own = (data.channels || []).filter((c) => !c.tdt);
  const ownIds = new Set(own.map((c) => c.id));
  const used = new Set([...(data.events || []), ...(data.fixtures || [])].map((e) => e.channelId).filter((id) => id && !ownIds.has(id)));
  const source = new Map(((tdt && tdt.channels) || []).filter(Boolean).map((o) => [String(o.id || ''), o]));
  const before = new Map((data.channels || []).filter((c) => c.tdt).map((c) => [c.id, c]));
  const copies = [...used].flatMap((id) => {
    const o = source.get(id);
    const streams = o ? (Array.isArray(o.streams) ? o.streams : []).map(validUrl).filter(Boolean) : [];
    if (!o || !streams.length) return before.has(id) ? [before.get(id)] : [];
    return [{ id, name: String(o.name || 'Canal'), ...(o.logo ? { logo: String(o.logo) } : {}), ...(o.group ? { group: String(o.group) } : {}), streams, tdt: true }];
  });
  return [...own, ...copies];
}
/**
 * «Eventos En Directo», the first row of the home page: today's events (Madrid day) that have something to
 * play, in kick-off order. Events of earlier days still on air (a match past midnight) stay until they end.
 */
export const LIVE_ROW = 'Eventos En Directo';
export function liveEvents(list, now = Date.now()) {
  const day = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const today = day(now);
  return list.filter((e) => {
    if (!e.event || !e.playable || !(e.streams || []).length) return false;
    const at = Date.parse(e.startAt || '');
    if (!Number.isFinite(at)) return false;
    return day(at) === today || (at < now && now - at < 4 * 3600000);
  }).sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}
/** A league search in Inicio uses today's Madrid date, including matches awaiting a channel. */
export function todayLeagueEvents(channels, custom, query, now = Date.now()) {
  const key = text => text.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]/gu, '');
  const wanted = key(query);
  if (!wanted) return null;
  const leagues = new Set((custom?.leagues || []).filter(league => key(league.name).includes(wanted)).map(league => league.id));
  if (!leagues.size) return null;
  const today = madridDay(now);
  return events(channels, custom, now, { allWeeks: true }).filter(event => {
    const at = Date.parse(event.startAt);
    return leagues.has(event.leagueId) && Number.isFinite(at) && madridDay(at) === today;
  });
}

/**
 * The league rows of the home page show only this week's events (Monday to Sunday, Madrid): a league with
 * matches in two weeks does not appear yet. Events without a league or a date stay; a match from last week
 * still on air too. Later events still open from their link and the search.
 */
export function thisWeekEvents(list, now = Date.now()) {
  const week = madridWeek(new Date(now).toISOString());
  return list.filter((e) => {
    const at = Date.parse(e.startAt || '');
    if (!e.leagueId || !Number.isFinite(at)) return true;
    return madridWeek(e.startAt) === week || (at <= now && now - at < MATCH_SPAN_MS);
  });
}

/** Home rows: one per league (with its logo), ordered by its next event; events without league last. */
export function eventRows(list, custom) {
  const leagues = new Map((custom?.leagues || []).map((l) => [l.id, l]));
  const rows = new Map();
  for (const event of list) {
    const league = leagues.get(event.leagueId);
    const key = league ? league.id : '';
    if (!rows.has(key)) rows.set(key, { id: key, slug: league ? leagueSlugs(custom).get(league.id) : '', name: league ? league.name : 'Otros eventos', logo: mirrorLogo(https(league?.logo)) || (league?.logo?.startsWith('data:image/') ? league.logo : ''), events: [] });
    rows.get(key).events.push(event);
  }
  const out = [...rows.values()];
  // The order set in Administración → Ligas comes first; leagues not in it follow by their next event.
  const order = Array.isArray(custom?.leagueOrder) ? custom.leagueOrder : [];
  const place = (r) => { const i = order.indexOf(r.id); return i < 0 ? order.length : i; };
  const ordered = out.filter((r) => r.id).map((r, i) => [r, i]).sort((a, b) => place(a[0]) - place(b[0]) || a[1] - b[1]).map(([r]) => r);
  return [...ordered, ...out.filter((r) => !r.id)];
}
export function homeHighlights(channels, custom) {
  const matches = events(channels, custom).filter(e => e.featured);
  const picked = (custom?.featured || []).flatMap(id => channels.filter(c => c.id === id && c.playable));
  return [...matches, ...picked];
}
