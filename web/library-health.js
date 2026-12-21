import { madridDay } from './audience.js';
import { seasonEpisodes, seriesSeasons } from './library-tmdb.js';

const entries = sections => Object.entries(sections).flatMap(([section,items]) =>
  items.filter(item => !item.pendingIdentification).map(item => ({ section, item })));
const hasVideo = item => [item?.url, ...(item?.mirrors || [])].some(link => typeof link === 'string' && link.trim());
const num = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const dated = (date, today) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
const identity = item => item.tmdb?.id && item.status !== 'unmatched' ? Number(item.tmdb.id) || 0 : 0;
function label(section, item) {
  return { section, id:item.id, kind:item.kind, title:String(item.tmdb?.title || item.title || 'Sin título').slice(0,180),
    tmdbId:identity(item), year:item.tmdb?.year || item.year || null };
}
function linked(item) {
  const result = new Map();
  for (const e of item?.episodes || []) {
    if (!hasVideo(e) || !num(e.episode)) continue;
    const season = Number(e.season);
    if (!result.has(season)) result.set(season, new Set());
    result.get(season).add(Number(e.episode));
  }
  return result;
}
const byNumber = (a,b) => a-b;

// Run only on a folder sync. A replacement link, another copy or a move between
// sections is not a loss. Keep no media URLs, folder credentials or public fields.
export function folderLosses(before, after, prior = [], day = madridDay()) {
  const byId = new Map(), byTmdb = new Map(), available = new Map();
  for (const {item} of entries(after)) {
    byId.set(item.id,item);
    if (identity(item)) byTmdb.set(item.kind + '/' + identity(item),item);
    if (item.kind === 'tv') available.set(item,linked(item));
  }
  const found = new Map();
  function retain(row) {
    const current = byId.get(row.id) || (row.tmdbId && byTmdb.get(row.kind + '/' + row.tmdbId));
    if (row.kind !== 'tv' && hasVideo(current)) return;
    const next = { ...row, removed:!current };
    if (current) next.id = current.id;
    const key = JSON.stringify([next.id, row.season]);
    if (row.kind === 'tv') {
      const have = available.get(current)?.get(row.season);
      next.numbers = [...new Set([...(found.get(key)?.numbers || []), ...row.numbers])].filter(n => !have?.has(n)).sort(byNumber);
      if (!next.numbers.length) return;
    }
    found.set(key,next);
  }
  for (const row of prior) retain(row);
  for (const {section,item} of entries(before)) {
    const info = { ...label(section,item), lostAt:day };
    if (item.kind === 'tv') {
      for (const [season,nums] of linked(item)) {
        const current = byId.get(item.id) || byTmdb.get('tv/' + info.tmdbId);
        const numbers = [...nums].filter(n => !available.get(current)?.get(season)?.has(n));
        if (numbers.length) retain({ ...info, season, numbers });
      }
    } else if (hasVideo(item)) retain(info);
  }
  return [...found.values()].sort((a,b) => b.lostAt.localeCompare(a.lostAt));
}

// The import journal shares a private Firestore document with other settings.
export function privateImportState(matches, pending, losses, truncated = false) {
  const state = { matches, pending };
  if (truncated) state.lossesTruncated = true;
  if (losses.length) {
    const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
    let room = Math.min(64000, 895000 - bytes(state));
    const kept = [];
    for (const row of losses) {
      room -= bytes(row) + 1;
      if (room < 0) break;
      kept.push(row);
    }
    if (kept.length) state.losses = kept;
    if (kept.length < losses.length) state.lossesTruncated = true;
  }
  return JSON.stringify(state);
}

export function episodeGaps(item, episodes, today = madridDay()) {
  const have = linked(item), missing = new Map();
  for (const e of episodes) {
    const s = Number(e?.season), n = Number(e?.episode);
    if (!num(s) || !num(n) || !dated(e.aired,today) || have.get(s)?.has(n)) continue;
    if (!missing.has(s)) missing.set(s,new Set());
    missing.get(s).add(n);
  }
  return [...missing].sort(([a],[b]) => a-b).map(([season,nums]) => ({
    season, numbers:[...nums].sort(byNumber), type:have.has(season) ? 'episode' : 'season'
  }));
}

export function catalogFindings(sections, history = [], schedules = new Map(), today = madridDay()) {
  const losses = folderLosses({},sections,history);
  const rows = losses.map(loss => ({...loss,type:'loss'}));
  const recorded = new Map(losses.map(loss => [JSON.stringify([loss.id,loss.season]),new Set(loss.numbers)]));
  for (const {section,item} of entries(sections)) {
    const info = label(section,item);
    if (item.kind !== 'tv') {
      if (!hasVideo(item) && !recorded.has(JSON.stringify([item.id,null]))) rows.push({...info,type:'link'});
      continue;
    }
    const meta = item.tmdb || {};
    const schedule = schedules.get(info.tmdbId) ?? [meta.lastEpisode, meta.nextEpisode, ...(meta.upcoming || []), ...(item.episodes || [])];
    for (const gap of episodeGaps(item, schedule, today)) {
      const already = recorded.get(JSON.stringify([item.id,gap.season]));
      const numbers = gap.numbers.filter(n => !already?.has(n));
      if (numbers.length) rows.push({...info,...gap,numbers});
    }
    if (!linked(item).size && !rows.some(row => row.id === info.id)) rows.push({...info,type:'link'});
  }
  return rows;
}

// Only the series calendar is cached. Recompare links every time the page opens.
export function linkSignature(item) {
  return JSON.stringify([...linked(item)].map(([s,numbers]) => [s,...numbers]));
}

export async function collectSchedule(id, key, today, fetcher, active = () => true, item) {
  const local = linked(item);
  const calendar = [], seasons = await seriesSeasons(id,key,fetcher);
  for (const s of seasons) {
    if (!active()) throw Error('Revisión detenida');
    if (!num(s.season_number) || s.air_date > today || s.episode_count === 0) continue;
    const have = local.get(Number(s.season_number));
    if (have && num(s.episode_count) && have.size >= s.episode_count) {
      let complete = true;
      for (let i=1;i<=s.episode_count;i++) if (!have.has(i)) { complete=false; break; }
      if (complete) continue;
    }
    const list = await seasonEpisodes(id,s.season_number,key,fetcher);
    if (!list.length && s.episode_count > 0) throw Error('Temporada incompleta');
    for (const e of list) if (dated(e.aired,today)) calendar.push({ season:s.season_number, episode:e.episode, aired:e.aired });
  }
  return calendar;
}

export function ranges(numbers) {
  const groups = [];
  for (const n of numbers) {
    const last = groups.at(-1);
    if (last && last[1]+1 === n) last[1] = n;
    else groups.push([n,n]);
  }
  return groups.map(([a,b]) => a===b ? String(a) : a+'–'+b).join(', ');
}
