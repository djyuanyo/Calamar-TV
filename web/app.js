import { createViewerVodLibrary } from './viewer-vod-library.js';
import { tvGuide } from './tv-guide.js';
import { documentaryChapters, mobileLibraryPage, mobileRecommendations, mobileRecommendationRow, recentTvChannels } from './mobile-catalog.js';
import { matchChannelText } from './search-text.js';
import { loadGuide, onAir } from './epg.js';
import { uiIcon } from './ui-icons.js';
import { currentRouteHash, syncLibraryAddress, followLibraryLink } from './library-links.js';
import { eventSport, eventSportTabs } from './event-sports.js';
import { loadEpisodeHistory, saveEpisodeHistory, mergeEpisodeHistory, recordEpisode } from './episode-history.js';
import { viewingSession } from './user-playback.js';
import { createWebAccess } from './web-access.js';
import { eventCover as drawEventCover } from './event-art.js';
import { isSamsungTizen, updateAppDownload } from './app-links.js';
import { playbackTimer } from './sleep-timer.js';
import { zicoEventApi, expandEventSources } from './event-sources.js';
import { premiumZicoIframe, zicoPlayerIframe, zicoPublicIframe } from './zico-channel.js';
import { usesZicoAgenda } from './zico-agenda.js';
import { mountRenewable, hostedPage } from './renewable-player.js';
import { fetchScores, fetchSummary, matchExpired, matchDeadline, shouldPollMatch } from './match-scores.js';
import { parseMatchCenter, renderMatchCenter, eventMatchModel, withPlayerExtras, LINEUPS_ENDPOINT } from './match-center.js';
import { fetchOdds, fetchGoalMarkets, fetchHistory } from './polymarket.js';
import { matchKey, votingOpen, tally, voterId, myPick, rememberPick, fetchVotes, sendVote, VOTES_MS } from './votes.js';
import { findBySlug, leagueSlugs, leagueEvents, merge, byChannelName, setLogoCopies, events, catalogEvents, PENDING, FINISHED, eventRows, liveEvents, todayLeagueEvents, thisWeekEvents, LIVE_ROW, homeHighlights, groups, categoryList, webPlayback, findChannel, explainStreamError, streamFailureReport, PLAYER_ENDPOINT } from './catalog.js';
import { eventPath, eventShareLink, channelShareLink, leagueShareLink, liveShareLink, EVENT_STATES } from './sports.js';
import { initControls, icon } from './player-controls.js';
import { mountTs, videoFailure } from './ts-player.js';
import { offerChannelReport, channelCorrectionNotice, playbackReportTarget } from './channel-reports.js';
import { findIptvOriginal, iptvHlsKey, iptvPilotCdn, iptvOverflow } from './iptv-vps.js';
import { autoplay, soundChosen } from './autoplay.js';
import { watchPlaybackStall } from './playback-stall.js';
import { prepareCastSource } from './cast-adapter.js';
import { openMulti, closeMulti, multiPlayable, MULTI_MAX } from './multi-view.js';
import { pickMultiEvent, closeMultiPicker } from './multi-picker.js';
import { LIBRARY_SECTIONS, sectionByPage, libraryVisible, fetchLibrary as loadLegacyLibrary, libraryPage, libraryDetail, libraryEpisode, playable, continueRow,
  cachedLibrary as cachedLegacyLibrary, libraryFeatured, libraryTop, topRow, itemTitle, itemLine, itemPath, halloweenOn, halloweenRow, halloweenPage, HALLOWEEN_PAGE, platformPage, PLATFORM_PAGE, christmasPage, CHRISTMAS_PAGE, CHRISTMAS_TITLE,
  loadProgress, saveProgress, recordProgress, removeProgress, progressList, skipButton, withIntroDb, episodeAvailable, listedEpisodes, finished, librarySearch, browseCard, similarTitles, gateSlides } from './library.js';
import { startProfiles, onProfilesChanged, needsProfile, pickedThisVisit, profileData, listEntries, lastLiked, toggleMyList, rateTitle, inMyList, ratingOf, isFavorite, toggleFavoriteChannel, rememberWatched, watchedEntries, recentChannelIds, signedUser, accountProfiles, activeProfile } from './profiles.js';
import { accountPage, paintAccountButton, profileGate, signIn } from './account.js';
import { initCast } from './cast-player.js';
import { startProgressSync, refreshProgress } from './progress-sync.js';
import { sourceOptions, selectedSource, preferDriveCompatibility, renderSourcePicker } from './player-sources.js';
import { audienceTarget, sessionId, visitKey, madridDay, eventLabel, nextStart, HEARTBEAT_MS, COUNT_MS, CARDS_MS, CARD_TARGETS } from './audience.js';

const view = document.getElementById('view');
const search = document.getElementById('search');
let stopMusic = null;
let sharedStarted = false;
// Firebase loads on demand so the bundled catalog works even when it cannot be reached.
let firebase = null;
// True while the administrator is signed in on this browser (see the library section below).
let libraryAdmin = false;
const shared = () => (firebase ||= import('./firebase.js'));
const showChannelCorrections = channelCorrectionNotice(el, shared);
let accessReturnHash = null;
let admissionSignature = '';
const webAccess = createWebAccess(shared, admission => {
  const signature = JSON.stringify([admission.decision, admission.user?.uid || null, admission.administrator === true]);
  if (signature === admissionSignature) return;
  admissionSignature = signature;
  showChannelCorrections(admission.decision === 'allowed' && !admission.user?.isAnonymous ? admission.user?.uid || null : null);
  if (typeof route === 'function') route();
});
let sharedValue = null;
// True once the live catalog arrived, failed or took too long: until then a link to an event or channel
// missing from the bundled copy is still loading, not missing.
let sharedSettled = false;
const settleShared = () => { if (sharedSettled) return; sharedSettled = true; if (!location.hash.startsWith('#/admin')) route(); };
let sportDefinitions = { sports: [{ id: 'other', name: 'Otros deportes', icon: '🏅', aliases: [] }], leagues: {} };
let liveSport = 'all';
let sportsRequest = null;
function loadSports() {
  return (sportsRequest ||= fetchJson('data/sports.json').then(definitions => {
    if (definitions?.sports?.length) sportDefinitions = definitions;
  }).catch(() => { sportsRequest = null; }));
}
const state = { tdt: null, custom: null, channels: [], error: '' };

// The staged catalogue is opt-in. Never use public records as fallback when it is on.
const viewerVod = createViewerVodLibrary({
  owner: () => {
    const { user, decision } = webAccess.current();
    return { enabled: sharedValue?.librarySessionOnly === true,
      uid: decision === 'allowed' && user?.emailVerified === true && !user.isAnonymous ? user.uid : '' };
  },
  token: async uid => {
    const { auth } = await shared();
    const user = auth.currentUser;
    if (user?.uid !== uid || user.emailVerified !== true || user.isAnonymous) return null;
    const token = await user.getIdToken();
    return auth.currentUser === user ? token : null;
  },
  legacy: loadLegacyLibrary,
  legacyCached: cachedLegacyLibrary,
});
const { cached: cachedLibrary, load: fetchLibrary } = viewerVod;


export async function fetchJson(path) {
  const bundled = window.calamarTizenData?.[path];
  if (bundled) return structuredClone(bundled);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    // Revalidate the same URL instead of creating a unique CDN cache miss on every load.
    const response = await fetch(path, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error('se agotó el tiempo de conexión');
    throw error;
  } finally { clearTimeout(timeout); }
}

let catalogRequest = null;
export function loadCatalog() {
  return (catalogRequest ||= requestCatalog().finally(() => { catalogRequest = null; }));
}

async function requestCatalog() {
  // Optional artwork cannot hold up the catalogue or the account screen.
  fetchJson('data/logos.json').then(setLogoCopies).catch(() => {});
  const [tdt, custom] = await Promise.all([fetchJson('data/tdt.json'), fetchJson('data/custom.json')]);
  state.tdt = tdt;
  state.custom = sharedValue || custom;
  state.channels = merge(tdt, state.custom);
  if (!sharedStarted) {
    sharedStarted = true;
    // Keep the bundled catalog usable even if Firebase cannot be reached.
    setTimeout(settleShared, 12000);
    shared().then(({ watchCatalog }) => watchCatalog(custom, ({ data }) => {
      sharedValue = data;
      sharedSettled = true;
      state.custom = data;
      state.channels = merge(state.tdt, data);
      if (!location.hash.startsWith('#/admin')) route();
    }, settleShared)).catch(settleShared);
  }
  return state;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (tag === 'img') node.decoding = 'async';
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined) node.append(child);
  return node;
}
export { el };

document.getElementById('open-credits').addEventListener('click', () => document.getElementById('credits').showModal());

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

/** A stable hue per channel so every card gets its own colour without any artwork. */
function hue(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

const eventCover = (c, cls) => drawEventCover(el, c, cls);
function logo(c, cls) {
  const fallback = () => el('span', { class: `initials ${cls || ''}`.trim() }, initials(c.name));
  if (!c.logo) return fallback();
  const img = el('img', { src: c.logo, alt: '', loading: cls ? 'eager' : 'lazy', fetchpriority: cls === 'hero-art' ? 'high' : null, referrerpolicy: 'no-referrer', class: cls });
  img.addEventListener('error', () => img.replaceWith(fallback()));
  return img;
}

/** A channel or event card; with `pick` it selects for multi-screen instead of opening. */
function card(c, pick = null) {
  return el(
    'button',
    { class: `${c.event ? 'card event-card' : 'card'}${pick?.selected ? ' picked' : ''}`, type: 'button', style: c.color && !c.event ? `--h:${hue(c.name)};--c:${c.color}` : `--h:${hue(c.name)}`,
      onclick: pick ? pick.toggle : () => open(c), 'aria-pressed': pick ? String(!!pick.selected) : null, 'aria-label': pick ? c.name : null,
      title: pick ? `${pick.selected ? 'Quitar' : 'Añadir'} ${c.name}` : c.pending ? `${c.name} · ${PENDING}` : c.playable ? `Ver ${c.name}` : `Abrir la web de ${c.name}` },
    el(
      'span',
      { class: 'art' },
      c.event ? eventCover(c, 'event-cover') : logo(c),
      c.event ? eventBadge(c, 'badge') : null,
      cardAudience(c),
      pick ? el('span', { class: 'pick-mark', 'aria-hidden': 'true' }, pick.selected ? String(pick.selected) : '+') : c.playable ? el('span', { class: 'play-hover' }, icon('play')) : null,
    ),
    el('span', { class: 'name' }, c.name),
    el('span', { class: 'sub' }, c.event ? c.meta || c.channelName : c.region || c.group),
  );
}

/**
 * Teams' crests stay on top of the event's cover (or the league's background), including manual
 * matches. Events without registered crests keep their full photo.
 */

/** Until an event starts its badge shows the date and time; then «En directo». */
const matchScores = new Map();
function eventBadge(c, cls) {
  const label = eventLabel(c, Date.now(), EVENT_STATES);
  const score = matchScores.get(c.matchId);
  const upcoming = label.upcoming && (!score || score.state === 'scheduled');
  const badge = el('span', { class: `${cls}${(score || label).live ? ' live' : ''}${upcoming ? ' upcoming' : ''}`, 'data-match-id': c.matchUrl && c.matchId ? c.matchId : null, 'data-match-start': c.matchUrl ? c.startAt : null, title: c.matchUrl ? 'Resultados: ESPN' : null }, upcoming ? label.text : score?.text || (c.matchUrl ? 'Consultando marcador…' : label.text));
  return badge;
}

/**
 * Events whose score is followed: all events (a finished one comes back if ESPN corrects it), and of the
 * imported matches only those of the coming days, not the whole season.
 */
const pollableEvents = (custom, now = Date.now()) => catalogEvents(custom).filter((e) => !e.imported
  || (Date.parse(e.startAt) <= now + 7 * 86400000 && Date.parse(e.startAt) + 86400000 > now));
let scoreBusy = false;
async function refreshScores() {
  if (scoreBusy || document.hidden) return;
  const starts = new Map();
  for (const e of pollableEvents(state.custom)) if (e.matchUrl && e.matchId) starts.set(String(e.matchId), e.startAt || '');
  for (const n of document.querySelectorAll('[data-match-id]')) if (!starts.get(n.dataset.matchId)) starts.set(n.dataset.matchId, n.dataset.matchStart || '');
  for (const id of [...starts.keys()]) if (!shouldPollMatch(id)) starts.delete(id);
  if (!starts.size) return;
  scoreBusy = true;
  try {
    // One ESPN scoreboard per day for all the cards, not one whole summary per match.
    const results = await fetchScores(starts).catch(() => new Map());
    for (const id of starts.keys()) {
      if (!results.has(id)) continue;
      const result = results.get(id);
      if (result) matchScores.set(id, result); else matchScores.delete(id);
      const shown = result || { text: 'Marcador no disponible', live: false };
      for (const node of document.querySelectorAll('[data-match-id]')) if (node.dataset.matchId === id) {
        const scheduled = shown.state === 'scheduled' && Date.parse(node.dataset.matchStart) > Date.now();
        node.textContent = scheduled ? eventLabel({ startAt: node.dataset.matchStart }, Date.now(), EVENT_STATES).text : shown.text;
        node.classList.toggle('live', shown.live); node.classList.toggle('upcoming', scheduled);
      }
    }
  } finally { scoreBusy = false; syncEventExpiry(); }
}
let expiryTimer, expiredEvents = '';
function syncEventExpiry() {
  clearTimeout(expiryTimer);
  const now = Date.now(), ids = catalogEvents(state.custom).filter(e => e.matchUrl && e.matchId).map(e => String(e.matchId));
  const fingerprint = ids.filter(id => matchExpired(id, now)).sort().join('|');
  const changed = fingerprint !== expiredEvents; expiredEvents = fingerprint;
  const next = Math.min(...ids.map(matchDeadline).filter(time => time > now));
  if (Number.isFinite(next)) expiryTimer = setTimeout(syncEventExpiry, Math.min(next - now + 1, 2147483647));
  if (changed && !location.hash.startsWith('#/admin') && player.hidden) route();
}
setInterval(refreshScores, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncEventExpiry(); refreshScores(); } });
new MutationObserver(records => { if (records.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches('[data-match-id]') || n.querySelector('[data-match-id]'))))) refreshScores(); }).observe(view, { childList: true, subtree: true });

const cardCounts = new Map();
let cardsReady = false, cardsBusy = false, cardsCheckedAt = 0;
function eyeIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/>';
  return svg;
}
function cardAudience(c) {
  const target = audienceTarget(c), count = cardsReady ? cardCounts.get(target) || 0 : '—';
  return el('span', { class: 'card-viewers', 'data-audience-target': target, 'aria-label': `${count} personas viendo` }, eyeIcon(), el('b', {}, String(count)));
}
function paintCardAudience() {
  for (const node of document.querySelectorAll('[data-audience-target]')) {
    // Only the first cards are counted; the others show no number rather than a wrong 0.
    node.hidden = cardsReady && !cardCounts.has(node.dataset.audienceTarget);
    const count = cardsReady ? cardCounts.get(node.dataset.audienceTarget) || 0 : '—';
    node.querySelector('b').textContent = String(count); node.setAttribute('aria-label', count === '—' ? 'Espectadores no disponibles' : `${count} personas viendo`);
  }
}
async function refreshCardAudience() {
  // Not while a player covers the cards: viewers would spend reads on numbers nobody sees.
  if (document.hidden || cardsBusy || !document.querySelector('[data-audience-target]') || document.getElementById('player')?.hidden === false) return;
  const targets = [...new Set([...document.querySelectorAll('[data-audience-target]')].map((n) => n.dataset.audienceTarget))].slice(0, CARD_TARGETS);
  const known = targets.every((t) => cardCounts.has(t));
  if (cardsCheckedAt && known && Date.now() - cardsCheckedAt < CARDS_MS) { paintCardAudience(); return; }
  cardsBusy = true;
  try {
    const f = await shared(), counts = await f.viewersOf(targets);
    cardCounts.clear(); for (const [target, count] of counts) cardCounts.set(target, count); cardsReady = true;
  } catch { cardsReady = false; }
  finally { cardsBusy = false; cardsCheckedAt = Date.now(); paintCardAudience(); }
}
setInterval(refreshCardAudience, CARDS_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { cardsCheckedAt = 0; refreshCardAudience(); } });
new MutationObserver(records => { if (records.some(r => [...r.addedNodes].some(n => n.nodeType === 1 && (n.matches('[data-audience-target]') || n.querySelector('[data-audience-target]'))))) refreshCardAudience(); }).observe(view, { childList: true, subtree: true });

function sectionHead(title, aside) {
  return el('div', { class: 'section-head' }, el('h2', {}, title), aside);
}

/** A horizontal row of cards with previous/next arrows on devices that have a pointer. */
function rail(items, { wide = false, limit = 40 } = {}) {
  const track = el('div', { class: wide ? 'rail wide' : 'rail' }, items.slice(0, limit).map(c => card(c)));
  const button = (dir, label) => el('button', { class: `rail-btn ${dir}`, type: 'button', 'aria-label': label, hidden: true }, icon(dir === 'prev' ? 'left' : 'right'));
  const prev = button('prev', 'Anteriores');
  const next = button('next', 'Siguientes');
  const sync = () => {
    prev.hidden = track.scrollLeft < 8;
    next.hidden = track.scrollLeft + track.clientWidth >= track.scrollWidth - 8;
  };
  const step = (dir) => track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  track.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
  if (window.ResizeObserver) new ResizeObserver(sync).observe(track);
  requestAnimationFrame(sync);
  return el('div', { class: 'rail-wrap' }, prev, track, next);
}

let highlightTimer = null, highlightHost = null, highlightItems = [], highlightIndex = 0;
function stopHighlight() { clearTimeout(highlightTimer); highlightTimer = null; highlightHost = null; }
function scheduleHighlight() {
  clearTimeout(highlightTimer);
  if (!highlightHost || highlightItems.length < 2 || document.hidden) return;
  highlightTimer = setTimeout(() => {
    if (!highlightHost?.isConnected || !player.hidden) return;
    showHighlight(highlightIndex + 1);
  }, 5000);
}
function showHighlight(index, user = false) {
  if (!highlightHost) return;
  const focused = highlightHost.contains(document.activeElement);
  highlightIndex = (index + highlightItems.length) % highlightItems.length;
  const firstDot = mobileLayout.matches ? Math.max(0, Math.min(highlightIndex - 2, highlightItems.length - 5)) : 0;
  const dotItems = mobileLayout.matches ? highlightItems.slice(firstDot, firstDot + 5) : highlightItems;
  const dots = highlightItems.length > 1 ? el('div', { class: 'slider-dots', role: 'group', 'aria-label': 'Elegir destacado' },
    dotItems.map((item, offset) => el('button', { type: 'button', 'aria-label': item.name, 'aria-pressed': String(firstDot + offset === highlightIndex), onclick: () => showHighlight(firstDot + offset, true) }))) : null;
  highlightHost.replaceChildren(heroSection(highlightItems, highlightIndex), ...(dots ? [dots] : []));
  if (focused || user) (mobileLayout.matches ? highlightHost.querySelector('.slider-dots [aria-pressed=true]') : highlightHost.querySelectorAll('.pick')[highlightIndex] || highlightHost.querySelector('button'))?.focus({ preventScroll: true });
  scheduleHighlight();
}
/** Moves on its own every 5 seconds; it can also be swiped (touch or mouse) or moved with the arrow keys. */
function highlightSlider(items) {
  highlightItems = items; highlightIndex = 0;
  const host = highlightHost = el('div', { class: 'highlight-slider', 'aria-roledescription': 'carrusel', 'aria-label': 'Destacados de portada' });
  let start = null, swiped = false;
  host.addEventListener('pointerdown', (e) => {
    swiped = false;
    if (highlightItems.length < 2 || (e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('.hero-picks, .slider-dots')) return;
    start = { x: e.clientX, y: e.clientY };
    clearTimeout(highlightTimer);
  });
  host.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { swiped = true; showHighlight(highlightIndex + (dx < 0 ? 1 : -1)); }
    else scheduleHighlight();
  });
  host.addEventListener('pointercancel', () => { start = null; scheduleHighlight(); });
  // A swipe that ends over a button must not also open the channel.
  host.addEventListener('click', (e) => { if (swiped) { swiped = false; e.preventDefault(); e.stopPropagation(); } }, true);
  host.addEventListener('dragstart', (e) => e.preventDefault());
  host.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' || highlightItems.length < 2 || e.target.matches('input, textarea, select')) return;
    e.preventDefault(); showHighlight(highlightIndex + (e.key === 'ArrowRight' ? 1 : -1), true);
  });
  showHighlight(0); return host;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(highlightTimer); else scheduleHighlight(); });

// When an event reaches its start time the home page is redrawn so its badge changes to «En directo».
let startTimer = null;
function scheduleStartRefresh(list) {
  clearTimeout(startTimer);
  const wait = nextStart(list);
  if (wait === null) return;
  startTimer = setTimeout(() => {
    if (player.hidden && !location.hash.startsWith('#/admin') && !search.value.trim()) route();
    else scheduleStartRefresh(list);
  }, Math.min(wait + 500, 6 * 3600000));
}

function heroSection(list, index = 0) {
  const c = list[index];
  const picks =
    list.length > 1
      ? el(
          'div',
          { class: 'hero-picks', role: 'group', 'aria-label': 'Canales destacados' },
          list.map((p, i) =>
            el(
              'button',
              {
                class: 'pick',
                type: 'button',
                title: p.name,
                'aria-label': p.name,
                'aria-pressed': String(i === index),
                onclick: () => {
                  showHighlight(i, true);
                },
              },
              p.event || p.libraryHero ? eventCover(p, 'pick-cover') : logo(p),
            ),
          ),
        )
      : null;
  if (c.libraryHero) {
    // A film or series «En portada»: its TMDB backdrop, and play (films) or its page (series).
    const film = c.item.kind !== 'tv' && c.item.url;
    return el('section', { class: 'hero event-hero library-hero', style: `--h:${hue(c.name)}`, 'aria-label': `${c.section.one} destacada` },
      el('div', { class: 'hero-bg' }),
      c.cover ? eventCover(c, 'event-hero-cover') : null,
      el('div', { class: 'hero-body' },
        el('span', { class: 'tag' }, c.section.label),
        el('h1', {}, c.name),
        el('p', { class: 'hero-meta' }, itemLine(c.section, c.item)),
        c.item.tmdb?.overview ? el('p', { class: 'hero-overview' }, c.item.tmdb.overview) : null,
        el('div', { class: 'hero-actions' },
          film ? el('button', { class: 'btn lg', type: 'button', onclick: () => open(playable(c.section, c.item)) }, icon('play'), 'Ver ahora') : null,
          el('a', { class: `btn lg ${film ? 'secondary' : ''}`, href: itemPath(c.section, c.item) }, film ? 'Más información' : 'Ver episodios'))),
      picks);
  }
  let section = el(
    'section',
    { class: c.event ? 'hero event-hero' : 'hero', style: `--h:${hue(c.name)}`, 'aria-label': 'Canal destacado' },
    el('div', { class: 'hero-bg' }),
    c.event ? eventCover(c, 'event-hero-cover') : logo(c, 'hero-art'),
    el(
      'div',
      { class: 'hero-body' },
      c.event ? eventBadge(c, 'event-state') : null,
      el('h1', {}, c.name),
      el('p', { class: 'hero-meta' }, c.event ? c.meta || c.channelName : [c.group, c.region, c.own ? 'Canal de Calamar TV' : 'Emisión oficial en abierto'].filter(Boolean).join(' · ')),
      el(
        'div',
        { class: 'hero-actions' },
        el('button', { class: 'btn lg', type: 'button', onclick: () => open(c) }, icon('play'), 'Ver ahora'),
      ),
    ),
    picks,
  );
  return section;
}

/** The library for the home page: what is already here, downloaded in the background the first time. */
let homeLibraryAsked = false;
function homeLibrary() {
  if (!libraryShown()) return null;
  const library = cachedLibrary();
  if (!library && !homeLibraryAsked) {
    homeLibraryAsked = true;
    // Let the initial hero and event rows paint before requesting the video catalog.
    requestAnimationFrame(() => setTimeout(() => {
      const page = currentRouteHash().replace(/^#\/?/, '');
      if ((page && page !== 'inicio') || search.value.trim() || webAccess.current().decision !== 'allowed' || gate) {
        homeLibraryAsked = false;
        return;
      }
      fetchLibrary().then((data) => {
        try { localStorage.setItem(GATE_SLIDES, JSON.stringify(gateSlides(data))); } catch {}
        if (['', 'inicio'].includes(currentRouteHash().replace(/^#\/?/, '')) && !search.value.trim()) route();
      }).catch(() => { homeLibraryAsked = false; });
    }, 0));
  }
  return library;
}
/** A film or series «En portada», as an entry of the featured slider. */
const libraryHero = ({ section, item }) => ({ name: itemTitle(item), libraryHero: true, section, item, cover: item.tmdb?.backdrop || item.tmdb?.poster || '' });

const mobileLayout = window.matchMedia('(max-width: 720px)');
const scheduleTime = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

const mobileTvPlayable = channel => channel.playable && sourceOptions(channel.streams || []).some(source => source.available);

function mobileHome(matches, featured, library) {
  // Mobile portadas contain only explicitly featured events, films and series.
  const hero = featured.filter(item => item.event || (item.libraryHero && ['movies', 'series'].includes(item.section.key)));
  const live = liveEvents(matches);
  const eventRail = live.length ? rail(live, { wide: true, limit: live.length }) : null;
  if (eventRail) {
    eventRail.classList.add('live-rail', 'mobile-live-rail');
    eventRail.setAttribute('role', 'region');
    eventRail.setAttribute('aria-label', 'Eventos en directo');
  }
  const channels = recentTvChannels(state.channels, recentChannelIds(profileData()), mobileTvPlayable);
  const entries = libraryShown() ? progressList(loadProgress()) : [];
  if (libraryShown()) refreshProgress();
  const personal = { seen: [...watchedEntries(profileData()), ...entries], rated: Object.values(profileData().ratings || {}) };
  const tops = LIBRARY_SECTIONS.flatMap(section => {
    const top = libraryTop(library, section.key);
    return top.length ? topRow(el, top, section.label.toLowerCase()) : [];
  });
  return [hero.length ? highlightSlider(hero) : null,
    sectionHead('En emisión', el('a', { href: '#/directo' }, 'Ver todos')),
    eventRail || el('p', { class: 'status' }, 'Ahora mismo no hay eventos en directo.'),
    ...mobileRecommendationRow(el, mobileRecommendations(library, personal)),
    ...(entries.length ? continueRow(el, entries, { open: resumeEntry,
      remove: (entry) => { saveProgress(removeProgress(loadProgress(), entry.key)); route(); } }, 'Seguir viendo') : []),
    ...tops, ...homeLeagueRows(matches),
    ...(channels.length ? [sectionHead('Últimos canales vistos'),
      el('div', { class: 'mobile-channel-list' }, channels.map(c => channelWithGuide(c, { compact: true })))] : []),
    !hero.length && !live.length && !channels.length ? el('p', { class: 'status' }, el('a', { href: '#/canales' }, 'Ver los canales')) : null].filter(Boolean);
}

function home() {
  const matches = events(state.channels, state.custom);
  const library = homeLibrary();
  // Films and series marked «En portada» join the featured events and channels.
  const list = [...homeHighlights(state.channels, state.custom), ...libraryFeatured(library).map(libraryHero)];
  scheduleStartRefresh(matches);
  if (mobileLayout.matches) return mobileHome(matches, list, library);
  const nodes = [];
  if (list.length) nodes.push(highlightSlider(list));
  // «Eventos En Directo»: today's events with something to play, the first row of all.
  const live = liveEvents(matches);
  // The same events stay in their league's row too: the cards are copies of the same event.
  if (live.length) {
    const liveRail = rail(live, { wide: true, limit: live.length });
    liveRail.classList.add('live-rail');
    // Its heading opens #/directo: every one of today's events, by competition.
    nodes.push(sectionHead(el('a', { class: 'league-head', href: '#/directo', title: 'Todos los eventos en directo, por competición' }, LIVE_ROW),
      el('span', {}, live.length === 1 ? '1 evento' : `${live.length} eventos`)), liveRail);
  }
  // Films and episodes left half watched come right under the featured slider: those of this browser,
  // and with an account signed in, those of its other devices too.
  const unfinished = libraryShown() ? progressList(loadProgress()) : [];
  if (libraryShown()) refreshProgress();
  const tops = LIBRARY_SECTIONS.map(({ key, label }) => [libraryTop(library, key), label.toLowerCase()]);
  if (libraryShown() && library) {
    nodes.push(...profileRows(library));
    nodes.push(...mobileRecommendationRow(el, mobileRecommendations(library, {
      seen: [...watchedEntries(profileData()), ...unfinished], rated: Object.values(profileData().ratings || {})
    })));
  }
  if (unfinished.length) nodes.push(...continueRow(el, unfinished, { open: resumeEntry,
    remove: (entry) => { saveProgress(removeProgress(loadProgress(), entry.key)); route(); } }, 'Seguir viendo'));
  // One top per library section, in menu order.
  for (const [top, what] of tops) if (top.length) nodes.push(...topRow(el, top, what));
  // «Especial Halloween» until 2 November: every horror title, with «Descubrir todo».
  if (libraryShown() && halloweenOn()) nodes.push(...halloweenRow(el, library));
  // The favourite channels of the profile watching.
  const favorites = state.channels.filter((c) => isFavorite(c.id)).sort(byChannelName);
  if (favorites.length) nodes.push(sectionHead('Tus canales favoritos', el('span', {}, favorites.length === 1 ? '1 canal' : `${favorites.length} canales`)), rail(favorites, { limit: favorites.length }));
  nodes.push(...homeLeagueRows(matches));
  if (!matches.length) nodes.push(el('p', { class: 'status' }, 'Todavía no hay eventos. ', el('a', { href: '#/canales' }, 'Ver los canales')));
  return nodes;
}

function homeLeagueRows(matches) {
  const nodes = [];
  // Only events on the home page: one row per league, each in date order (soonest first), with this
  // week's events only: a league whose next matches are in two weeks does not appear yet.
  for (const row of eventRows(thisWeekEvents(matches), state.custom)) {
    // The league's name opens its page: every match of the league that has a channel.
    const head = [row.logo ? el('img', { src: row.logo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, row.name];
    nodes.push(sectionHead(row.slug ? el('a', { class: 'league-head', href: `#/liga/${encodeURIComponent(row.slug)}`, title: `Todos los partidos de ${row.name}` }, ...head)
      : el('span', { class: 'league-head' }, ...head),
      el('span', {}, row.events.length === 1 ? '1 evento' : `${row.events.length} eventos`)), rail(row.events, { wide: true, limit: row.events.length }));
  }
  return nodes;
}

/** «Mi lista» and «Porque te gustó «X»» of the profile watching (only titles still in the library). */
function profileRows(library) {
  const find = ({ page, item }) => {
    const section = sectionByPage(page);
    const found = section && (library.sections?.[section.key] || []).find((i) => i.id === item);
    return found ? { section, item: found } : null;
  };
  const nodes = [];
  const mine = listEntries(profileData()).map(find).filter(Boolean);
  if (mine.length) nodes.push(sectionHead('Mi lista', el('span', {}, mine.length === 1 ? '1 título' : `${mine.length} títulos`)),
    el('div', { class: 'rail browse-rail' }, mine.map(({ section, item }) => browseCard(el, section, item))));
  const liked = lastLiked(profileData()), title = liked && find(liked);
  const like = title ? similarTitles(library, title.section, title.item).filter((i) => ratingOf(title.section.page, i.id) >= 0) : [];
  if (like.length) nodes.push(sectionHead(`Porque te gustó «${itemTitle(title.item)}»`),
    el('div', { class: 'rail browse-rail' }, like.map((i) => browseCard(el, title.section, i))));
  return nodes;
}

function accountDashboard() {
  const nodes = [];
  const library = libraryShown() ? cachedLibrary() : null;
  const entries = libraryShown() ? progressList(loadProgress()) : [];
  const find = ({ page, item }) => {
    const section = sectionByPage(page);
    const match = section && (library?.sections?.[section.key] || []).find(title => title.id === item);
    return match && browseCard(el, section, match);
  };
  if (entries.length) nodes.push(...continueRow(el, entries, { open: resumeEntry,
    remove: entry => { saveProgress(removeProgress(loadProgress(), entry.key)); route(); } }, 'Seguir viendo'));
  const row = (title, entries) => {
    const cards = entries.map(find).filter(Boolean);
    if (cards.length) nodes.push(sectionHead(title), el('div', { class: 'rail browse-rail' }, cards));
  };
  row('Series y películas que te han gustado', Object.values(profileData().ratings || {}).filter(entry => entry.value > 0).sort((a, b) => b.at - a.at));
  row('Mi lista', listEntries(profileData()));
  return nodes;
}

/** «+ Mi lista», «Me gusta» and «No me gusta» on a title's page; they change in place. */
function titleExtras(section, item) {
  const mark = (button, on, label) => { button.setAttribute('aria-pressed', String(on)); button.lastChild.textContent = label; button.title = label; };
  const list = el('button', { class: 'title-action', type: 'button', onclick: () => { toggleMyList(section.page, item.id); paint(); } },
    uiIcon('add'), el('span', { class: 'title-action-label' }, 'Mi lista'));
  const up = el('button', { class: 'title-action', type: 'button', onclick: () => { rateTitle(section.page, item.id, 1); paint(); } },
    uiIcon('like'), el('span', { class: 'title-action-label' }, 'Me gusta'));
  const down = el('button', { class: 'title-action', type: 'button', onclick: () => { rateTitle(section.page, item.id, -1); paint(); } },
    uiIcon('dislike'), el('span', { class: 'title-action-label' }, 'No me gusta'));
  const paint = () => {
    const saved = inMyList(section.page, item.id), rating = ratingOf(section.page, item.id);
    mark(list, saved, saved ? 'En mi lista' : 'Mi lista'); list.firstChild.replaceWith(uiIcon(saved ? 'check' : 'add'));
    mark(up, rating > 0, 'Me gusta'); mark(down, rating < 0, 'No me gusta');
  };
  paint();
  return [list, up, down];
}

function chooseLiveSport(id) {
  liveSport = id;
  route().then(() => {
    const selected = document.getElementById(`sport-tab-${liveSport}`);
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/** #/directo: every event of «Eventos En Directo» in a grid per competition, in the order of the leagues. */
function livePage() {
  const live = liveEvents(events(state.channels, state.custom));
  const tabs = eventSportTabs(live, state.custom, sportDefinitions);
  if (!tabs.some(tab => tab.id === liveSport)) liveSport = 'all';
  const filtered = liveSport === 'all' ? live : live.filter(event => eventSport(event, state.custom, sportDefinitions) === liveSport);
  const nodes = [sportsHero({ name: LIVE_ROW, logo: './assets/calamar-menciano-tv.png', live: true,
    count: filtered.length === 1 ? '1 evento hoy, ordenado por competición' : `${filtered.length} eventos hoy, ordenados por competición`, url: liveShareLink() }),
    el('div', { class: 'sport-tabs', role: 'tablist', 'aria-label': 'Filtrar eventos por deporte' },
      tabs.map(tab => el('button', { class: `sport-tab${tab.id === liveSport ? ' on' : ''}`, role: 'tab', type: 'button',
        id: `sport-tab-${tab.id}`, 'aria-selected': String(tab.id === liveSport), 'aria-controls': 'live-sport-events', tabindex: tab.id === liveSport ? '0' : '-1',
        onclick: () => chooseLiveSport(tab.id),
        onkeydown: event => {
          const index = tabs.findIndex(option => option.id === tab.id);
          const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
          const target = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : step ? (index + step + tabs.length) % tabs.length : -1;
          if (target >= 0) { event.preventDefault(); chooseLiveSport(tabs[target].id); }
        } }, tab.icon ? el('span', { 'aria-hidden': 'true' }, tab.icon) : null, el('span', {}, tab.name), el('span', { class: 'sport-count' }, String(tab.count)))))];
  const groups = [];
  for (const row of eventRows(filtered, state.custom)) {
    const head = [row.logo ? el('img', { src: row.logo, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, row.name];
    groups.push(sectionHead(row.slug ? el('a', { class: 'league-head', href: `#/liga/${encodeURIComponent(row.slug)}`, title: `Todos los partidos de ${row.name}` }, ...head)
      : el('span', { class: 'league-head' }, ...head), el('span', {}, row.events.length === 1 ? '1 evento' : `${row.events.length} eventos`)),
      el('div', { class: 'grid league-grid' }, row.events.map((c) => card(c))));
  }
  if (!live.length) groups.push(el('p', { class: 'status' }, 'Ahora mismo no hay eventos en directo. ', el('a', { href: '#/canales' }, 'Ver los canales')));
  nodes.push(el('div', { id: 'live-sport-events', role: 'tabpanel', 'aria-labelledby': `sport-tab-${liveSport}` }, groups));
  return nodes;
}

/** A league's page (#/liga/<slug>): its logo on its background, a share button and every match of the league with a channel, in a grid. */
function leaguePage(slug) {
  const slugs = leagueSlugs(state.custom);
  const league = (state.custom?.leagues || []).find((l) => slugs.get(l.id) === slug);
  if (!league) return [el('p', { class: 'error' }, `No existe la liga «${slug || ''}».`), ...home()];
  // All linked matches of the current week (Monday to Sunday in Madrid).
  const list = leagueEvents(state.channels, state.custom, league.id);
  return [sportsHero({ name: league.name, logo: league.logo, background: league.background,
      count: list.length === 1 ? '1 partido esta semana con enlace' : `${list.length} partidos esta semana con enlace`, url: leagueShareLink(slug) }),
    list.length ? el('div', { class: 'grid league-grid' }, list.map((c) => card(c)))
      : el('p', { class: 'status' }, 'Esta semana no hay partidos de esta liga con enlace.')];
}

/** The same branded header and sharing controls for a league and the mixed live schedule. */
function sportsHero({ name, logo, background, count, url, live = false }) {
  const image = (v) => (typeof v === 'string' && (v.startsWith('https://') || v.startsWith('data:image/')) ? v : '');
  const art = image(background);
  const status = el('span', { class: 'note', role: 'status' });
  const share = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    try {
      if (navigator.share) await navigator.share({ title: name, url });
      else { await navigator.clipboard.writeText(url); status.textContent = 'Enlace copiado.'; }
    } catch (error) { if (error?.name !== 'AbortError') status.textContent = `Copia este enlace: ${url}`; }
  } }, '⤴ Compartir');
  return el('section', { class: `league-hero${live ? ' live-hero' : ''}`, style: art ? `--league-art:url("${art.replace(/"/g, '%22')}")` : null },
    live || image(logo) ? el('img', { class: 'league-hero-logo', src: logo, alt: live ? 'Calamar TV' : '', referrerpolicy: 'no-referrer' }) : null,
    el('h1', {}, name), el('p', {}, count),
    el('div', { class: 'league-hero-actions' }, share, status));
}

// Paint in place so a programme change never takes focus away from a card.
const programmeNodes = new Set();
const programmeObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) {
    programmeObserver.unobserve(target);
    target.paintProgramme?.();
  }
}, { rootMargin: '220px' }) : null;

function channelWithGuide(channel, { compact = false } = {}) {
  const tile = card(channel);
  if (compact) {
    tile.classList.add('mobile-channel-card');
    tile.setAttribute('aria-label', channel.playable ? `Ver ${channel.name}` : `Abrir la web de ${channel.name}`);
    tile.append(el('span', { class: 'mobile-channel-play', 'aria-hidden': 'true' }, icon('play')));
  }
  if (!channel.epgUrl || !channel.epgId) return tile;
  const progress = el('progress', { class: 'epg-progress', max: 100, 'aria-hidden': 'true', hidden: true });
  const info = el('span', { class: 'epg-info', hidden: true });
  const name = el('span', { class: 'epg-title' });
  const subtitle = el('span', { class: 'epg-subtitle', hidden: true });
  const hours = compact ? el('span', { class: 'mobile-epg-time' }) : null;
  info.append(name, subtitle);
  if (compact) info.append(hours, progress);
  else tile.querySelector('.art').append(progress);
  tile.append(info);
  tile.paintProgramme = async () => {
    if (!tile.isConnected || tile.epgBusy) return;
    tile.epgBusy = true;
    programmeNodes.add(tile);
    try {
      const guide = await loadGuide(channel.epgUrl);
      const now = Date.now();
      const current = onAir(guide, channel.epgId, now);
      if (hours) hours.textContent = current ? `${scheduleTime.format(current.start)} – ${scheduleTime.format(current.stop)}` : '';
      name.textContent = current?.title || '';
      subtitle.textContent = current?.subtitle || '';
      progress.value = current?.percent ?? 0;
      subtitle.hidden = !current?.subtitle;
      info.hidden = progress.hidden = !current;
      if (compact) {
        const action = channel.playable ? `Ver ${channel.name}` : `Abrir la web de ${channel.name}`;
        tile.setAttribute('aria-label', current ? `${action}. Ahora: ${current.title}, ${hours.textContent}` : action);
      }
    } catch {
      info.hidden = progress.hidden = true;
      if (compact) tile.setAttribute('aria-label', channel.playable ? `Ver ${channel.name}` : `Abrir la web de ${channel.name}`);
    }
    finally { tile.epgBusy = false; }
  };
  if (programmeObserver) programmeObserver.observe(tile);
  else requestAnimationFrame(tile.paintProgramme);
  return tile;
}
function updateProgrammeCards() {
  for (const tile of programmeNodes) {
    if (!tile.isConnected) programmeNodes.delete(tile);
    else if (!document.hidden) tile.paintProgramme();
  }
}
setInterval(updateProgrammeCards, 30000);
document.addEventListener('visibilitychange', updateProgrammeCards);

let tvViewMode = "guide";
function channelsPage(selected) {
  programmeObserver?.disconnect();
  programmeNodes.clear();
  const map = groups(state.channels, categoryList(state.custom).map((c) => c.name));
  const chips = el(
    'div',
    { class: 'chips', role: 'group', 'aria-label': 'Categorías' },
    ['Todos', ...map.keys()].map((g) =>
      el('a', { class: 'chip', href: g === 'Todos' ? '#/canales' : `#/canales/${encodeURIComponent(g)}`, 'aria-pressed': String(g === (selected || 'Todos')) }, g),
    ),
  );
  const seen = new Set(), lineup = [];
  for (const [group, channels] of map) {
    if (selected && selected !== group) continue;
    for (const channel of channels) if (!seen.has(channel.id) && mobileTvPlayable(channel)) { seen.add(channel.id); lineup.push(channel); }
  }
  const content = el('div', { class: 'tv-page-content' });
  const guideButton = el('button', { type: 'button', class: 'chip', onclick: () => selectView('guide') }, 'Guía TV');
  const listButton = el('button', { type: 'button', class: 'chip', onclick: () => selectView('list') }, 'Canales');
  const modes = el('div', { class: 'chips tv-view-modes', role: 'group', 'aria-label': 'Vista de TV' }, guideButton, listButton);
  function selectView(mode) {
    tvViewMode = mode;
    guideButton.setAttribute('aria-pressed', String(mode === 'guide'));
    listButton.setAttribute('aria-pressed', String(mode === 'list'));
    programmeObserver?.disconnect();
    programmeNodes.clear();
    if (mode === 'guide') {
      content.replaceChildren(tvGuide(el, lineup, { open, isFavorite, toggleFavorite: toggleFavoriteChannel, logo }));
    } else {
      const tiles = lineup.map(channel => {
        const tile = channelWithGuide(channel, { compact: mobileLayout.matches });
        tile.setAttribute('aria-label', `Ver ${channel.name}`);
        if (mobileLayout.matches) tile.querySelector('.card-viewers')?.remove();
        return tile;
      });
      content.replaceChildren(tiles.length
        ? el('div', { class: mobileLayout.matches ? 'mobile-channel-list' : 'grid' }, tiles)
        : el('p', { class: 'status' }, 'No hay canales disponibles.'));
    }
  }
  selectView(tvViewMode);
  return [el('h1', { class: 'mobile-page-title' }, 'TV en directo'), chips, modes, content];
}

// ---- Multi-screen ------------------------------------------------------------------------------
// Picked channels and events are kept as 'c:<slug>' / 'e:<slug>' keys, in the order they were chosen.
let multiPicks = [];
const multiKey = (c) => (c.event ? `e:${c.slug}` : `c:${c.slug}`);
function multiItems(keys) {
  const list = events(state.channels, state.custom, Date.now(), { allWeeks: true });
  return keys.slice(0, MULTI_MAX).map((key) => (key.startsWith('e:') ? list.find((e) => e.slug === key.slice(2)) : findChannel(state.channels, key.slice(2)))).filter(Boolean);
}
function multiPage() {
  const query = el('input', { type: 'search', placeholder: 'Buscar canales y eventos', 'aria-label': 'Buscar para la multipantalla' });
  const watch = el('button', { class: 'btn', type: 'button' });
  const clear = el('button', { class: 'ghost', type: 'button' }, 'Quitar selección');
  const grid = el('div', { class: 'grid' });
  const matches = events(state.channels, state.custom, Date.now(), { allWeeks: true }).filter(multiPlayable);
  const channels = state.channels.filter(multiPlayable).sort(byChannelName);
  const candidates = [...matches, ...channels];
  const draw = () => {
    multiPicks = multiPicks.filter((key) => candidates.some((c) => multiKey(c) === key));
    watch.textContent = multiPicks.length >= 2 ? `Ver ${multiPicks.length} a la vez` : 'Elige al menos 2';
    watch.disabled = multiPicks.length < 2;
    clear.hidden = !multiPicks.length;
    grid.replaceChildren(...candidates.filter(matchChannelText(query.value, { includeRegion: false })).slice(0, 120).map((c) => {
      const position = multiPicks.indexOf(multiKey(c)) + 1;
      return card(c, { selected: position, toggle: () => {
        if (position) multiPicks = multiPicks.filter((key) => key !== multiKey(c));
        else if (multiPicks.length < MULTI_MAX) multiPicks = [...multiPicks, multiKey(c)];
        else { watch.textContent = `Máximo ${MULTI_MAX} a la vez`; return; }
        draw();
      } });
    }));
    if (!grid.children.length) grid.append(el('p', { class: 'status' }, 'No hay canales con ese nombre.'));
  };
  query.addEventListener('input', draw);
  clear.addEventListener('click', () => { multiPicks = []; draw(); });
  // Opening it goes through the address so Back closes the multi-screen.
  watch.addEventListener('click', () => {
    // On phones and tablets three or more videos go full screen and horizontal; browsers only allow
    // turning the screen in full screen, and only from a tap like this one.
    if (multiPicks.length > 2 && matchMedia('(pointer: coarse)').matches && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
    }
    location.hash = `#/multipantalla/${multiPicks.map(encodeURIComponent).join('+')}`;
  });
  draw();
  return [sectionHead('Multipantalla', el('span', {}, `Hasta ${MULTI_MAX}`)),
    el('p', { class: 'note multi-note' }, 'Elige varios canales o eventos para verlos a la vez. Con 2 se reparten arriba y abajo; con más, en cuadrícula en horizontal.'),
    el('div', { class: 'multi-actions' }, el('label', { class: 'search multi-search' }, query), watch, clear), grid];
}
function showMulti(arg) {
  const items = multiItems(arg.split('+').map(decodeURIComponent));
  if (items.length < 1) { history.replaceState(null, '', '#/multipantalla'); return false; }
  multiPicks = items.map(multiKey);
  openMulti(items, {
    track: item => viewingSession(shared, item, undefined, true),
    onAdd: (selected, add, parent) => chooseMultiEvent(selected, add, parent),
    onChange: selected => { multiPicks = selected.map(multiKey); history.replaceState(null, '', `#/multipantalla/${multiPicks.map(encodeURIComponent).join('+')}`); },
    onClose: () => { if (history.length > 1) history.back(); else location.hash = '#/multipantalla'; },
    onWatch: (c) => shared().then((f) => f.recordVisit(madridDay(), visitKey(c.event ? 'event' : 'channel', c.event ? c.eventId : c.id))
      .then(() => c.event && f.recordVisit(madridDay(), visitKey('channel', c.channelId)))).catch(() => {}),
  });
  return true;
}

function results(query, homeSearch) {
  const matches = matchChannelText(query);
  const league = homeSearch ? todayLeagueEvents(state.channels, state.custom, query) : null;
  const found = [...(league ?? events(state.channels, state.custom).filter(matches)), ...state.channels.filter(matches).sort(byChannelName)];
  // Films, series and documentaries too, under the channels, once the library has loaded.
  const titles = el('div', { class: 'search-titles' });
  if (libraryShown()) {
    const version = routeVersion;
    fetchLibrary().then((library) => {
      if (version !== routeVersion) return;
      const hits = librarySearch(library, query);
      if (hits.length) titles.replaceChildren(sectionHead('Películas, series y documentales', el('span', {}, `${hits.length} títulos`)),
        el('div', { class: 'rail browse-rail search-posters' }, hits.map(({ section, item }) => browseCard(el, section, item))));
    }).catch(() => {});
  }
  return [sectionHead(`Resultados para «${query}»`, el('span', {}, `${found.length} resultados`)),
    league?.length === 0 ? el('p', { class: 'status' }, 'No hay eventos de esa liga para hoy.') : null,
    found.length ? el('div', { class: 'grid' }, found.map(c => card(c))) : league === null ? el('p', { class: 'status' }, 'No hay canales con ese nombre.') : null, titles].filter(Boolean);
}

// ---- Player ----------------------------------------------------------------------------------

const player = document.getElementById('player');
const video = document.getElementById('video');
const playerTitle = document.getElementById('player-title');
const playerStatus = document.getElementById('player-status');
const playerSources = document.getElementById('player-sources');
const playerLogo = document.getElementById('player-logo');
const programmeOverlay = document.getElementById('player-programme');
const programmeTitle = document.getElementById('player-programme-title');
const programmeSubtitle = document.getElementById('player-programme-subtitle');
let programmeRefresh;
function followPlayerProgramme(channel) {
  clearInterval(programmeRefresh);
  programmeOverlay.hidden = true;
  programmeTitle.textContent = programmeSubtitle.textContent = '';
  if (!channel || channel.event || channel.vod || channel.pending || !channel.epgUrl || !channel.epgId) return;
  let reading = false;
  const refresh = async () => {
    if (reading || current !== channel || player.hidden) return;
    reading = true;
    try {
      const currentProgramme = onAir(await loadGuide(channel.epgUrl), channel.epgId);
      if (current !== channel || player.hidden) return;
      programmeTitle.textContent = currentProgramme?.title || '';
      programmeSubtitle.textContent = currentProgramme?.subtitle || '';
      programmeSubtitle.hidden = !currentProgramme?.subtitle;
      programmeOverlay.hidden = !currentProgramme;
    } catch { if (current === channel) programmeOverlay.hidden = true; }
    finally { reading = false; }
  };
  refresh();
  programmeRefresh = setInterval(refresh, 15000);
}
let hls = null;
let stopTs = null;
let returnFocus = null;
let playbackGeneration = 0;
let currentSourceUrl = '';
let overflowDecisions = new Map();
const controls = initControls({ root: player, video, onClose: () => closePlayer(), canClose: () => !player.hidden, onDemand: () => !!current?.vod });
let inlineMulti = null;
function chooseMultiEvent(selected, onChoose, parent) {
  return pickMultiEvent({ events: events(state.channels, state.custom, Date.now(), { allWeeks: true }), selected, onChoose, ...(parent ? { parent } : {}) });
}
document.getElementById('ctl-multi').addEventListener('click', () => {
  if (!current || !multiPlayable(current)) return;
  const initial = current;
  chooseMultiEvent([initial], event => {
    if (current !== initial) return;
    const first = { ...initial, position: initial.vod ? video.currentTime : 0,
      streams: [...new Set([currentSourceUrl, ...initial.streams].filter(Boolean))] };
    const origin = location.hash, sleepDeadline = sleepTimer?.deadline();
    hidePlayer(); inlineMulti = { hash: origin };
    openMulti([first, event], {
      sleepDeadline,
      track: item => viewingSession(shared, item, undefined, true),
      onAdd: (selected, add, parent) => chooseMultiEvent(selected, add, parent),
      onClose: (selected, deadline) => {
        const resume = selected.find(c => c.id === initial.id && c.event === initial.event)?.position || first.position;
        closeMultiPicker(); closeMulti(); inlineMulti = null;
        open(initial, true);
        if (deadline) sleepTimer?.setDeadline(deadline);
        if (initial.vod && resume > 0) video.addEventListener('loadedmetadata', () => { if (current === initial) video.currentTime = resume; }, { once: true });
      },
      onSleep: () => {
        closeMultiPicker(); closeMulti(); inlineMulti = null;
        closePlayer();
      },
    });
  });
});
let casting = false;
const cast = initCast({
  button: document.getElementById('ctl-cast'),
  toggle: document.getElementById('ctl-cast-toggle'),
  disconnect: document.getElementById('ctl-cast-disconnect'),
  getSource: () => current && currentSourceUrl ? { url: currentSourceUrl, title: current.name, logo: current.logo, vod: current.vod, position: video.currentTime, audio: controls.selectedAudio() } : null,
  onSent: () => { casting = true; stop(); watching?.privateViewing.watching(true); },
  onStatus: (message) => { playerStatus.textContent = message; },
  onDisconnect: () => { casting = false; if (current && webAccess.current().decision === 'allowed') playSource(current, Math.max(0, current.streams.indexOf(currentSourceUrl))); },
});
const sleepTimer = playbackTimer(player.querySelector('.player-toolbar'), () => {
  const remote = casting;
  casting = false;
  closePlayer();
  if (remote) cast.stop();
});
// While the player is open nothing behind it can be reached with the keyboard or a screen reader.
const behind = () => document.querySelectorAll('.skip, .top, main, .foot');

let stopRenewable = null, sourceLookup = null, stopStallWatch = null, closeChannelReport = null;

function offerReport(channel, automatic = true) {
  if (!playbackReportTarget(channel)) return;
  closeChannelReport?.();
  const { button, open, close } = offerChannelReport(el, player, channel,
    async item => (await shared()).sendChannelReport(item));
  closeChannelReport = close;
  playerStatus.append(' ', button);
  if (automatic) open();
}
function stop() {
  if (!casting) watching?.privateViewing.watching(false);
  playbackGeneration++;
  closeChannelReport?.();
  closeChannelReport = null;
  if (sourceLookup) { sourceLookup.abort(); sourceLookup = null; }
  if (stopRenewable) { stopRenewable(); stopRenewable = null; }
  if (stopStallWatch) { stopStallWatch(); stopStallWatch = null; }
  video.onerror = null;
  video.onplaying = null;
  video.onloadedmetadata = null;
  if (stopTs) { stopTs(); stopTs = null; }
  if (hls) hls.destroy();
  hls = null;
  video.removeAttribute('src');
  video.load();
  controls.reset();
  // A picture muted only because the browser blocked the sound gets it back on the next start (autoplay.js).
  if (video.dataset.autoMuted) { soundChosen(video); video.muted = false; }
  document.getElementById('player-frame')?.remove();
  player.classList.remove('framed');
}

/**
 * Automatic recovery: when the last source of a channel fails, it starts again from the first, up to
 * three rounds every two minutes. A player page read by the hosting is asked again with the round
 * number, so the hosting starts from another of its videos (CDN 2, CDN 3…).
 */
const recovery = { key: '', rounds: 0, since: 0 };
function recoveryRound(c, now = Date.now()) {
  if (recovery.key !== c.id || (c.vod && now - recovery.since > 120000)) Object.assign(recovery, { key: c.id, rounds: 0, since: now });
  return ++recovery.rounds <= 3 ? recovery.rounds : 0;
}
const roundOf = (c) => (recovery.key === c.id && (!c.vod || Date.now() - recovery.since <= 120000) ? recovery.rounds : 0);

function latestPlayback(c) {
  if (c.vod) return c;
  const list = c.event ? events(state.channels, state.custom, Date.now(), { allWeeks: true, finished: true }) : state.channels;
  return list.find(item => item.id === c.id) || c;
}

async function playSource(c, index, resumeAt = 0, compatible = null, useIptvOrigin = false) {
  stop();
  // An imported match without a channel yet: the match page alone, with no video.
  if (c.pending) {
    renderSourcePicker(playerSources, [], 0, () => {});
    playerStatus.textContent = c.channelName === FINISHED ? 'El partido ha terminado. Aquí tienes el resultado, las estadísticas y las alineaciones.'
      : `${PENDING}. El partido se verá aquí en cuanto tenga canal.`;
    return;
  }
  const generation = playbackGeneration;
  const requestedStreams = c.vod ? c.streams.slice(0, 1) : c.streams;
  if (zicoEventApi(requestedStreams[index]) && !c.eventSourcesExpanded) {
    playerStatus.textContent = 'Consultando fuentes del evento…';
    renderSourcePicker(playerSources, sourceOptions(requestedStreams), index, (chosen) => playSource(c, chosen));
    const lookup = sourceLookup = new AbortController();
    const timeout = setTimeout(() => lookup.abort(), 15000);
    const requested = c.streams[index];
    const resolved = await expandEventSources(requestedStreams, { signal: lookup.signal, preferHosted: usesZicoAgenda(c) });
    clearTimeout(timeout);
    if (generation !== playbackGeneration) return;
    sourceLookup = null;
    if (c.event && resolved.length && resolved.every(source => source.unavailable)) {
      playerStatus.textContent = 'Zico TV todavía no ofrece una señal disponible para este evento. Vuelve a intentarlo en unos minutos.';
      offerReport(c);
      return;
    }
    const sources = resolved.map(source => source.unavailable ? { ...source, error: 'ZicoTV aún no ofrece una señal para este evento.' } : source);
    c = { ...c, streams: sources.map(s => s.url), eventSourcesExpanded: true,
      sourceNames: Object.fromEntries(sources.map(s => [s.url, s.name])),
      sourceEvents: Object.fromEntries(sources.filter(s => s.origin).map(s => [s.url, s.origin])),
      sourceErrors: Object.fromEntries(sources.filter(s => s.error).map(s => [s.url, s.error])),
      originalStreams: c.streams };
    const chosen = sources.findIndex(s => s.url === requested || s.origin === requested);
    index = chosen >= 0 ? chosen : 0;
  }
  const streams = c.vod ? c.streams.slice(0, 1) : c.streams;
  const allSources = sourceOptions(streams).map(s => ({ ...s, label: c.sourceNames?.[s.url] || s.label }));
  const candidates = allSources.filter((source) => source.how.ok);
  // A signed link past its time cannot work, so do not even try it.
  const playable = candidates.filter((s) => !s.expiry || s.expiry > Date.now());
  const original = selectedSource(allSources, index);
  const compatibility = c.vod && original?.how.compatibility;
  if (compatible === null) compatible = preferDriveCompatibility(original, {
    vod: c.vod, canUseHls: window.Hls?.isSupported() || video.canPlayType('application/vnd.apple.mpegurl'),
    canPlayDriveContainer: video.canPlayType('video/x-matroska; codecs="avc1.640028, ec-3"'),
  });
  const source = compatible && compatibility ? { ...original, how: webPlayback(compatibility) } : original;
  currentSourceUrl = source?.url || '';
  renderSourcePicker(playerSources, c.vod ? [] : allSources, source?.index ?? index, (chosen) => playSource(c, chosen));
  if (candidates.length && !playable.length) {
    const when = new Date(Math.max(...candidates.map((s) => s.expiry))).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    playerStatus.textContent = `El enlace de este canal caducó el ${when}. Los enlaces con token duran pocas horas y el administrador tiene que renovarlo.`;
    offerReport(c);
    return;
  }
  if (!playable.length) {
    const reason = webPlayback(c.streams[0] || '').reason || 'Sin fuente compatible';
    playerStatus.replaceChildren(`${reason}. Disponible en la app Calamar TV.`, c.web ? el('span', {}, ' ', el('a', { href: c.web, rel: 'noopener', target: '_blank' }, 'Ver en su web oficial')) : '');
    if (c.vod) offerReport(c, false);
    return;
  }
  const position = playable.findIndex((item) => item.index === source.index);
  let failureHandled = false;
  const next = (data) => {
    if (generation !== playbackGeneration || failureHandled) return;
    failureHandled = true;
    if (stopStallWatch) { stopStallWatch(); stopStallWatch = null; }
    const positionToKeep = c.vod ? resumeAt || video.currentTime || 0 : 0;
    if (compatibility && !compatible) {
      playSource(c, source.index, positionToKeep, true);
    } else if (position + 1 < playable.length) {
      playerStatus.textContent = 'Esta fuente no responde. Probando la siguiente…';
      playSource(c, playable[position + 1].index, positionToKeep);
    } else if (data?.details !== 'liveStartupTimeout' && (!compatible || data?.response?.code !== 429) && recoveryRound(c)) {
      // Back to the first source: a server that failed a moment ago often answers again.
      if (hls) hls.stopLoad();
      if (stopTs) { stopTs(); stopTs = null; }
      const reconnecting = c.vod ? 'El vídeo se ha cortado. Reconectando…' : 'La emisión se ha cortado. Reconectando…';
      playerStatus.textContent = playable.length > 1 ? 'Ninguna fuente responde. Volviendo a probar desde la primera…' : reconnecting;
      setTimeout(() => {
        if (generation !== playbackGeneration) return;
        const latest = latestPlayback(c);
        playSource(latest, playable[0].index, positionToKeep, compatible && source.index === playable[0].index);
      }, 2000);
    } else {
      // A fatal network error is no longer a buffering state. Keep the failure
      // visible and stop outstanding requests until the user retries.
      if (hls) hls.stopLoad();
      if (stopTs) { stopTs(); stopTs = null; }
      video.pause();
      player.classList.remove('is-buffering');
      const failure = {
        details: data?.details || '',
        code: data?.response?.code || 0,
        url: data?.url || data?.frag?.url || source.url,
        expiry: source.expiry,
        mediaCode: data?.mediaCode || 0,
      };
      const reason = data?.userMessage || (data ? explainStreamError(failure) : 'No se pudo reproducir esta emisión en el navegador.');
      const report = streamFailureReport(failure);
      const diagnosis = el('details', {}, el('summary', {}, 'Ver detalle del fallo'),
        el('p', {}, `${report.stage} · ${report.code ? `HTTP ${report.code}` : 'Sin respuesta HTTP'}${report.host ? ` · ${report.host}` : ''}`),
        report.mediaCode ? el('p', {}, `Error de vídeo del navegador: ${report.mediaCode === 3 ? 'decodificación' : report.mediaCode === 2 ? 'conexión interrumpida' : 'formato no compatible'} (código ${report.mediaCode}).`) : null,
        report.expiresAt ? el('p', {}, `Caducidad indicada por el enlace: ${new Date(report.expiresAt).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })} (España).`) : null);
      const retry = el('button', { type: 'button', class: 'ghost', onclick: () => {
        // Firebase may have delivered fresh URLs since playback began.
        const latest = latestPlayback(c);
        recovery.key = '';
        playSource(latest, 0, positionToKeep);
      } }, '↻ Reintentar');
      // Direct navigation may work even when hls.js fetches from GitHub Pages are
      // rejected by CORS or by the origin policy of the upstream CDN.
      // Use a real link instead of trying to proxy or bypass access controls.
      const direct = el('a', {
        class: 'ghost',
        href: compatibility ? source.how.address : source.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        referrerpolicy: 'no-referrer',
      }, '▶ Abrir emisión directamente');
      playerStatus.replaceChildren(
        `${reason} `,
        retry,
        ' ',
        direct,
        c.web ? el('span', {}, ' ', el('a', { href: c.web, rel: 'noopener', target: '_blank' }, 'Web oficial')) : '',
        webAccess.current().administrator === true ? diagnosis : null,
      );
      offerReport(c, !c.vod);
    }
  };
  playerStatus.textContent = compatible && compatibility ? 'Preparando vídeo compatible…' : 'Conectando…';
  const showFrame = (address = source.how.address || source.url, referrerPolicy = null) => {
    // The page's own player, straight from its servers: nothing passes through the hosting.
    // Pilot popup blocking on M+ LaLiga before enabling it for other ZicoTV channels.
    const zicoPopupTrial = !source.how.officialAgenda && (!!zicoPublicIframe(address) || zicoPlayerIframe(address)?.split('?')[0] === 'https://bp.zicotv.cc/api/player/4');
    const sandbox = zicoPopupTrial ? 'allow-scripts allow-same-origin allow-forms allow-presentation' : null;
    const frame = el('iframe', { id: 'player-frame', class: 'player-frame', src: address, title: c.name,
      allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', allowfullscreen: '',
      referrerpolicy: referrerPolicy || (source.how.youtube ? 'strict-origin-when-cross-origin' : null), sandbox });
    frame.addEventListener('load', () => {
      if (generation === playbackGeneration && current === c) watching?.privateViewing.watching(true);
    }, { once: true });
    document.querySelector('#player .player-stage').append(frame);
    player.classList.add('framed');
    controls.attach(null);
    playerStatus.replaceChildren(...(source.how.youtube
      ? [el('a', { href: source.how.youtube, target: '_blank', rel: 'noopener' }, 'Abrir en YouTube')]
      : []));
    offerReport(c, false);
  };
  if (source.how.kind === 'event') {
    if (position + 1 < playable.length) { next({ details: 'manifestLoadError' }); return; }
    const message = c.sourceErrors?.[source.url] || 'No se pudieron obtener las fuentes de este evento.';
    playerStatus.replaceChildren(message, ' ', el('button', { type: 'button', class: 'ghost', onclick: () => {
      playSource({ ...c, streams: c.originalStreams || c.streams, eventSourcesExpanded: false }, 0);
    } }, '↻ Consultar de nuevo'));
    offerReport(c);
    return;
  }
  const zicoFrame = zicoPlayerIframe(source.url);
  if (zicoFrame) {
    playerStatus.textContent = 'Preparando el reproductor Premium de ZicoTV…';
    const lookup = sourceLookup = new AbortController();
    const timeout = setTimeout(() => lookup.abort(), 23000);
    try {
      const address = await premiumZicoIframe(source.url, PLAYER_ENDPOINT, { event: c.sourceEvents?.[source.url], signal: lookup.signal });
      if (generation === playbackGeneration) showFrame(address, 'origin');
    } catch (error) {
      if (generation === playbackGeneration) {
        const channel = new URL(zicoFrame).pathname.split('/').pop();
        playerStatus.replaceChildren(
          lookup.signal.aborted ? 'El hosting tardó demasiado en devolver el enlace Premium.'
            : error.message || 'No se pudo pedir el enlace Premium de ZicoTV.',
          ' ', el('button', { type: 'button', class: 'ghost', onclick: () => playSource(c, source.index) }, 'Reintentar'),
          ' ', el('a', { class: 'ghost', href: `https://bp.zicotv.cc/channels/${channel}`,
            target: '_blank', rel: 'noopener noreferrer' }, 'Abrir en ZicoTV'),
        );
        offerReport(c, false);
      }
    } finally {
      clearTimeout(timeout);
      if (sourceLookup === lookup) sourceLookup = null;
    }
    return;
  }
  if (source.how.renewable) {
    stopRenewable = mountRenewable({ page: source.url, video, Hls: window.Hls, preferDirect: false,
      onSources: options => {
        if (generation !== playbackGeneration || c.vod) return;
        const page = hostedPage(source.url), first = c.streams.findIndex(url => hostedPage(url) === page);
        const other = c.streams.filter(url => hostedPage(url) !== page);
        const name = c.sourceNames?.[page] || c.name;
        const rows = [{ url: page, name: `${name} · Automática` }, ...options.map((option, i) => ({ ...option, name: `${name} · Señal ${i + 1}` }))];
        const streams = [...other.slice(0, first), ...rows.map(row => row.url), ...other.slice(first)];
        c = { ...c, streams, sourceNames: { ...c.sourceNames, ...Object.fromEntries(rows.map(row => [row.url, row.name])) } };
        renderSourcePicker(playerSources, sourceOptions(streams).map(row => ({ ...row, label: c.sourceNames[row.url] || row.label })),
          streams.indexOf(source.url), chosen => playSource(c, chosen));
      },
      onAttach: (instance) => { hls = instance; controls.attach(instance); },
      onNoVideo: c.vod && !playbackReportTarget(c) ? null : () => next({ details: 'liveStartupTimeout',
        userMessage: c.vod ? 'No se pudo iniciar el vídeo.' : undefined }),
      onStatus: (message) => { if (generation === playbackGeneration) playerStatus.textContent = message; },
      onFallback: () => next({ details: 'codecUnsupported', userMessage: 'Este navegador no admite la reproducción HLS.' }),
    });
    return;
  }
  if (source.how.kind === 'frame') { showFrame(); return; }
  const watchStall = (onFailure = next) => {
    stopStallWatch = watchPlaybackStall(video, () => onFailure({ details: 'playbackStalled',
      userMessage: 'El vídeo se ha detenido y no se pudo reconectar.' })).stop;
  };
  if (source.how.kind === 'ts') {
    controls.attach(null);
    // The hosting's adapted HLS of the channel (calamar-cast.php): one continuous connection to the
    // provider shared by every viewer, so the picture does not jump each time a browser connection ends.
    const adapted = async (data, message) => {
      if (stopTs) { stopTs(); stopTs = null; }
      video.removeAttribute('src');
      video.load();
      playerStatus.textContent = message;
      const compatible = await prepareCastSource(source.url, {
        isCurrent: () => generation === playbackGeneration,
        onStatus: () => { if (generation === playbackGeneration) playerStatus.textContent = message; },
      });
      if (generation !== playbackGeneration || !compatible) return;
      video.onplaying = () => { if (generation === playbackGeneration && !failureHandled) playerStatus.textContent = ''; };
      video.onerror = () => { const failure = videoFailure(video.error); if (failure) next(failure); };
      if (window.Hls?.isSupported()) {
        // 10 s behind the live edge (5 pieces of 2 s): a slow piece from the hosting does not stop the picture.
        hls = new window.Hls({ lowLatencyMode: false, liveSyncDurationCount: 5, liveMaxLatencyDurationCount: 7 });
        hls.on(window.Hls.Events.ERROR, (_event, failure) => { if (failure.fatal) next(failure); });
        hls.loadSource(compatible.url);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = compatible.url;
      else { next({ ...data, details: 'codecUnsupported' }); return; }
      controls.attach(hls);
      watchStall();
      autoplay(video).catch(() => {
        if (generation === playbackGeneration && !failureHandled) playerStatus.textContent = 'Pulsa ▶ para empezar.';
      });
    };
    const direct = () => {
      video.onplaying = () => { if (generation === playbackGeneration && !failureHandled) playerStatus.textContent = ''; };
      video.onerror = null; // mountTs owns media errors and retries; do not preempt it.
      controls.attach(null);
      stopTs = mountTs({ library: window.mpegts, video, address: source.url, relay: source.how.relay, recoveryTimeout: !c.vod,
        onFailure: (data) => queueMicrotask(async () => {
          if (generation !== playbackGeneration) return;
          if (!source.how.relay || !/codec|decode|buffer/i.test(data?.details || '')) { next(data); return; }
          try { await adapted(data, 'Adaptando el vídeo para este navegador…'); }
          catch (error) {
            if (generation === playbackGeneration) next({ ...data, userMessage: error.message || 'No se pudo adaptar el vídeo en el hosting.' });
          }
        }),
        onRecovering: () => { if (generation === playbackGeneration) playerStatus.textContent = 'Reconectando con la emisión…'; },
        onPlaying: () => { if (generation === playbackGeneration) playerStatus.textContent = ''; },
      });
    };
    // The relay first: the hosting stops its own FFmpeg process after about 30 seconds, so the shared
    // adapted HLS only serves channels the browser cannot decode (HEVC), as before.
    direct();
    return;
  }
  // LuluStream videos come through the hosting (source.how.address): LuluStream only serves who opened its page.
  const round = roundOf(c);
  const origin = source.how.page && round ? `${source.how.address}&intento=${round}` : source.how.address || source.url;
  const registeredIptv = !c.vod && iptvHlsKey(origin);
  const decisions = overflowDecisions;
  if (registeredIptv && !useIptvOrigin && !decisions.has(origin) && window.mpegts?.getFeatureList().mseLivePlayback) {
    decisions.set(origin, iptvOverflow(origin));
  }
  const backup = registeredIptv && !useIptvOrigin ? await decisions.get(origin) : null;
  if (generation !== playbackGeneration) return;
  if (backup) {
    video.onerror = null;
    controls.attach(null);
    stopTs = mountTs({ library: window.mpegts, video, address: backup, recoveryTimeout: true,
      onFailure: () => queueMicrotask(() => {
        if (generation === playbackGeneration) {
          decisions.set(origin, null);
          void playSource(c, source.index, resumeAt, compatible, true);
        }
      }),
      onRecovering: () => { if (generation === playbackGeneration) playerStatus.textContent = 'Reconectando con el hosting…'; },
      onPlaying: () => { if (generation === playbackGeneration) playerStatus.textContent = ''; },
    });
    return;
  }
  const cdn = registeredIptv && !useIptvOrigin ? await iptvPilotCdn(origin) : null;
  if (generation !== playbackGeneration) return;
  const address = cdn || origin;
  let tryingOriginal = false;
  const failHls = async data => {
    if (generation !== playbackGeneration || failureHandled || tryingOriginal) return;
    if (cdn) {
      failureHandled = true;
      return playSource(c, source.index, resumeAt, compatible, true);
    }
    const user = registeredIptv ? webAccess.current().user : null;
    if (!user || user.isAnonymous) { next(data); return; }

    tryingOriginal = true;
    stopStallWatch?.();
    stopStallWatch = null;
    video.onerror = video.onplaying = null;
    if (hls) { hls.destroy(); hls = null; }
    controls.attach(null);
    video.removeAttribute('src');
    video.load();
    playerStatus.textContent = 'El HLS del VPS no responde. Probando la señal original…';
    const original = await user.getIdToken().then(token => findIptvOriginal(address, token)).catch(() => null);
    if (generation !== playbackGeneration) return;
    if (!original) { next(data); return; }

    // The HTTPS bridge forwards the original MPEG-TS and keeps the address out of the catalog.
    stopTs = mountTs({ library: window.mpegts, video, address: original, relay: true, recoveryTimeout: true,
      onFailure: error => queueMicrotask(() => next(error)),
      onRecovering: () => { if (generation === playbackGeneration) playerStatus.textContent = 'Reconectando con la señal original…'; },
      onPlaying: () => { if (generation === playbackGeneration) playerStatus.textContent = ''; },
    });
  };
  if (c.vod && resumeAt > 0) video.onloadedmetadata = () => {
    if (generation !== playbackGeneration) return;
    video.onloadedmetadata = null;
    if (!Number.isFinite(video.duration) || resumeAt < video.duration) video.currentTime = resumeAt;
    resumeAt = 0;
  };
  if (source.how.kind === 'hls' && window.Hls && window.Hls.isSupported()) {
    hls = new window.Hls({ lowLatencyMode: false });
    hls.on(window.Hls.Events.ERROR, (_e, data) => {
      // The hosting answers 409 while LuluStream is still converting a video just uploaded.
      if (data.fatal && source.how.address && !source.how.page && !compatible && data.response?.code === 409) data.userMessage = 'Este vídeo todavía se está procesando en LuluStream. Prueba de nuevo en un rato.';
      // Player pages read by the hosting (calamar-player.php): what failed, in plain words.
      if (data.fatal && source.how.page && /^manifest/i.test(data.details || '')) data.userMessage = pagePlaybackError(data.response?.code);
      if (data.fatal && compatible && data.response?.code === 429) data.userMessage = 'Google Drive ha alcanzado la cuota de descarga de este vídeo.';
      if (data.fatal && compatible && data.response?.code === 503) data.userMessage = 'El hosting está adaptando otros vídeos. Pulsa Reintentar en un momento.';
      if (data.fatal || (registeredIptv && !cdn && data.response?.code === 503 && /^(manifest|level)/i.test(data.details || ''))) void failHls(data);
    });
    hls.loadSource(address);
    hls.attachMedia(video);
  } else {
    video.src = address;
  }
  controls.attach(hls);
  video.onplaying = () => { if (generation === playbackGeneration && !failureHandled) playerStatus.textContent = ''; };
  video.onerror = () => { const failure = videoFailure(video.error); if (failure) void failHls(failure); };
  watchStall(failHls);
  autoplay(video).catch(() => {
    if (generation === playbackGeneration && !failureHandled && !tryingOriginal) playerStatus.textContent = 'Pulsa ▶ para empezar.';
  });
}

function pagePlaybackError(code) {
  if (code === 403) return 'El hosting solo abre reproductores de canales del catálogo publicado. Si acabas de añadir el enlace, espera un minuto y pulsa Reintentar.';
  if (code === 404) return 'No se encontró el vídeo en la página del reproductor, o falta subir calamar-player.php al hosting.';
  if (code === 400) return 'Este enlace de reproductor no es válido.';
  return 'La página del reproductor no responde o ninguna de sus fuentes funciona ahora. Pulsa Reintentar en un momento.';
}

// ---- Audience -------------------------------------------------------------------------------
// While the player is open this tab reports what it watches once a minute and shows how many
// people are watching the same channel or event. Account history is kept separately.
const viewersBadge = document.getElementById('player-viewers');
let watching = null;
video.addEventListener('playing', () => watching?.privateViewing.watching(true));
for (const event of ['pause', 'ended', 'waiting', 'error']) {
  video.addEventListener(event, () => { if (!casting) watching?.privateViewing.watching(false); });
}
function showViewers(count) {
  viewersBadge.hidden = !Number.isInteger(count) || count < 0;
  viewersBadge.querySelector('b').textContent = count > 999 ? `${(count / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} mil` : String(count);
  const text = count === 1 ? '1 persona viendo' : `${count} personas viendo`;
  viewersBadge.querySelector('.sr').textContent = text;
  viewersBadge.title = text;
}
function startAudience(c, visit = true) {
  const target = audienceTarget(c);
  const playbackKey = c.progress?.key || target;
  if (watching?.key === playbackKey) return;
  stopAudience();
  const id = sessionId();
  const session = { key: playbackKey, id, livePlayer: !c.vod, timers: [], privateViewing: viewingSession(shared, c, id, c.vod) };
  watching = session;
  if (c.vod) viewersBadge.hidden = true;
  const live = () => watching === session;
  // Films and series count in the statistics too, but their player shows no «people watching».
  if (!c.vod) {
    const count = () => shared().then((f) => f.viewers(target)).then((n) => { if (live()) showViewers(n); }).catch(() => {});
    const beat = () => shared().then((f) => f.beat(session.id, target)).catch(() => {});
    beat().then(() => { if (live()) count(); });
    session.timers.push(setInterval(beat, HEARTBEAT_MS), setInterval(count, COUNT_MS));
  }
  // One visit per opening; refreshes of the same player are not new visits. An event also counts
  // as a visit to the channel it plays on. The rules accept one counter per write, so each goes alone.
  if (visit) {
    const day = madridDay();
    const keys = c.vod ? [visitKey('library', c.libraryId || c.id)]
      : c.event ? [visitKey('event', c.eventId), visitKey('channel', c.channelId)] : [visitKey('channel', c.id)];
    shared().then(async (f) => { for (const key of keys) await f.recordVisit(day, key); }).catch(() => {});
  }
}
function stopAudience() {
  if (!watching) return;
  const session = watching;
  watching = null;
  session.privateViewing.close();
  for (const timer of session.timers) clearInterval(timer);
  showViewers(0);
  if (session.livePlayer) shared().then((f) => f.leave(session.id)).catch(() => {});
}
window.addEventListener('pagehide', stopAudience);
window.addEventListener('pageshow', (e) => {
  if (!e.persisted || !current || player.hidden || current.pending) return;
  startAudience(current, false);
  if (casting || document.getElementById('player-frame') || (!video.paused && !video.ended && video.readyState >= 3))
    watching?.privateViewing.watching(true);
});

// Every channel has a link of its own: its id is the slug (#/canal/la-1).
let current = null;
let pushed = false;
const channelLink = (c) => `${location.origin}${location.pathname}${c.event ? eventPath(c) : `#/canal/${encodeURIComponent(c.slug)}`}`;

function open(c, fromRoute = false) {
  if (webAccess.current().decision !== 'allowed') { route(); return; }
  if (!c.playable && !c.pending) {
    window.open(c.web, '_blank', 'noopener');
    return;
  }
  if (!fromRoute) {
    history.pushState(null, '', c.path || (c.event ? eventPath(c) : `#/canal/${encodeURIComponent(c.slug)}`));
    pushed = true;
  }
  if (player.hidden) returnFocus = document.activeElement;
  overflowDecisions = new Map();
  current = c;
  document.getElementById('ctl-multi').hidden = !!c.vod;
  document.getElementById('ctl-multi').disabled = !multiPlayable(c);
  // Channels and events are shared through their preview page; films and episodes are not.
  shareButton.hidden = !!c.vod;
  paintFavorite();
  // An imported match without a channel has no video: only its match page and the notice.
  player.classList.toggle('pending', !!c.pending);
  if (sleepTimer) sleepTimer.button.hidden = !!c.pending;
  playerTitle.textContent = c.name;
  refreshScores();
  playerLogo.hidden = !c.logo;
  if (c.logo) playerLogo.src = c.logo;
  player.hidden = false;
  followPlayerProgramme(c);
  document.body.style.overflow = 'hidden';
  for (const n of behind()) n.inert = true;
  controls.wake();
  document.getElementById('player-close').focus();
  // On a direct link the player already fills the window; browsers need a tap to hide their own bars.
  const withMatch = showMatchCenter(c);
  if (!fromRoute && !withMatch && !c.pending && !controls.isFullscreen()) controls.enterFullscreen();
  // What the profile watches feeds «Recomendado para ti».
  if (c.vod && c.progress?.page) rememberWatched(c.progress.page, c.progress.item);
  // Viewers and visits are counted per channel and event; films and episodes are not.
  // Films and series count in the statistics too (startAudience shows them no «people watching»).
  if (!c.pending) startAudience(c);
  // Intro and credits of this episode from TheIntroDB, where none were typed in the admin page.
  if (c.skip && c.skipSource) withIntroDb(c.skip, c.skipSource).then((marks) => { if (current === c) { c.skip = marks; paintSkip(); } });
  // Films and episodes continue where this browser left them.
  const resume = c.vod && !c.restart ? loadProgress()[c.progress?.key]?.position || 0 : 0;
  recovery.key = '';
  playSource(c, 0, resume);
  lastSaved = 0;
}

// ---- Continuar viendo: position of films and episodes, and the next episode when one ends ----------
let lastSaved = 0;
function episodeContext(page, item) {
  const profile = activeProfile()?.id;
  return { uid: profile ? signedUser()?.uid : null, profile, page, item };
}
async function fetchEpisodeHistory(context) {
  const local = loadEpisodeHistory(context);
  if (!context.uid) return local;
  const sync = shared().then(service => service.syncEpisodeHistory(context, local, mergeEpisodeHistory))
    .then(history => saveEpisodeHistory(context, history)).catch(() => local);
  return Promise.race([sync, new Promise(resolve => setTimeout(() => resolve(local), 1500))]);
}
function rememberEpisode(player, completed = false) {
  if (!player.progress?.episode || player.episodeCompleted || (!completed && player.episodeStarted)) return;
  player.episodeStarted = true;
  player.episodeCompleted = completed;
  const { page, item, episode } = player.progress;
  const context = player.episodeContext ||= episodeContext(page, item);
  const local = saveEpisodeHistory(context, recordEpisode(loadEpisodeHistory(context), episode, completed));
  if (context.uid) shared().then(service => service.syncEpisodeHistory(context, local, mergeEpisodeHistory))
    .then(history => saveEpisodeHistory(context, history)).catch(() => {});
}
function rememberPosition(force = false) {
  if (!current?.vod || !current.progress || video.seeking) return;
  if (!force && Date.now() - lastSaved < 5000) return;
  lastSaved = Date.now();
  saveProgress(recordProgress(loadProgress(), current.progress, video.currentTime, video.duration));
  if (video.currentTime >= 10) {
    rememberEpisode(current, finished(video.currentTime, video.duration));
  }
}
video.addEventListener('timeupdate', () => rememberPosition());
video.addEventListener('pause', () => rememberPosition(true));
function playNext() {
  if (!current?.vod) return;
  rememberEpisode(current, true);
  saveProgress(removeProgress(loadProgress(), current.progress?.key));
  const following = current.next?.();
  if (!following) return;
  // The URL follows the episode on screen without adding a step to the browser history.
  history.replaceState(null, '', following.path);
  open(following, true);
  playerStatus.textContent = `Siguiente: ${following.name}`;
}
video.addEventListener('ended', playNext);

// «Saltar intro» while the intro set for the series plays; «Siguiente capítulo» with a 10-second count
// during the credits (✕ keeps watching them; the next one still starts when the episode ends).
const skipIntro = document.getElementById('player-skip-intro'), nextButton = document.getElementById('player-next'),
  nextDismiss = document.getElementById('player-next-dismiss');
const NEXT_COUNT = 10;
let nextCount = null, nextDismissed = null;
function paintSkip() {
  const shown = current?.vod ? skipButton(current.skip, video.currentTime, video.duration, current.hasNext) : null;
  skipIntro.hidden = shown !== 'intro';
  const next = shown === 'next' && nextDismissed !== current;
  nextButton.hidden = nextDismiss.hidden = !next;
  if (!next) { nextCount = null; return; }
  if (nextCount === null) nextCount = { left: NEXT_COUNT, at: Date.now() };
  const left = Math.max(0, NEXT_COUNT - Math.floor((Date.now() - nextCount.at) / 1000));
  nextButton.textContent = `Siguiente capítulo · ${left}`;
  if (left === 0 && !video.paused) { nextCount = null; playNext(); }
}
video.addEventListener('timeupdate', paintSkip);
video.addEventListener('emptied', paintSkip);
video.addEventListener('pause', () => { nextCount = null; }); // The count starts again when it plays on.
skipIntro.addEventListener('click', () => { if (current?.skip?.intro) video.currentTime = current.skip.intro[1]; paintSkip(); });
nextButton.addEventListener('click', () => { nextCount = null; playNext(); });
nextDismiss.addEventListener('click', () => { nextDismissed = current; paintSkip(); });
/** Opens a «Continuar viendo» card in the player, where it was left. */
async function resumeEntry(entry) {
  const section = sectionByPage(entry.page);
  try {
    const library = await fetchLibrary();
    const item = (library.sections[section?.key] || []).find((i) => i.id === entry.item);
    const episode = entry.episode && item ? listedEpisodes(item).find(e => e.id === entry.episode) : null;
    if (!item || (entry.episode && !episodeAvailable(episode))) throw new Error('Este título ya no está en el catálogo.');
    open(playable(section, item, episode));
  } catch (error) {
    view.prepend(el('p', { class: 'error', role: 'alert' }, error.message));
  }
}

// ---- The match under the video --------------------------------------------------------------------
// Events open in the page (not in full screen) with the match under the video: from ESPN when the
// event has a Google match link, otherwise from the event's own teams, league, date and description.
const matchPanel = document.getElementById('match-center');
let matchTab = 'general', matchShown = '', matchModel = null, matchTimer = null;
// Players' photos and ratings, asked only with the line-ups open and at most every 5 minutes
// (the hosting keeps them too: API-Football's free plan has 100 requests a day).
const playerExtras = { key: '', at: 0, data: null, busy: false };
function loadPlayerExtras() {
  const m = matchModel;
  if (matchTab !== 'lineups' || !m?.lineups?.length || !m.home?.name || !m.away?.name || !m.date) return;
  const key = `${m.home.name}|${m.away.name}|${m.date.slice(0, 10)}`;
  if (playerExtras.busy || (playerExtras.key === key && Date.now() - playerExtras.at < 300000)) return;
  Object.assign(playerExtras, { key, at: Date.now(), busy: true });
  const url = `${LINEUPS_ENDPOINT}?home=${encodeURIComponent(m.home.name)}&away=${encodeURIComponent(m.away.name)}&date=${m.date.slice(0, 10)}`;
  fetch(url, { cache: 'no-store', referrerPolicy: 'no-referrer' }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((data) => {
    playerExtras.busy = false;
    if (playerExtras.key !== key) return;
    playerExtras.data = data?.teams ? data : null;
    if (playerExtras.data) paintMatch();
  });
}
// Polymarket's odds of the match (home, draw, away), asked at most every 2 minutes until it ends.
const matchOdds = { key: '', at: 0, data: null, busy: false };
function loadOdds() {
  const m = matchModel;
  if (!m?.home?.name || !m.away?.name || !m.date || m.state === 'finished' || m.source === 'event') return;
  const key = `${m.home.name}|${m.away.name}|${m.date}`;
  if (matchOdds.busy || (matchOdds.key === key && Date.now() - matchOdds.at < 120000)) return;
  if (matchOdds.key !== key) matchOdds.data = null;
  Object.assign(matchOdds, { key, at: Date.now(), busy: true });
  fetchOdds(m.home.name, m.away.name, m.date).catch(() => null).then(async (found) => {
    // The goals markets and how the chances moved come with it (they fail alone, without hiding the rest).
    const [goals, history] = found ? await Promise.all([fetchGoalMarkets(found.slug).catch(() => []), fetchHistory(found.tokens).catch(() => null)]) : [[], null];
    const odds = found && { ...found, goals, history };
    matchOdds.busy = false;
    if (matchOdds.key !== key) return;
    const changed = JSON.stringify(odds) !== JSON.stringify(matchOdds.data);
    matchOdds.data = odds;
    if (changed && matchTab === 'general') paintMatch();
  });
}
// The visitors' 1X2 poll (kept on the hosting): the totals are asked every 2 minutes with the General tab open.
const matchPoll = { key: '', at: 0, totals: null, busy: false, sending: false, error: '' };
function loadVotes(force = false) {
  const key = matchModel ? matchKey(matchModel.home?.name, matchModel.away?.name, matchModel.date) : '';
  if (!key || matchTab !== 'general') return;
  if (matchPoll.key !== key) Object.assign(matchPoll, { key, at: 0, totals: null, error: '' });
  if (matchPoll.busy || (!force && Date.now() - matchPoll.at < VOTES_MS)) return;
  Object.assign(matchPoll, { at: Date.now(), busy: true });
  fetchVotes(key).catch(() => null).then((totals) => {
    matchPoll.busy = false;
    if (matchPoll.key !== key || !totals) return;
    const changed = JSON.stringify(totals) !== JSON.stringify(matchPoll.totals);
    matchPoll.totals = totals;
    if (changed && matchTab === 'general') paintMatch();
  });
}
function vote(pick) {
  const key = matchPoll.key;
  if (!key || matchPoll.sending || !votingOpen(matchModel)) return;
  Object.assign(matchPoll, { sending: true, error: '' });
  paintMatch();
  sendVote(voterId(), key, pick).then((totals) => {
    rememberPick(key, pick);
    Object.assign(matchPoll, { sending: false, at: Date.now(), totals: matchPoll.key === key ? totals : matchPoll.totals });
    paintMatch();
    document.getElementById(`mc-vote-${pick}`)?.focus();
  }, (error) => {
    Object.assign(matchPoll, { sending: false, error: error.message || 'No se ha podido guardar el voto. Inténtalo de nuevo.' });
    paintMatch();
  });
}
const PORRA_COLLAPSED = 'calamar-porra-collapsed';
function porraCollapsed() { try { return localStorage.getItem(PORRA_COLLAPSED) === '1'; } catch { return false; } }
function togglePorra() {
  try { localStorage.setItem(PORRA_COLLAPSED, porraCollapsed() ? '0' : '1'); } catch {}
  paintMatch();
}
function pollModel() {
  const key = matchModel ? matchKey(matchModel.home?.name, matchModel.away?.name, matchModel.date) : '';
  if (!key || matchPoll.key !== key) return null;
  return { open: votingOpen(matchModel), pick: myPick(key), tally: matchPoll.totals ? tally(matchPoll.totals) : null,
    busy: matchPoll.sending, error: matchPoll.error, choose: vote, collapsed: porraCollapsed(), toggle: togglePorra };
}
function paintMatch() {
  if (!matchModel) return;
  loadPlayerExtras();
  loadOdds();
  loadVotes();
  const focused = matchPanel.contains(document.activeElement) ? document.activeElement.id : '';
  const extras = playerExtras.key === `${matchModel.home?.name}|${matchModel.away?.name}|${String(matchModel.date || '').slice(0, 10)}` ? playerExtras.data : null;
  const odds = matchOdds.key === `${matchModel.home?.name}|${matchModel.away?.name}|${matchModel.date}` ? matchOdds.data : null;
  matchPanel.replaceChildren(...renderMatchCenter(el, { ...withPlayerExtras(matchModel, extras), odds, votes: pollModel() }, matchTab, (tab, focus) => {
    matchTab = tab; paintMatch();
    if (focus) document.getElementById(`mc-tab-${tab}`)?.focus();
  }).filter(Boolean));
  if (focused) document.getElementById(focused)?.focus();
}
// The administrator watching an event gets «Seleccionar canal» at the end of its page.
const eventAdmin = el('section', { class: 'event-admin', hidden: true, 'aria-label': 'Administración del evento' });
matchPanel.after(eventAdmin);
function showEventAdmin(c) {
  eventAdmin.hidden = true; eventAdmin.replaceChildren();
  if (!c?.event) return;
  const id = String(c.eventId || c.id);
  // Only for the administrator signed in on this browser: the admin page's code loads just then.
  shared().then(async (f) => { await f.ready; return f.administrator() ? import('./admin.js') : null; })
    .then((admin) => admin && admin.eventChannelPanel(id, state)).then((panel) => {
    if (!panel || matchShown !== id) return;
    eventAdmin.replaceChildren(panel); eventAdmin.hidden = false;
  }).catch(() => {});
}
/** Shows the match of an event under the video; true when it did (events only). */
function showMatchCenter(c) {
  // A catalog event can have a video without an ESPN match. That is a player-only view for every account.
  const id = c?.event && c.matchUrl && c.matchId ? String(c.matchId) : '';
  const key = id ? String(c.eventId || c.id) : '';
  if (key && key === matchShown) return true;
  clearInterval(matchTimer);
  matchShown = key; matchModel = null; matchTab = 'general';
  player.classList.toggle('with-match', !!key);
  matchPanel.hidden = !key;
  player.scrollTop = 0;
  showEventAdmin(key ? c : null);
  if (!key) { matchPanel.replaceChildren(); return false; }
  const base = eventMatchModel(c, state.custom, eventLabel(c, Date.now(), EVENT_STATES).text);
  matchModel = { ...base, note: 'Cargando los datos del partido…' };
  paintMatch();
  const load = async () => {
    try {
      const espn = parseMatchCenter(await fetchSummary(id));
      if (matchShown !== key) return;
      matchModel = { ...espn, league: espn.league || base.league, round: espn.round || base.round, venue: espn.venue || base.venue, description: base.description,
        home: { ...espn.home, logo: espn.home.logo || base.home.logo }, away: { ...espn.away, logo: espn.away.logo || base.away.logo } };
      paintMatch();
    } catch {
      if (matchShown === key && matchModel?.source !== 'espn') { matchModel = { ...base, note: 'No se pudieron cargar los datos del partido. Se volverá a intentar en unos segundos.' }; paintMatch(); }
    }
  };
  load();
  matchTimer = setInterval(load, 30000);
  return true;
}

function hidePlayer() {
  sleepTimer?.cancel();
  document.querySelector('.mc-player-dialog')?.close();
  closeMultiPicker();
  showMatchCenter(null);
  rememberPosition(true);
  if (controls.isFullscreen()) controls.leaveFullscreen();
  stop();
  stopAudience();
  current = null;
  followPlayerProgramme(null);
  player.hidden = true;
  document.body.style.overflow = '';
  for (const n of behind()) n.inert = false;
  if (returnFocus) returnFocus.focus();
}

function closePlayer() {
  hidePlayer();
  if (!/^#\/(canal|evento)\/|^#\/(peliculas|series|documentales)\/[^/]+\/ver/.test(location.hash)) return;
  if (pushed) {
    pushed = false;
    history.back();
  } else {
    history.replaceState(null, '', '#/');
    route();
  }
}

document.getElementById('player-close').addEventListener('click', closePlayer);
// Events and channels are shared through their preview page, so WhatsApp and others show their card.
// A channel's ♡: the favourite channels of the profile watching (a row on the home page).
const favoriteButton = document.getElementById('player-favorite');
function paintFavorite() {
  favoriteButton.hidden = !current || !!current.vod || !!current.event;
  const on = !favoriteButton.hidden && isFavorite(current.id);
  favoriteButton.setAttribute('aria-pressed', String(on));
  favoriteButton.title = on ? 'Quitar de favoritos' : 'Añadir a favoritos';
  favoriteButton.setAttribute('aria-label', favoriteButton.title);
}
favoriteButton.addEventListener('click', () => { if (current && !current.vod && !current.event) { toggleFavoriteChannel(current.id); paintFavorite(); } });
const shareButton = document.getElementById('player-share');
shareButton.addEventListener('click', async () => {
  if (!current || current.vod) return;
  const url = current.event ? eventShareLink(current) : channelShareLink(current);
  try {
    if (navigator.share) await navigator.share({ title: current.name, url });
    else { await navigator.clipboard.writeText(url); playerStatus.textContent = 'Enlace copiado.'; setTimeout(() => { if (playerStatus.textContent === 'Enlace copiado.') playerStatus.textContent = ''; }, 2500); }
  } catch (error) {
    if (error?.name !== 'AbortError') playerStatus.textContent = `Copia este enlace para compartir: ${url}`;
  }
});

// ---- Films, series and documentaries --------------------------------------------------------------
// Shown in the menu while the administrator has the catalog switched on (libraryVisible); the
// administrator, signed in on this browser, always sees it, to prepare it before showing it to everyone.
let userName = '';
shared().then((f) => f.watchAuth((user) => {
  // «Seguir viendo para Juan» in the film and series pages.
  userName = String(user?.displayName || '').trim().split(/\s+/)[0] || '';
  const was = libraryAdmin;
  libraryAdmin = f.administrator(user);
  if (was === libraryAdmin) return;
  syncLibraryNav();
  // Also the home page: while the library is hidden only the administrator sees its rows (Continuar viendo,
  // the titles «En portada» and the tops), and the home page was drawn before knowing who was signed in.
  const page = decodeURIComponent(currentRouteHash().replace(/^#\/?/, '')).split('/')[0];
  if (sectionByPage(page) || page === CHRISTMAS_PAGE || !page) route();
})).catch(() => {});
const libraryShown = () => libraryVisible(state.custom) || libraryAdmin;
// Another device of the account changed «Continuar viendo»: the home page shows it at once.
startProgressSync(shared, () => { if (!currentRouteHash().replace(/^#\/?/, '')) route(); });
function syncLibraryNav() {
  for (const link of document.querySelectorAll('[data-library]')) link.hidden = !libraryShown();
}
// What a section page needs for «Seguir viendo para …»: this browser's unfinished titles and the user's name.
const browseOptions = (library) => ({ recommendations: mobileRecommendations(library, { seen: [...watchedEntries(profileData()), ...progressList(loadProgress())], rated: Object.values(profileData().ratings || {}) }, 90), watching: progressList(loadProgress()), name: userName, open: resumeEntry, platforms: state.custom?.platforms || [],
  remove: (entry) => { saveProgress(removeProgress(loadProgress(), entry.key)); route(); } });
async function christmasRoute(version) {
  if (!libraryShown()) { view.replaceChildren(el('p', { class: 'status' }, 'Películas no está disponible ahora.')); return; }
  view.replaceChildren(el('p', { class: 'status', role: 'status' }, `Cargando ${CHRISTMAS_TITLE}…`));
  let library;
  try { library = await fetchLibrary(); }
  catch (error) { if (version === routeVersion) view.replaceChildren(el('p', { class: 'error' }, error.message)); return; }
  if (version === routeVersion) view.replaceChildren(...christmasPage(el, library));
}
async function halloweenRoute(version) {
  if (!libraryShown()) { view.replaceChildren(el('p', { class: 'status' }, 'El Especial Halloween no está disponible ahora.')); return; }
  view.replaceChildren(el('p', { class: 'status', role: 'status' }, 'Cargando el Especial Halloween…'));
  let library;
  try { library = await fetchLibrary(); }
  catch (error) { if (version === routeVersion) view.replaceChildren(el('p', { class: 'error' }, error.message)); return; }
  if (version === routeVersion) view.replaceChildren(...halloweenPage(el, library));
}
async function platformRoute(name, version) {
  if (!libraryShown()) { view.replaceChildren(el('p', { class: 'status' }, 'Las películas y series no están disponibles ahora.')); return; }
  view.replaceChildren(el('p', { class: 'status', role: 'status' }, `Cargando ${name || 'la plataforma'}…`));
  let library;
  try { library = await fetchLibrary(); }
  catch (error) { if (version === routeVersion) view.replaceChildren(el('p', { class: 'error' }, error.message)); return; }
  if (version === routeVersion) view.replaceChildren(...platformPage(el, library, name || '', Math.random, state.custom?.platforms || []));
}
async function libraryRoute(page, [itemId, sub, episodeId], version) {
  const section = sectionByPage(page);
  // While the library is hidden its lists are not public, but a film's or series' own link still opens it.
  if (!libraryShown() && !itemId) { view.replaceChildren(el('p', { class: 'status' }, `${section.label} no está disponible ahora.`)); return; }
  if (!itemId) view.replaceChildren(el('p', { class: 'status', role: 'status' }, `Cargando ${section.label.toLowerCase()}…`));
  let library;
  try { library = await fetchLibrary(); }
  catch (error) { if (version === routeVersion) view.replaceChildren(el('p', { class: 'error' }, error.message)); return; }
  if (version !== routeVersion) return;
  // Only the administrator gets here while it is hidden: say so, so it is not mistaken for public.
  const hiddenNote = libraryVisible(state.custom) || !libraryAdmin ? null
    : el('p', { class: 'note library-hidden-note' }, 'Oculto para los usuarios: solo lo ves tú, como administrador. Actívalo en Administración → Pelis y series.');
  if (!itemId) {
    const nodes = mobileLayout.matches && section.key !== 'documentaries'
      ? mobileLibraryPage(el, section, library, browseOptions(library)) : libraryPage(el, section, library, browseOptions(library));
    view.replaceChildren(...[hiddenNote, ...nodes].filter(Boolean));
    return;
  }
  const item = (library.sections[section.key] || []).find((i) => i.id === itemId);
  if (!item) { view.replaceChildren(el('p', { class: 'error' }, 'Este título ya no está en el catálogo.'), ...(libraryShown() ? libraryPage(el, section, library) : [])); return; }
  if (mobileLayout.matches && section.key === 'documentaries') {
    const mobileSection = documentaryChapters(item) > 1 ? 'series' : 'peliculas';
    document.querySelector(`.mobile-nav [data-route="${mobileSection}"]`)?.setAttribute('aria-current', 'page');
  }
  const play = (target, episode, restart = false) => {
    if (!episode || episodeAvailable(episode)) open({ ...playable(section, target, episode), restart });
  };
  const progress = loadProgress();
  const saved = (id) => progress[id] || null;
  const history = item.kind === 'tv' ? await fetchEpisodeHistory(episodeContext(page, item.id)) : {};
  if (version !== routeVersion) return;
  const episode = episodeId && item.kind === 'tv' ? listedEpisodes(item).find(e => e.id === episodeId) : null;
  if (sub === 'capitulo' && episode) {
    view.replaceChildren(...libraryEpisode(el, section, item, episode, play, saved, history));
    return;
  }
  view.replaceChildren(...libraryDetail(el, section, library, item, play, saved, sub === 'temporada' ? Number(episodeId) : null, titleExtras(section, item), history));
  if (sub === 'ver' && (item.kind !== 'tv' || episodeAvailable(episode))) {
    const c = playable(section, item, episode || null);
    if (player.hidden || current?.id !== c.id) open(c, true);
  }
}

// ---- Routing ---------------------------------------------------------------------------------

let routeVersion = 0;
let accountEditing = null;
// Accounts and profiles: the header button, «¿Quién está viendo?» after signing in, and the pages that
// show the profile's rows drawn again when the profile or its data change.
const accountLink = document.getElementById('account-link');
startProfiles(shared);
let profileRedraw = 0;
let gate = null;
function closeGate() { gate?.remove(); gate = null; document.body.classList.remove('gate-open'); }
/** «Elige tu perfil» over the page, once each visit of a signed-in account (not on the admin or account pages). */
const GATE_SLIDES = 'calamar-gate-slides';
/** The titles behind «Elige tu perfil»: from the library, or those of the last visit while it loads. */
function slidesForGate() {
  const library = cachedLibrary();
  if (library) {
    const slides = gateSlides(library);
    try { localStorage.setItem(GATE_SLIDES, JSON.stringify(slides)); } catch {}
    return slides;
  }
  try { return JSON.parse(localStorage.getItem(GATE_SLIDES) || '[]').filter((s) => s && typeof s.image === 'string' && s.image.startsWith('https://')); } catch { return []; }
}
function showGate() {
  const page = decodeURIComponent(currentRouteHash().replace(/^#\/?/, '')).split('/')[0];
  const access = webAccess.current(), user = signedUser();
  if (!['loading', 'allowed'].includes(access.decision) || !user?.uid || (access.authReady && access.user?.uid !== user.uid)
      || !accountProfiles().length || pickedThisVisit() || ['admin', 'cuenta', 'tv'].includes(page)) { closeGate(); return; }
  const profiles = JSON.stringify(accountProfiles());
  if (gate?.dataset.profiles === profiles) return;
  const next = profileGate(el, { slides: slidesForGate(),
    chosen: () => { closeGate(); route(); },
    manage: (what) => { closeGate(); accountEditing = what; location.hash = '#/cuenta'; } });
  next.dataset.profiles = profiles;
  if (gate) gate.replaceWith(next); else document.body.append(next);
  gate = next;
  document.body.classList.add('gate-open');
  gate.querySelector('.gate-profile')?.focus();
}
onProfilesChanged(() => {
  paintAccountButton(el, accountLink);
  const page = decodeURIComponent(currentRouteHash().replace(/^#\/?/, '')).split('/')[0];
  showGate();
  if (gate) return;
  if (needsProfile() && page !== 'cuenta' && page !== 'admin') { location.hash = '#/cuenta'; return; }
  if (page === 'canales') queueMicrotask(() => view.querySelector('.tv-guide')?.refreshFavorites?.());
  if (page === 'cuenta' || (!page && !search.value.trim())) { clearTimeout(profileRedraw); profileRedraw = setTimeout(route, 50); }
});
webAccess.start();
// A signed-in account seen in an earlier visit: «Elige tu perfil» at once, before Firebase answers.
showGate();
if (isSamsungTizen(navigator.userAgent)) updateAppDownload();
let adminModule;
async function route() {
  cachedLibrary(); // Drop in-memory private records promptly after an account change.
  syncLibraryAddress();
  const admission = webAccess.current();
  const accessPage = decodeURIComponent(currentRouteHash().replace(/^#\/?/, '')).split('/')[0];
  const locked = admission.decision !== 'allowed';
  document.body.classList.toggle('access-locked', locked);
  document.body.classList.toggle('access-signin', admission.decision === 'login' && accessPage !== 'tv');
  if (locked) {
    if (casting) { casting = false; cast.stop(); }
    showGate();
    if (!player.hidden) hidePlayer();
    closeMultiPicker(); closeMulti(); inlineMulti = null;
    stopHighlight();
    if (stopMusic) { stopMusic(); stopMusic = null; }
    if (!['admin', 'cuenta', 'tv'].includes(accessPage) || (admission.decision === 'login' && accessPage !== 'tv')) {
      if (!accessReturnHash) accessReturnHash = currentRouteHash() || '#/';
      for (const dialog of document.querySelectorAll('dialog[open]:not(.auth-verification)')) dialog.close();
      const ticket = ++routeVersion;
      if (admission.decision === 'login') {
        try { const f = await shared(); if (ticket !== routeVersion) return; view.replaceChildren(...signIn(el, f, route)); }
        catch { view.replaceChildren(el('p', { class: 'error' }, 'No se pudo conectar con el inicio de sesión. Recarga para volver a intentarlo.')); }
      } else if (admission.decision === 'blocked') view.replaceChildren(el('section', { class: 'auth-card' }, el('h1', {}, 'Acceso suspendido'), el('p', {}, 'Esta cuenta tiene el acceso bloqueado. Contacta con el administrador.'), el('a', { class: 'btn', href: '#/cuenta' }, 'Mi cuenta')));
      else if (admission.decision === 'error') view.replaceChildren(el('section', { class: 'auth-card' }, el('h1', {}, 'No se pudo comprobar el acceso'), el('p', {}, 'Comprueba la conexión y vuelve a intentarlo.'), el('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Reintentar'), el('a', { class: 'ghost', href: '#/cuenta' }, 'Iniciar sesión')));
      else view.replaceChildren();
      return;
    }
  }

  if (!locked) {
    showGate();
    if (accessPage !== 'cuenta') accessReturnHash = null;
    if (gate) { ++routeVersion; view.replaceChildren(); return; }
  }
  if (inlineMulti) {
    if (location.hash === inlineMulti.hash) return;
    closeMultiPicker(); closeMulti(); inlineMulti = null;
  } else closeMultiPicker();
  updateAppDownload();
  const version = ++routeVersion;
  stopHighlight();
  const hash = decodeURIComponent(currentRouteHash().replace(/^#\/?/, ''));
  const [page, arg] = hash.split('/');
  if (page !== 'directo') liveSport = 'all';
  // Account and administration routes must release the player's overlay/inert lock too.
  if (['admin', 'cuenta', 'tv'].includes(page) && !player.hidden) hidePlayer();
  // Films, series and documentaries have their own search box: the channels and events one hides there.
  if (page !== 'admin') adminModule?.then(admin => { if (!location.hash.startsWith('#/admin')) admin.closeNotifications(); }).catch(() => {});
  if (page !== 'musica' && stopMusic) { stopMusic(); stopMusic = null; }
  search.closest('.search').hidden = !!sectionByPage(page) || [HALLOWEEN_PAGE, CHRISTMAS_PAGE, PLATFORM_PAGE, 'musica', 'admin', 'cuenta', 'tv'].includes(page);
  for (const a of document.querySelectorAll('[data-route]'))
    a.toggleAttribute('aria-current', a.dataset.route === (page === CHRISTMAS_PAGE ? 'peliculas' : a.closest('.mobile-nav') && page === 'directo' ? 'canales' : page || 'inicio'));
  for (const a of document.querySelectorAll('[aria-current]')) a.setAttribute('aria-current', 'page');
  if (page === 'musica') {
    if (!player.hidden) hidePlayer();
    const music = await import('./music.js');
    if (version !== routeVersion) return;
    view.replaceChildren();
    stopMusic = music.renderMusic(view, signedUser());
    return;
  }
  if (page === 'tv') {
    // An app signing in from this phone: its QR / short link (…/tv/K7Q2) opens here.
    const login = await import('./tv-login.js');
    const nodes = await login.render(el, arg, hash.split('/')[2]);
    if (version === routeVersion) view.replaceChildren(...nodes);
    return;
  }
  if (page === 'cuenta') {
    if (!player.hidden) hidePlayer();
    try {
      const f = await shared();
      if (version !== routeVersion) return;
      view.replaceChildren(...accountPage(el, f, { rerender: route, dashboard: accountDashboard, editing: accountEditing, setEditing: (value) => { accountEditing = value; },
        chosen: () => { accountEditing = null; const destination = accessReturnHash || '#/'; accessReturnHash = null; location.hash = destination; } }));
      if (admission.decision === 'allowed' && signedUser() && !cachedLibrary()) {
        const catalog = state.tdt ? Promise.resolve() : loadCatalog();
        catalog.then(() => libraryShown() ? fetchLibrary() : null)
          .then(library => { if (library && version === routeVersion) route(); }).catch(() => {});
      }
    } catch {
      view.replaceChildren(el('p', { class: 'error' }, 'No se pudo conectar con las cuentas. Comprueba la conexión y recarga.'));
    }
    return;
  }
  if (page === 'admin') {
    try {
      const admin = await (adminModule ||= import('./admin.js'));
      if (version !== routeVersion) return;
      const nodes = await admin.render(state);
      if (version !== routeVersion) return;
      view.replaceChildren(...nodes);
    } catch {
      view.replaceChildren(el('p', { class: 'error' }, 'No se pudo conectar con el acceso de Google. Comprueba la conexión y recarga.'));
    }
    return;
  }
  if (!state.tdt) {
    view.replaceChildren(el('div', { class: 'skeleton-hero', 'aria-hidden': 'true' }), el('p', { class: 'status', role: 'status' }, 'Cargando canales…'));
    try {
      await loadCatalog();
    } catch (e) {
      if (version !== routeVersion) return;
      view.replaceChildren(el('p', { class: 'error' }, `No se pudo cargar el catálogo (${e.message}). Recarga la página.`));
      return;
    }
  }
  // A slower initial catalog request must never overwrite a newly selected tab.
  if (version !== routeVersion) return;
  syncLibraryNav();
  const watching = sectionByPage(page) && hash.split('/')[2] === 'ver';
  if (!['canal', 'evento'].includes(page) && !watching && !player.hidden) hidePlayer();
  if (page !== 'multipantalla' || !arg) closeMulti();
  if (page === 'multipantalla') {
    if (arg && showMulti(arg)) { view.replaceChildren(...multiPage()); return; }
    view.replaceChildren(...multiPage());
    return;
  }
  if (sectionByPage(page)) { await libraryRoute(page, hash.split('/').slice(1), version); return; }
  if (page === CHRISTMAS_PAGE) { await christmasRoute(version); return; }
  if (page === HALLOWEEN_PAGE) { await halloweenRoute(version); return; }
  if (page === PLATFORM_PAGE) { await platformRoute(hash.split('/').slice(1).join('/'), version); return; }
  if (page === 'canal' || page === 'evento') {
    // An event's own link keeps working after the match: it is only gone from the home page.
    const all = page === 'evento' ? events(state.channels, state.custom, Date.now(), { allWeeks: true, finished: true }) : [];
    const c = page === 'evento' ? (findBySlug(all, arg) || all.find(e => e.eventId === arg)) : findChannel(state.channels, arg);
    // Moving from an open channel to one that cannot be played here must not leave the old one running.
    if ((!c || (!c.playable && !c.pending)) && !player.hidden) hidePlayer();
    view.replaceChildren(
      ...(c && !c.playable && !c.pending
        ? [el('p', { class: 'status' }, `${c.name} solo tiene emisión en su web oficial: `, el('a', { href: c.web, rel: 'noopener', target: '_blank' }, 'abrir su web')), ...home()]
        : c
          ? home()
          : !sharedSettled
            ? [el('p', { class: 'status loading-link' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), `Abriendo ${page === 'evento' ? 'el evento' : 'el canal'}…`)]
            : [el('p', { class: 'error' }, `No existe ${page === 'evento' ? 'el evento' : 'el canal'} «${arg || ''}». Si es nuevo, espera unos segundos y recarga.`), ...home()]),
    );
    // A catalog refresh rebuilds the channel objects; compare ids so playback is not restarted.
    if (c && (c.playable || c.pending) && (player.hidden || !current || current.id !== c.id)) open(c, true);
    else if (c && !player.hidden) {
      // New links can arrive from the admin while the current video keeps playing.
      current = c;
      renderSourcePicker(playerSources, sourceOptions(c.streams), c.streams.indexOf(currentSourceUrl),
        (chosen) => playSource(c, chosen));
    }
    return;
  }
  if (page === 'directo') {
    await loadSports();
    if (version !== routeVersion) return;
  }
  const query = search.value.trim();
  view.replaceChildren(...(query ? results(query, !page || page === 'inicio') : page === 'canales' ? channelsPage(arg) : page === 'liga' ? leaguePage(arg) : page === 'directo' ? livePage() : home()));
}

const headerSearch = document.getElementById('header-search');
const searchForm = search.form;
let focusHeaderSearch = false;
function revealHeaderSearch() {
  searchForm.classList.add('search-open');
  headerSearch.setAttribute('aria-expanded', 'true');
  search.focus();
}
function dismissHeaderSearch(restore = false) {
  searchForm.classList.remove('search-open');
  headerSearch.setAttribute('aria-expanded', 'false');
  if (restore) headerSearch.focus();
}
headerSearch.addEventListener('click', () => {
  if (searchForm.hidden) {
    focusHeaderSearch = true;
    location.hash = '#/';
  } else if (searchForm.classList.contains('search-open')) dismissHeaderSearch();
  else revealHeaderSearch();
});
searchForm.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && searchForm.classList.contains('search-open')) {
    event.preventDefault();
    dismissHeaderSearch(true);
  }
});
document.addEventListener('pointerdown', event => {
  if (!searchForm.contains(event.target) && !headerSearch.contains(event.target)) dismissHeaderSearch();
});

let typing;
search.form?.addEventListener('submit', event => {
  event.preventDefault();
  clearTimeout(typing);
  route();
});
search.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(route, 180);
});
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#/evento/"]');
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
  const key = decodeURIComponent(link.hash.split('/')[2] || '');
  const list = events(state.channels, state.custom, Date.now(), { allWeeks: true, finished: true });
  const item = findBySlug(list, key) || list.find(c => c.id === key);
  if (item) { event.preventDefault(); open(item); }
});
document.addEventListener('click', followLibraryLink);
window.addEventListener('popstate', () => {
  if (!location.hash) route();
});
window.addEventListener('hashchange', () => {
  // A new section starts at the top, but closing the player must leave the page where it was.
  const closingPlayer = !player.hidden;
  search.value = '';
  if (!closingPlayer && !location.hash.startsWith('#/canal/')) window.scrollTo(0, 0);
  dismissHeaderSearch();
  route().then(() => {
    if (!focusHeaderSearch) return;
    focusHeaderSearch = false;
    if (!searchForm.hidden) revealHeaderSearch();
  });
});
route();

mobileLayout.addEventListener?.('change', () => { if (player.hidden && !location.hash.startsWith('#/admin')) route(); });
