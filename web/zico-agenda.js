import { zicoEventApi } from './event-sources.js';
import { ZICO_EMBED_ORIGIN, officialAgendaFrame } from './zico-channel.js';
import { COMPETITIONS, fixtureEvent, MATCH_SPAN_MS } from './competitions.js';

const ORIGIN = ZICO_EMBED_ORIGIN;
// The public event listing is separate from the legacy player CDN.
export const ZICO_AGENDA_URL = 'https://zicotvgo.sbs/api/v1/events';
const ownId = /^zico-event-\d+$/;
export const isZicoAgendaEvent = event => ownId.test(event?.id || '');
export const usesZicoAgenda = event => isZicoAgendaEvent(event) || !!event?.zicoEventId;

export async function fetchZicoAgenda(fetcher = globalThis.fetch) {
  const endpoints = [ZICO_AGENDA_URL, 'https://bp.zicotv.cc/api/v1/events'];
  const failures = [];
  for (const url of endpoints) {
    const host = new URL(url).hostname;
    let response;
    try {
      response = await fetcher(url, {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'origin', signal: AbortSignal.timeout(12000),
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      failures.push(host + (error?.name === 'TimeoutError' ? ' (tiempo agotado)' : ' (sin conexión desde la web)'));
      continue;
    }
    if (!response.ok) {
      failures.push(host + ' (HTTP ' + response.status + ')');
      if (response.status < 500) break;
      continue;
    }
    try { return await response.json(); }
    catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new Error('No se pudo leer la agenda JSON de ' + host + '.');
    }
  }
  throw new Error('No se pudo descargar la agenda de ZicoTV. ' + failures.join(', ') + '.');
}

export function parseAgendaCopy(text) {
  if (!text.trim() || text.length > 10_000_000) throw Error('Pega la agenda JSON completa, de hasta 10 millones de caracteres.');
  let payload;
  try { payload = JSON.parse(text.trim()); }
  catch { throw Error('El JSON está incompleto o no es válido. Copia la respuesta completa de la agenda.'); }
  if (!Array.isArray(payload?.data) || !payload.data.length || payload.total !== payload.data.length ||
      payload.data.some(row => !row?.title || !Number.isFinite(Date.parse(row.start_time)) ||
        !['live','scheduled','finished','cancelled'].includes(row.status))) {
    throw Error('Se necesita la lista completa de eventos de ZicoTV con sus fechas y estados.');
  }
  return payload;
}

const clean = value => typeof value === 'string' ? value.trim().slice(0, 180) : '';
const key = value => clean(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const matchKey = (name, startAt) => `${key(name)}|${Math.floor(Date.parse(startAt) / 60000)}`;
function httpsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url;
  } catch { /* Ignore incomplete or invalid links. */ }
  return null;
}

function addEntity(list, name, badge, prefix, generatedOnly = false) {
  const label = key(name);
  if (!label) return '';
  const existing = list.find(item => key(item.name) === label && (!generatedOnly || item.id.startsWith(prefix)));
  if (existing) return existing.id;
  const base = prefix + label.replaceAll(' ', '-').slice(0, 85);
  let id = base;
  for (let n = 2; list.some(item => item.id === id); n++) id = `${base}-${n}`;
  list.push({ id, name, ...(badge ? { logo: badge.href } : {}) });
  return id;
}

function signalKey(address) {
  const url = httpsUrl(address);
  if (url && ['https://bp.zicotv.cc', 'https://zicotv.cc', ORIGIN].includes(url.origin)) {
    const match = /^\/(?:channels|api\/player)\/([0-9]{1,16})\/?$/.exec(url.pathname);
    if (match) return `${ORIGIN}/api/player/${match[1]}`;
    const event = zicoEventApi(address);
    if (event) return `${ORIGIN}/api/v1/events/${event.split('/').at(-1)}`;
  }
  return address;
}
export function manualEventStreams(item) {
  if (!usesZicoAgenda(item)) return item?.streams || [];
  const imported = new Set((item?.zicoStreams || []).map(signalKey));
  const selected = new Set((item?.zicoManualStreams || []).map(signalKey));
  const previousEvent = item?.zicoEventId || (isZicoAgendaEvent(item) ? item.id.slice('zico-event-'.length) : '');
  if (previousEvent && !Array.isArray(item?.zicoStreams)) imported.add(`${ORIGIN}/api/v1/events/${previousEvent}`);
  return (item?.streams || []).filter(url => selected.has(signalKey(url)) || !imported.has(signalKey(url)));
}

/** The editor submits only explicitly entered URLs. An empty marker also supports older Android clients. */
export function editedZicoEventStreams(item, streams) {
  if (!usesZicoAgenda(item)) return { ...item, streams };
  const { zicoManualStreams, ...event } = item;
  return { ...event, streams, zicoStreams: [] };
}

/** Preserve explicit selections (including clearing the channel) across later imports. */
export function selectEventChannel(item, channelId) {
  const { zicoChannelId, zicoChannelDisabled, ...event } = item;
  return {
    ...event, channelId,
    ...(!channelId && (usesZicoAgenda(item) || zicoChannelDisabled) ? { zicoChannelDisabled: true } : {}),
  };
}

function broadcasterKey(name) {
  return key(clean(name).replace(/^m\+\s*/i, 'Movistar '))
    .replace(/\bla liga(?= |$)/, 'laliga')
    .replace(/\blaliga(?=\d)/, 'laliga ')
    .replace(/^laliga primera federacion$/, 'primera federacion')
    .replace(/^laliga tv hypermotion(?= |$)/, 'laliga hypermotion')
    .replace(/^movistar ligae?(?: de)? campeones(?= |$)/, 'liga campeones')
    .replace(/ (?:espana|spain)$/, '')
    .replace(/^((?:movistar laliga|laliga hypermotion|liga campeones|dazn baloncesto|eurosport)) 1$/, '$1');
}

function broadcasterIndex(catalog) {
  const channels = new Map();
  for (const channel of catalog.channels || []) {
    if (channel.tdt || channel.hidden || !channel.streams?.length) continue;
    const name = broadcasterKey(channel.name);
    if (name) channels.set(name, channels.has(name) ? '' : channel.id);
  }
  return channels;
}

function agendaChannel(row, channels) {
  const own = new Set(), others = new Set();
  for (const source of Array.isArray(row.sources) ? row.sources : []) {
    if (!source || (source.language && !/^es(?:-|$)/i.test(source.language))) continue;
    let name = clean(source.name);
    // Other-language listings can use the same name for a different national feed.
    const prefix = name.indexOf('|');
    if (prefix >= 0) {
      const label = key(name.slice(0, prefix));
      if (label === 'espanol' || label === 'castellano') name = name.slice(prefix + 1).trim();
      else if (/^(?:sd|hd|fhd|uhd|4k)$/.test(label) && /\(ES\)$/i.test(name)) name = name.slice(prefix + 1).trim();
      else continue;
    }
    name = name.replace(/\s*·\s*(?:sd|hd|fhd|uhd|4k)(?:\s+drm raw)?$/i, '').replace(/\s*\(ES\)$/i, '');
    const channelId = channels.get(broadcasterKey(name));
    if (channelId) (source.source === 'own' ? own : others).add(channelId);
  }
  const candidates = own.size ? own : others;
  return candidates.size === 1 ? candidates.values().next().value : '';
}

// Only use a provider-owned iframe explicitly present in the agenda, never direct
// media, third-party iframe URLs, credentials, or premium source/signature requests.
function agendaIframe(row) {
  for (const source of Array.isArray(row.sources) ? row.sources : []) {
    if (source?.source !== 'own' || source.type !== 'iframe' || source.is_premium) continue;
    const address = source.player_url || source.url;
    if (officialAgendaFrame(address)) return address;
  }
  return '';
}

function withAgendaIframe(item, iframe) {
  // Older apps reject the entire catalog if zicoIframe has an unknown host.
  const { zicoIframe, zicoGoIframe, ...rest } = item;
  if (iframe.startsWith('https://zicotvgo.sbs/')) return { ...rest, zicoGoIframe: iframe };
  return iframe ? { ...rest, zicoIframe: iframe } : rest;
}

const hasManualChannel = event => !!event?.channelId && event.channelId !== event.zicoChannelId;

function assignAgendaChannel(item, channelId) {
  if (hasManualChannel(item)) return item;
  const shouldAssign = channelId && !item.zicoChannelDisabled && !item.streams?.length;
  if (!shouldAssign && !item.zicoChannelId) return item;
  const { channelId: previousChannel, zicoChannelId, ...event } = item;
  return shouldAssign ? { ...event, channelId, zicoChannelId: channelId } : event;
}

const sportNames = { Soccer: 'Fútbol', Basketball: 'Baloncesto', Tennis: 'Tenis',
  'Ice Hockey': 'Hockey sobre hielo', Handball: 'Balonmano', Volleyball: 'Voleibol',
  Motorsport: 'Motor', Futsal: 'Fútbol sala', Cycling: 'Ciclismo', Fighting: 'Combate', Other: 'Otros deportes' };

const MATCH_TOLERANCE = 15 * 60000;
const competitionNames = new Map(COMPETITIONS.flatMap(c => [c.name, ...c.aliases].map(name => [key(name), c.slug])));
const competitionCodes = new Set(COMPETITIONS.map(c => c.slug));
const linkedCompetitions = new Set(['esp.1', 'esp.2', 'esp.w.1', 'uefa.champions',
  'uefa.europa', 'uefa.europa.conf', 'esp.copa_del_rey']);
const ambiguousLeagueNames = new Set(['primera division', 'segunda division', 'primera division femenina',
  'supercopa', 'league cup', 'calcio', 'serie a', 'premier', 'bundesliga', 'champions', 'euro', 'mundial']);
const feedCompetitionNames = new Map(Object.entries({
  'spanish la liga': 'esp.1', 'spanish la liga 2': 'esp.2', 'spanish liga f': 'esp.w.1',
  'spanish copa del rey': 'esp.copa_del_rey', 'europa conference league': 'uefa.europa.conf',
  'uefa europa conference league': 'uefa.europa.conf',
  'english premier league': 'eng.1', 'italian serie a': 'ita.1', 'german bundesliga': 'ger.1',
  'french ligue 1': 'fra.1', 'portuguese primeira liga': 'por.1', 'dutch eredivisie': 'ned.1',
  'american major league soccer': 'usa.1', 'argentinian primera division': 'arg.1',
  'brazilian serie a': 'bra.1', 'saudi arabian pro league': 'sau.1',
}));
const competitionRegions = {
  esp: ['espana', 'spain'], eng: ['inglaterra', 'england'], ita: ['italia', 'italy'],
  ger: ['alemania', 'germany'], fra: ['francia', 'france'], por: ['portugal'],
  ned: ['paises bajos', 'holanda', 'netherlands'], usa: ['ee uu', 'estados unidos', 'united states', 'usa'],
  mex: ['mexico'], arg: ['argentina'], bra: ['brasil', 'brazil'], sau: ['arabia saudi', 'saudi arabia'],
  uefa: ['europa', 'europe', 'uefa'], fifa: ['mundo', 'world', 'fifa'],
  conmebol: ['sudamerica', 'south america', 'conmebol'],
};
function sourceLeague(name) {
  const label = key(name);
  const parts = clean(name).split(':');
  const region = parts.length > 1 ? key(parts[0]) : '';
  const direct = feedCompetitionNames.get(label) || competitionNames.get(label);
  const tail = region ? competitionNames.get(key(parts.at(-1))) : undefined;
  const validRegion = parts.length === 2 && competitionRegions[tail?.split('.')[0]]?.includes(region);
  const league = (!ambiguousLeagueNames.has(label) && direct) || (validRegion ? tail : label);
  return { league, region, formerAlias: league === (direct || tail) ? undefined : (direct || tail) };
}
const leagueKey = name => sourceLeague(name).league;
const normalizedTeam = name => key(name)
  .replace(/\b(?:f c|a f c|fc|cf|afc|cd|ud|sk|fk|sc|sv|aif|and|de|del)\b/g, ' ')
  .replace(/\brb\b/g, 'red bull').replace(/\bst\b/g, 'saint')
  .replace(/\bkobenhavn\b/g, 'copenhagen').replace(/\s+/g, ' ').trim();
const teamKey = (name, league) => {
  const normalized = normalizedTeam(name);
  const club = league === 'esp.w.1' ? normalized.replace(/ (?:women|femenin[oa]|femeni|fem|w)$/, '') : normalized;
  return league?.startsWith('esp.') && /^athletic (?:bilbao|club bilbao)$/.test(club) ? 'athletic club' : club;
};
const teamLevel = name => name.match(/\b(?:youth|primavera|reserves?|juniors?|women|femenin[oa]|u ?[0-9]{2}|b|ii)\b/g)?.join(' ') || '';

// Reuse saved catalogue identities; never replace their badge or primary competition.
function agendaTeam(teams, oldId, name, badge, leagueId) {
  const prior = teams.find(team => team.id === oldId);
  if (prior && (!prior.id.startsWith('zico-equipo-') || prior.leagueId || prior.espnId)) return prior.id;
  const normalized = normalizedTeam(name);
  if (normalized) {
    const matches = teams.filter(team => normalizedTeam(team.name) === normalized &&
      (!team.id.startsWith('zico-equipo-') || team.leagueId || team.espnId));
    const sameLeague = matches.filter(team => team.leagueId === leagueId);
    if (sameLeague.length === 1) return sameLeague[0].id;
    if (matches.length === 1) return matches[0].id;
    const imported = teams.filter(team => normalizedTeam(team.name) === normalized);
    if (!matches.length && imported.length === 1) return imported[0].id;
  }
  return prior?.id || addEntity(teams, name, badge, 'zico-equipo-');
}

function teamScore(a, b, sameLeague) {
  if (!a || !b) return 0;
  if (a === b) return 2;
  if (!sameLeague || teamLevel(a) !== teamLevel(b)) return 0;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= 4 && ` ${long} `.includes(` ${short} `) ? 1 : 0;
}

function matchCandidate(candidate, match) {
  const distance = Math.abs(candidate.start - match.start);
  if (!Number.isFinite(distance) || distance > MATCH_TOLERANCE) return null;
  const sameLeague = !!match.league && match.league === candidate.league;
  if (!sameLeague && competitionCodes.has(candidate.league)
      && (competitionCodes.has(match.league) || (match.region && !competitionRegions[candidate.league.split('.')[0]]?.includes(match.region)))) return null;
  const home = teamScore(candidate.home, match.home, sameLeague);
  const away = teamScore(candidate.away, match.away, sameLeague);
  const score = home && away ? home + away : (candidate.name === match.name ? 4 : 0);
  return score ? { candidate, score, distance } : null;
}

export function applyZicoAgenda(catalog, payload, { maxBytes = Infinity, reserveBytes = 0, now = Date.now() } = {}) {
  if (!Array.isArray(payload?.data) || payload.data.length !== payload.total
    || payload.data.some(row => !Number.isSafeInteger(row?.id) || row.id < 1 || typeof row.status !== 'string')) {
    throw Error('ZicoTV devolvió una agenda con un formato inesperado.');
  }
  const current = catalog.events || [];
  const previous = new Map(current.filter(isZicoAgendaEvent).map(event => [event.id, event]));
  const existing = current.filter(event => !isZicoAgendaEvent(event));
  const fixtures = catalog.fixtures || [];
  const leagues = [...(catalog.leagues || [])], teams = [...(catalog.teams || [])];
  const leaguesById = new Map(leagues.map(league => [league.id, league.espn || leagueKey(league.name)]));
  const teamsById = new Map(teams.map(team => [team.id, team.name]));
  const manual = [...existing, ...fixtures.map(fixture => fixtureEvent(fixture, catalog))].map(event => {
    const league = leaguesById.get(event.leagueId);
    const manualLinks = manualEventStreams(event);
    const manualEventIds = new Set(manualLinks.map(link => zicoEventApi(link)?.split('/').at(-1)));
    return { id: event.id, name: key(event.name), start: Date.parse(event.startAt), league,
      home: teamKey(teamsById.get(event.homeTeamId), league), away: teamKey(teamsById.get(event.awayTeamId), league),
      manualEventIds, automaticEventId: event.zicoEventId };
  });
  const occupied = new Set(), assigned = new Map(), events = [];
  const broadcasters = broadcasterIndex(catalog);
  let linked = 0;
  const seen = new Set();
  const payloadById = new Map(payload.data.map(row => [`zico-event-${row.id}`, row]));
  for (const row of payload.data) {
    if (!['live', 'scheduled'].includes(row.status)) continue;
    const name = clean(row.title), start = Date.parse(row.start_time);
    if (!name || !Number.isFinite(start)) continue;
    const id = `zico-event-${row.id}`, startAt = new Date(start).toISOString();
    const match = matchKey(name, startAt);
    const old = previous.get(id), streams = manualEventStreams(old);
    const hasManualSource = hasManualChannel(old) || !!old?.zicoChannelDisabled || streams.length > 0;
    if (seen.has(id) || (occupied.has(match) && !hasManualSource)) continue;
    seen.add(id);

    const zicoId = String(row.id);
    const channelId = agendaChannel(row, broadcasters), iframe = agendaIframe(row);
    const { league, region, formerAlias } = sourceLeague(row.league);
    const details = { start, league, region, name: key(name), home: teamKey(row.home_team, league), away: teamKey(row.away_team, league) };
    const explicit = manual.filter(candidate => candidate.manualEventIds.has(zicoId)
      || (candidate.automaticEventId === zicoId && (!linkedCompetitions.has(league) || candidate.league === league)));
    const ranked = explicit.length ? [] : manual.map(candidate => matchCandidate(candidate, details))
      .filter(Boolean).sort((a, b) => b.score - a.score || a.distance - b.distance);
    const [best, second] = ranked;
    const tied = second && best.score === second.score && best.distance === second.distance;
    const target = explicit.length === 1 ? explicit[0] : !explicit.length && !tied ? best?.candidate : null;
    // Keep an agenda entry with its own manual channel or URLs editable under the same ID.
    if (!hasManualSource && (target || explicit.length || ranked.length)) {
      if (target) {
        const previousLink = assigned.get(target.id);
        // League rows take precedence over duplicate broadcaster listings for these fixtures.
        const priority = linkedCompetitions.has(target.league)
          ? (target.manualEventIds.has(zicoId) ? 2 : target.league === league ? 1 : 0) : 0;
        if (!previousLink || priority > previousLink.priority
            || (priority === previousLink.priority && channelId && !previousLink.channelId)) {
          assigned.set(target.id, { zicoEventId: zicoId, channelId, iframe, priority, sport: clean(row.sport_category).slice(0, 80) });
          if (!previousLink) linked++;
        }
      }
      continue;
    }
    occupied.add(match);
    const competition = clean(row.league) || sportNames[row.sport_category] || clean(row.sport_category);
    const existingLeague = row.sport_category === 'Soccer' && league
      ? leagues.find(item => !item.id.startsWith('zico-liga-') && leaguesById.get(item.id) === league) : null;
    // Undo previous automatic matches that used the division name and ignored a foreign country.
    const oldLeague = row.sport_category === 'Soccer' && formerAlias && leaguesById.get(old?.leagueId) === formerAlias
      ? '' : old?.leagueId;
    const savedLeague = leagues.find(item => item.id === oldLeague);
    const exactLeague = leagues.filter(item => !ambiguousLeagueNames.has(key(competition)) && !item.id.startsWith('zico-liga-') && key(item.name) === key(competition));
    const leagueId = (savedLeague && !savedLeague.id.startsWith('zico-liga-') ? savedLeague.id : null)
      || existingLeague?.id || (exactLeague.length === 1 ? exactLeague[0].id : null)
      || savedLeague?.id || addEntity(leagues, competition, null, 'zico-liga-', true);
    const homeTeamId = agendaTeam(teams, old?.homeTeamId, clean(row.home_team), httpsUrl(row.home_team_badge), leagueId);
    const awayTeamId = agendaTeam(teams, old?.awayTeamId, clean(row.away_team), httpsUrl(row.away_team_badge), leagueId);
    events.push(assignAgendaChannel(withAgendaIframe(editedZicoEventStreams({
      ...old, id, name: old?.name || name, startAt, leagueId, homeTeamId, sport: clean(row.sport_category).slice(0, 80),
      awayTeamId: awayTeamId === homeTeamId ? '' : awayTeamId,
      venue: old?.venue || clean(row.venue), status: row.status, imported: true,
      cover: old?.cover || '',
    }, streams), iframe), channelId));
  }
  const updateMatch = item => {
    const match = assigned.get(item.id);
    if (!usesZicoAgenda(item) && !match) return item;
    const streams = manualEventStreams(item);
    const { zicoEventId, zicoStreams, zicoManualStreams, zicoIframe, zicoGoIframe, ...base } = item;
    if (match) return assignAgendaChannel(withAgendaIframe({ ...base, sport: base.sport || match.sport, streams, zicoEventId: match.zicoEventId, zicoStreams: [] }, match.iframe), match.channelId);
    // Keep previously linked custom events editable if their only source was an automatic link.
    if (zicoEventId && !hasManualChannel(item) && !streams.length && !fixtures.includes(item)) {
      return assignAgendaChannel({ ...base, streams, zicoEventId, zicoStreams: [] }, '');
    }
    return assignAgendaChannel({ ...base, streams }, '');
  };
  const existingEvents = existing.map(updateMatch);
  const existingFixtures = fixtures.map(updateMatch);
  const previousTeamIds = new Set((catalog.teams || []).map(team => team.id));
  function withAgenda(agenda, trimLogos = false) {
    const data = { ...catalog, events: [...existingEvents, ...agenda], leagues, teams };
    if (catalog.fixtures) data.fixtures = existingFixtures;
    // Remove unused generated entries, preserving teams and leagues adopted by ESPN.
    const matches = [...data.events, ...existingFixtures];
    const usedTeams = new Set(matches.flatMap(item => [item.homeTeamId, item.awayTeamId]));
    data.teams = teams.filter(team => !team.id.startsWith('zico-equipo-') || team.espnId || usedTeams.has(team.id) || leagues.some(league => league.id === team.leagueId && (!league.id.startsWith('zico-liga-') || league.espn)));
    if (trimLogos) data.teams = data.teams.map(team => {
      if (!team.logo || previousTeamIds.has(team.id)) return team;
      const { logo, ...rest } = team;
      return rest;
    });
    const usedLeagues = new Set([...matches, ...data.teams].map(item => item.leagueId));
    const removedLeagues = new Set(leagues.filter(league => league.id.startsWith('zico-liga-')
      && !league.espn && !usedLeagues.has(league.id)).map(league => league.id));
    data.leagues = leagues.filter(league => !removedLeagues.has(league.id));
    if (Array.isArray(data.leagueOrder)) data.leagueOrder = data.leagueOrder.filter(id => !removedLeagues.has(id));
    return data;
  }
  // Diagnostic counts only: do not expose raw provider URLs or change eligibility.
  const activeRows = payload.data.filter(row => ['live', 'scheduled'].includes(row.status)
    && clean(row.title) && Number.isFinite(Date.parse(row.start_time)));
  const activeIds = new Set(activeRows.map(row => row.id));
  const offeredIframeIds = new Set(activeRows.filter(row => agendaIframe(row)).map(row => row.id));
  const result = (data, count, omitted = 0) => ({
    data, count, linked, omitted,
    iframeSummary: {
      eligible: offeredIframeIds.size,
      unavailable: activeIds.size - offeredIframeIds.size,
      imported: [...data.events, ...(data.fixtures || [])].filter(event =>
        usesZicoAgenda(event) && officialAgendaFrame(event.zicoGoIframe ?? event.zicoIframe)).length,
    },
    assignedChannels: [...data.events, ...existingFixtures].filter(event =>
      event.zicoChannelId && event.channelId === event.zicoChannelId).length,
  });
  const encoder = new TextEncoder();
  const size = data => encoder.encode(JSON.stringify(data)).length;
  let budget = maxBytes - reserveBytes;
  const fits = data => budget === Infinity || size(data) <= budget;
  let data = withAgenda(events);
  if (fits(data)) return result(data, events.length);
  data = withAgenda(events, true);
  if (fits(data)) return result(data, events.length);

  // Keep saved sources and edits. Fill the remaining space with the nearest matches.
  const protectedIds = new Set(events.filter(event => {
    const old = previous.get(event.id);
    return hasManualChannel(event) || event.zicoChannelDisabled || event.streams.length || old?.featured || old?.cover
      || old?.matchUrl || old?.description || (old && old.name !== clean(payloadById.get(event.id)?.title));
  }).map(event => event.id));
  const starts = event => Date.parse(event.startAt);
  const past = event => starts(event) + MATCH_SPAN_MS <= now;
  const optional = events.filter(event => !protectedIds.has(event.id)).sort((a, b) =>
    Number(past(a)) - Number(past(b)) || (past(a) ? starts(b) - starts(a) : starts(a) - starts(b)));
  const take = count => {
    const included = new Set(optional.slice(0, count).map(event => event.id));
    return withAgenda(events.filter(event => protectedIds.has(event.id) || included.has(event.id)), true);
  };
  data = take(0);
  const savedSize = size(data);
  if (savedSize > maxBytes) throw Error('El catálogo ya está lleno. Los canales y partidos guardados se han conservado.');
  budget = Math.max(budget, savedSize);
  let lo = 0, hi = optional.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = take(mid);
    if (fits(candidate)) { lo = mid; data = candidate; }
    else hi = mid - 1;
  }
  return result(data, protectedIds.size + lo, optional.length - lo);
}
