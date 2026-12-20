/** Additive merge for staged Drive imports, never a public catalogue publish. */
const OPAQUE = /^[A-Za-z0-9_-]{20,80}$/;
const title = value => typeof value === 'string' && value.trim() && value.length <= 240;
const validNumber = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const slots = episode => `${episode.season}:${episode.episode}`;

export function preparePrivateDriveImport(current, scan) {
  if (!Array.isArray(current?.series) || !Array.isArray(scan?.series) || scan.complete !== true
    || typeof current.revision !== 'string' || typeof scan.revision !== 'string' || !scan.revision)
    throw Error('Falta una lectura completa para preparar la importación.');
  const knownIds = new Set(current.series.map(item => item.id));
  const allocations = new Map(current.series.flatMap(item => (item.episodes || [])
    .filter(x => OPAQUE.test(x.mediaId || '')).map(x => [x.mediaId, `${item.id}:${slots(x)}`])));
  const byTmdb = new Map();
  const output = [...current.series];
  const pending = [], seenShows = new Set();
  for (const [at, item] of current.series.entries()) {
    if (!item.tmdb?.id) continue;
    const k = Number(item.tmdb.id);
    byTmdb.set(k, byTmdb.has(k) ? -1 : at);
  }
  let addedEpisodes = 0, duplicates = 0;
  for (const show of scan.series) {
    if (!OPAQUE.test(show?.id || '') || !title(show.title) || !Array.isArray(show.episodes)
      || show.episodes.length > 2000 || seenShows.has(show.id))
      throw Error('La vista previa de Drive no es válida.');
    seenShows.add(show.id);
    const episodes = [], seen = new Set();
    for (const e of show.episodes) {
      if (!OPAQUE.test(e?.mediaId || '') || !validNumber(e.season, 0, 999)
        || !validNumber(e.episode, 1, 9999) || !title(e.title) || seen.has(slots(e)))
        throw Error('La vista previa contiene capítulos duplicados o no válidos.');
      seen.add(slots(e));
      // Never copy raw links, service capabilities, Drive IDs, or arbitrary scanner metadata.
      episodes.push({ id: `s${e.season}e${e.episode}`, season: e.season, episode: e.episode,
        title: e.title.trim(), mediaId: e.mediaId });
    }
    const tmdb = Number(show.tmdbId);
    const at = byTmdb.get(tmdb);
    if (!validNumber(tmdb, 1, 1e9) || at == null || at < 0 || !Array.isArray(output[at]?.episodes)) {
      if (knownIds.has(show.id)) throw Error('El lote reutiliza un identificador de otra serie.');
      knownIds.add(show.id);
      for (const e of episodes) {
        if (allocations.has(e.mediaId)) throw Error('Un vídeo figura en más de un capítulo.');
        allocations.set(e.mediaId, `${show.id}:${slots(e)}`);
      }
      pending.push({ id: show.id, kind: 'tv', title: show.title.trim(), episodes, pendingIdentification: true });
      continue;
    }
    const existing = output[at];
    const existingBySlot = new Set(existing.episodes.map(slots));
    const extra = [];
    for (const e of episodes) {
      const allocation = allocations.get(e.mediaId);
      const workerKey = `${existing.id}:${slots(e)}`;
      if (allocation && allocation !== workerKey) throw Error('Un vídeo figura en más de un capítulo.');
      if (existingBySlot.has(slots(e))) { duplicates++; continue; }
      if (existing.episodes.some(x => x.id === e.id)) throw Error('Conflicto de identificador en un capítulo.');
      allocations.set(e.mediaId, workerKey);
      existingBySlot.add(slots(e));
      extra.push(e);
    }
    if (extra.length) {
      addedEpisodes += extra.length;
      output[at] = { ...existing, episodes: [...existing.episodes, ...extra].sort((a,b) => a.season - b.season || a.episode - b.episode) };
    }
  }
  return { baseRevision: current.revision, scanRevision: scan.revision, sections: { ...current, series: output },
    pending, addedEpisodes, duplicates };
}
