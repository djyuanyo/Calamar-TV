import { foldSearchText } from './search-text.js';
import { uiIcon } from './ui-icons.js';
import { libraryItemHref, libraryShareUrl } from './library-links.js';
import { suggestedVidaraSection, vidaraFolders } from './library-vidara.js';
import { coverFromFile } from './image-file.js';
import { withArtwork, keepArtwork } from './library-art.js';
import { youtubeId, trailerId } from './trailer.js';
// Films, series and documentaries chosen in TMDB by the administrator, each with its video link
// (LuluStream or a direct video), with synopsis, genres, cast, rating and posters from TMDB. The administrator shows or hides the whole catalog (catalog field
// `libraryVisible`); while hidden the menu does not offer it. Published by the admin page to Firestore (calamarLibrary: an index and parts), read here without
// signing in; the videos play from Google Drive. Nothing depends on the hosting.
import { firebaseConfig } from './firebase-config.js';
import { searchTmdb, tmdbDetails, seasonEpisodes, movieItem, seriesWithSeason, libraryParts, checkTmdbKey, tmdbTrending, tmdbFacts, stampAdded,
  findTmdbTitle, freeTmdbTitleId, correctTmdbTitle, episodePremiereWindow, episodeTitleKey, applyEpisodeTitles } from './library-tmdb.js';
import { luluFolder, scanLulu, libraryFromScan, matchUnmatched, rememberFolderMatches } from './library-lulu.js';
import { scanFolders, folderReference } from './library-folders.js';
import { previewPrivateDrive } from './drive-private-preview.js';
import { fetchPrivateDriveImportPreview } from './drive-import-preview-client.js';
import { videoKey } from './library-sync.js';
import { lulustreamEmbed, webPlayback, LULU_ENDPOINT, LULU_PUBLIC_ORIGIN } from './catalog.js';
import { luluPublicLinks, luluStorageLinks, driveCatalogLinks } from './lulu-links.js';
import { madridDay } from './audience.js';
import { playbackTimer } from './sleep-timer.js';

export const LIBRARY_DOCS = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/calamarLibrary/`;
export const LIBRARY_SECTIONS = [
  { key: 'movies', page: 'peliculas', label: 'Películas', one: 'película' },
  { key: 'series', page: 'series', label: 'Series', one: 'serie' },
  { key: 'documentaries', page: 'documentales', label: 'Documentales', one: 'documental' },
];
export const unidentifiedItem = (item) => item?.status === 'unmatched' || !(Number.isSafeInteger(Number(item?.tmdb?.id)) && Number(item.tmdb.id) > 0);
export const sectionByPage = (page) => LIBRARY_SECTIONS.find((s) => s.page === page) || null;
export const libraryVisible = (custom) => custom?.libraryVisible === true;

let cached = null, cachedAt = 0;
/** The published library; kept for two minutes so moving between pages does not download it again. */
export async function fetchLibrary({ fresh = false, fetcher = globalThis.fetch } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < 120000) return cached;
  const part = async (name) => {
    let response;
    try { response = await fetcher(`${LIBRARY_DOCS}${name}?key=${firebaseConfig.apiKey}`, { cache: fresh ? 'no-store' : 'default', referrerPolicy: 'no-referrer' }); }
    catch { throw new Error('No se pudieron cargar las películas y series. Comprueba la conexión y vuelve a intentarlo.'); }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('No se pudieron cargar las películas y series. Vuelve a intentarlo en unos minutos.');
    return JSON.parse((await response.json()).fields.json.stringValue);
  };
  const index = await part('index');
  const sections = {};
  if (index) await Promise.all(Object.entries(index.sections || {}).map(async ([section, count]) => {
    const parts = await Promise.all(Array.from({ length: count }, (_, n) => part(`${section}-${n}`)));
    if (parts.some(p => !Array.isArray(p?.items))) throw new Error('El catálogo no se ha descargado completo. Vuelve a intentarlo.');
    sections[section] = parts.flatMap(p => p.items);
  }));
  const corrected = luluPublicLinks(sections);
  cached = { sections: driveCatalogLinks(corrected.sections), attribution: index?.attribution || '', updatedAt: index?.updatedAt || '',
    luluMigrationCount: corrected.changed, luluMigrationSections: corrected.sections };
  cachedAt = Date.now();
  return cached;
}

/** The library as last downloaded (or null): the home page draws with it and asks for it in the background. */
export const cachedLibrary = () => cached;

export const itemTitle = (item) => item.tmdb?.title || item.title;
export const itemYear = (item) => item.tmdb?.year || item.year || '';
const norm = (s) => String(s).toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');
// «1x01» in the file name is season 1, episode 1: it is shown as «Capítulo 1» of «Temporada 1».
export const episodeLabel = (e) => `Capítulo ${e.episode}`;
/** The episode's name from TMDB when it has one; otherwise «Capítulo N». */
export const episodeTitle = (e) => e.name || episodeLabel(e);
export const seasonLabel = (e) => `Temporada ${e.season}`;
export const episodePath = (section, item, e) => `#/${section.page}/${encodeURIComponent(item.id)}/capitulo/${encodeURIComponent(e.id)}`;
/** The next episode of the series (episodes come in season and episode order), or null after the last. */
export function nextEpisode(item, episode) {
  const list = listedEpisodes(item);
  const i = list.findIndex((e) => e.id === episode.id);
  const next = i >= 0 ? list[i + 1] : null;
  return next && episodeAvailable(next) ? next : null;
}

// ---- Saltar intro y siguiente capítulo --------------------------------------------------------------
// Set once per series in the admin page (and per season when one differs): item.skip =
// { intro: [start, end], credits: seconds, seasons: { "2": { intro, credits } } }, all in seconds.
export const CREDITS_DEFAULT = 30;
/** The intro [start, end] (or null) and the credits' length of an episode: its season's, else the series'. */
// Times typed in the admin page win; without them the player asks TheIntroDB (community timestamps per
// episode, by TMDB id): { manualIntro, manualCredits } say which ones were typed.
export function skipMarks(item, episode) {
  const skip = item?.skip || {}, season = skip.seasons?.[episode?.season] || {};
  const intro = season.intro || skip.intro;
  const credits = Number(season.credits ?? skip.credits);
  const validIntro = Array.isArray(intro) && intro[1] > intro[0] && intro[0] >= 0;
  return { intro: validIntro ? intro : null, credits: credits > 0 ? credits : CREDITS_DEFAULT, creditsAt: null,
    manualIntro: validIntro, manualCredits: credits > 0 };
}
/** Which button the player shows at second t: «Saltar intro», «Siguiente capítulo» or none. */
export function skipButton(marks, t, duration, hasNext) {
  if (!marks || !Number.isFinite(t)) return null;
  if (marks.intro && t >= marks.intro[0] && t < marks.intro[1] - 1) return 'intro';
  if (!hasNext || !Number.isFinite(duration) || duration - t <= 0.5) return null;
  // Where TheIntroDB says the credits start; otherwise the last seconds set for the series (30 by default).
  if (marks.creditsAt != null && marks.creditsAt < duration - 5) return t >= marks.creditsAt ? 'next' : null;
  return duration > marks.credits * 2 && duration - t <= marks.credits ? 'next' : null;
}

export const INTRODB_API = 'https://api.theintrodb.org/v4/media';
/** TheIntroDB's answer as { intro: [start, end] | null, creditsAt: seconds | null }. */
export function introDbMarks(data) {
  const first = (list) => (Array.isArray(list) ? list : []).find((s) => Number.isFinite(s?.start_ms));
  const intro = first(data?.intro), credits = first(data?.credits);
  return { intro: intro && Number.isFinite(intro.end_ms) && intro.end_ms > intro.start_ms ? [intro.start_ms / 1000, intro.end_ms / 1000] : null,
    creditsAt: credits && credits.start_ms > 0 ? credits.start_ms / 1000 : null };
}
/** The episode's marks with TheIntroDB's where none were typed; the same marks when it has nothing. */
export async function withIntroDb(marks, source, fetcher = globalThis.fetch) {
  if (!marks || !source?.tmdb || (marks.manualIntro && marks.manualCredits)) return marks;
  try {
    const query = new URLSearchParams({ tmdb_id: String(source.tmdb), season: String(source.season), episode: String(source.episode) });
    const ask = (url) => fetcher(url, { referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(8000) });
    // Straight from the browser, or through the hosting when TheIntroDB does not allow it (a few hundred bytes).
    const response = await ask(`${INTRODB_API}?${query}`).catch(() => ask(`${LULU_ENDPOINT}?introdb=1&${query}`));
    if (!response.ok) return marks;
    const found = introDbMarks(await response.json());
    return { ...marks, intro: marks.manualIntro ? marks.intro : found.intro || marks.intro, creditsAt: marks.manualCredits ? null : found.creditsAt };
  } catch { return marks; }
}
/** «1:45» → 105, «1:02:03» → 3723, «90» → 90, empty → null; anything else → NaN. */
export function parseClock(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):([0-5]\d)$/);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
}
/** 105 → «1:45», 3723 → «1:02:03». */
export function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** What the player needs to play a film or an episode (the same player as the channels). */
export function playable(section, item, episode = null) {
  const target = episode || item, info = item.tmdb || {};
  return { id: target.id, libraryId: item.id, name: episode ? `${itemTitle(item)} · T${episode.season} · ${episodeTitle(episode)}` : itemTitle(item),
    streams: [target.url], playable: true, vod: true, logo: '', group: section.label, region: '',
    path: `#/${section.page}/${encodeURIComponent(item.id)}/ver${episode ? `/${encodeURIComponent(episode.id)}` : ''}`,
    // Saved in «Continuar viendo»: enough to draw its card and come back without the library.
    progress: { key: target.id, page: section.page, item: item.id, episode: episode?.id || '',
      name: itemTitle(item), sub: episode ? `${seasonLabel(episode)} · ${episodeTitle(episode)}` : String(itemYear(item) || section.label),
      image: episode?.still || info.backdrop || info.poster || '' },
    skip: episode ? skipMarks(item, episode) : null, hasNext: !!(episode && nextEpisode(item, episode)),
    skipSource: episode && item.tmdb?.id && item.status !== 'unmatched' ? { tmdb: item.tmdb.id, season: episode.season, episode: episode.episode } : null,
    next: episode ? () => { const n = nextEpisode(item, episode); return n ? playable(section, item, n) : null; } : null };
}

// ---- Continuar viendo --------------------------------------------------------------------------
// Kept in this browser (localStorage): where each film or episode was left. One entry per series (the
// last episode watched), the 20 most recent, and gone once it has been watched. With a signed-in
// account it is also kept in Firestore (progress-sync.js), so every device of that account shows the
// same row: what this browser removes is remembered for a while (PROGRESS_REMOVED), so another
// device does not bring it back.
export const PROGRESS_STORAGE = 'calamar-progress-v1';
export const PROGRESS_REMOVED = 'calamar-progress-removed-v1';
export const PROGRESS_LIMIT = 20;
export const finished = (position, duration) => Number.isFinite(duration) && duration >= 300 && position / duration >= 0.95;

export function recordProgress(store, entry, position, duration, now = Date.now()) {
  const next = { ...store };
  if (!entry?.key || !(position >= 10)) return next;
  for (const [key, saved] of Object.entries(next)) if (key !== entry.key && saved.page === entry.page && saved.item === entry.item) delete next[key];
  if (finished(position, duration)) { delete next[entry.key]; return next; }
  next[entry.key] = { ...entry, position: Math.floor(position), duration: Number.isFinite(duration) ? Math.floor(duration) : 0, at: now };
  for (const old of progressList(next).slice(PROGRESS_LIMIT)) delete next[old.key];
  return next;
}
export const removeProgress = (store, key) => { const next = { ...store }; delete next[key]; return next; };
export const progressList = (store) => Object.values(store || {}).sort((a, b) => b.at - a.at);
export const progressPath = (entry) => `#/${entry.page}/${encodeURIComponent(entry.item)}/ver${entry.episode ? `/${encodeURIComponent(entry.episode)}` : ''}`;
// Each profile of an account keeps its own row; the main profile (and no account) keeps the original keys.
let progressScope = '';
/** The profile whose row is read and saved from now on ('' for the main profile or no account). */
export function setProgressScope(scope = '') { progressScope = scope; }
const progressKey = () => (progressScope ? `${PROGRESS_STORAGE}:${progressScope}` : PROGRESS_STORAGE);
const removedKey = () => (progressScope ? `${PROGRESS_REMOVED}:${progressScope}` : PROGRESS_REMOVED);
export function loadProgress() {
  try { const data = JSON.parse(localStorage.getItem(progressKey()) || '{}'); return data && typeof data === 'object' ? data : {}; }
  catch { return {}; }
}
export function loadRemoved() {
  try { const data = JSON.parse(localStorage.getItem(removedKey()) || '{}'); return data && typeof data === 'object' ? data : {}; }
  catch { return {}; }
}
const progressListeners = new Set();
/** Called after every change of «Continuar viendo» in this browser (the cloud copy follows). */
export const onProgressSaved = (listener) => { progressListeners.add(listener); return () => progressListeners.delete(listener); };
/** Saves the row; what disappeared from it (removed, watched, replaced by a later episode) is noted as removed now. */
export function saveProgress(store, { now = Date.now(), quiet = false, removed = null } = {}) {
  const before = loadProgress(), gone = removed || loadRemoved();
  if (!removed) for (const key of Object.keys(before)) if (!store[key]) gone[key] = now;
  for (const key of Object.keys(store)) if (gone[key] && gone[key] < (store[key].at || 0)) delete gone[key];
  try { localStorage.setItem(progressKey(), JSON.stringify(store)); localStorage.setItem(removedKey(), JSON.stringify(gone)); } catch {}
  if (!quiet) for (const listener of progressListeners) listener();
}

// The copy in the cloud, shared with the app (Library.java writes the same): sections by key
// («movies»…), positions in seconds, `at` in milliseconds and `removed` {key: when}.
const REMOVED_DAYS = 60, REMOVED_LIMIT = 200;
/** This browser's row and removals in the shared form. */
export function progressToCloud(store, removed) {
  const entries = {};
  for (const e of Object.values(store || {})) {
    const section = sectionByPage(e.page);
    if (!section || !e.key) continue;
    entries[e.key] = { key: e.key, section: section.key, item: e.item, episode: e.episode || '', name: e.name || '', sub: e.sub || '',
      image: e.image || '', position: Math.floor(e.position || 0), duration: Math.floor(e.duration || 0), at: e.at || 0 };
  }
  return { entries, removed: { ...(removed || {}) } };
}
/** The shared form as this browser keeps it. */
export function progressFromCloud(cloud) {
  const store = {};
  for (const e of Object.values(cloud?.entries || {})) {
    const section = LIBRARY_SECTIONS.find((s) => s.key === e.section);
    if (!section || !e.key || !e.item) continue;
    store[e.key] = { key: e.key, page: section.page, item: e.item, episode: e.episode || '', name: e.name || '', sub: e.sub || '',
      image: e.image || '', position: e.position || 0, duration: e.duration || 0, at: e.at || 0 };
  }
  return { store, removed: { ...(cloud?.removed || {}) } };
}
/**
 * Two copies of the row in the shared form, joined: for each title the latest thing done on any device
 * wins (watching it again, or removing it); one entry per series and the 20 most recent, as on each device.
 */
export function mergeProgress(a, b, now = Date.now()) {
  const entries = {}, removed = {};
  const keys = new Set([...Object.keys(a?.entries || {}), ...Object.keys(b?.entries || {}), ...Object.keys(a?.removed || {}), ...Object.keys(b?.removed || {})]);
  for (const key of keys) {
    const x = a?.entries?.[key], y = b?.entries?.[key];
    const entry = !x ? y : !y ? x : (y.at || 0) > (x.at || 0) ? y : x;
    const gone = Math.max(a?.removed?.[key] || 0, b?.removed?.[key] || 0);
    if (entry && (entry.at || 0) > gone) entries[key] = entry;
    else if (gone && now - gone < REMOVED_DAYS * 86400000) removed[key] = gone;
  }
  const kept = Object.values(entries).sort((p, q) => (q.at || 0) - (p.at || 0));
  const series = new Set();
  for (const entry of kept) {
    const title = `${entry.section}/${entry.item}`;
    if (series.has(title) || series.size >= PROGRESS_LIMIT) { delete entries[entry.key]; continue; }
    series.add(title);
  }
  const oldest = Object.entries(removed).sort((p, q) => q[1] - p[1]).slice(REMOVED_LIMIT);
  for (const [key] of oldest) delete removed[key];
  return { entries, removed };
}
export const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};
const bar = (el, saved) => saved?.duration ? el('span', { class: 'watch-progress', role: 'presentation' }, el('span', { style: `width:${Math.min(100, Math.round(saved.position / saved.duration * 100))}%` })) : null;

/** The first row of the home page: what this browser left half watched, most recent first. */
export function continueRow(el, entries, { open, remove }, title = 'Continuar viendo') {
  return [el('div', { class: 'section-head' }, el('h2', {}, title)),
    el('div', { class: 'rail wide continue-rail' }, entries.map((entry) => el('div', { class: 'continue-card' },
      el('a', { href: progressPath(entry), title: entry.name, onclick: (event) => { if (event.button || event.ctrlKey || event.metaKey) return; event.preventDefault(); open(entry); } },
        el('span', { class: 'continue-art' }, entry.image ? el('img', { src: entry.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('span', { class: 'poster-fallback' }, entry.name),
          el('span', { class: 'continue-play', 'aria-hidden': 'true' }, '▶'), bar(el, entry)),
        el('span', { class: 'name' }, entry.name),
        el('span', { class: 'sub' }, `${entry.sub}${entry.duration ? ` · quedan ${Math.max(1, Math.round((entry.duration - entry.position) / 60))} min` : ''}`)),
      el('a', { class: 'continue-info', href: libraryItemHref(entry.page, entry.item), 'aria-label': `Ficha de ${entry.name}`, title: 'Ficha' }, 'i'),
      el('button', { class: 'continue-remove', type: 'button', 'aria-label': `Quitar ${entry.name} de Continuar viendo`, title: 'Quitar', onclick: () => remove(entry) }, '✕'))))];
}

// ---- Portada: destacadas y Top 10 ----------------------------------------------------------------
// The administrator marks titles «En portada» (item.featured: when it was marked, so they keep that
// order) and they join the featured slider of the home page. item.trend is the title's place in the
// weekly top of its section (1 = first), set from TMDB in the admin page.
const everyItem = (library) => LIBRARY_SECTIONS.flatMap((section) => (library?.sections?.[section.key] || []).map((item) => ({ section, item })));
export const libraryFeatured = (library) => everyItem(library).filter(({ item }) => item.featured).sort((a, b) => a.item.featured - b.item.featured);
export const TOP_SIZE = 10;
function topItems(sectionKey, items) {
  const ranked = items.filter((item) => item.trend > 0).sort((a, b) => a.trend - b.trend);
  if (!ranked.length && sectionKey === 'documentaries') {
    // Until the first weekly ranking is published, use the TMDB votes already in the catalogue.
    ranked.push(...items.filter((item) => !unidentifiedItem(item)).sort((a, b) =>
      (b.tmdb.votes || 0) - (a.tmdb.votes || 0) || (b.tmdb.rating || 0) - (a.tmdb.rating || 0)
      || (a.id < b.id ? -1 : Number(a.id > b.id))));
  }
  return ranked.slice(0, TOP_SIZE);
}
export function libraryTop(library, sectionKey) {
  const section = LIBRARY_SECTIONS.find(({ key }) => key === sectionKey);
  return section ? topItems(sectionKey, library?.sections?.[sectionKey] || []).map((item) => ({ section, item })) : [];
}
const documentaryTopTitle = (size) => `Top ${size} de documentales`;
/** «Película · 2024 · Drama, Comedia · ★ 7,4» */
export const itemLine = (section, item) => [section.one[0].toUpperCase() + section.one.slice(1), itemYear(item), (item.tmdb?.genres || []).slice(0, 2).join(', '),
  item.tmdb?.rating ? `★ ${item.tmdb.rating.toLocaleString('es-ES')}` : ''].filter(Boolean).join(' · ');
export const itemPath = (section, item) => libraryItemHref(section.page, item.id);

/**
 * The weekly top of each section among the library's titles: first those in TMDB's
 * trending of the week (in its order), then the rest by TMDB popularity. `trending` is [{ id, kind }] and
 * `popularity` maps «movie:123» to a number.
 */
export function rankTop(sections, trending, popularity, size = TOP_SIZE) {
  const place = new Map(trending.map((t, i) => [`${t.kind}:${t.id}`, i]));
  const keyOf = (item) => item.tmdb?.id && item.status !== 'unmatched' ? `${item.kind === 'tv' ? 'tv' : 'movie'}:${item.tmdb.id}` : null;
  return Object.fromEntries(Object.entries(sections).map(([key, items]) => {
    const rank = new Map();
    if (LIBRARY_SECTIONS.some((section) => section.key === key)) items.filter((item) => keyOf(item))
      .map((item) => ({ item, trend: place.get(keyOf(item)) ?? Infinity, popularity: popularity[keyOf(item)] || 0 }))
      .sort((a, b) => a.trend - b.trend || b.popularity - a.popularity)
      .slice(0, size)
      .forEach((r, i) => rank.set(r.item.id, i + 1));
    return [key, items.map(({ trend, ...item }) => rank.has(item.id) ? { ...item, trend: rank.get(item.id) } : item)];
  }));
}

/** A top row with big numbers next to the posters, as on Netflix. */
export function topRow(el, entries, what, title = what === 'documentales' ? documentaryTopTitle(entries.length) : `Top ${entries.length} ${what} de la semana`) {
  return [el('div', { class: 'section-head' }, el('h2', {}, title)),
    el('div', { class: 'rail top-rail' }, entries.map(({ section, item }, i) => el('a', { class: 'top-card', href: itemPath(section, item), title: itemTitle(item) },
      el('span', { class: 'top-rank', 'aria-hidden': 'true' }, String(i + 1)),
      el('span', { class: 'poster-frame' }, poster(el, item), posterLabel(item) ? el('span', { class: 'poster-new' }, posterLabel(item)) : null),
      el('span', { class: 'sr' }, `Número ${i + 1}: ${itemTitle(item)}`))))];
}


// ---- Netflix-style section page --------------------------------------------------------------------
// Without filters, a section is a stack of rows as on Netflix: Spanish titles, today's picks, the top 10,
// genres with their own titles, titles on no platform in Spain («Solo en Calamar TV»), what this browser
// left half watched and the newest arrivals. The app (Library.browseRows) builds the same rows.
export const SPANISH_ROW = { movies: 'Películas españolas', series: 'Series españolas', documentaries: 'Documentales españoles' };
/** Made in Spain (TMDB production countries), or in Spanish when TMDB gives no country. */
export const isSpanish = (item) => (item.tmdb?.countries?.length ? item.tmdb.countries.includes('ES') : item.tmdb?.language === 'es');
const genreRow = (key, genres, title) => ({ key, genres, title });
/** Genre rows with their own name, in the order they appear; the other genres follow as «Películas de …». */
export const GENRE_ROWS = {
  terror: genreRow('terror', ['Terror'], (s) => `${s.label} de terror`),
  scifi: genreRow('scifi', ['Ciencia ficción', 'Fantasía', 'Sci-Fi & Fantasy'], () => 'Ciencia ficción y fantasía'),
  comedy: genreRow('comedy', ['Comedia'], () => '¿Quieres echarte unas risas?'),
  thriller: genreRow('thriller', ['Suspense', 'Thriller'], () => 'Thrillers que te mantendrán en vilo'),
  action: genreRow('action', ['Acción', 'Action & Adventure'], () => 'Acción a tope'),
  drama: genreRow('drama', ['Drama'], () => 'Dramas que enganchan'),
  crime: genreRow('crime', ['Crimen'], () => 'Crimen e investigación'),
  family: genreRow('family', ['Animación', 'Familia', 'Kids'], () => 'Para ver en familia'),
  adventure: genreRow('adventure', ['Aventura'], () => 'Grandes aventuras'),
  romance: genreRow('romance', ['Romance'], () => 'Historias de amor'),
  mystery: genreRow('mystery', ['Misterio'], () => 'Misterios por resolver'),
};
const ROW_LIMIT = 40;
/** Most interesting first: the weekly top, then the newest arrivals, then the best rated. */
const byInterest = (a, b) => (a.trend || 999) - (b.trend || 999) || String(b.addedAt || '').localeCompare(String(a.addedAt || ''))
  || (b.tmdb?.rating || 0) - (a.tmdb?.rating || 0);
/** A number from 0 to 1 that changes every day for each title (the same in the web and the app). */
export function dailyLuck(day, id) {
  let h = 2166136261;
  for (const ch of `${day}|${id}`) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h / 4294967296;
}
/** «Recomendaciones de hoy para ti»: a new pick every day, first titles of the genres this browser watches, without those already started. */
export function todaysPicks(items, watchedIds = [], day = madridDay(), size = 15) {
  const watched = new Set(watchedIds);
  const liked = new Set(items.filter((item) => watched.has(item.id)).flatMap((item) => item.tmdb?.genres || []));
  return items.filter((item) => !watched.has(item.id))
    .map((item) => [item, (item.tmdb?.genres || []).filter((g) => liked.has(g)).length + dailyLuck(day, item.id)])
    .sort((a, b) => b[1] - a[1]).slice(0, size).map(([item]) => item);
}
const NEW_EPISODE_DAYS = 14;
/**
 * The day the newest episode of the library first aired (TMDB, YYYY-MM-DD), or '': each episode's `aired`,
 * and the series' last aired episode (tmdb.lastEpisode, refreshed every day) when it is in the library.
 */
const lastEpisodeDay = (item) => {
  const days = (item.episodes || []).map((e) => String(e.aired || ''));
  const last = item.tmdb?.lastEpisode;
  if (last?.aired && (item.episodes || []).some((e) => e.season === last.season && e.episode === last.episode)) days.push(String(last.aired));
  return days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || '';
};
/** «Nuevo episodio»: the series has an episode that first aired in the last two weeks (its real date, not the upload). */
export function hasNewEpisode(item, now = Date.now()) {
  const at = Date.parse(lastEpisodeDay(item));
  return item.kind === 'tv' && Number.isFinite(at) && now - at <= NEW_EPISODE_DAYS * DAY && at <= now + DAY;
}
/** The red label of a poster: «Nuevo episodio», «Recién llegada» or nothing. */
export const posterLabel = (item, now = Date.now()) => (hasNewEpisode(item, now) ? 'Nuevo episodio' : isNewArrival(item, now) ? 'Recién llegada' : '');
const freshDay = (item, now) => (hasNewEpisode(item, now) ? lastEpisodeDay(item) : String(item.addedAt || ''));
/** «Novedades en Calamar TV»: new arrivals and series with a new episode, the newest first. */
export const freshTitles = (items, now = Date.now()) => items.filter((item) => posterLabel(item, now))
  .sort((a, b) => freshDay(b, now).localeCompare(freshDay(a, now)));

/** The slider at the top of a section: what is new, then the weekly top; without either, the best rated. */
export function heroTitles(items, now = Date.now(), size = 8) {
  const picked = [...freshTitles(items, now), ...items.filter((item) => item.trend > 0).sort((a, b) => a.trend - b.trend)];
  const out = [...new Set(picked)];
  if (!out.length) out.push(...items.filter((item) => item.tmdb?.backdrop || item.tmdb?.poster).sort((a, b) => (b.tmdb?.rating || 0) - (a.tmdb?.rating || 0)));
  return out.slice(0, size);
}

/**
 * The platforms of a list of titles (TMDB, in Spain): [{ name, logo, count }]. `settings` is the catalog's
 * `platforms` list set in the admin page ([{ name, logo, hidden }], in the order chosen): those go first in
 * that order with their own logo, hidden ones are left out, and the rest follow, the one with most titles first.
 */
export function platformsOf(items, settings = []) {
  const found = new Map();
  for (const item of items) for (const name of item.tmdb?.providers || []) {
    const p = found.get(name) || { name, logo: '', count: 0 };
    p.count++;
    p.logo ||= item.tmdb?.logos?.[name] || '';
    found.set(name, p);
  }
  const chosen = Array.isArray(settings) ? settings.filter((s) => s && typeof s.name === 'string') : [];
  const place = (p) => { const i = chosen.findIndex((s) => s.name === p.name); return i < 0 ? chosen.length : i; };
  return [...found.values()].filter((p) => !chosen.some((s) => s.name === p.name && s.hidden))
    .map((p) => ({ ...p, logo: chosen.find((s) => s.name === p.name)?.logo || p.logo }))
    .sort((a, b) => place(a) - place(b) || b.count - a.count || a.name.localeCompare(b.name, 'es'));
}
export const PLATFORM_PAGE = 'plataforma';
export const platformPath = (name) => `#/${PLATFORM_PAGE}/${encodeURIComponent(name)}`;
/**
 * The rows of a platform's page, every section together: [{ key, title, entries: [{ section, item }] }]:
 * «En primer plano» (new and top titles), one row per section and one per genre.
 */
export function platformRows(library, name, now = Date.now()) {
  const all = everyItem(library).filter(({ item }) => (item.tmdb?.providers || []).includes(name));
  const rows = [];
  const add = (key, title, entries) => { if (entries.length) rows.push({ key, title, entries: entries.slice(0, ROW_LIMIT) }); };
  const sorted = (entries) => [...entries].sort((a, b) => byInterest(a.item, b.item));
  const spotlight = heroTitles(all.map((e) => e.item), now, 15).map((item) => all.find((e) => e.item === item));
  add('spotlight', 'En primer plano', spotlight.length ? spotlight : sorted(all));
  for (const section of LIBRARY_SECTIONS) add(section.key, section.label, sorted(all.filter((e) => e.section === section)));
  const used = new Set();
  for (const row of Object.values(GENRE_ROWS)) {
    row.genres.forEach((g) => used.add(g));
    add(row.key, row.key === 'terror' ? 'Terror' : row.title(), sorted(all.filter(({ item }) => (item.tmdb?.genres || []).some((g) => row.genres.includes(g)))));
  }
  const rest = [...new Set(all.flatMap(({ item }) => item.tmdb?.genres || []))].filter((g) => !used.has(g)).sort((a, b) => a.localeCompare(b, 'es'));
  for (const g of rest) add(`genre:${g}`, g, sorted(all.filter(({ item }) => (item.tmdb?.genres || []).includes(g))));
  return { all, rows };
}

export const CHRISTMAS_PAGE = 'navidad-de-cine';
export const CHRISTMAS_TITLE = 'Navidad de cine';
const christmasWords = /\b(navidad(?:es)?|naviden[oa]s?|nochebuena|christmas|xmas|papa noel|santa claus|noche de reyes)\b/;
const christmasClassics = /^(?:(?:solo en casa|mi pobre angelito|home alone)(?: [0-9]+(?: .*)?)?|(?:el |the )?grinch|(?:the )?polar express|love actually|klaus|elf)$/;
const christmasText = (value) => norm(value || '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function tagNames(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(tagNames);
  if (!value || typeof value !== 'object') return [];
  return [value.name, value.title, ...tagNames(value.keywords), ...tagNames(value.results)].filter(Boolean);
}

/** A local collection: only published movie records, recomputed as the catalogue changes. */
export function christmasMovies(items) {
  const matching = items.filter((item) => {
    if (item.kind === 'tv' || item.tmdb?.kind === 'tv') return false;
    const t = item.tmdb || {};
    const titles = [item.title, item.originalTitle, item.original_title, t.title, t.originalTitle, t.original_title];
    if (titles.some((title) => {
      const value = christmasText(title);
      return christmasWords.test(value) || christmasClassics.test(value);
    })) return true;
    return [item.overview, t.overview, ...tagNames(item.tags), ...tagNames(item.keywords),
      ...tagNames(t.tags), ...tagNames(t.keywords), ...tagNames(item.genres), ...tagNames(t.genres)].some((value) => christmasWords.test(christmasText(value)));
  });
  const seen = new Set();
  return matching.filter((item) => {
    if (!item.id) return true;
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

/**
 * The rows of a section page, in order: [{ key, title, kind, items }]. kind is 'poster', 'top' (big
 * numbers), 'big' (large posters) or 'continue' (filled by the page with what this browser left half watched).
 */
export function browseRows(section, items, { now = Date.now(), watchedIds = [], name = '' } = {}) {
  // kind 'horror': the dark banner of «Especial Halloween».
  const rows = [];
  const add = (key, title, list, kind = 'poster') => { if (kind === 'continue' || list.length) rows.push({ key, title, kind, items: list.slice(0, ROW_LIMIT) }); };
  const used = new Set();
  const genre = (row, kind = 'poster') => { row.genres.forEach((g) => used.add(g)); add(row.key, row.title(section), items.filter((item) => (item.tmdb?.genres || []).some((g) => row.genres.includes(g))).sort(byInterest), kind); };
  add('spanish', SPANISH_ROW[section.key] || `${section.label} españolas`, items.filter(isSpanish).sort(byInterest));
  add('today', 'Recomendaciones de hoy para ti', todaysPicks(items, watchedIds, madridDay(now)));
  add('continue', name ? `Seguir viendo para ${name}` : 'Seguir viendo', [], 'continue');
  const top = topItems(section.key, items);
  const topTitle = section.key === 'documentaries' ? documentaryTopTitle(top.length)
    : top.length > 1 ? `Las ${top.length} ${section.label.toLowerCase()} más populares de la semana` : `La ${section.one} más popular de la semana`;
  add('top', topTitle, top, 'top');
  // Movies offer horror through the category picker without a dedicated row.
  if (section.key === 'movies') {
    GENRE_ROWS.terror.genres.forEach(g => used.add(g));
    add('christmas', CHRISTMAS_TITLE, christmasMovies(items).sort(byInterest).slice(0, 12), 'christmas');
  } else genre(GENRE_ROWS.terror, 'horror');
  // Large posters: what arrived lately («Recién llegada») and series with a new episode, the newest first.
  add('new', 'Novedades en Calamar TV', freshTitles(items, now), 'big');
  genre(GENRE_ROWS.scifi);
  genre(GENRE_ROWS.comedy);
  for (const key of ['thriller', 'action', 'drama', 'crime', 'family', 'adventure', 'romance', 'mystery']) genre(GENRE_ROWS[key]);
  const counts = new Map();
  // «Documentales de documental» says nothing: the section's own genre has no row.
  for (const item of items) for (const g of item.tmdb?.genres || []) if (!used.has(g) && norm(g) !== norm(section.one)) counts.set(g, (counts.get(g) || 0) + 1);
  for (const [g] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')))
    add(`genre:${g}`, `${section.label} de ${g.toLocaleLowerCase('es')}`, items.filter((item) => (item.tmdb?.genres || []).includes(g)).sort(byInterest));
  return rows;
}

// ---- Especial Halloween ------------------------------------------------------------------------------
// From 1 October to 2 November (Madrid time) the home page has «Especial Halloween» with every horror
// title (TMDB genre «Terror») of films, series and documentaries; «Descubrir todo» opens #/halloween.
export const HALLOWEEN_PAGE = 'halloween';
export function halloweenOn(now = Date.now()) {
  const [, month, day] = madridDay(now).split('-').map(Number);
  return month === 10 || (month === 11 && day <= 2);
}
export const horrorTitles = (library) => everyItem(library).filter(({ item }) => (item.tmdb?.genres || []).includes('Terror'))
  .sort((a, b) => byInterest(a.item, b.item));

// ---- Public pages -------------------------------------------------------------------------------

function poster(el, item, cls = 'poster-art') {
  const fallback = () => el('span', { class: `${cls} poster-fallback` }, itemTitle(item));
  if (!item.tmdb?.poster) return fallback();
  const img = el('img', { class: cls, src: item.tmdb.poster, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(fallback()));
  return img;
}

/** Poster grid of a section, with a search box. */
const DAY = 86400000;
/** Released in the last 12 months (by its TMDB date; without one, a title of this year). */
export function isRecentRelease(item, now = Date.now()) {
  const at = Date.parse(item.tmdb?.released || '');
  if (Number.isFinite(at)) return at <= now && now - at <= 365 * DAY;
  return Number(itemYear(item)) === new Date(now).getFullYear();
}
/** «Recién llegada», as on Netflix: a title of this year that arrived in the library in the last month. */
export function isNewArrival(item, now = Date.now()) {
  const added = Date.parse(item.addedAt || '');
  return Number(itemYear(item)) === new Date(now).getFullYear() && Number.isFinite(added) && now - added <= 31 * DAY && added <= now + DAY;
}
export const LIBRARY_ORDERS = [['', 'Orden del catálogo'], ['added', 'Añadidas recientemente'], ['year', 'Más nuevas primero'], ['rating', 'Mejor valoradas'], ['name', 'Por nombre (A-Z)']];
/** The titles of a section that pass the filters: name, category, year, platform, «Estrenos» / «Recién llegadas», in an order. */
export function filterLibrary(items, { q = '', genre = '', year = '', platform = '', only = '', order = '' } = {}, now = Date.now()) {
  const text = foldSearchText(q).trim();
  const found = items.filter((item) => (!genre || (item.tmdb?.genres || []).includes(genre))
    && (!year || String(itemYear(item)) === String(year))
    && (!platform || (item.tmdb?.providers || []).includes(platform))
    && (only !== 'estrenos' || isRecentRelease(item, now))
    && (only !== 'nuevas' || isNewArrival(item, now))
    && (!text || foldSearchText(`${itemTitle(item)} ${item.title} ${(item.tmdb?.genres || []).join(' ')} ${(item.tmdb?.cast || []).map((c) => c.name).join(' ')}`).includes(text)));
  const by = { added: (a, b) => String(b.addedAt || '').localeCompare(String(a.addedAt || '')),
    year: (a, b) => (Number(itemYear(b)) || 0) - (Number(itemYear(a)) || 0),
    rating: (a, b) => (b.tmdb?.rating || 0) - (a.tmdb?.rating || 0),
    name: (a, b) => itemTitle(a).localeCompare(itemTitle(b), 'es') }[order];
  return by ? [...found].sort(by) : found;
}

/** The home page search: films, series and documentaries whose title, category or cast match, by section. */
export function librarySearch(library, q, size = 30) {
  if (!foldSearchText(q).trim()) return [];
  return LIBRARY_SECTIONS.flatMap((section) => filterLibrary((library?.sections?.[section.key] || []).filter((item) => !unidentifiedItem(item)), { q })
    .map((item) => ({ section, item }))).slice(0, size);
}

/** A poster of a row: «TOP 10» in the corner for the weekly top and «Recién llegada» under it, as on Netflix. */
export function browseCard(el, section, item, { big = false } = {}) {
  return el('a', { class: `poster-card browse-card${big ? ' big' : ''}`, href: itemPath(section, item), title: itemTitle(item), 'aria-label': itemTitle(item) },
    el('span', { class: 'poster-frame' }, poster(el, item),
      item.trend > 0 ? el('span', { class: 'poster-top', 'aria-hidden': 'true' }, el('small', {}, 'TOP'), el('b', {}, '10')) : null,
      posterLabel(item) ? el('span', { class: 'poster-new' }, posterLabel(item)) : null));
}

/**
 * A section page. Without filters, rows as on Netflix (browseRows); with a category, a search or any
 * filter, the poster grid of the titles that pass. `watching` are this browser's «Continuar viendo»
 * entries, `name` the signed-in user's first name.
 */
export function libraryPage(el, section, library, { watching = [], name = '', open = () => {}, remove = () => {}, platforms: platformSettings = [], recommendations = [] } = {}) {
  const items = library.sections[section.key] || [];
  const query = el('input', { type: 'search', placeholder: `Buscar en ${section.label.toLowerCase()}`, 'aria-label': `Buscar en ${section.label.toLowerCase()}` });
  const body = el('div', { class: 'browse-body' });
  const select = (label, all, values) => el('select', { 'aria-label': label }, [['', all], ...values.map((v) => (Array.isArray(v) ? v : [v, v]))].map(([value, text]) => el('option', { value }, text)));
  // Filters: TMDB genre, year, platform where it can be watched (in Spain), releases and new arrivals, and an order.
  const genres = [...new Set(items.flatMap((item) => item.tmdb?.genres || []))].sort((a, b) => a.localeCompare(b, 'es'));
  const years = [...new Set(items.map((item) => Number(itemYear(item))).filter(Boolean))].sort((a, b) => b - a);
  const platforms = [...new Set(items.flatMap((item) => item.tmdb?.providers || []))].sort((a, b) => a.localeCompare(b, 'es'));
  const picker = select('Categoría', 'Todas las categorías', genres);
  picker.classList.add('browse-category');
  const yearPicker = select('Año', 'Todos los años', years.map(String));
  const platformPicker = select('Plataforma', 'Todas las plataformas', platforms);
  const orderPicker = el('select', { 'aria-label': 'Ordenar' }, LIBRARY_ORDERS.map(([value, text]) => el('option', { value }, text)));
  let only = '';
  const chip = (value, text) => el('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    only = only === value ? '' : value;
    for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b.dataset.only === only));
    draw();
  }, 'data-only': value }, text);
  const chips = el('div', { class: 'chips library-chips', role: 'group', 'aria-label': 'Mostrar' }, chip('estrenos', 'Estrenos'), chip('nuevas', 'Recién llegadas'));
  const filters = el('div', { class: 'browse-filters', hidden: true },
    el('div', { class: 'library-filters' }, el('label', { class: 'search library-search' }, query),
      years.length > 1 ? el('label', { class: 'library-genre' }, yearPicker) : null,
      platforms.length ? el('label', { class: 'library-genre' }, platformPicker) : null,
      el('label', { class: 'library-genre' }, orderPicker)), chips);
  const toggle = el('button', { class: 'browse-toggle', type: 'button', 'aria-expanded': 'false', onclick: () => {
    filters.hidden = !filters.hidden;
    toggle.setAttribute('aria-expanded', String(!filters.hidden));
    if (!filters.hidden) query.focus();
  } }, '🔍 Buscar y filtrar');
  const watchedIds = watching.filter((entry) => entry.page === section.page).map((entry) => entry.item);
  const rows = () => [...heroSlider(el, section, heroTitles(items)), ...platformButtons(el, platformsOf(items, platformSettings)), ...browseRows(section, items, { watchedIds, name }).flatMap((row) => {
    if (row.kind === 'continue') {
      const picks = recommendations.filter(entry => entry.section.key === section.key).slice(0, 15);
      const recommended = picks.length ? [el('div', { class: 'section-head' }, el('h2', {}, 'Recomendado para ti')),
        el('div', { class: 'rail browse-rail' }, picks.map(({ item }) => browseCard(el, section, item)))] : [];
      const mine = watching.filter((entry) => entry.page === section.page);
      return [...recommended, ...(mine.length ? continueRow(el, mine, { open, remove }, row.title) : [])];
    }
    if (row.kind === 'top') return topRow(el, row.items.map((item) => ({ section, item })), '', row.title);
    if (row.kind === 'christmas') return christmasBanner(el, section, row.items);
    if (row.kind === 'horror') return horrorBanner(el, row.title, row.items.map((item) => ({ section, item })), { onclick: (event) => {
      // «Descubrir todo»: every horror title of this section, as when «Terror» is chosen in the categories.
      event.preventDefault();
      picker.value = [...picker.options].some((o) => o.value === 'Terror') ? 'Terror' : '';
      draw();
      picker.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } });
    return [el('div', { class: 'section-head' }, el('h2', {}, row.title)),
      el('div', { class: `rail browse-rail${row.kind === 'big' ? ' big-rail' : ''}` }, row.items.map((item) => browseCard(el, section, item, { big: row.kind === 'big' })))];
  })];
  const draw = () => {
    const filtered = query.value.trim() || picker.value || yearPicker.value || platformPicker.value || only || orderPicker.value;
    if (!filtered) {
      body.replaceChildren(...(items.length ? rows() : [el('p', { class: 'status' }, `Todavía no hay ${section.label.toLowerCase()}.`)]));
      return;
    }
    const found = filterLibrary(items, { q: query.value, genre: picker.value, year: yearPicker.value, platform: platformPicker.value, only, order: orderPicker.value });
    const grid = el('div', { class: 'poster-grid' }, found.map((item) => el('a', { class: 'poster-card', href: itemPath(section, item), title: itemTitle(item) },
      el('span', { class: 'poster-frame' }, poster(el, item), item.tmdb?.rating ? el('span', { class: 'poster-rating' }, `★ ${item.tmdb.rating.toLocaleString('es-ES')}`) : null,
        posterLabel(item) ? el('span', { class: 'poster-new' }, posterLabel(item)) : null),
      el('span', { class: 'name' }, itemTitle(item)),
      el('span', { class: 'sub' }, [itemYear(item), item.kind === 'tv' ? `${item.episodes.length} capítulos` : ''].filter(Boolean).join(' · ')))));
    if (!found.length) grid.append(el('p', { class: 'status' }, picker.value || yearPicker.value || platformPicker.value || only ? (query.value.trim() ? 'No hay títulos con ese nombre y esos filtros.' : 'No hay títulos con esos filtros.') : 'No hay títulos con ese nombre.'));
    body.replaceChildren(el('div', { class: 'section-head' }, el('h2', {}, picker.value || 'Resultados'), el('span', {}, found.length === 1 ? '1 título' : `${found.length} títulos`)), grid);
  };
  query.addEventListener('input', draw);
  for (const control of [picker, yearPicker, platformPicker, orderPicker]) control.addEventListener('change', draw);
  draw();
  return [el('div', { class: 'browse-head' }, el('h1', { class: 'browse-title' }, section.label),
    el('div', { class: 'browse-controls' }, genres.length ? el('label', { class: 'browse-select' }, picker) : null, toggle)),
    filters, body];
}

/** The tagline of a slide: «Nuevo episodio disponible», «Recién llegada», «Nº 1 de la semana»… */
function heroTagline(item) {
  const label = posterLabel(item);
  if (label === 'Nuevo episodio') return 'Nuevo episodio disponible';
  if (label) return label;
  return item.trend > 0 ? `Nº ${item.trend} de la semana` : '';
}

/**
 * The slider at the top of a section, as on Disney+: big cards (the poster on a phone, the backdrop on a
 * wide screen) that move by themselves every six seconds and can be swiped.
 */
export function heroSlider(el, section, items, sectionFor = () => section) {
  if (!items.length) return [];
  const track = el('div', { class: 'browse-hero-track', role: 'list' }, items.map((item) => {
    const meta = [itemYear(item), (item.tmdb?.genres || [])[0]].filter(Boolean).join(' • ');
    const art = (src, cls) => (src ? el('img', { class: cls, src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null);
    return el('a', { class: 'browse-hero-slide', role: 'listitem', href: itemPath(sectionFor(item), item), 'aria-label': itemTitle(item) },
      art(item.tmdb?.poster || item.tmdb?.backdrop, 'hero-poster') || el('span', { class: 'hero-poster poster-fallback' }, itemTitle(item)),
      art(item.tmdb?.backdrop || item.tmdb?.poster, 'hero-backdrop'),
      el('span', { class: 'browse-hero-text' }, el('b', {}, itemTitle(item)), heroTagline(item) ? el('span', { class: 'browse-hero-tag' }, heroTagline(item)) : null,
        meta ? el('span', { class: 'browse-hero-meta' }, meta) : null));
  }));
  const host = el('section', { class: 'browse-hero', 'aria-label': `Destacadas de ${section.label.toLowerCase()}` }, track);
  // Moves on every six seconds while the page is on screen, unless the viewer is touching or pointing at it.
  let busy = false;
  for (const [name, value] of [['pointerenter', true], ['pointerleave', false], ['touchstart', true], ['touchend', false], ['focusin', true], ['focusout', false]])
    host.addEventListener(name, () => { busy = value; }, { passive: true });
  if (items.length > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const timer = setInterval(() => {
      if (!host.isConnected) { clearInterval(timer); return; }
      if (busy || document.hidden) return;
      const slide = track.firstElementChild?.getBoundingClientRect().width || track.clientWidth;
      const end = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
      track.scrollTo({ left: end ? 0 : track.scrollLeft + slide, behavior: 'smooth' });
    }, 6000);
  }
  return [host];
}

/** The platform buttons under the slider (logo from TMDB, or its name), each opening the platform's page. */
export function platformButtons(el, platforms) {
  if (!platforms.length) return [];
  return [el('nav', { class: 'platform-buttons', 'aria-label': 'Plataformas' }, platforms.map((p) => el('a', { class: 'platform-button', href: platformPath(p.name), title: p.name, 'aria-label': p.name },
    p.logo ? el('img', { src: p.logo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, el('span', {}, p.name))))];
}

/**
 * A platform's page, as on Disney+ (Marvel): the platform's logo over the backdrop of one of its titles
 * (a different one, at random, every time) and its titles in rows: «En primer plano», by section and by genre.
 */
export function platformPage(el, library, name, random = Math.random, settings = []) {
  const { all, rows } = platformRows(library, name);
  const own = Array.isArray(settings) ? settings.find((s) => s?.name === name)?.logo : '';
  const logo = own || all.map(({ item }) => item.tmdb?.logos?.[name]).find(Boolean);
  const backdrops = all.map(({ item }) => item.tmdb?.backdrop).filter(Boolean);
  const backdrop = backdrops[Math.floor(random() * backdrops.length)];
  const nodes = [el('section', { class: 'platform-hero', style: backdrop ? `--platform-art:url("${backdrop.replace(/"/g, '%22')}")` : null },
    logo ? el('img', { class: 'platform-hero-logo', src: logo, alt: '', referrerpolicy: 'no-referrer' }) : null,
    el('h1', {}, name), el('p', {}, all.length === 1 ? '1 título' : `${all.length} títulos`))];
  for (const row of rows) nodes.push(el('div', { class: 'section-head' }, el('h2', {}, row.title)),
    el('div', { class: 'rail browse-rail' }, row.entries.map(({ section, item }) => browseCard(el, section, item))));
  if (!all.length) nodes.push(el('p', { class: 'status' }, `Todavía no hay títulos de ${name}.`));
  return nodes;
}

function christmasBanner(el, section, items) {
  return [el('section', { class: 'christmas-banner', 'aria-label': CHRISTMAS_TITLE },
    el('p', { class: 'christmas-kicker' }, 'Colección especial'),
    el('h2', {}, CHRISTMAS_TITLE),
    el('div', { class: 'rail browse-rail' }, items.map((item) => browseCard(el, section, item))),
    el('a', { class: 'btn christmas-all', href: `#/${CHRISTMAS_PAGE}` }, 'Ver todas'))];
}

/** Unlike the preview rail, the collection page does not cap the number of matches. */
export function christmasPage(el, library) {
  const section = LIBRARY_SECTIONS[0];
  const items = christmasMovies(library?.sections?.movies || []).sort((a, b) => itemTitle(a).localeCompare(itemTitle(b), 'es'));
  return [el('section', { class: 'christmas-banner christmas-page' },
    el('a', { class: 'ghost', href: `#/${section.page}` }, '‹ Películas'),
    el('p', { class: 'christmas-kicker' }, 'Colección especial'),
    el('h1', {}, CHRISTMAS_TITLE),
    el('p', {}, items.length === 1 ? '1 película' : `${items.length} películas`)),
    items.length ? el('div', { class: 'poster-grid' }, items.map((item) => browseCard(el, section, item)))
      : el('p', { class: 'status' }, 'Todavía no hay películas navideñas en el catálogo.')];
}

/** «Especial Halloween»: every horror title of the library, by section. */
export function halloweenPage(el, library) {
  const found = horrorTitles(library);
  const nodes = [el('div', { class: 'halloween-banner page' }, el('p', { class: 'halloween-kicker' }, 'Colección de terror'), el('h1', {}, 'Especial Halloween'),
    el('p', {}, found.length === 1 ? '1 título para pasar miedo' : `${found.length} títulos para pasar miedo`))];
  for (const section of LIBRARY_SECTIONS) {
    const mine = found.filter((f) => f.section === section);
    if (!mine.length) continue;
    nodes.push(el('div', { class: 'section-head' }, el('h2', {}, section.label), el('span', {}, String(mine.length))),
      el('div', { class: 'poster-grid' }, mine.map(({ item }) => browseCard(el, section, item))));
  }
  if (!found.length) nodes.push(el('p', { class: 'status' }, 'Todavía no hay películas ni series de terror.'));
  return nodes;
}

/** The home page block of «Especial Halloween»: a dark banner with the horror titles and «Descubrir todo». */
export function halloweenRow(el, library) {
  return horrorBanner(el, 'Especial Halloween', horrorTitles(library), { href: `#/${HALLOWEEN_PAGE}` });
}

/** The dark horror banner (Especial Halloween, and the horror row of each section): titles and «Descubrir todo». */
export function horrorBanner(el, title, entries, { href = '#', onclick = null } = {}) {
  if (!entries.length) return [];
  const backdrop = entries.find(({ item }) => item.tmdb?.backdrop)?.item.tmdb.backdrop;
  return [el('section', { class: 'halloween-banner', 'aria-label': title, style: backdrop ? `--halloween-art:url("${backdrop.replace(/"/g, '%22')}")` : null },
    el('p', { class: 'halloween-kicker' }, 'Colección de terror'), el('h2', {}, title),
    el('div', { class: 'rail browse-rail' }, entries.slice(0, ROW_LIMIT).map(({ section, item }) => browseCard(el, section, item))),
    el('a', { class: 'halloween-all', href, onclick }, 'Descubrir todo'))];
}


/**
 * «Similares»: other titles of the same section that share genres with this one, the closest first
 * (then the best rated); without any in common, the best rated of the section.
 */
const MINOR_WORDS = new Set(['el', 'la', 'los', 'las', 'lo', 'un', 'una', 'de', 'del', 'y', 'the', 'a', 'an', 'of', 'and']);
const plainTitle = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** A title's saga name: before «:», «,» or « - », without its number («Torrente 2: Misión en Marbella» → «torrente»). */
export function sagaName(title) {
  return plainTitle(title).split(/\s*[:,(]\s*|\s+[-–—]\s+/)[0]
    .replace(/\s+(?:\d{1,2}|[ivx]{1,5}|parte\s+\d+|part\s+\d+)$/i, '').replace(/[^a-z0-9ñ ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
const leadWords = (title) => plainTitle(title).replace(/[^a-z0-9ñ ]+/g, ' ').split(/\s+/).filter((w) => w && !MINOR_WORDS.has(w));
/** How close two titles are: 2 the same saga, 1 the same first words («Harry Potter y…»), 0 unrelated. */
export function titleRelation(a, b) {
  const sa = sagaName(a), sb = sagaName(b);
  if (sa && sa === sb) return 2;
  const wa = leadWords(a), wb = leadWords(b);
  if (wa.length > 1 && wb.length > 1 && wa[0] === wb[0] && wa[1] === wb[1]) return 1;
  if ((sa && sa.length >= 4 && wb[0] === sa) || (sb && sb.length >= 4 && wa[0] === sb)) return 1;
  return 0;
}

/**
 * Behind «Elige tu perfil»: the weekly top of films and series one after the other (N.º 1 de películas, N.º 1 de
 * series, N.º 2…) and the best rated documentaries, with an image. { title, image, label } each, at most `size`.
 */
export function gateSlides(library, size = 12) {
  const art = (item) => item.tmdb?.backdrop || item.tmdb?.poster || '';
  const tops = [['movies', 'películas'], ['series', 'series']].map(([key, what]) => libraryTop(library, key)
    .filter(({ item }) => art(item)).map(({ item }, i) => ({ title: itemTitle(item), image: art(item), label: `N.º ${i + 1} en ${what} hoy` })));
  const docs = (library?.sections?.documentaries || []).filter((item) => art(item) && !unidentifiedItem(item))
    .sort((a, b) => (b.tmdb?.rating || 0) - (a.tmdb?.rating || 0))
    .slice(0, 3).map((item) => ({ title: itemTitle(item), image: art(item), label: 'Documental destacado' }));
  const out = [];
  for (let i = 0; out.length < size && (i < tops[0].length || i < tops[1].length); i++) {
    if (tops[0][i]) out.push(tops[0][i]);
    if (tops[1][i] && out.length < size) out.push(tops[1][i]);
    if (i === 1) out.push(...docs.slice(0, Math.max(0, size - out.length)));
  }
  if (!out.length) out.push(...docs);
  return out.slice(0, size);
}

/**
 * «Recomendado para ti»: the categories of what the profile watches (+1 each title left half watched or seen),
 * likes (+2) and dislikes (-2) weigh every title it has not watched yet; the best rated break ties.
 * `seen` and `rated` are { page, item, value? } entries; returns { section, item } entries.
 */
export function recommendedTitles(library, { seen = [], rated = [] } = {}, size = 20) {
  const all = everyItem(library).filter(({ item }) => !unidentifiedItem(item));
  const find = ({ page, item }) => all.find(({ section, item: i }) => section.page === page && i.id === item);
  const weight = new Map(), skip = new Set();
  const add = (entry, amount) => {
    const found = find(entry);
    if (!found) return;
    skip.add(found.item.id);
    for (const g of found.item.tmdb?.genres || []) weight.set(g, (weight.get(g) || 0) + amount);
  };
  for (const entry of seen) add(entry, 1);
  for (const entry of rated) add(entry, entry.value > 0 ? 2 : -2);
  if (![...weight.values()].some((w) => w > 0)) return [];
  const score = (item) => (item.tmdb?.genres || []).reduce((sum, g) => sum + (weight.get(g) || 0), 0);
  return all.filter(({ item }) => !skip.has(item.id)).map((entry) => [entry, score(entry.item)]).filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || (b[0].item.tmdb?.rating || 0) - (a[0].item.tmdb?.rating || 0)).slice(0, size).map(([entry]) => entry);
}

/** «Similares»: first the same saga or a very close title (all of «Torrente»), then the titles sharing genres. */
export function similarTitles(library, section, item, size = 12) {
  const genres = new Set(item.tmdb?.genres || []);
  const name = item.tmdb?.title || item.title;
  const others = (library?.sections?.[section.key] || []).filter((other) => other.id !== item.id);
  const scored = others.map((other) => [other, titleRelation(name, other.tmdb?.title || other.title), (other.tmdb?.genres || []).filter((g) => genres.has(g)).length]);
  const close = scored.filter(([, saga, n]) => saga > 0 || n > 0);
  return (close.length ? close : scored).sort((a, b) => b[1] - a[1] || b[2] - a[2] || (b[0].tmdb?.rating || 0) - (a[0].tmdb?.rating || 0)).slice(0, size).map(([other]) => other);
}

const hasPremiereDate = (episode, today = madridDay()) => episodePremiereWindow(episode, today) && episode.aired >= today;
export const isUpcomingEpisode = (episode, today = madridDay()) => hasPremiereDate(episode, today) && episode.aired > today;
const hasEpisodeVideo = episode => !!(episode?.id && episode.url?.trim());
export const episodeAvailable = (episode, today = madridDay()) => hasEpisodeVideo(episode) && !isUpcomingEpisode(episode, today);

export function listedEpisodes(item, today = madridDay()) {
  const numbered = episode => `${episode.season}/${episode.episode}`;
  const episodes = new Map((item.episodes || []).map(episode => [numbered(episode), episode]));
  for (const entry of [item.tmdb?.lastEpisode, ...(item.tmdb?.upcoming || []), item.tmdb?.nextEpisode]) {
    if (!episodePremiereWindow(entry, today)) continue;
    const key = numbered(entry);
    const linked = episodes.get(key);
    episodes.set(key, linked?.id ? { ...linked, aired: entry.aired } : entry);
  }
  return [...episodes.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function nextPremiere(episodes, today = madridDay()) {
  return episodes.filter(e => hasPremiereDate(e, today)).sort((a, b) => a.aired.localeCompare(b.aired) || a.season - b.season || (a.episode || 0) - (b.episode || 0))[0];
}

const releaseDate = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const formattedRelease = aired => releaseDate.format(new Date(aired + 'T00:00:00Z'));
export function episodePremiereLabel(episode, today = madridDay()) {
  if (!episodePremiereWindow(episode, today)) return '';
  if (episode.aired === today) return hasEpisodeVideo(episode) ? 'Estrenado Hoy' : 'Estreno Hoy';
  return episode.aired < today ? 'Estrenado Ayer' : `Estreno el ${formattedRelease(episode.aired)}`;
}

function episodePremiereBadge(el, episode, today) {
  const label = episodePremiereLabel(episode, today);
  return label ? el('time', { class: 'episode-state upcoming', datetime: episode.aired }, label) : null;
}

function nextSeasonPremiere(item, episodes, today) {
  const premieres = new Map(episodes.filter(e => e.season > 1 && e.episode === 1 && hasPremiereDate(e, today))
    .map(e => [e.season, e]));
  for (const season of item.tmdb?.seasonPremieres || [])
    if (season?.season > 1 && hasPremiereDate(season, today)) premieres.set(season.season, season);
  return nextPremiere([...premieres.values()], today);
}
const watchedEpisode = (history, episode) => Number.isFinite(history?.watched?.[episode.id]);
const latestEpisodeProgress = (episodes, saved) => episodes.map(e => [e, saved(e.id)])
  .filter(([, state]) => state).sort((a, b) => (b[1].at || 0) - (a[1].at || 0))[0];

export function defaultEpisodeSeason(item, saved, history) {
  const episodes = listedEpisodes(item);
  const started = latestEpisodeProgress(episodes, saved);
  const recent = episodes.find(e => e.id && e.id === history?.recent?.episode);
  if (recent && (!started || (history.recent.at || 0) > (started[1].at || 0))) return recent.season;
  return started?.[0].season ?? episodes[0]?.season;
}

/** Resume the episode in progress, or offer the first one the profile has not finished. */
export function resumeEpisode(item, saved = () => null, history = {}, today = madridDay()) {
  const episodes = listedEpisodes(item, today).filter(episode => episodeAvailable(episode, today));
  const started = latestEpisodeProgress(episodes, saved);
  if (started && (!watchedEpisode(history, started[0]) || (started[1].at || 0) > history.watched[started[0].id])) return started[0];
  return episodes.find(episode => !watchedEpisode(history, episode)) || episodes[0] || null;
}

/**
 * A cinematic title page with playback actions, synopsis, episodes, suggestions and credits.
 */
export function libraryDetail(el, section, library, item, play, saved = () => null, initialSeason = null, extras = [], history = {}) {
  const info = item.tmdb || {};
  const overview = info.overview?.trim();
  const title = itemTitle(item);
  const trailer = trailerId(item);
  const series = item.kind === 'tv';
  const today = madridDay();
  const episodes = series ? listedEpisodes(item, today) : [];
  const newSeason = series ? nextSeasonPremiere(item, episodes, today) : null;
  const premiere = newSeason || nextPremiere(episodes, today);
  const seasons = [...new Set(episodes.map(e => e.season))];
  let chosen = seasons.includes(initialSeason) ? initialSeason : defaultEpisodeSeason(item, saved, history);
  const facts = [itemYear(item), series ? (seasons.length === 1 ? '1 temporada' : `${seasons.length} temporadas`) : info.runtime ? `${info.runtime} min` : '',
    (info.genres || []).slice(0, 2).join(', ')].filter(Boolean).join(' · ');
  const brand = (info.providers || [])[0];
  // «Reproducir»: the film, or the episode of the series left half watched most recently (else the first).
  let action;
  if (series) {
    const next = resumeEpisode(item, saved, history);
    const progress = next && saved(next.id);
    const left = progress && (!watchedEpisode(history, next) || progress.at > history.watched[next.id]) ? progress : null;
    action = next ? el('div', { class: 'library-actions' },
      el('button', { class: 'btn lg title-play', type: 'button', onclick: () => play(item, next, false) },
        left ? `▶ Continuar T${next.season}:E${next.episode} · ${clock(left.position)}` : `▶ Reproducir T${next.season}:E${next.episode}`), bar(el, left)) : null;
  } else action = playButtons(el, saved(item.id), (restart) => play(item, null, restart));
  // «Protagonizada por: a, b, c… más»: «más» shows everyone.
  const cast = (info.cast || []).map((c) => c.name).filter(Boolean);
  const starring = cast.length ? el('p', { class: 'title-credit cast-list' }, el('b', {}, 'Protagonizada por: '), cast.slice(0, 3).join(', ')) : null;
  if (starring && cast.length > 3) {
    const more = el('button', { class: 'link-button', type: 'button', onclick: () => { starring.replaceChildren(el('b', {}, 'Protagonizada por: '), cast.join(', ')); } }, 'más');
    starring.append('… ', more);
  }
  const creators = (info.creators || []).filter(Boolean);
  const share = el('button', { class: 'title-action', type: 'button', 'aria-label': 'Compartir', title: 'Compartir', onclick: async () => {
    const url = libraryShareUrl(section.page, item.id);
    try {
      if (navigator.share) await navigator.share({ title, url });
      else { await navigator.clipboard.writeText(url); share.setAttribute('aria-label', 'Enlace copiado'); share.title = 'Enlace copiado'; }
    } catch {}
  } }, uiIcon('share', el), el('span', { class: 'title-action-label' }, 'Compartir'));
  const trailerButton = trailer ? el('button', { class: 'title-action', type: 'button', title: 'Tráiler', onclick: () => {
    open('trailers');
    panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } }, uiIcon('trailer', el), el('span', { class: 'title-action-label' }, 'Tráiler')) : null;
  const premiereBadge = premiere ? el('p', { class: 'title-premiere' }, ...(newSeason
        ? [el('strong', {}, `Temporada ${newSeason.season}`), ' el ', el('time', { datetime: newSeason.aired }, formattedRelease(newSeason.aired))]
        : premiere.aired === today
          ? [el('strong', {}, el('time', { datetime: premiere.aired }, episodePremiereLabel(premiere, today))), ` · T${premiere.season}:E${premiere.episode}`]
          : [el('strong', {}, 'Próximo estreno'), ` · T${premiere.season}:E${premiere.episode} · `, el('time', { datetime: premiere.aired }, episodePremiereLabel(premiere, today))])) : null;
  const head = el('section', { class: 'title-page' },
    el('div', { class: 'title-backdrop', 'aria-hidden': 'true' },
      info.backdrop ? el('img', { src: info.backdrop, alt: '', referrerpolicy: 'no-referrer' }) : poster(el, item, 'library-poster')),
    el('a', { class: 'library-back title-back', href: `#/${section.page}`, 'aria-label': `Volver a ${section.label}` }, '‹'),
    el('div', { class: 'title-body' },
      el('div', { class: 'title-heading' },
        brand ? el('p', { class: 'title-brand' }, info.logos?.[brand] ? el('img', { class: 'title-platform-logo', src: info.logos[brand], alt: brand, referrerpolicy: 'no-referrer', onerror: (event) => { event.target.replaceWith(brand); } }) : brand) : null,
        el('h1', {}, info.titleLogo ? el('img', { class: 'title-logo', src: info.titleLogo, alt: title, referrerpolicy: 'no-referrer',
          onerror: (event) => event.target.replaceWith(title) }) : title)),
      el('div', { class: 'title-controls' },
        el('div', { class: 'title-actions', role: 'group', 'aria-label': 'Opciones del título' }, trailerButton, extras, share),
        action),
      el('div', { class: 'title-summary' },
        premiereBadge,
        overview ? el('p', { class: 'library-overview' }, overview) : null,
        facts ? el('p', { class: 'library-facts' }, facts) : null)));
  // The tabs.
  const panel = el('div', { class: 'title-panel' });
  const tabs = [];
  if (series) tabs.push(['episodes', 'Episodios', () => {
    const picker = el('select', { class: 'season-picker', 'aria-label': 'Temporada' }, seasons.map((s) => el('option', { value: String(s) }, `Temporada ${s}`)));
    picker.value = String(chosen);
    const list = el('div', { class: 'episode-list' });
    const draw = () => list.replaceChildren(...episodes.filter(e => e.season === chosen).map(e => {
      const upcoming = !episodeAvailable(e, today), watched = !upcoming && watchedEpisode(history, e);
      const badge = episodePremiereBadge(el, e, today);
      return el(upcoming ? 'div' : 'a', { class: upcoming ? 'episode episode-upcoming' : 'episode', href: upcoming ? null : episodePath(section, item, e) },
        el('span', { class: 'episode-art' }, e.still ? el('img', { class: 'episode-still', src: e.still, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('span', { class: 'episode-still episode-number' }, episodeLabel(e)),
          upcoming ? null : el('span', { class: 'episode-play-icon', 'aria-hidden': 'true' }, '▶'), upcoming || watched ? null : bar(el, saved(e.id))),
        el('span', { class: 'episode-text' }, el('b', {}, e.name ? `${e.episode}. ${e.name}` : episodeLabel(e)), badge,
          watched ? el('span', { class: 'episode-state seen' }, '✓ Visto') : null, e.runtime ? el('small', {}, `${e.runtime} min`) : null),
        e.overview ? el('span', { class: 'episode-overview' }, e.overview) : null);
    }));
    picker.addEventListener('change', () => { chosen = Number(picker.value); draw(); });
    draw();
    return [el('label', { class: 'browse-select season-select' }, picker), list];
  }]);
  tabs.push(['similar', 'Sugerencias', () => {
    const found = similarTitles(library, section, item);
    return found.length ? [el('div', { class: 'poster-grid similar-grid' }, found.map((other) => browseCard(el, section, other)))] : [el('p', { class: 'status' }, 'Todavía no hay títulos parecidos.')];
  }]);
  tabs.push(['trailers', 'Extras', () => {
    if (!trailer) return [el('p', { class: 'status' }, 'Este título no tiene tráiler en español.')];
    const frame = el('iframe', { src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer)}?rel=0`, title: `Tráiler de ${itemTitle(item)}`,
      allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen', allowfullscreen: true, loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin' });
    const controls = el('div', { class: 'trailer-timer' });
    const timer = playbackTimer(controls, () => { frame.src = frame.src; });
    const trailerPlayer = el('div', { class: 'title-trailer' }, frame);
    return timer ? [trailerPlayer, controls] : [trailerPlayer];
  }]);
  tabs.push(['details', 'Detalles', () => [
    info.rating ? el('p', { class: 'title-credit' }, `★ ${info.rating.toLocaleString('es-ES')}${info.votes ? ` (${info.votes.toLocaleString('es-ES')} votos)` : ''}`) : null,
    starring,
    creators.length ? el('p', { class: 'title-credit' }, el('b', {}, series ? 'Creada por: ' : 'Dirigida por: '), creators.join(', ')) : null,
    info.genres?.length ? el('p', { class: 'title-credit' }, el('b', {}, 'Géneros: '), info.genres.join(', ')) : null,
    !series ? soundNote(el, item.file, item.url) : null,
  ].filter(Boolean)]);
  const bar_ = el('div', { class: 'title-tabs', role: 'tablist' });
  const open = (key) => {
    for (const b of bar_.children) b.setAttribute('aria-selected', String(b.dataset.tab === key));
    panel.replaceChildren(...tabs.find(([k]) => k === key)[2]());
  };
  for (const [key, label] of tabs) bar_.append(el('button', { class: 'title-tab', type: 'button', role: 'tab', 'data-tab': key, onclick: () => open(key) }, label));
  open(series ? 'episodes' : 'similar');
  return [head, bar_, panel];
}

/** Browsers often play MKV/AVI without sound (AC3/DTS audio); the app plays them with sound. */
const soundNote = (el, file, url) => webPlayback(url).compatibility
  ? el('p', { class: 'note library-sound' }, 'Si el vídeo no se oye bien, elige Modo compatible en Fuentes.')
  : /\.(mkv|avi|mov|wmv|flv|mpg|mpeg|m2ts|vob)$/i.test(file || '')
  ? el('p', { class: 'note library-sound' }, 'Si el navegador no reproduce el vídeo o su audio, prueba a abrirlo en la app Calamar TV.') : null;

/** «▶ Ver», or «▶ Continuar · 12:34» and «Desde el principio» when it was left half watched. */
function playButtons(el, saved, play) {
  if (!saved) return el('div', { class: 'library-actions' }, el('button', { class: 'btn lg', type: 'button', onclick: () => play(false) }, '▶ Reproducir'));
  return el('div', { class: 'library-actions' },
    el('button', { class: 'btn lg', type: 'button', onclick: () => play(false) }, `▶ Continuar · ${clock(saved.position)}`),
    el('button', { class: 'btn secondary lg', type: 'button', onclick: () => play(true) }, '↺ Desde el principio'), bar(el, saved));
}

/** An episode's own page: its image, «Capítulo N», its name and synopsis, and the play button. */
export function libraryEpisode(el, section, item, episode, play, saved = () => null, history = {}) {
  const info = item.tmdb || {};
  const image = episode.still || info.backdrop || '';
  const next = nextEpisode(item, episode);
  const today = madridDay();
  const upcoming = !episodeAvailable(episode, today);
  return [el('section', { class: 'library-hero episode-hero', style: image ? `--backdrop:url("${image.replace(/"/g, '')}")` : null },
    el('div', { class: 'library-info' },
      el('a', { class: 'library-back', href: `#/${section.page}/${encodeURIComponent(item.id)}/temporada/${episode.season}` }, `‹ ${itemTitle(item)}`),
      el('p', { class: 'library-facts' }, `${itemTitle(item)} · ${seasonLabel(episode)}`),
      el('h1', {}, episodeTitle(episode)),
      el('p', { class: 'library-overview' }, episode.overview || info.overview || 'Sin descripción.'),
      episodePremiereBadge(el, episode, today),
      !upcoming && watchedEpisode(history, episode) ? el('span', { class: 'episode-state seen' }, '✓ Visto') : null,
      upcoming ? null : playButtons(el, saved(episode.id), (restart) => play(item, episode, restart)), upcoming ? null : soundNote(el, episode.file, episode.url),
      next ? el('a', { class: 'episode-next', href: episodePath(section, item, next) }, `Siguiente: ${seasonLabel(next)} · ${episodeTitle(next)} ›`) : null))];
}

// ---- Administration ---------------------------------------------------------------------------

/** A link the web or the app can play: LuluStream, or a direct HTTPS video (MP4, HLS…). */
export { luluPublicLinks };

export const validVideoLink = (url) => !!lulustreamEmbed(url) || (/^https:\/\//.test(String(url).trim()) && webPlayback(String(url).trim()).ok);

/**
 * The «Pelis y series» admin section: search a title in TMDB, choose it and paste its video link (for a
 * series, the link of every episode of the chosen season). Everything is saved to Firestore and can be
 * edited later. `readSettings`/`saveSettings` keep the TMDB key private; `publish` writes the library.
 */
export function libraryAdmin(el, { visible, setVisible, field, readSettings, saveSettings, publish, privateDriveToken, driveImportPreview = false, unidentified = false, unidentifiedSection = '' }) {
  const status = el('p', { class: 'note', role: 'status' });
  const say = (text, error = false) => { status.textContent = text; status.className = error ? 'error' : 'note'; };
  const toggle = el('input', { type: 'checkbox', checked: visible });
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    try { await setVisible(toggle.checked); say(toggle.checked ? 'Publicado: Películas, Series y Documentales aparecen en el menú para todos.' : 'Oculto para los usuarios: solo tú, como administrador, los sigues viendo.'); }
    catch (error) { toggle.checked = !toggle.checked; say(error.message, true); }
    finally { toggle.disabled = false; }
  });
  let settings = {}, current = { sections: {} }, remembered = {};
  let libraryReady = false;
  const requireLibraryReady = () => { if (!libraryReady) throw new Error('No se ha cargado la biblioteca y su configuración. Recarga la página antes de actualizar los vídeos.'); };
  const reloadSettings = async () => {
    const { importState, ...configuration } = await readSettings();
    settings = configuration;
    if (settings.lulu) luluKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
  };
  const updateSettings = async patch => { await saveSettings(patch); settings = { ...settings, ...patch }; };
  const key = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Clave de la API de TMDB (v3) o token de lectura (v4)' });
  const saveKey = el('button', { class: 'btn secondary', type: 'button' }, 'Guardar clave');
  const tmdbKey = () => { if (!settings.tmdb) throw new Error('Primero añade la clave de TMDB en «Configuración».'); return settings.tmdb; };
  const luluKey = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Clave de la API de LuluStream' });
  const saveLulu = el('button', { class: 'btn secondary', type: 'button' }, 'Guardar clave de LuluStream');
  const store = async (sections) => {
    // Each title keeps the day it arrived: new ones are «Recién llegada» for a month if they are from this year.
    const prepared = Object.fromEntries(LIBRARY_SECTIONS.map((s) => [s.key, (sections[s.key] || []).map(item =>
      applyEpisodeTitles(keepArtwork(Object.values(current.sections).flat().find(old => old.id === item.id), item)))]));
    const next = stampAdded(driveCatalogLinks(luluPublicLinks(prepared).sections), current.sections);
    const publicSections = {}, pending = {};
    for (const [section, items] of Object.entries(next)) {
      publicSections[section] = items.filter(item => !item.pendingIdentification);
      pending[section] = items.filter(item => item.pendingIdentification);
    }
    const matches = rememberFolderMatches(remembered, current.sections, next);
    const importState = JSON.stringify({ matches, pending });
    const publication = libraryParts(luluStorageLinks(publicSections));
    await publish({ ...publication, importState, beforeUpdatedAt: current.updatedAt || '' });
    remembered = matches;
    cached = { sections: publicSections, attribution: publication.index.attribution, updatedAt: publication.index.updatedAt };
    cachedAt = Date.now();
    current = { ...cached, sections: next };
    drawList();
  };
  const sectionOf = (id) => LIBRARY_SECTIONS.find((s) => (current.sections[s.key] || []).some((item) => item.id === id))?.key || null;
  const upsert = async (section, item) => {
    // Editing a title keeps it «En portada» and in the top.
    const before = Object.values(current.sections).flat().find((x) => x.id === item.id);
    if (before && Object.hasOwn(before, 'trailerUrl') && !Object.hasOwn(item, 'trailerUrl')) item = { ...item, trailerUrl: before.trailerUrl };
    if (before?.featured && item.featured === undefined) item = { ...item, featured: before.featured };
    if (before?.trend && item.trend === undefined) item = { ...item, trend: before.trend };
    if (before?.kind === 'movie') {
      for (const name of ['folder', 'files', 'file']) if (before[name] && !item[name]) item = { ...item, [name]: before[name] };
    }
    if (before?.url && videoKey(before.url) === videoKey(item.url)) {
      for (const name of ['fromFolder', 'folderSources', 'mirrors', 'addedAt'])
        if (Object.hasOwn(before, name) && !Object.hasOwn(item, name)) item = { ...item, [name]: before[name] };
    }
    const sections = Object.fromEntries(LIBRARY_SECTIONS.map((s) => [s.key, (current.sections[s.key] || []).filter((x) => x.id !== item.id)]));
    sections[section] = [...sections[section], item].sort((a, b) => itemTitle(a).localeCompare(itemTitle(b), 'es', { sensitivity: 'base' }));
    await store(sections);
  };
  const savedIdentity = (kind, tmdbId) => {
    const hits = Object.entries(remembered).filter(([id, entry]) => entry.kind === kind && entry.tmdbId === Number(tmdbId) && !sectionOf(id));
    return hits.length === 1 ? { id: hits[0][0], ...hits[0][1] } : null;
  };
  const availableId = (kind, tmdbId) => freeTmdbTitleId(current.sections, kind, tmdbId, Object.keys(remembered));
  const remove = async (id) => store(Object.fromEntries(LIBRARY_SECTIONS.map((s) => [s.key, (current.sections[s.key] || []).filter((x) => x.id !== id)])));
  const linkInput = (value, label) => el('input', { type: 'url', value: value || '', placeholder: 'https://www.youtube.com/watch?v=…', 'aria-label': label, class: 'library-link' });
  const checkLinks = (inputs) => {
    const bad = inputs.find((i) => i.value.trim() && !validVideoLink(i.value));
    if (bad) { bad.focus(); throw new Error(`Enlace no válido: ${bad.value.trim()}. Pega un enlace de vídeo de YouTube, LuluStream, Vidara, AnonMP4 o un vídeo MP4/HLS por HTTPS.`); }
  };

  // ---- Search published titles; add new titles separately ----
  const publishedQuery = el('input', { type: 'search', class: 'library-link', placeholder: 'Buscar por título', 'aria-label': 'Buscar títulos publicados', oninput: () => drawList() });
  const publishedType = el('select', { 'aria-label': 'Tipo de título', onchange: () => drawList() }, el('option', { value: '' }, 'Todo el catálogo'),
    LIBRARY_SECTIONS.map(s => el('option', { value: s.key }, s.label)));
  const publishedSearch = el('div', { class: 'library-published-search library-search-form' }, el('div', { class: 'library-search-row' }, publishedType, publishedQuery));
  const sectionPick = el('select', { 'aria-label': 'Sección' }, LIBRARY_SECTIONS.map((s) => el('option', { value: s.key }, s.label)));
  const query = el('input', { type: 'search', placeholder: 'Título o enlace de una ficha de TMDB', 'aria-label': 'Buscar en TMDB' });
  const searchButton = el('button', { class: 'btn', type: 'submit' }, 'Buscar en TMDB');
  const results = el('div', { class: 'library-results' });
  const editor = el('div', { class: 'library-editor', hidden: true });
  const searchForm = el('form', { class: 'library-search-form', onsubmit: async (event) => {
    event.preventDefault();
    if (!query.value.trim()) return;
    searchButton.disabled = true; results.replaceChildren(el('p', { class: 'note' }, 'Buscando…'));
    try {
      const kind = sectionPick.value === 'movies' ? 'movie' : sectionPick.value === 'series' ? 'tv' : 'any';
      const found = await searchTmdb(query.value.trim(), kind, tmdbKey());
      results.replaceChildren(...found.map((r) => el('button', { class: 'library-result', type: 'button', onclick: () => { results.replaceChildren(); openEditor(sectionPick.value, r.id, r.kind); } },
        r.poster ? el('img', { src: r.poster, alt: '', referrerpolicy: 'no-referrer' }) : el('span', { class: 'thumb' }),
        el('span', {}, el('b', {}, `${r.title}${r.year ? ` (${r.year})` : ''}`), el('small', {}, r.kind === 'tv' ? 'Serie' : 'Película'), r.overview ? el('small', {}, r.overview) : null))));
      if (!found.length) results.append(el('p', { class: 'note' }, 'Sin resultados. Prueba con otro título o pega el enlace de su ficha de TMDB.'));
    } catch (error) { results.replaceChildren(el('p', { class: 'error' }, error.message)); }
    finally { searchButton.disabled = false; }
  } }, el('div', { class: 'library-search-row' }, sectionPick, query, searchButton));

  // ---- Editor: a film's link, or a series' episode links season by season ----
  async function openEditor(section, tmdbId, kind, savedItem) {
    editor.hidden = false;
    editor.replaceChildren(el('p', { class: 'note' }, 'Cargando la ficha…'));
    editor.scrollIntoView({ block: 'start', behavior: 'smooth' });
    try {
      const storedDetails = () => ({ info: { ...savedItem.tmdb, title: itemTitle(savedItem), year: itemYear(savedItem) }, seasons: [] });
      let details;
      try { details = savedItem && !tmdbId ? storedDetails() : await tmdbDetails(tmdbId, kind, tmdbKey()); }
      catch (error) { if (!savedItem || kind !== 'tv') throw error; details = storedDetails(); }
      const { info, seasons } = details;
      const existing = savedItem || findTmdbTitle(current.sections, kind, info.id);
      const memory = !existing && savedIdentity(kind, info.id);
      const id = existing?.id || memory?.id || availableId(kind, info.id);
      const inSection = existing ? sectionOf(id) : section;
      const close = el('button', { class: 'ghost', type: 'button', onclick: () => { editor.hidden = true; editor.replaceChildren(); } }, 'Cerrar');
      const del = existing ? el('button', { class: 'ghost danger', type: 'button', onclick: async () => {
        if (!confirm(`¿Quitar «${info.title}» de la biblioteca?`)) return;
        try { await remove(id); say(`«${info.title}» quitada.`); editor.hidden = true; editor.replaceChildren(); } catch (error) { say(error.message, true); }
      } }, kind === 'tv' ? 'Quitar la serie' : 'Quitar') : null;
      const where = el('select', { 'aria-label': 'Sección' }, LIBRARY_SECTIONS.map((s) => el('option', { value: s.key, selected: s.key === inSection }, s.label)));
      const head = el('div', { class: 'library-editor-head' },
        info.poster ? el('img', { src: info.poster, alt: '', referrerpolicy: 'no-referrer' }) : el('span', { class: 'thumb' }),
        el('div', {}, el('h3', {}, `${info.title}${info.year ? ` (${info.year})` : ''}`),
          info.overview?.trim() ? el('p', { class: 'note' }, info.overview.slice(0, 260)) : null, field('Sección', where)));
      const note = el('p', { class: 'note', role: 'status' });
      if (kind !== 'tv') {
        const link = linkInput(existing?.url, 'Enlace del vídeo');
        const save = el('button', { class: 'btn', type: 'button', onclick: async () => {
          try {
            if (!link.value.trim()) throw new Error('Pega el enlace del vídeo.');
            checkLinks([link]);
            save.disabled = true; note.textContent = 'Guardando…';
            await upsert(where.value, movieItem(info, link.value.trim(), id));
            note.textContent = 'Guardado y publicado.'; say(`«${info.title}» guardada.`);
          } catch (error) { note.textContent = error.message; } finally { save.disabled = false; }
        } }, existing ? 'Guardar cambios' : 'Guardar');
        editor.replaceChildren(head, field('Enlace del vídeo', link, 'Pega un enlace de LuluStream, Vidara, AnonMP4 o un vídeo directo.'),
          el('div', { class: 'actions' }, save, del, close), note);
        link.focus();
        return;
      }
      // Series: choose the season, then paste the link of each episode.
      const tmdbSeasons = new Set(seasons.map(s => s.season));
      const extraSeasons = [...new Set([...(existing?.episodes || []), ...(existing?.tmdb?.upcoming || [])].map(e => e.season))]
        .filter(season => !tmdbSeasons.has(season)).map(season => ({ season, name: `Temporada ${season}` }));
      const editableSeasons = [...seasons, ...extraSeasons];
      const seasonPick = el('select', { 'aria-label': 'Temporada' }, editableSeasons.map((s) => el('option', { value: s.season },
        `${s.name}${s.episodes ? ` · ${s.episodes} capítulos` : ''}${(existing?.episodes || []).some((e) => e.season === s.season) ? ' ✓' : ''}`)));
      const firstWithLinks = editableSeasons.find((s) => (existing?.episodes || []).some((e) => e.season === s.season));
      seasonPick.value = String((firstWithLinks || editableSeasons.find((s) => s.season > 0) || editableSeasons[0])?.season ?? 1);
      const rows = el('div', { class: 'library-episodes' });
      const readSaved = () => Object.values(current.sections).flat().find(item => item.id === id);
      let draft, request = 0;
      const loadSeason = async () => {
        const mine = ++request;
        draft = null;
        save.disabled = true;
        rows.replaceChildren(el('p', { class: 'note' }, 'Cargando capítulos…'));
        const season = Number(seasonPick.value);
        try {
          const item = readSaved();
          const saved = new Map((item?.episodes || []).filter(e => e.season === season).map(e => [e.episode, e]));
          const stored = new Map([...(item?.tmdb?.upcoming || []).filter(e => e.season === season).map(e => [e.episode, e]), ...saved]);
          const remote = tmdbSeasons.has(season) ? await seasonEpisodes(info.id, season, tmdbKey()).catch(error => {
            if (!stored.size) throw error;
            return [];
          }) : [];
          if (mine !== request) return;
          const episodes = [...new Map([...stored, ...remote.map(e => [e.episode, e])]).values()].sort((a, b) => a.episode - b.episode);
          const fields = episodes.map(e => {
            const original = e.sourceName ?? e.name ?? '';
            const title = el('input', { type: 'text', class: 'library-link', maxlength: '250',
              'aria-label': `Título del capítulo ${e.episode}`, placeholder: original || episodeLabel(e),
              value: (item?.episodeTitles || memory?.episodeTitles)?.[episodeTitleKey(season, e.episode)] || original });
            return { episode: e.episode, original, title, link: linkInput(saved.get(e.episode)?.url, `Enlace del capítulo ${e.episode}`) };
          });
          draft = { season, episodes, fields };
          rows.replaceChildren(...fields.map(({ episode, title, link }) => el('div', { class: 'library-episode-row' },
            el('b', {}, `Capítulo ${episode}`), el('label', {}, 'Título', title), el('label', {}, 'Enlace del vídeo', link))));
          if (!fields.length) rows.append(el('p', { class: 'note' }, 'No hay capítulos para esta temporada.'));
          save.disabled = !fields.length;
        } catch (error) { if (mine === request) rows.replaceChildren(el('p', { class: 'error' }, error.message)); }
      };
      seasonPick.addEventListener('change', loadSeason);
      const save = el('button', { class: 'btn', type: 'button', onclick: async () => {
        try {
          if (!draft) return;
          const { season, episodes, fields } = draft;
          checkLinks(fields.map(f => f.link));
          const links = Object.fromEntries(fields.map(f => [f.episode, f.link.value]));
          const before = readSaved();
          const restored = memory ? { id, tmdb: info, episodeIds: memory.episodeIds, episodeTitles: memory.episodeTitles, skip: memory.skip } : null;
          const item = seriesWithSeason(before || restored, info, season, episodes, links, id);
          if (before && unidentifiedItem(before)) {
            item.status = before.status || 'unmatched';
            if (!before.tmdb) delete item.tmdb;
          }
          const titles = { ...(before || restored)?.episodeTitles };
          for (const { episode, title, original } of fields) {
            const key = episodeTitleKey(season, episode), name = title.value.trim();
            if (name && name !== original) titles[key] = name;
            else delete titles[key];
          }
          if (Object.keys(titles).length) item.episodeTitles = titles;
          else delete item.episodeTitles;
          if (!item.episodes.length) throw new Error('Pega el enlace de al menos un capítulo.');
          save.disabled = seasonPick.disabled = true; note.textContent = 'Guardando…';
          await upsert(where.value, item);
          const count = item.episodes.filter((e) => e.season === season).length;
          note.textContent = `Temporada ${season} ${item.pendingIdentification ? 'guardada, pendiente de identificar' : 'guardada y publicada'}: ${count} ${count === 1 ? 'capítulo' : 'capítulos'} con enlace.`;
          [...seasonPick.options].find((o) => Number(o.value) === season).textContent = `${seasons.find((s) => s.season === season)?.name || `Temporada ${season}`} · ${count} con enlace ✓`;
        } catch (error) { note.textContent = error.message; } finally { save.disabled = seasonPick.disabled = false; }
      } }, 'Guardar temporada');
      // «Saltar intro» and «Siguiente capítulo»: times for the whole series, or for one season that differs.
      const introFrom = el('input', { type: 'text', inputmode: 'numeric', placeholder: '0:30', 'aria-label': 'La intro empieza en', class: 'library-clock' });
      const introTo = el('input', { type: 'text', inputmode: 'numeric', placeholder: '1:45', 'aria-label': 'La intro acaba en', class: 'library-clock' });
      const credits = el('input', { type: 'text', inputmode: 'numeric', placeholder: `0:${String(CREDITS_DEFAULT).padStart(2, '0')}`, 'aria-label': 'Duración de los créditos', class: 'library-clock' });
      const scope = el('select', { 'aria-label': 'Tiempos para' });
      const skipNote = el('p', { class: 'note', role: 'status' });
      const savedSkip = () => Object.values(current.sections).flat().find((item) => item.id === id)?.skip || {};
      const fillSkip = () => {
        const season = Number(seasonPick.value), own = savedSkip().seasons?.[season];
        scope.replaceChildren(el('option', { value: 'all' }, 'Toda la serie'), el('option', { value: 'season', selected: !!own }, `Solo la temporada ${season}`));
        const times = own || savedSkip();
        introFrom.value = times.intro ? formatClock(times.intro[0]) : '';
        introTo.value = times.intro ? formatClock(times.intro[1]) : '';
        credits.value = times.credits ? formatClock(times.credits) : '';
      };
      seasonPick.addEventListener('change', fillSkip);
      const saveSkip = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
        try {
          const before = Object.values(current.sections).flat().find((item) => item.id === id);
          if (!before) throw new Error('Guarda primero los enlaces de una temporada.');
          const [from, to, end] = [introFrom, introTo, credits].map((input) => parseClock(input.value));
          if ([from, to, end].some(Number.isNaN)) throw new Error('Escribe los tiempos como 1:45 (minutos:segundos) o 1:02:03.');
          if ((from === null) !== (to === null)) throw new Error('Pon dónde empieza y dónde acaba la intro, o deja los dos vacíos.');
          if (from !== null && to <= from) throw new Error('La intro tiene que acabar después de empezar.');
          const times = { ...(from !== null ? { intro: [from, to] } : {}), ...(end ? { credits: end } : {}) };
          const skip = { ...(before.skip || {}) };
          if (scope.value === 'season') {
            const seasons = { ...(skip.seasons || {}) };
            if (Object.keys(times).length) seasons[seasonPick.value] = times; else delete seasons[seasonPick.value];
            skip.seasons = seasons;
            if (!Object.keys(seasons).length) delete skip.seasons;
          } else {
            delete skip.intro; delete skip.credits;
            Object.assign(skip, times);
          }
          saveSkip.disabled = true; skipNote.textContent = 'Guardando…';
          await upsert(sectionOf(id) || where.value, { ...before, skip });
          skipNote.textContent = `Guardado para ${scope.value === 'season' ? `la temporada ${seasonPick.value}` : 'toda la serie'}: ${times.intro ? `intro de ${formatClock(times.intro[0])} a ${formatClock(times.intro[1])}` : 'sin intro'}, «Siguiente capítulo» en los últimos ${formatClock(times.credits || CREDITS_DEFAULT)}.`;
        } catch (error) { skipNote.textContent = error.message; } finally { saveSkip.disabled = false; }
      } }, 'Guardar tiempos');
      const skipBox = el('details', { class: 'library-skip', open: !!(existing?.skip) },
        el('summary', {}, 'Saltar intro y siguiente capítulo'),
        el('p', { class: 'note' }, `Mientras el capítulo esté entre esos dos tiempos sale «Saltar intro». «Siguiente capítulo» sale durante los créditos (por defecto los últimos ${CREDITS_DEFAULT} segundos). Si una temporada es distinta, elige «Solo la temporada».`),
        el('div', { class: 'library-skip-row' }, field('Intro desde', introFrom), field('hasta', introTo), field('Créditos (duración)', credits)),
        el('div', { class: 'actions' }, scope, saveSkip), skipNote);
      fillSkip();
      editor.replaceChildren(head, field('Temporada', seasonPick, 'Edita el título y el enlace de cada capítulo. Deja el título vacío para usar el original.'),
        rows, el('div', { class: 'actions' }, save, del, close), note, skipBox);
      await loadSeason();
    } catch (error) { editor.replaceChildren(el('p', { class: 'error' }, error.message)); }
  }

  // Both providers feed the same library, preserving existing films and episode links.
  const driveKey = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Clave de Google Drive API' });
  const saveDrive = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    saveDrive.disabled = true;
    try {
      const value = driveKey.value.trim();
      if (!/^AIza[A-Za-z0-9_-]{35}$/.test(value)) throw Error('Pega una clave válida de Google Drive API.');
      await updateSettings({ drive: value }); driveKey.value = ''; driveKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      say('Clave de Drive guardada. Se comprobará al leer una carpeta.');
    } catch (error) { say(error.message, true); } finally { saveDrive.disabled = false; }
  } }, 'Guardar clave de Google Drive');
  const folderInputs = LIBRARY_SECTIONS.map(section => ({ section,
    input: el('textarea', { rows: 3, placeholder: 'Un enlace de carpeta por línea, de Google Drive o LuluStream', 'aria-label': `Carpetas de ${section.label}` }) }));
  const vidaraKey = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Clave de la API de Vidara' });
  const vidaraRows = el('div', { class: 'library-vidara-folders' });
  const vidaraNote = el('p', { class: 'note', role: 'status' });
  let vidaraChoices = [];
  const vidaraSources = () => vidaraChoices.filter(choice => choice.select.value).map(({ folder, select }) => ({
    provider: 'vidara', id: folder.id, name: folder.name, section: select.value,
  }));
  const vidaraCategories = () => vidaraChoices.map(({ folder, select }) => ({ id: folder.id, section: select.value }));
  const drawVidaraFolders = (folders, selected) => {
    const sections = new Map(selected.map(folder => [String(folder.id), folder.section]));
    vidaraChoices = folders.map(folder => {
      const select = el('select', { 'aria-label': `Categoría para ${folder.name}` },
        el('option', { value: '' }, 'No importar'),
        LIBRARY_SECTIONS.map(section => el('option', { value: section.key }, section.label)));
      select.value = sections.get(folder.id) ?? (folder.parentId ? '' : suggestedVidaraSection(folder.name));
      return { folder, select };
    });
    vidaraRows.replaceChildren(...vidaraChoices.map(({ folder, select }) => field(`Categoría para ${folder.name}`, select,
      [folder.count == null ? '' : `Archivos en Vidara · ${folder.count}`,
        folder.parentId ? 'Incluida al importar la carpeta superior.' : ''].filter(Boolean).join(' '))));
  };
  const readVidara = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    readVidara.disabled = true;
    vidaraNote.textContent = 'Leyendo carpetas…';
    try {
      const selected = vidaraCategories();
      const folders = await vidaraFolders(settings.vidara);
      drawVidaraFolders(folders, selected);
      vidaraNote.textContent = folders.length ? 'Elige la categoría de cada carpeta que quieras importar.' : 'Tu cuenta de Vidara todavía no tiene carpetas.';
    } catch (error) { vidaraNote.textContent = error.message; }
    finally { readVidara.disabled = false; }
  } }, 'Cargar carpetas de Vidara');
  const saveVidara = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    saveVidara.disabled = true;
    say('Comprobando la clave en Vidara…');
    try {
      const value = vidaraKey.value.trim();
      const folders = await vidaraFolders(value);
      await updateSettings({ vidara: value });
      vidaraKey.value = '';
      vidaraKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      drawVidaraFolders(folders, vidaraCategories());
      say('Clave de Vidara guardada en la configuración privada.');
      vidaraNote.textContent = folders.length ? 'Elige la categoría de cada carpeta que quieras importar.' : 'Tu cuenta de Vidara todavía no tiene carpetas.';
    } catch (error) { say(error.message, true); }
    finally { saveVidara.disabled = false; }
  } }, 'Guardar clave de Vidara');
  const configuredFolders = () => [
    ...folderInputs.flatMap(({ section, input }) => input.value.split(/\r?\n/).map(url => url.trim()).filter(Boolean)
      .map(url => { folderReference(url); return { section: section.key, url }; })),
    ...vidaraSources(),
  ];
  const folderNote = el('p', { class: 'note', role: 'status' });
  const folderReport = el('div', { class: 'library-folder-report' });
  const privateDriveUrl = el('input', { type: 'url', placeholder: 'Enlace de la carpeta privada de Drive', 'aria-label': 'Carpeta privada de Drive' });
  const privateDriveNote = el('p', { class: 'note', role: 'status' });
  const privateDriveCheck = el('button', { type: 'button', class: 'btn secondary', onclick: async () => {
    privateDriveCheck.disabled = true;
    privateDriveNote.textContent = 'Comprobando acceso privado…';
    try {
      const row = await previewPrivateDrive(privateDriveUrl.value, privateDriveToken);
      privateDriveNote.textContent = `«${row.name}»: ${row.folders} subcarpetas y ${row.videos} vídeos en el primer nivel${row.more ? ' (vista parcial)' : ''}. No se ha publicado nada.`;
    } catch (error) { privateDriveNote.textContent = error.message; }
    finally { privateDriveCheck.disabled = false; }
  } }, 'Comprobar carpeta privada');

  const driveImportReport = el('ul', { class:'library-folder-report' });
  const driveImportPrepare = el('button', { type:'button', class:'btn secondary', onclick:async () => {
    driveImportPrepare.disabled = true;
    driveImportReport.replaceChildren();
    privateDriveNote.textContent = 'Leyendo los capítulos del Drive privado…';
    try {
      const plan = await fetchPrivateDriveImportPreview(privateDriveToken);
      const pending = plan.series.filter(show=>!show.tmdbId).length;
      privateDriveNote.textContent = `${plan.series.length} series, ${plan.episodes} capítulos. ${pending} series pendientes de identificar y ${plan.held} archivos apartados. Aún no se ha importado nada.`;
      for (const show of plan.series.slice(0,40)) driveImportReport.append(el('li',{}, `${show.title}: ${show.episodes.length} capítulos`));
      if (plan.series.length > 40) driveImportReport.append(el('li',{}, `Y ${plan.series.length - 40} series más.`));
    } catch (error) { privateDriveNote.textContent = error.message; }
    finally { driveImportPrepare.disabled = false; }
  } }, 'Preparar vista previa de capítulos');

  const saveFolders = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    saveFolders.disabled = true;
    try { requireLibraryReady(); await updateSettings({ sourceFolders: configuredFolders() }); folderNote.textContent='Carpetas guardadas.'; }
    catch(error) { folderNote.textContent=error.message; } finally { saveFolders.disabled=false; }
  } }, 'Guardar carpetas');
  const importFolders = async (vidaraOnly) => {
    if (scanButton.disabled) return;
    mixedScan.disabled = true; vidaraScan.disabled = true; scanButton.disabled = true; saveFolders.disabled = true;
    folderReport.replaceChildren();
    let stage = 'leer la configuración';
    try {
      requireLibraryReady();
      folderNote.textContent = 'Comprobando configuración guardada…';
      await reloadSettings();
      const sources = vidaraOnly ? vidaraSources() : configuredFolders();
      if (!sources.length) throw Error(vidaraOnly ? 'Carga y selecciona al menos una carpeta de Vidara.' : 'Añade o selecciona al menos una carpeta.');
      const tmdb = tmdbKey();
      stage = 'guardar la selección';
      // A Vidara-only run must not scan, erase or modify other saved providers.
      const saved = Array.isArray(settings.sourceFolders) ? settings.sourceFolders : [];
      await updateSettings({ sourceFolders: vidaraOnly ? [...saved.filter(source => source?.provider !== 'vidara'), ...sources] : sources });
      stage = vidaraOnly ? 'leer las carpetas de Vidara' : 'leer las carpetas de los proveedores';
      folderNote.textContent = vidaraOnly ? 'Leyendo solo Vidara…' : 'Leyendo carpetas…';
      const scan = await scanFolders(sources, settings, {onFolder:name=>{folderNote.textContent=`Leyendo «${name}»…`;}});
      folderReport.replaceChildren(...scan.vidaraReport.map(({ name, count, unavailable, error }) =>
        el('p', { class: 'note' }, error ? `Vidara · «${name}» · ${error}`
          : `Vidara · «${name}» · ${count} ${count === 1 ? 'archivo detectado' : 'archivos detectados'}${unavailable ? ` (${unavailable} sin reproducción disponible)` : ''}.`)));
      if (!scan.inventory.length) {
        folderNote.textContent = 'No se pudo leer ninguna de las carpetas seleccionadas.';
        return;
      }
      stage = 'consultar las fichas de TMDB';
      const result = await libraryFromScan(scan, current.sections, tmdb, {skipDuplicates:true, remembered,
        onProgress:(n,total,title)=>{folderNote.textContent=`Buscando ${n} de ${total}: ${title}…`;}});
      stage = 'publicar los cambios del catálogo';
      if (result.changed) await store(result.sections);
      const pending = result.added.pending ? ' Elige su ficha en «No identificadas» para publicarlos.' : '';
      folderNote.textContent=`Hecho: ${result.added.films} películas o documentales, ${result.added.episodes} capítulos nuevos y ${result.added.pending} títulos sin ficha. Retirados: ${result.removed.films} películas o documentales, ${result.removed.shows} series y ${result.removed.episodes} capítulos. Omitidos: ${result.skipped.films} títulos y ${result.skipped.episodes} capítulos duplicados.${pending}`;
      if (scan.partialVidara) folderNote.append(' Se conservaron los enlaces de Vidara que el escaneo no pudo verificar.');
      folderReport.append(...result.unknown.map(line => el('p', { class: 'note' }, line)));
    } catch (error) {
      folderNote.textContent = error instanceof TypeError && /fetch|network|load failed/i.test(error.message)
        ? `Error de conexión al ${stage}.${!vidaraOnly && stage.startsWith('leer las carpetas') ? ' Para continuar sin Drive ni LuluStream, pulsa «Importar solo Vidara».' : ''}`
        : error.message;
    } finally { mixedScan.disabled = false; vidaraScan.disabled = false; scanButton.disabled = false; saveFolders.disabled = false; }
  };
  const mixedScan = el('button', { class: 'btn secondary', type: 'button', onclick: () => importFolders(false) }, 'Buscar e importar carpetas');
  const vidaraScan = el('button', { class: 'btn', type: 'button', onclick: () => importFolders(true) }, 'Importar solo Vidara');

  // ---- LuluStream folders: Peliculas/, Series/<Nombre>/Temporada N/, Documentales/ ----
  const scanNote = el('p', { class: 'note', role: 'status' });
  const scanReport = el('div', { class: 'library-scan-report' });
  const scanButton = el('button', { class: 'btn', type: 'button', onclick: async () => {
    if (mixedScan.disabled) return;
    scanButton.disabled = true; mixedScan.disabled = true; vidaraScan.disabled = true; saveFolders.disabled = true; scanReport.replaceChildren();
    try {
      requireLibraryReady();
      scanNote.textContent = 'Comprobando la clave guardada en Firebase…';
      await reloadSettings();
      if (!settings.lulu) { configurationPanel.open = true; luluKey.focus(); throw new Error('No hay una clave de LuluStream guardada en Firebase. Pégala en «Configuración» y pulsa «Guardar clave de LuluStream».'); }
      const key = tmdbKey();
      scanNote.textContent = 'Leyendo las carpetas de LuluStream…';
      const scan = await scanLulu(settings.lulu, { onFolder: (name) => { scanNote.textContent = `Leyendo «${name}» en LuluStream…`; } });
      const result = await libraryFromScan(scan, current.sections, key, { skipDuplicates:true, remembered, onProgress: (n, total, title) => { scanNote.textContent = `Revisando ${n} de ${total}: ${title}…`; } });
      scanNote.textContent = 'Publicando…';
      if (result.changed) await store(result.sections);
      const { films, shows, episodes, pending } = result.added;
      scanNote.textContent = `Hecho: ${films} ${films === 1 ? 'película o documental' : 'películas y documentales'} y ${shows} ${shows === 1 ? 'serie' : 'series'} (${episodes} capítulos) publicados${pending ? `, y ${pending} sin ficha de TMDB` : ''}. Retirados: ${result.removed.films} películas o documentales, ${result.removed.shows} series y ${result.removed.episodes} capítulos.`;
      if (result.unknown.length) scanReport.replaceChildren(el('p', { class: 'note' }, `Para revisar (${result.unknown.length}). En «No identificadas», pulsa «Buscar en TMDB» y elige la ficha de cada título pendiente para publicarlo.`),
        el('ul', {}, result.unknown.map((line) => el('li', {}, line))));
    } catch (error) { scanNote.textContent = error.message; } finally { scanButton.disabled = false; mixedScan.disabled = false; vidaraScan.disabled = false; saveFolders.disabled = false; }
  } }, 'Leer carpetas de LuluStream');
  // The initial admin load fixes existing URLs automatically using the ordinary authorized publication.
  // Keep the manual control as a status check and for later imports/edits.
  const moveButton = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    moveButton.disabled = true;
    try {
      requireLibraryReady();
      const { sections, changed } = luluPublicLinks(current.sections);
      const host = new URL(LULU_PUBLIC_ORIGIN).hostname;
      if (!changed) { scanNote.textContent = `Todos los enlaces de LuluStream ya están en ${host}/d/.`; return; }
      scanNote.textContent = `Migrando ${changed} enlaces de LuluStream…`;
      await store(sections);
      scanNote.textContent = `Hecho: ${changed} ${changed === 1 ? 'enlace cambiado' : 'enlaces cambiados'} a ${host}/d/ (películas, documentales y capítulos).`;
    } catch (error) { scanNote.textContent = error.message; } finally { moveButton.disabled = false; }
  } }, 'Corregir enlaces de LuluStream (/d/)');

  // ---- Identify a pending title or correct an existing TMDB record ----
  function openMatcher(sectionKey, item) {
    editor.hidden = false;
    const kind = item.kind === 'tv' ? 'tv' : 'movie';
    const correcting = !unidentifiedItem(item);
    const words = el('input', { type: 'search', value: itemTitle(item) || '', placeholder: 'Título o enlace de una ficha de TMDB', 'aria-label': 'Buscar su ficha en TMDB' });
    let lookup = 0, applying = false;
    const found = el('div', { class: 'library-results' });
    const note = el('p', { class: 'note', role: 'status' });
    const close = el('button', { class: 'ghost', type: 'button', onclick: () => { editor.hidden = true; editor.replaceChildren(); } }, 'Cerrar');
    const del = el('button', { class: 'ghost danger', type: 'button', onclick: async () => {
      if (!confirm(`¿Quitar «${item.title}» de la biblioteca?`)) return;
      try { await remove(item.id); say(`«${item.title}» quitada.`); editor.hidden = true; editor.replaceChildren(); } catch (error) { note.textContent = error.message; }
    } }, 'Quitar');
    const search = async (event) => {
      event?.preventDefault();
      if (applying || !words.value.trim()) return;
      const request = ++lookup;
      found.replaceChildren(el('p', { class: 'note' }, 'Buscando…'));
      try {
        const results = await searchTmdb(words.value.trim(), kind, tmdbKey());
        if (request !== lookup) return;
        found.replaceChildren(...results.map((r) => el('button', { class: 'library-result', type: 'button', onclick: () => choose(r) },
          r.poster ? el('img', { src: r.poster, alt: '', referrerpolicy: 'no-referrer' }) : el('span', { class: 'thumb' }),
          el('span', {}, el('b', {}, `${r.title}${r.year ? ` (${r.year})` : ''}`), r.overview ? el('small', {}, r.overview) : null))));
        if (!results.length) found.append(el('p', { class: 'note' }, 'Sin resultados. Prueba con otro título o pega el enlace de su ficha de TMDB.'));
      } catch (error) { if (request === lookup) found.replaceChildren(el('p', { class: 'error' }, error.message)); }
    };
    const choose = async (r) => {
      if (applying) return;
      applying = true;
      lookup++;
      note.textContent = 'Guardando la ficha de TMDB…';
      try {
        const latest = current.sections[sectionKey]?.find(x => x.id === item.id);
        if (!latest) throw new Error('Este título ya no está en el catálogo.');
        const existing = findTmdbTitle(current.sections, kind, r.id);
        if (correcting) {
          if (existing?.id === item.id) { note.textContent = 'Esta ficha ya está vinculada al título.'; return; }
          if (existing) throw new Error(`La ficha ya está vinculada a «${itemTitle(existing)}» en el catálogo.`);
          const next = keepArtwork(latest, await correctTmdbTitle(latest, r.id, tmdbKey()));
          if (!found.isConnected) return;
          await upsert(sectionKey, next);
          say(`Ficha corregida. «${itemTitle(next)}» conserva sus enlaces de vídeo.`);
          openTitleEditor(sectionKey, next);
          return;
        }
        const memory = !existing && savedIdentity(kind, r.id);
        const id = existing?.id || memory?.id || availableId(kind, r.id);
        const source = memory && kind === 'tv' ? {
          ...latest, episodeIds: memory.episodeIds, episodeTitles: { ...memory.episodeTitles, ...latest.episodeTitles }, skip: memory.skip,
        } : latest;
        const next = keepArtwork(latest, await matchUnmatched(source, r.id, existing, tmdbKey(), globalThis.fetch, id));
        const sections = Object.fromEntries(LIBRARY_SECTIONS.map((s) => [s.key, (current.sections[s.key] || []).filter((x) => x.id !== item.id && x.id !== next.id)]));
        const where = existing ? sectionOf(existing.id) : sectionKey;
        sections[where] = [...sections[where], next].sort((a, b) => itemTitle(a).localeCompare(itemTitle(b), 'es', { sensitivity: 'base' }));
        await store(sections);
        say(`«${item.title}» es ahora «${itemTitle(next)}», con ${kind === 'tv' ? `sus ${item.episodes.length} capítulos` : 'su vídeo'}.`);
        await openEditor(where, r.id, kind, next);
      } catch (error) { note.textContent = error.message; }
      finally { applying = false; }
    };
    editor.replaceChildren(
      el('div', { class: 'library-editor-head' }, el('span', { class: 'thumb' }),
        el('div', {}, el('h3', {}, correcting ? `Corregir ficha de TMDB · ${itemTitle(item)}` : itemTitle(item)),
          correcting ? el('a', { href: `https://www.themoviedb.org/${kind}/${Number(item.tmdb.id)}`, target: '_blank', rel: 'noopener noreferrer' }, `Ver ficha actual de TMDB · ${item.tmdb.id}`) : null,
          el('p', { class: 'note' }, correcting
            ? 'Busca el título correcto o pega el enlace exacto de TMDB. Al elegir la ficha se conservan los vídeos y el progreso.'
            : `Sin ficha de TMDB. ${kind === 'tv' ? `Carpeta «${item.folder || item.title}», ${item.episodes.length} capítulos.` : `Archivo «${item.file || item.title}».`} Busca su ficha o pega su enlace de TMDB y elígela.`))),
      el('form', { class: 'library-search-form', onsubmit: search }, el('div', { class: 'library-search-row' }, words, el('button', { class: 'btn', type: 'submit' }, 'Buscar'))),
      found, el('div', { class: 'actions' }, del, close), note);
    editor.scrollIntoView({ block: 'start', behavior: 'smooth' });
    if (correcting) words.focus(); else search();
  }

  function openTitleEditor(sectionKey, item) {
    editor.hidden = false;
    const note = el('p', { class: 'note', role: 'status' });
    const fields = {};
    let preparing = 0;
    const artwork = (key, title, hint) => {
      let chosen = (item.tmdb?.[key] || '').startsWith('data:image/') ? item.tmdb[key] : '';
      const url = el('input', { type: 'url', value: chosen ? '' : item.tmdb?.[key] || '', placeholder: 'https://…', 'aria-label': `Enlace de ${title.toLowerCase()}` });
      const upload = el('input', { type: 'file', accept: 'image/*', 'aria-label': `Subir ${title.toLowerCase()}` });
      const preview = el('img', { class: `library-art-preview ${key}`, alt: `Vista previa de ${title.toLowerCase()}`, referrerpolicy: 'no-referrer' });
      let request = 0;
      const paint = () => { const value = chosen || url.value; preview.hidden = !value; if (value) preview.src = value; else preview.removeAttribute('src'); };
      url.addEventListener('input', () => { request++; chosen = ''; paint(); }); paint();
      upload.addEventListener('change', async () => {
        if (!upload.files[0]) return;
        const currentRequest = ++request; preparing++;
        try { note.textContent = 'Preparando imagen…'; const data = await coverFromFile(upload.files[0]); if (request === currentRequest) { chosen = data; url.value = ''; paint(); note.textContent = 'Imagen preparada. Pulsa Guardar cambios para publicarla.'; } }
        catch (error) { note.textContent = error.message; }
        finally { preparing--; }
      });
      const clear = el('button', { type: 'button', class: 'ghost', onclick: () => { request++; chosen = ''; url.value = ''; upload.value = ''; paint(); } }, 'Quitar imagen');
      fields[key] = () => chosen || url.value.trim();
      return el('div', { class: 'library-art-field' }, field(`Subir ${title.toLowerCase()}`, upload, hint), field(`Enlace de ${title.toLowerCase()}`, url), preview, clear);
    };
    const save = el('button', { type: 'button', class: 'btn', onclick: async () => {
      try {
        if (preparing) throw new Error('Espera a que termine de prepararse la imagen.');
        const latest = current.sections[sectionKey]?.find((x) => x.id === item.id);
        if (!latest) throw new Error('Este título ya no está en el catálogo.');
        const next = withArtwork(latest, Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input()])));
        save.disabled = true; note.textContent = 'Guardando…';
        await upsert(sectionKey, next); item = next;
        note.textContent = 'Carátula y portada guardadas y publicadas.';
      } catch (error) { note.textContent = error.message; } finally { save.disabled = false; }
    } }, 'Guardar cambios');
    const del = el('button', { type: 'button', class: 'btn danger', onclick: async () => {
      if (!confirm(`¿Eliminar «${itemTitle(item)}» del catálogo?`)) return;
      del.disabled = true;
      try { await remove(item.id); say(`«${itemTitle(item)}» eliminada del catálogo.`); editor.hidden = true; editor.replaceChildren(); }
      catch (error) { note.textContent = error.message; del.disabled = false; }
    } }, 'Eliminar del catálogo');
    editor.replaceChildren(el('h3', {}, `Editar · ${itemTitle(item)}`),
      el('div', { class: 'library-art-grid' }, artwork('poster', 'Carátula', 'Imagen vertical para las tarjetas del catálogo.'), artwork('backdrop', 'Imagen de portada', 'Imagen horizontal para la cabecera y el enlace compartido.')),
      el('div', { class: 'actions' }, save, del,
        el('button', { type: 'button', class: 'ghost', onclick: () => openMatcher(sectionKey, item) },
          unidentifiedItem(item) ? 'Buscar en TMDB' : 'Corregir ficha de TMDB'),
        unidentifiedItem(item) && item.kind !== 'tv' ? null : el('button', { type: 'button', class: 'ghost',
          onclick: () => openEditor(sectionKey, unidentifiedItem(item) ? null : item.tmdb.id, item.kind === 'tv' ? 'tv' : 'movie', item) }, 'Editar enlaces y temporadas'),
        el('button', { type: 'button', class: 'ghost', onclick: () => { editor.hidden = true; editor.replaceChildren(); } }, 'Cerrar')), note);
    editor.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function editTrailer(sectionKey, item) {
    editor.hidden = false;
    const input = el('input', { type: 'url', value: trailerId(item) ? `https://www.youtube.com/watch?v=${trailerId(item)}` : '', placeholder: 'https://www.youtube.com/watch?v=…', 'aria-label': 'Enlace del tráiler de YouTube' });
    const note = el('p', { class: 'note', role: 'status' });
    const save = el('button', { class: 'btn', type: 'button', onclick: async () => {
      try {
        const value = input.value.trim(), id = youtubeId(value);
        if (value && !id) throw new Error('Introduce un enlace válido de YouTube.');
        save.disabled = true;
        const latest = current.sections[sectionKey].find((x) => x.id === item.id);
        if (!latest) throw new Error('Este título ya no está en el catálogo.');
        await upsert(sectionKey, { ...latest, trailerUrl: id ? `https://www.youtube.com/watch?v=${id}` : '' });
        note.textContent = 'Tráiler guardado y publicado.';
      } catch (e) { note.textContent = e.message; } finally { save.disabled = false; }
    } }, 'Guardar tráiler');
    editor.replaceChildren(el('h3', {}, `Tráiler · ${itemTitle(item)}`), field('Enlace del tráiler de YouTube', input, 'Disponible en la pestaña Tráileres y más.'),
      el('div', { class: 'actions' }, save, el('button', { class: 'ghost', type: 'button', onclick: () => { editor.hidden = true; editor.replaceChildren(); } }, 'Cerrar')), note);
    editor.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ---- Portada: a title «En portada» joins the featured slider of the home page ----
  async function toggleFeatured(sectionKey, item, button) {
    button.disabled = true;
    try {
      const { featured, ...rest } = item;
      const next = item.featured ? rest : { ...item, featured: Date.now() };
      await store({ ...current.sections, [sectionKey]: (current.sections[sectionKey] || []).map((x) => (x.id === item.id ? next : x)) });
      say(item.featured ? `«${itemTitle(item)}» ya no sale en la portada.` : `«${itemTitle(item)}» sale en la portada de inicio (web y app).`);
    } catch (error) { say(error.message, true); button.disabled = false; }
  }

  // ---- Top 10 de la semana: TMDB's trending of the week among the library's titles ----
  const TOP_REFRESHED = 'calamar-top-refreshed-v6'; // Publish the documentary top on the next admin visit.
  const topNote = el('p', { class: 'note', role: 'status' });
  async function refreshTop(quiet = false) {
    const key = tmdbKey();
    if (!quiet) topNote.textContent = 'Consultando las tendencias de la semana en TMDB…';
    const trending = await tmdbTrending(key);
    const titles = Object.values(current.sections).flat().filter((item) => item.tmdb?.id && item.status !== 'unmatched');
    // The same request brings the release date and the platforms of each title (the filters of the lists).
    const popularity = {}, facts = {};
    for (const [n, item] of titles.entries()) {
      if (!quiet) topNote.textContent = `Consultando plataformas y logos en TMDB (${n + 1} de ${titles.length}) · ${itemTitle(item)}`;
      const kind = item.kind === 'tv' ? 'tv' : 'movie';
      const found = await tmdbFacts(item.tmdb.id, kind, key).catch(() => null);
      popularity[`${kind}:${item.tmdb.id}`] = found?.popularity || 0;
      if (found) facts[item.id] = found;
    }
    const withFacts = Object.fromEntries(Object.entries(current.sections).map(([section, items]) => [section, items.map((item) => facts[item.id]
      ? { ...item, tmdb: { ...item.tmdb, providers: facts[item.id].providers, ...(facts[item.id].released ? { released: facts[item.id].released } : {}),
        ...(facts[item.id].countries.length ? { countries: facts[item.id].countries } : {}), ...(facts[item.id].language ? { language: facts[item.id].language } : {}),
        logos: facts[item.id].logos, trailer: facts[item.id].trailer, ...(facts[item.id].creators.length ? { creators: facts[item.id].creators } : {}),
        ...(facts[item.id].titleLogo !== undefined ? { titleLogo: facts[item.id].titleLogo } : {}),
        ...(facts[item.id].lastEpisode ? { lastEpisode: facts[item.id].lastEpisode } : {}),
        ...(item.kind === 'tv' ? { nextEpisode: facts[item.id].nextEpisode, seasonPremieres: facts[item.id].seasonPremieres,
          ...(facts[item.id].upcoming ? { upcoming: [...(item.tmdb.upcoming || [])
            .filter(episode => episode.season !== facts[item.id].nextEpisode.season && episodePremiereWindow(episode)), ...facts[item.id].upcoming] } : {}) } : {}) } } : item)]));
    const ranked = rankTop(withFacts, trending, popularity);
    const changed = JSON.stringify(ranked) !== JSON.stringify(current.sections);
    if (changed) await store(ranked);
    try { localStorage.setItem(TOP_REFRESHED, new Date().toISOString().slice(0, 10)); } catch {}
    const lines = LIBRARY_SECTIONS.map(({ key, label }) => [label, libraryTop({ sections: ranked }, key)])
      .filter(([, top]) => top.length).map(([label, top]) => `${label}: ${top.map(({ item }, i) => `${i + 1}. ${itemTitle(item)}`).join(' · ')}`);
    topNote.textContent = lines.length ? `Top actualizado. ${lines.join(' — ')}` : 'Todavía no hay títulos con ficha de TMDB para el top.';
  }
  const topButton = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    topButton.disabled = true;
    try { await refreshTop(); } catch (error) { topNote.textContent = error.message; } finally { topButton.disabled = false; }
  } }, 'Actualizar top, plataformas y estrenos con TMDB');

  // ---- What is in the library ----
  const list = el('div', { class: 'library-admin-list' }, el('p', { class: 'note' }, 'Cargando la biblioteca…'));
  const reviewPath = '#/admin/biblioteca/no-identificadas';
  const reviewLink = el('a', { href: reviewPath, class: 'btn secondary' }, 'No identificadas');
  const reviewNav = el('nav', { class: 'actions', 'aria-label': 'No identificadas por tipo' });
  function drawList() {
    const counts = Object.fromEntries(LIBRARY_SECTIONS.map((s) => [s.key, (current.sections[s.key] || []).filter(unidentifiedItem).length]));
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    reviewLink.textContent = `No identificadas · ${total}`;
    reviewNav.replaceChildren(...[{ page: '', label: 'Todas', count: total }, ...LIBRARY_SECTIONS.map((s) => ({ ...s, count: counts[s.key] }))].map((s) =>
      el('a', { href: reviewPath + (s.page ? '/' + s.page : ''), class: `btn ${unidentifiedSection === s.page ? '' : 'secondary'}`,
        'aria-current': unidentifiedSection === s.page ? 'page' : null }, `${s.label} · ${s.count}`)));
    const search = unidentified ? '' : foldSearchText(publishedQuery.value).trim();
    const type = unidentified ? '' : publishedType.value;
    list.replaceChildren(...LIBRARY_SECTIONS.filter(s => (!type || s.key === type)
      && (!unidentified || !unidentifiedSection || s.page === unidentifiedSection)).flatMap((section) => {
      const items = (current.sections[section.key] || []).filter(item => (unidentified ? unidentifiedItem(item) : !item.pendingIdentification)
        && (!search || foldSearchText(`${itemTitle(item)} ${itemYear(item)}`).includes(search)));
      if (search && !items.length) return [];
      return [el('h3', {}, `${section.label} · ${items.length}`), ...(items.length ? items.map((item) => el('div', { class: 'library-item', 'data-library-id': item.id },
        el('div', { class: 'library-item-row' },
          item.tmdb?.poster ? el('img', { src: item.tmdb.poster, alt: '', referrerpolicy: 'no-referrer' }) : el('span', { class: 'thumb' }),
          el('span', { class: 'meta' }, el('b', {}, `${itemTitle(item)}${itemYear(item) ? ` (${itemYear(item)})` : ''}`),
            el('span', { class: 'note' }, `${unidentifiedItem(item) ? 'Sin ficha de TMDB · ' : ''}${item.kind === 'tv' ? `${new Set(item.episodes.map((e) => e.season)).size} temporadas · ${item.episodes.length} capítulos con enlace` : 'Con enlace'}`)),
          item.pendingIdentification ? null : el('button', { class: `btn small ${item.featured ? '' : 'secondary'}`, type: 'button', 'aria-pressed': String(!!item.featured),
            title: item.featured ? 'Quitar de la portada' : 'Mostrar en la portada de inicio', onclick: (event) => toggleFeatured(section.key, item, event.currentTarget) },
            item.featured ? '★ En portada' : '☆ Destacar'),
          item.pendingIdentification ? null : el('button', { class: 'btn small secondary', type: 'button', onclick: () => editTrailer(section.key, item) }, 'Tráiler'),
          unidentifiedItem(item)
            ? [el('button', { class: 'btn small secondary', type: 'button', onclick: () => openTitleEditor(section.key, item) }, 'Editar'), el('button', { class: 'btn small', type: 'button', onclick: () => openMatcher(section.key, item) }, 'Buscar en TMDB')]
            : el('button', { class: 'btn small secondary', type: 'button', onclick: () => openTitleEditor(section.key, item) }, 'Editar')))) : [el('p', { class: 'note' }, unidentified ? 'No quedan títulos sin identificar en esta sección.' : 'Todavía no hay ninguno.')])];
    }));
    if (search && !list.children.length) list.append(el('p', { class: 'note', role: 'status' }, 'No hay títulos publicados que coincidan.'));
  }

  const configurationPanel = el('details', { class: 'image-settings' }, el('summary', {}, 'Configuración: TMDB, LuluStream, Google Drive y Vidara'));
  const initialControls = [scanButton, mixedScan, saveFolders, saveKey, saveLulu, saveDrive, saveVidara, readVidara, moveButton];
  initialControls.forEach(control => { control.disabled = true; });
  scanNote.textContent = 'Cargando configuración…';
  (async () => {
    try {
      const library = await fetchLibrary({ fresh: true });
      const { importState, ...configuration } = await readSettings();
      settings = configuration;
      const imported = JSON.parse(importState || '{}');
      const { matches = {}, pending = {} } = imported;
      const repairedPending = luluPublicLinks(pending);
      const correctedCount = (library.luluMigrationCount || 0) + repairedPending.changed;
      if (correctedCount) {
        // Publish the normalized original sections, not an incomplete cached list or a rescanned folder.
        // The existing transaction rejects concurrent edits and preserves private settings.
        scanNote.textContent = `Corrigiendo ${correctedCount} enlaces de LuluStream…`;
        const publication = libraryParts(luluStorageLinks(library.luluMigrationSections));
        await publish({ ...publication, importState: JSON.stringify({ ...imported, matches, pending: repairedPending.sections }),
          beforeUpdatedAt: library.updatedAt || '' });
        library.updatedAt = publication.index.updatedAt;
        library.luluMigrationCount = 0;
        cachedAt = Date.now();
      }
      remembered = matches;
      if (settings.tmdb) key.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      if (settings.vidara) vidaraKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      const savedVidara = (settings.sourceFolders || []).filter(source => source.provider === 'vidara');
      drawVidaraFolders(savedVidara.map(source => ({ id: String(source.id), name: source.name || `Carpeta ${source.id}` })), savedVidara);
      if (settings.drive) driveKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      for (const {section,input} of folderInputs) input.value=(settings.sourceFolders||[]).filter(s=>s.section===section.key && s.url).map(s=>s.url).join('\n');
      if (settings.lulu) luluKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      current = { ...library, sections: Object.fromEntries(LIBRARY_SECTIONS.map(({ key }) => [
        key, [...(library.sections[key] || []), ...(repairedPending.sections[key] || [])],
      ])) };
      drawList();
      libraryReady = true;
      scanNote.textContent = correctedCount ? `Hecho: ${correctedCount} enlaces de LuluStream corregidos automáticamente a luplaylu.com/d/.`
        : settings.lulu ? 'Clave de LuluStream guardada.' : 'No hay una clave de LuluStream guardada.';
      // The top follows TMDB by itself: once a day, when the administrator opens this page.
      let last = '';
      try { last = localStorage.getItem(TOP_REFRESHED) || ''; } catch {}
      if (!unidentified && settings.tmdb && last !== new Date().toISOString().slice(0, 10)) refreshTop(true).catch(() => {});
    } catch (error) { say(error.message, true); scanNote.textContent = 'No se pudo cargar la configuración o biblioteca: ' + error.message; list.replaceChildren(); }
    finally { initialControls.forEach(control => { control.disabled = false; }); }
  })();
  saveKey.addEventListener('click', async () => {
    saveKey.disabled = true; say('Comprobando la clave en TMDB…');
    try {
      if (!key.value.trim()) throw new Error('Pega la clave de TMDB.');
      await checkTmdbKey(key.value.trim());
      await updateSettings({ tmdb: key.value.trim() }); key.value = ''; key.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      say('Clave de TMDB guardada (privada, solo para el administrador).');
    } catch (error) { say(error.message, true); } finally { saveKey.disabled = false; }
  });
  saveLulu.addEventListener('click', async () => {
    saveLulu.disabled = true; say('Comprobando la clave en LuluStream…');
    try {
      if (!luluKey.value.trim()) throw new Error('Pega la clave de la API de LuluStream.');
      const root = await luluFolder(0, luluKey.value.trim());
      await updateSettings({ lulu: luluKey.value.trim() });
      scanNote.textContent = 'Clave de LuluStream guardada. Ya puedes actualizar los vídeos.'; luluKey.value = ''; luluKey.placeholder = 'Clave guardada (escribe otra para cambiarla)';
      say(`Clave de LuluStream guardada (privada). Carpetas: ${root.folders.map((f) => f.name).join(', ') || 'ninguna'}.`);
    } catch (error) { say(error.message, true); } finally { saveLulu.disabled = false; }
  });
  if (unidentified) return [el('div', { class: 'section-head' }, el('h2', {}, 'No identificadas'),
    el('a', { href: '#/admin/biblioteca', class: 'btn secondary' }, 'Volver a Pelis y series')),
    el('p', { class: 'note' }, 'Elige un tipo y pulsa «Buscar en TMDB» en el título pendiente. Puedes buscar por nombre o pegar el enlace de su ficha. Al elegir la ficha se publican sus vídeos y capítulos.'),
    reviewNav, editor, status, list];
  configurationPanel.append(
      el('p', { class: 'note' }, 'Crea una clave gratuita en themoviedb.org → Ajustes → API y pégala aquí. Se guarda en Firebase, visible solo para el administrador.'),
      field('Clave de TMDB', key), el('div', { class: 'actions' }, saveKey),
      el('p', { class: 'note' }, 'La clave de la API de LuluStream (LuluStream → API) sirve para leer tus carpetas. También es privada.'),
      field('Clave de LuluStream', luluKey), el('div', { class: 'actions' }, saveLulu),
      el('p', {class:'note'}, 'Para Drive, añade una clave de Google Cloud con Google Drive API habilitada. Se guarda solo para el administrador y viaja cifrada en los enlaces de vídeo.'),
      field('Clave de Google Drive',driveKey), el('div',{class:'actions'},saveDrive),
      el('p', { class: 'note' }, 'Pega tu clave de Vidara. Se guarda en la configuración privada del administrador.'),
      field('Clave de Vidara', vidaraKey), el('div', { class: 'actions' }, saveVidara));
  return [el('div', { class: 'section-head' }, el('h2', {}, 'Pelis y series')),
    el('div', { class: 'actions' }, reviewLink),
    el('label', { class: 'actions library-switch' }, toggle, 'Mostrar Películas, Series y Documentales a los usuarios (web y app)'),
    configurationPanel,
    el('h3',{},'Carpetas de Google Drive y LuluStream'),
    el('p',{class:'note'},'Puedes importar de Google Drive, LuluStream y Vidara en la misma búsqueda. Al actualizar se añaden los vídeos nuevos y se retiran los borrados de las carpetas leídas. Si falla una carpeta de Vidara, se conservan sus enlaces y puedes importar las demás. Si queda otra copia del mismo título o capítulo, se conserva. En series, usa Nombre de serie/Temporada 1/1x01.mp4. Las carpetas de Drive deben permitir lectura a cualquiera con el enlace.'),
    el('p',{class:'note'},'Haz una primera actualización con todas tus carpetas para registrar las copias de los títulos que ya tienes. Los enlaces antiguos sin origen de carpeta se conservan hasta encontrarlos en una lectura.'),
    ...folderInputs.map(({section,input})=>field(`Carpetas de ${section.label}`,input)),
    el('h3', {}, 'Carpetas de Vidara'),
    el('p', { class: 'note' }, 'Carga las carpetas, revisa su categoría y pulsa «Importar solo Vidara». Usa «Buscar e importar carpetas» para incluir los demás proveedores. Si Vidara lista las temporadas por separado, se proponen como Series las carpetas con nombres como «Tulsa King (Temporada 1)». Los capítulos pueden llamarse «Tulsa King 1x01» o «Capítulo 1».'),
    readVidara, vidaraNote, vidaraRows,
    el('div',{class:'actions'},saveFolders,vidaraScan,mixedScan),folderNote,folderReport,
    privateDriveToken ? el('details', { class: 'library-private-drive' },
      el('summary', {}, 'Importar desde Google Drive'),
      el('p', { class: 'note' }, 'Primero comprueba la carpeta privada. La vista previa no publica vídeos ni modifica tu catálogo.'),
      privateDriveUrl, privateDriveCheck, driveImportPreview ? driveImportPrepare : null, privateDriveNote, driveImportReport) : null,
    el('h3', {}, 'Leer las carpetas de LuluStream'),
    el('p', { class: 'note' }, 'Peliculas/ con un vídeo por película, Series/Nombre/Temporada 1/ con los capítulos (1x01, S01E01…) y Documentales/. Los títulos nuevos quedan en «No identificadas» hasta que elijas su ficha. Los títulos ya identificados conservan la ficha aunque cambien de proveedor.'),
    el('div', { class: 'actions' }, scanButton, moveButton), scanNote, scanReport,
    el('h3', {}, 'Portada y Top 10 de películas, series y documentales'),
    el('p', { class: 'note' }, 'Pulsa «☆ Destacar» en un título para que salga en Inicio junto a los eventos destacados. Los tops de películas, series y documentales siguen las tendencias de la semana y la popularidad de TMDB. Se actualizan una vez al día al abrir esta página.'),
    el('div', { class: 'actions' }, topButton), topNote,
    el('h3', {}, 'Títulos publicados'), publishedSearch,
    el('details', { class: 'image-settings' }, el('summary', {}, 'Añadir un título con TMDB'), searchForm, results),
    editor, status, list];
}
