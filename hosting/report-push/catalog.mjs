import {createHash} from 'node:crypto';

const pages = {movies: 'peliculas', series: 'series', documentaries: 'documentales'};
const array = v => Array.isArray(v) ? v : [];
const values = v => v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v) : [];
const text = v => typeof v === 'string' ? v.trim() : '';
const positive = v => Number.isSafeInteger(Number(v)) && Number(v) > 0;
const partName = (section, n) => 'calamarLibrary/' + section + '-' + n;
export const madridDay = (now = new Date()) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(now);

function titleIdentity(item, episodic) {
  // TMDB identities and season/episode numbers survive provider, URL, and category changes.
  if (!positive(item?.tmdb?.id) || item.status === 'unmatched') return null;
  return (episodic ? 'tv:' : 'movie:') + Number(item.tmdb.id);
}
function available(entry, today) {
  return !!text(entry?.id) && !!text(entry?.url) && (!/^\d{4}-\d{2}-\d{2}$/.test(entry.aired ?? '') || entry.aired <= today);
}
function hash(value) { return createHash('sha256').update(value).digest('hex'); }

export function catalogEntries(sections, today = madridDay()) {
  const entries = [];
  for (const [section, page] of Object.entries(pages)) {
    for (const item of array(sections[section])) {
      const episodic = item.kind === 'tv' || section === 'series' || Array.isArray(item.episodes);
      const key = titleIdentity(item, episodic);
      if (!key || !text(item.id)) continue;
      const title = text(item.tmdb?.title || item.title).slice(0, 200);
      if (!title) continue;
      const genres = array(item.tmdb?.genres).filter(g => typeof g === 'string');
      const episodes = episodic ? array(item.episodes).filter(e => available(e, today) &&
        Number.isSafeInteger(Number(e.season)) && Number(e.season) >= 0 && positive(e.episode)) : [];
      entries.push({key, page, id: item.id, title, genres, rating: Number(item.tmdb?.rating) || 0,
        episodic, playable: episodic ? episodes.length > 0 : available(item, today), episodes});
    }
  }
  return entries;
}

export function catalogChanges(entries, cursor, activation) {
  const known = new Set(cursor?.activation === activation ? cursor.known : []);
  const initial = cursor?.activation !== activation;
  const changes = [];
  for (const entry of entries) {
    if (!entry.playable) continue;
    if (entry.episodic) {
      for (const e of entry.episodes) {
        const key = entry.key + ':' + Number(e.season) + ':' + Number(e.episode);
        if (!known.has(key) && !initial) changes.push({entry, episode: e, key});
        known.add(key);
      }
    } else {
      if (!known.has(entry.key) && !initial && entry.page === 'peliculas' && !entry.genres.some(g => g.toLowerCase() === 'documental'))
        changes.push({entry, key: entry.key});
      known.add(entry.key);
    }
  }
  return {changes, cursor: {activation, known: [...known]}};
}

function sameTitle(entry, ref) {
  return ref?.item === entry.id && (ref.page === entry.page ||
    (entry.page === 'documentales' && ref.page === (entry.episodic ? 'series' : 'peliculas')) ||
    (ref.page === 'documentales' && entry.page === (entry.episodic ? 'series' : 'peliculas')));
}
export function noticesForProfiles(entries, changes, profiles) {
  const episodes = new Map(), candidates = new Map();
  for (const p of profiles) {
    const list = values(p.list), ratings = values(p.ratings), seen = values(p.watched);
    const follows = e => list.some(r => sameTitle(e, r)) || ratings.some(r => r.value > 0 && sameTitle(e, r));
    const weights = new Map(), skipped = new Set();
    function add(ref, weight) {
      const found = entries.find(e => sameTitle(e, ref));
      if (!found) return;
      skipped.add(found.key);
      for (const genre of found.genres) weights.set(genre, (weights.get(genre) ?? 0) + weight);
    }
    for (const ref of seen) add(ref, 1);
    for (const ref of ratings) add(ref, ref.value > 0 ? 2 : -2);
    // Identical genre weighting to the app's «Recomendado para ti», no generic or disliked recommendations.
    for (const change of changes) {
      const e = change.entry;
      if (change.episode) {
        if (!follows(e)) continue;
        const old = episodes.get(e.key) ?? new Map();
        old.set(change.key, change);
        episodes.set(e.key, old);
      } else {
        if (skipped.has(e.key) || !e.genres.length) continue;
        const score = e.genres.reduce((sum, genre) => sum + (weights.get(genre) ?? 0), 0);
        if (score > 0 && score > (candidates.get(e.key)?.score ?? 0)) candidates.set(e.key, {change, score});
      }
    }
  }
  const out = [];
  // One notice per series per publication, even if several profiles follow it.
  for (const changes of episodes.values()) {
    const group = [...changes.values()].sort((a,b) => Number(a.episode.season) - Number(b.episode.season)
        || Number(a.episode.episode) - Number(b.episode.episode));
    const {entry, episode} = group.at(-1), n = group.length;
    out.push({type: 'catalog-episode', id: hash(group.map(c => c.key).join('|')), page: entry.page, item: entry.id,
      episode: episode.id, title: entry.title, body: n === 1
        ? `Nuevo capítulo: temporada ${episode.season}, capítulo ${episode.episode}.`
        : `${n} nuevos capítulos disponibles. Último: T${episode.season} · C${episode.episode}.`});
  }
  // At most one recommendation per publication and account, to avoid flooding a mobile device.
  const movie = [...candidates.values()].sort((a,b) => b.score - a.score || b.change.entry.rating - a.change.entry.rating)[0];
  if (movie) {
    const {entry, key} = movie.change;
    out.push({type: 'catalog-movie', id: hash(key), page: entry.page, item: entry.id,
      title: 'Recomendado para ti', body: `${entry.title} acaba de llegar a Calamar TV.`.slice(0,240)});
  }
  return out;
}

function readJson(doc) {
  const raw = doc.get('json');
  if (typeof raw !== 'string') throw Error('Documento sin JSON');
  return JSON.parse(raw);
}

// Verify the index did not change while its atomically published parts were being read.
export async function readLibrary(db) {
  const ref = db.doc('calamarLibrary/index'), first = await ref.get();
  if (!first.exists) return null;
  const index = readJson(first), refs = [];
  if (!index.sections || typeof index.sections !== 'object') throw Error('Índice incompleto');
  for (const section of Object.keys(pages)) {
    const count = index.sections[section] ?? 0;
    if (!Number.isInteger(count) || count < 0 || count > 1000) throw Error('Índice inválido');
    for (let n = 0; n < count; n++) refs.push([section, db.doc(partName(section,n))]);
  }
  const sections = {movies: [], series: [], documentaries: []};
  for (let i=0; i<refs.length; i+=100) {
    const chunk = refs.slice(i,i+100), docs = await db.getAll(...chunk.map(([,r]) => r));
    for (let j=0; j<docs.length; j++) {
      if (!docs[j].exists) throw Error('Catálogo incompleto');
      const items = readJson(docs[j]).items;
      if (!Array.isArray(items)) throw Error('Catálogo incompleto');
      sections[chunk[j][0]].push(...items);
    }
  }
  const last = await ref.get();
  if (!last.exists || first.get('json') !== last.get('json') || !first.updateTime.isEqual(last.updateTime))
    throw Error('El catálogo cambió durante la lectura');
  return sections;
}

const validPhone = p => p?.catalogNotices === true && typeof p.uid === 'string' && p.uid.length > 0 && !p.uid.includes('/')
  && /^[a-f0-9-]{36}$/.test(p.installation ?? '') && !!text(p.token) && Number.isInteger(p.versionCode) && p.versionCode >= 211;
const permanentlyInvalid = result => ['messaging/invalid-registration-token','messaging/registration-token-not-registered'].includes(result.error?.code);
export async function deliverCatalog(db, messaging, entries, changes) {
  if (!changes.length) return;
  const custom = readJson(await db.doc('calamarCatalog/custom').get());
  if (custom.libraryVisible !== true) return;
  const users = new Map();
  const phones = db.collection('calamarUpdatePhones').where('catalogNotices', '==', true).limit(200);
  let previous;
  for (;;) {
    const docs = (await (previous ? phones.startAfter(previous) : phones).get()).docs;
    if (!docs.length) break;
    for (const doc of docs) {
      const phone = doc.data();
      if (!validPhone(phone)) continue;
      if (!users.has(phone.uid)) {
        const [access, account] = await db.getAll(db.doc('calamarUserAccess/' + phone.uid),db.doc('calamarUsers/' + phone.uid));
        if (access.get('blocked') === true || access.get('deleted') === true || !account.exists) {
          users.set(phone.uid, []);
        } else {
          let accountData;
          try { accountData = readJson(account); } catch { accountData = {}; }
          const profiles = array(accountData?.profiles).filter(p => /^[a-z0-9]{1,20}$/.test(p?.id ?? '')).slice(0,5);
          const documents = profiles.length ? await db.getAll(...profiles.map(p => db.doc('calamarUsers/' + phone.uid + '/profiles/' + p.id))) : [];
          const data = documents.filter(d => d.exists).flatMap(d => {
            try { const value = readJson(d); return value && typeof value === 'object' ? [value] : []; }
            catch { return []; }
          });
          users.set(phone.uid, noticesForProfiles(entries, changes, data));
        }
      }
      const payloads = users.get(phone.uid).map(notice => ({
        token: phone.token, data: {...notice, uid: phone.uid, installation: phone.installation},
        android: {priority: 'high', ttl: 24*60*60*1000}
      }));
      for (let i=0;i<payloads.length;i+=100) {
        const batch = await messaging.sendEach(payloads.slice(i,i+100));
        if (batch.responses.some(r => !r.success && !permanentlyInvalid(r))) throw Error('Envío pendiente');
      }
    }
    previous = docs.at(-1);
  }
}
