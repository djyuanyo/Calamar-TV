import { randomUUID } from 'node:crypto';

const OPAQUE = /^[A-Za-z0-9_-]{20,80}$/;
const DRIVE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const SEASON_FOLDER = /^(?:temporada|season|t)\s*0*(\d{1,3})$/i;
const TAG = /(?:^|[^\p{L}\p{N}])s(\d{1,3})[ ._-]*e(\d{1,4})(?!\d|[eE]\d)/iu;
const SHORT = /(?:^|[^\p{L}\p{N}])(\d{1,3})x(\d{1,4})(?!\d|[xX]\d)/iu;
const allowedMime = new Set(['video/mp4','video/matroska','video/x-matroska','application/x-matroska','application/octet-stream']);
const clean = s => s.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/gu,' ').trim().slice(0,200);

function episodeFromName(file) {
  const name = file.name.replace(/\.(?:mkv|mp4)$/i,'');
  const path = file.path.map(clean);
  if (!path.length || path.some(label=>!label)) return null;
  const dirSeason = SEASON_FOLDER.exec(path.at(-1));
  if (dirSeason) path.pop();
  if (!path.length) return null;
  // Do not infer episode numbers from movie years, resolutions or an ambiguous episode range.
  const tag = TAG.exec(name) || SHORT.exec(name);
  if (!tag || /^\s*[-–]\s*(?:[se]\s*\d|\d)/i.test(name.slice(tag.index+tag[0].length))) return null;
  const season = Number(tag[1]), episode = Number(tag[2]);
  if (!episode || (dirSeason && Number(dirSeason[1]) !== season)) return null;
  const title = path.at(-1);
  const label = clean(name.slice(tag.index + tag[0].length).replace(/^[\s._-]+/,'')) || `Capítulo ${episode}`;
  return { path, title, label, season, episode };
}

function opaque(allocate, seen) {
  const key = allocate();
  if (typeof key !== 'string' || !OPAQUE.test(key) || seen.has(key)) throw Error('Conflicto de identificador privado.');
  seen.add(key);
  return key;
}

/** Pure staging plan from the trusted, server-side Drive inventory.
 * Return registry and public-safe plan as separate values. Serve plan to the
 * configured administrator only. Persist registry only on explicit approval.
 */
export function stageDriveImport({ root, inventory, previous = {files:[],series:[]}, resolve = () => null,
  allocate = randomUUID, revision = randomUUID() }) {
  if (!DRIVE_ID.test(root || '') || inventory?.complete !== true || !Array.isArray(inventory.videos)
    || inventory.videos.length > 10000 || !OPAQUE.test(revision)) throw Error('Inventario privado incompleto.');
  if (!Array.isArray(previous.files) || !Array.isArray(previous.series) || previous.files.length > 30000
    || previous.series.length > 10000) throw Error('Registro anterior no válido.');
  const used = new Set(), files = new Map(), oldSeries = new Map();
  for (const row of previous.files) {
    if (!DRIVE_ID.test(row.file || '') || !DRIVE_ID.test(row.root || '') || !OPAQUE.test(row.id || '')
        || used.has(row.id)) throw Error('Registro de vídeos no válido.');
    const key = JSON.stringify([row.root,row.file]);
    if (files.has(key)) throw Error('Registro de vídeos repetidos.');
    files.set(key,row); used.add(row.id);
  }
  for (const row of previous.series) {
    if (!Array.isArray(row.path) || !row.path.length || !DRIVE_ID.test(row.root || '') || !OPAQUE.test(row.id || '')
       || used.has(row.id)) throw Error('Registro de series no válido.');
    const key = JSON.stringify([row.root,row.path]);
    if (oldSeries.has(key)) throw Error('Registro de series repetidas.');
    oldSeries.set(key,row); used.add(row.id);
  }
  const groups = new Map(), omitted = { unknown:0, duplicate:0, unsupported:0 };
  const idSeen = new Set();
  for (const file of inventory.videos) {
    if (typeof file.id !== 'string' || !DRIVE_ID.test(file.id) || idSeen.has(file.id) ||
        typeof file.name !== 'string' || file.name.length > 1024 || !Array.isArray(file.path) ||
        file.path.length > 8 || file.path.some(x=>typeof x !== 'string' || x.length > 1024))
      throw Error('Drive devolvió un vídeo fuera del inventario.');
    idSeen.add(file.id);
    // Keep an unknown format out of the publishable batch.
    if (!allowedMime.has(file.mimeType) || !/\.(?:mkv|mp4)$/i.test(file.name)) { omitted.unsupported++; continue; }
    const e = episodeFromName(file);
    if (!e) { omitted.unknown++; continue; }
    const key = JSON.stringify([root,e.path]);
    if (!groups.has(key)) groups.set(key,{title:e.title,path:e.path,episodes:new Map(),conflicts:new Set()});
    const group = groups.get(key);
    const slot = e.season+':'+e.episode;
    if (group.conflicts.has(slot)) { omitted.duplicate++; continue; }
    if (group.episodes.has(slot)) {
      group.episodes.delete(slot); group.conflicts.add(slot); omitted.duplicate += 2; continue;
    }
    group.episodes.set(slot,{e,file});
  }
  const series = [];
  for (const [key,group] of groups) {
    if (!group.episodes.size) continue;
    let known = oldSeries.get(key);
    if (!known) { known = {id:opaque(allocate,used),root,path:group.path}; oldSeries.set(key,known); }
    const chosen = resolve({id:known.id,title:group.title});
    const tmdbId = Number.isSafeInteger(chosen) && chosen > 0 ? chosen : null;
    const episodes = [];
    for (const {e,file} of group.episodes.values()) {
      const fileKey = JSON.stringify([root,file.id]);
      let stored = files.get(fileKey);
      if (!stored) {
        stored = {id:opaque(allocate,used),root,file:file.id,format:/\.mkv$/i.test(file.name)?'mkv':'mp4'};
        files.set(fileKey,stored);
      }
      episodes.push({season:e.season,episode:e.episode,title:e.label,mediaId:stored.id});
    }
    episodes.sort((a,b)=>a.season-b.season || a.episode-b.episode);
    series.push({id:known.id,title:group.title,tmdbId,episodes});
  }
  return {
    plan:{revision, complete:true, series, omitted},
    registry:{files:[...files.values()],series:[...oldSeries.values()]},
  };
}
