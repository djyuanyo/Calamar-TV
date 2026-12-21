import test from 'node:test';
import assert from 'node:assert/strict';
import { zicoEventApi, eventPlayerSources, expandEventSources } from '../web/event-sources.js';
import { events, liveEvents, webPlayback } from '../web/catalog.js';
import { officialAgendaFrame, officialAgendaTarget } from '../web/zico-channel.js';
import { sourceOptions } from '../web/player-sources.js';
import { validateCatalog } from '../web/shared-catalog.js';
import { applyZicoAgenda, fetchZicoAgenda, parseAgendaCopy, editedZicoEventStreams, selectEventChannel } from '../web/zico-agenda.js';
const page = 'https://bp.zicotv.cc/events/98019';
const player = 'https://bp.zicotv.cc/api/player/22';
const data = { data: { sources: [{ name: 'LaLiga 2', player_url: player }, { url: player }, { is_premium: true, url: 'https://example.com/premium.m3u8' }, { url: 'javascript:alert(1)' }, { url: page }] } };
test('event URLs resolve through public API, never an iframe of the event page', () => {
  assert.equal(zicoEventApi(page), 'https://bp.zicotv.cc/api/v1/events/98019');
  assert.equal(webPlayback(page, {pages:true}).kind, 'event');
  assert.equal(webPlayback(player, {pages:true}).renewable, true);
  for (const bad of ['https://zicotv.cc.evil.com/events/1', 'https://u:p@bp.zicotv.cc/events/1', 'http://bp.zicotv.cc/events/1']) assert.equal(zicoEventApi(bad), null);
});
test('only public valid players, deduplicated and named', () => {
  assert.deepEqual(eventPlayerSources(data), [{url:player, name:'LaLiga 2'}]);
});
test('an event keeps the Zico player and live links while dropping embedded players and video clips', () => {
  const hls = 'https://example.com/partido.m3u8';
  const ts = 'https://example.com/partido.ts';
  const embedded = 'https://example.com/embed';
  const clip = 'https://example.com/preroll.mp4';
  const zicoLanding = 'https://bp.zicotv.cc/watch';
  const payload = { data: { sources: [player, embedded, clip, zicoLanding, hls, ts].map(url => ({ url })) } };
  assert.deepEqual(eventPlayerSources(payload).map(row => row.url), [player, hls, ts]);
  assert.equal(webPlayback(zicoLanding, { pages: true }).ok, false);
  assert.equal(webPlayback(clip).kind, 'video');
});
test('manual event expands while existing sources and selection origin are preserved', async () => {
  const result = await expandEventSources(['https://example.com/live.m3u8', page], {fetcher:async (url, options) => {
    assert.equal(url, zicoEventApi(page)); assert.equal(options.credentials, 'omit');
    return {ok:true,json:async()=>data};
  }});
  assert.equal(result.length, 2); assert.equal(result[1].url, player); assert.equal(result[1].origin, page);
});
test('an empty source list is distinct from a temporary failure and leaves fallbacks intact', async () => {
  const empty = {ok:true,json:async()=>({data:{sources:[]}})};
  const down = {ok:false,status:503};
  const result = await expandEventSources([page, player], {fetcher:async()=>empty});
  assert.deepEqual(result, [{url:page, unavailable:true}, {url:player}]);
  assert.match((await expandEventSources([page], {fetcher:async()=>down}))[0].error, /503/);
  const premium = await expandEventSources([page], {preferHosted:true,
    fetcher:async url => url.startsWith('https://calamarmenciano.com/') ? down : empty});
  assert.ok(premium[0].error);
  assert.equal(premium[0].unavailable, undefined);
});

const now = Date.parse('2026-11-04T19:00:00Z');
const kickoff = '2026-11-04T21:00:00+01:00';
const cover = 'https://example.com/crest.png';
const agendaPlayer = 'https://bp.zicotv.cc/api/player/8';
const agendaChannel = 'https://zicotv.gcorecdn.com/api/player/8';
const ownSource = {source:'own',type:'iframe',url:agendaPlayer};
const direct = 'https://example.com/public.m3u8';
const row = (id, extra = {}) => ({
  id, title: `Equipo ${id} vs Visitante`, league: 'Liga de prueba', sport_category: 'Soccer',
  home_team: `Equipo ${id}`, away_team: 'Visitante', home_team_badge: cover,
  start_time: kickoff, status: 'scheduled', sources: [], ...extra,
});
const payload = (...data) => ({ total: data.length, data });
const catalog = { channels: [], events: [], featured: [], hidden: [] };

test('replacing an imported source with an event page stays visible and survives agenda refresh', async () => {
  const selected = 'https://bp.zicotv.cc/events/116061';
  const original = { id: 'zico-event-2', name: 'Mi partido', imported: true, startAt: kickoff, cover: '',
    streams: [agendaChannel], zicoStreams: [agendaChannel] };
  const replaced = editedZicoEventStreams(original, [selected]);
  assert.deepEqual(replaced.zicoStreams, []);
  assert.equal(events([], { ...catalog, events: [replaced] }, now)[0].id, original.id);
  for (const sources of [[ownSource], []]) {
    const refreshed = applyZicoAgenda({ ...catalog, events: [replaced] }, payload(row(2, { sources }))).data;
    assert.deepEqual(refreshed.events[0].streams, [selected]);
    assert.equal(events([], refreshed, now)[0].id, original.id);
  }
  const restored = editedZicoEventStreams(replaced, [agendaChannel]);
  assert.deepEqual(restored.streams, [agendaChannel]);
  assert.equal(restored.streams.includes(selected), false);
  const player = 'https://bp.zicotv.cc/api/player/56429';
  const expanded = await expandEventSources(replaced.streams, { fetcher: async url => {
    assert.equal(url, 'https://bp.zicotv.cc/api/v1/events/116061');
    return { ok: true, json: async () => ({ data: { sources: [{ source: 'own', channel_id: 56429, player_url: player, is_premium: false }] } }) };
  } });
  assert.deepEqual(expanded.map(source => source.url), [player]);
});

test('a replacement saved before the fix is displayed and kept on the next import', () => {
  const selected = 'https://bp.zicotv.cc/events/116061';
  const stale = { id: 'zico-event-116061', name: 'Evento editado', imported: true, startAt: kickoff, cover: '',
    streams: [selected], zicoStreams: [agendaChannel] };
  assert.equal(events([], { ...catalog, events: [stale] }, now)[0].id, stale.id);
  const refreshed = applyZicoAgenda({ ...catalog, events: [stale] }, payload(row(116061, { sources: [ownSource] }))).data;
  assert.deepEqual(refreshed.events[0].streams, [selected]);
  const refreshedAgain = applyZicoAgenda(refreshed, payload(row(116061, { sources: [ownSource] }))).data;
  assert.deepEqual(refreshedAgain.events[0].streams, [selected]);
  const unchanged = editedZicoEventStreams({ ...stale, streams: [agendaChannel] }, [agendaChannel]);
  assert.deepEqual(unchanged.streams, [agendaChannel]);
});

test('imports events with or without provider sources, and removes old automatic links', () => {
  const official = 'https://bp.zicotv.cc/events/1';
  const old = {id:'zico-event-1',name:'Evento anterior',cover:'',imported:true,
    streams:[official],zicoStreams:[official]};
  const result = applyZicoAgenda({...catalog,events:[old]},payload(row(1,{sources:[
    ownSource, {type:'direct',url:direct}, {type:'iframe',url:'https://example.com/other-player'},
  ]}), row(2)));
  assert.equal(result.count,2);
  assert.deepEqual(result.data.events.map(e => e.streams), [[], []]);
  assert.deepEqual(result.data.events.map(e => e.zicoIframe), [agendaPlayer, undefined]);
  assert.deepEqual(events([], result.data, now).map(e => e.streams), [[officialAgendaFrame(agendaPlayer)]]);
  validateCatalog(result.data);
});

test('a manually pasted Zico event URL survives matching and reimport', () => {
  const existing = {id:'my-match',name:'Mi partido',cover,startAt: new Date(kickoff).toISOString(),
    streams:['https://bp.zicotv.cc/events/52065',direct]};
  const feed = payload(row(52065,{sources:[ownSource]}));
  const updated = applyZicoAgenda({...catalog,events:[existing]},feed).data;
  assert.deepEqual(updated.events[0].streams,existing.streams);
  assert.deepEqual(applyZicoAgenda(updated,feed).data,updated);
});

test('fetches the documented all-sports endpoint without credentials', async () => {
  const result = await fetchZicoAgenda(async (url, options) => {
    assert.equal(url, 'https://zicotvgo.sbs/api/v1/events');
    assert.equal(options.referrerPolicy, 'origin');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
    return { ok: true, json: async () => payload(row(1)) };
  });
  assert.equal(result.data[0].id, 1);
  await assert.rejects(fetchZicoAgenda(async () => ({ ok: false, status: 429 })), /429/);
});

test('keeps metadata across sports and skips finished or cancelled rows', () => {
  const result = applyZicoAgenda(catalog, payload(
    row(1, { status: 'live', sources: [ownSource] }), row(2),
    row(3, { status: 'finished' }), row(4, { status: 'cancelled' }),
    row(5, { sport_category: 'Basketball', league: '', sources: [ownSource] }),
  ));
  assert.equal(result.count, 3);
  assert.deepEqual(result.data.events.map(event => event.sport), ['Soccer', 'Soccer', 'Basketball']);
  assert.ok(result.data.events.every(event => !event.streams.length));
  assert.equal(result.data.events[0].startAt, '2026-11-04T20:00:00.000Z');
  validateCatalog(result.data);
});

test('refresh is idempotent, preserves manual changes, skips duplicates and removes ended feed entries', () => {
  const manual = { id: 'local', name: 'Evento propio', startAt: '2026-11-04T20:00:00Z', cover, streams: [direct] };
  const base = { ...catalog, events: [manual] };
  const listed = [ownSource];
  const first = payload(row(1, {sources:listed}), row(2, {sources:listed}), row(3, { title: manual.name }));
  const before = applyZicoAgenda(base, first).data;
  assert.deepEqual(applyZicoAgenda(before, first).data, before);
  before.events[1] = { ...before.events[1], name: 'Mi título', cover, streams: ['https://example.com/manual.m3u8'] };
  const after = applyZicoAgenda(before, payload(row(1, { status: 'live' }), row(2, { status: 'finished' }))).data;
  assert.deepEqual(after.events.map(e => [e.name, e.streams]), [[manual.name, [direct]], ['Mi título', ['https://example.com/manual.m3u8']]]);
  assert.throws(() => applyZicoAgenda(before, { total: 2, data: [] }), /formato/);
});

test('refresh replaces the old imported websites while keeping separately added links', () => {
  const official = 'https://bp.zicotv.cc/events/66520', ownLink = 'https://example.com/manual.m3u8';
  const event = { id: 'zico-event-66520', name: 'Mi evento', startAt: kickoff, cover,
    streams: [official, agendaPlayer, direct, ownLink], zicoStreams: [official, agendaPlayer, direct] };
  const feed = payload(row(66520, { sources: [ownSource] }));
  const updated = applyZicoAgenda({ ...catalog, events: [event] }, feed).data.events[0];
  assert.deepEqual(updated.streams, [ownLink]);
  assert.deepEqual(updated.zicoStreams, []);
});

test('managed agenda events prefer hosting and keep public and catalog fallbacks', async () => {
  const result = await expandEventSources([page, player], { preferHosted: true, fetcher: async url => ({
    ok: true, json: async () => url.startsWith('https://calamarmenciano.com/')
      ? { data: { sources: [{ name: 'Premium', player_url: agendaPlayer }] } }
      : data,
  }) });
  assert.deepEqual(result.map(source => source.url), [agendaPlayer, player]);
  assert.equal(result[0].origin, page);
});

test('legacy agenda lookup-only events stay out of public lists until a source exists', () => {
  const item = { id:'zico-event-2', name:'Sin señal', startAt:new Date(now).toISOString(), imported:true,
    streams:['https://bp.zicotv.cc/events/2'] };
  const data = {...catalog, events:[item]};
  assert.deepEqual(events([], data, now, {allWeeks:true, finished:true}), []);
  const updated = applyZicoAgenda(data, payload(row(2, {sources:[ownSource]}))).data;
  assert.deepEqual(events([], updated, now).map(e => e.streams), [[officialAgendaFrame(agendaPlayer)]]);
  const removed = applyZicoAgenda(updated, payload(row(2))).data;
  assert.deepEqual(removed.events[0].streams, []);
  assert.equal(removed.events[0].zicoIframe, undefined);
  assert.deepEqual(events([], removed, now), []);
});

test('reuses an existing league and links the matching ESPN fixture, preserving its manual signal', () => {
  const espnLeague = {id:'espn-uefa.europa', name:'Europa League', espn:'uefa.europa'};
  const teams = [{id:'home',name:'Anderlecht'}, {id:'away',name:'RB Salzburg'}];
  const manual = 'https://example.com/manual.m3u8';
  const fixture = {id:'partido-123',matchId:'123',leagueId:espnLeague.id,homeTeamId:'home',awayTeamId:'away',
    startAt:'2026-11-04T20:05:00.000Z',streams:[manual],round:'Jornada 4'};
  const base = {...catalog, leagues:[espnLeague], teams, fixtures:[fixture],
    events:[{id:'zico-event-7',name:'Duplicado de ZicoTV',cover:'',imported:true,streams:[direct],zicoStreams:[direct]}]};
  const signal = {source:'own',type:'iframe',player_url:agendaPlayer};
  const match = row(7, {title:'Anderlecht vs Red Bull Salzburg', home_team:'Anderlecht', away_team:'Red Bull Salzburg',
    league:'UEFA Europa League', sources:[signal]});
  const unrelated = row(8, {title:'Otro partido',league:'UEFA Europa League',sources:[signal]});
  const feed = payload(match, unrelated);
  const result = applyZicoAgenda(base, feed);
  assert.equal(result.linked, 1);
  assert.equal(result.data.events.length, 1);
  assert.equal(result.data.events[0].leagueId, espnLeague.id);
  assert.deepEqual(result.data.leagues, [espnLeague]);
  assert.deepEqual(result.data.fixtures[0], {...fixture, streams:[manual],
    sport:'Soccer',zicoEventId:'7',zicoStreams:[],zicoIframe:agendaPlayer});
  validateCatalog(result.data);
  assert.deepEqual(applyZicoAgenda(result.data, feed).data, result.data);
  const refreshed = applyZicoAgenda(result.data, payload({...match,sources:[]})).data.fixtures[0];
  assert.equal(refreshed.zicoIframe, undefined);
  assert.deepEqual(refreshed.streams, [manual]);
});

test('leaves a manually created event intact and does not attach a signal from another competition', () => {
  const match = row(9, {title:'Real Madrid vs Liverpool',home_team:'Real Madrid',away_team:'Liverpool',
    league:'UEFA Champions League',sources:[ownSource]});
  const original = {id:'manual',name:'Real Madrid vs Liverpool',startAt:'2026-11-04T20:00:00Z',
    leagueId:'cup',cover,streams:['https://example.com/original.m3u8'],featured:true};
  const data = {...catalog, events:[original], leagues:[{id:'cup',name:'Champions League',espn:'uefa.champions'}]};
  const result = applyZicoAgenda(data,payload(match));
  assert.equal(result.linked, 1);
  assert.deepEqual(result.data.events[0], {...original, sport:'Soccer', zicoEventId:'9', zicoStreams:[],
    streams:original.streams,zicoIframe:agendaPlayer});
  const other = applyZicoAgenda(data,payload({...match,league:'UEFA Europa League'}));
  assert.equal(other.linked, 0);
  assert.deepEqual(other.data.events[0], original);
});

test('repairs an imported Czech second division match while Spanish aliases still match Hypermotion', () => {
  const hypermotion = { id: 'espn-esp.2', name: 'LaLiga Hypermotion', espn: 'esp.2' };
  const czech = row(114025, { title: 'Dukla Prague - Pribram', league: 'Chequia: Segunda División', sources: [ownSource] });
  const spanish = row(4, { league: 'España: Segunda División', sources: [ownSource] });
  const official = 'https://bp.zicotv.cc/events/114025';
  const old = { id: 'zico-event-114025', name: czech.title, leagueId: hypermotion.id, cover,
    streams: [official, agendaPlayer], zicoStreams: [official, agendaPlayer], imported: true };
  const feed = payload(czech, spanish);
  const fresh = applyZicoAgenda({ ...catalog, leagues: [hypermotion], events: [old] }, feed).data;
  validateCatalog(fresh);
  assert.equal(fresh.events[0].leagueId, 'zico-liga-chequia-segunda-division');
  assert.equal(fresh.leagues.find(league => league.id === fresh.events[0].leagueId).name, czech.league);
  assert.deepEqual(fresh.events[0].streams, []);
  assert.equal(fresh.events[0].cover, cover);
  assert.equal(fresh.events[1].leagueId, hypermotion.id);
  assert.deepEqual(applyZicoAgenda(fresh, feed).data, fresh);
});

test('keeps foreign, generic and women’s divisions separate from similarly named domestic leagues', () => {
  const leagues = [
    { id: 'esp-2', name: 'LaLiga Hypermotion', espn: 'esp.2' },
    { id: 'esp-w', name: 'Liga F', espn: 'esp.w.1' },
    { id: 'ita-1', name: 'Serie A', espn: 'ita.1' },
    { id: 'fra-1', name: 'Ligue 1', espn: 'fra.1' },
  ];
  const names = ['Segunda División', 'Chequia: Primera División Femenina', 'Serie A', 'Ecuador: Serie A',
    'Italia: Serie A', 'French Ligue 1', 'Algerian Ligue 1', 'Spanish La Liga 2'];
  const feed = payload(...names.map((league, i) => row(i + 1, { league, sources: [ownSource] })));
  const { data } = applyZicoAgenda({ ...catalog, leagues }, feed);
  assert.deepEqual(data.events.map(event => event.leagueId), ['zico-liga-segunda-division',
    'zico-liga-chequia-primera-division-femenina', 'zico-liga-serie-a', 'zico-liga-ecuador-serie-a',
    'ita-1', 'fra-1', 'zico-liga-algerian-ligue-1', 'esp-2']);
  validateCatalog(data);
});

test('attaches both Spanish divisions to existing fixtures and removes unused Zico leagues', () => {
  const first = { id: 'first', name: 'LaLiga EA Sports', espn: 'esp.1' };
  const second = { id: 'second', name: 'LaLiga Hypermotion', espn: 'esp.2' };
  const duplicateFirst = { id: 'zico-liga-spanish-la-liga', name: 'Spanish La Liga' };
  const duplicateSecond = { id: 'zico-liga-spanish-la-liga-2', name: 'Spanish La Liga 2' };
  const teams = [{ id: 'osasuna', name: 'Osasuna' }, { id: 'athletic', name: 'Athletic Club' },
    { id: 'burgos', name: 'Burgos' }, { id: 'celta', name: 'RC Celta Fortuna' }];
  const official = id => 'https://bp.zicotv.cc/events/' + id;
  const manual = 'https://example.com/manual.m3u8';
  const fixtures = [
    { id: 'partido-1', matchId: '1', leagueId: first.id, homeTeamId: 'osasuna', awayTeamId: 'athletic',
      startAt: new Date(kickoff).toISOString(), streams: [manual, official(10)], zicoEventId: '10', zicoStreams: [official(10)] },
    { id: 'partido-2', matchId: '2', leagueId: second.id, homeTeamId: 'burgos', awayTeamId: 'celta',
      startAt: new Date(kickoff).toISOString() },
  ];
  const eventsBefore = [{ id: 'zico-event-11', name: 'Osasuna vs Athletic Bilbao', leagueId: duplicateFirst.id,
    streams: [official(11)], zicoStreams: [official(11)], cover: '', imported: true }];
  const sources = [ownSource];
  const leagueRow = (id, league, home, away) => row(id, { league, title: home + ' vs ' + away,
    home_team: home, away_team: away, sources });
  const feed = payload(leagueRow(10, 'DAZN', 'Osasuna', 'Athletic Club'),
    leagueRow(11, 'Spanish La Liga', 'Osasuna', 'Athletic Bilbao'),
    leagueRow(12, 'Spanish La Liga 2', 'Burgos', 'Celta Fortuna'));
  const { data, linked } = applyZicoAgenda({ ...catalog, teams, fixtures, events: eventsBefore,
    leagues: [first, second, duplicateFirst, duplicateSecond],
    leagueOrder: [second.id, duplicateFirst.id, first.id, duplicateSecond.id] }, feed);
  assert.equal(linked, 2);
  assert.deepEqual(data.events, []);
  assert.deepEqual(data.leagues, [first, second]);
  assert.deepEqual(data.leagueOrder, [second.id, first.id]);
  assert.deepEqual(data.fixtures.map(fixture => [fixture.leagueId, fixture.streams]),
    [[first.id, [manual]], [second.id, []]]);
  validateCatalog(data);
  assert.deepEqual(applyZicoAgenda(data, feed).data, data);
});

test('links Liga F and the four cups to the existing competition fixtures', () => {
  const examples = [
    ['esp.w.1', 'Liga F', 'Spanish Liga F', 'Granada', 'Espanyol', 'Granada Femenino', 'Espanyol Femení'],
    ['uefa.champions', 'Champions League', 'Europa: Champions League', 'Liverpool', 'Real Madrid'],
    ['uefa.europa', 'Europa League', 'UEFA Europa League', 'Betis', 'Porto'],
    ['uefa.europa.conf', 'Conference League', 'Europa/Conference League', 'Rayo Vallecano', 'Fiorentina'],
    ['esp.copa_del_rey', 'Copa del Rey', 'Spanish Copa del Rey', 'Osasuna', 'Athletic Club', 'Osasuna', 'Athletic Bilbao'],
  ];
  const leagues = [], teams = [], fixtures = [], rows = [];
  for (const [index, [code, name, label, home, away, feedHome = home, feedAway = away]] of examples.entries()) {
    const id = index + 1;
    leagues.push({ id: code, espn: code, name }, { id: 'zico-liga-' + code, name: label });
    teams.push({ id: 'home-' + id, name: home }, { id: 'away-' + id, name: away });
    fixtures.push({ id: 'partido-' + id, matchId: String(id), leagueId: code, homeTeamId: 'home-' + id,
      awayTeamId: 'away-' + id, startAt: new Date(kickoff).toISOString() });
    rows.push(row(id, { league: label, title: feedHome + ' vs ' + feedAway, home_team: feedHome,
      away_team: feedAway, sources: [ownSource] }));
  }
  const distinct = row(6, { league: 'Europa: Champions League - Femenino', sources: [ownSource] });
  const { data, linked } = applyZicoAgenda({ ...catalog, leagues, teams, fixtures }, payload(...rows, distinct));
  validateCatalog(data);
  assert.equal(linked, 5);
  assert.deepEqual(data.fixtures.map(fixture => [fixture.leagueId, ...fixture.streams]),
    examples.map(([code]) => [code]));
  assert.equal(data.leagues.length, 6);
  assert.deepEqual(data.events.map(event => event.leagueId), ['zico-liga-europa-champions-league-femenino']);
});


test('agenda refresh removes unused generated entities before the catalog exceeds its storage limit', () => {
  const manualTeam = { id: 'my-team', name: 'Mi equipo', leagueId: 'zico-liga-kept-for-team' };
  const linkedTeam = { id: 'zico-equipo-linked', name: 'Equipo enlazado' };
  const espnTeam = { id: 'zico-equipo-espn', name: 'Equipo de ESPN', espnId: '42' };
  const manualLeague = { id: 'my-league', name: 'Mi liga' };
  const fixture = { id: 'fixture', matchId: '1', leagueId: manualLeague.id,
    homeTeamId: linkedTeam.id, awayTeamId: manualTeam.id, startAt: new Date(kickoff).toISOString() };
  const leagues = [manualLeague, { id: 'zico-liga-old', name: 'Liga antigua' },
    { id: 'zico-liga-kept-for-team', name: 'Liga de mi equipo' },
    { id: 'zico-liga-espn', name: 'Liga conectada a ESPN', espn: 'esp.1' }];
  const base = { ...catalog, leagues, leagueOrder: leagues.map(league => league.id), fixtures: [fixture],
    teams: [manualTeam, linkedTeam, espnTeam, ...Array.from({ length: 4000 }, (_, i) => ({
      id: 'zico-equipo-old-' + i, name: 'Equipo de una agenda anterior ' + i,
      logo: 'https://example.com/old-team-' + i + '.png', leagueId: 'zico-liga-old',
    }))] };
  assert.throws(() => validateCatalog(base), /tamaño/);
  const original = structuredClone(base);
  const feed = payload(row(1, { sources: [ownSource] }));
  const refreshed = applyZicoAgenda(base, feed).data;
  validateCatalog(refreshed);
  assert.deepEqual(base, original);
  assert.deepEqual(refreshed.fixtures, base.fixtures);
  for (const kept of [manualTeam, linkedTeam, espnTeam]) assert.deepEqual(refreshed.teams.find(t => t.id === kept.id), kept);
  assert.ok(!refreshed.teams.some(team => team.id.startsWith('zico-equipo-old-')));
  assert.ok(!refreshed.leagues.some(league => league.id === 'zico-liga-old'));
  assert.deepEqual(refreshed.leagueOrder, [manualLeague.id, 'zico-liga-kept-for-team', 'zico-liga-espn']);
  assert.equal(refreshed.events.length, 1);
  const event = refreshed.events[0];
  assert.ok(refreshed.teams.some(team => team.id === event.homeTeamId));
  assert.deepEqual(applyZicoAgenda(refreshed, feed).data, refreshed);
});

test('the live page ignores obsolete automatic links and adds the official iframe after import', () => {
  const old = {id:'zico-event-52076', name:'Rayo Vallecano vs Valencia', startAt:kickoff, imported:true,
    channelId:'my-channel', cover:'', streams:['https://bp.zicotv.cc/channels/4'], zicoStreams:['https://bp.zicotv.cc/channels/4']};
  const embed = 'https://zicotv.gcorecdn.com/api/player/4';
  const feed = payload(row(52076, {sources:[{source:'own', channel_id:4, type:'iframe', player_url:embed}]}));
  const channel = {id:'my-channel', name:'Mi canal', playable:true, streams:[direct]};
  const base = {...catalog, channels:[channel], events:[old]};
  assert.deepEqual(liveEvents(events([], base, now), now), []);
  assert.deepEqual(liveEvents(events([channel], base, now), now).map(event => event.streams), [[direct]]);
  const updated = applyZicoAgenda(base, feed).data;
  assert.deepEqual(updated.events[0].streams, []);
  assert.equal(updated.events[0].channelId, channel.id);
  assert.deepEqual(liveEvents(events([channel], updated, now), now).map(event => event.id), [old.id]);
  assert.deepEqual(events([channel], updated, now)[0].streams, [direct, officialAgendaFrame(embed)]);
  assert.deepEqual(events([], updated, now)[0].streams, [officialAgendaFrame(embed)]);
  assert.deepEqual(applyZicoAgenda(updated, feed).data, updated);
  assert.equal(webPlayback(embed, {pages:true}).kind, 'frame');
  assert.equal(webPlayback(direct, {pages:true}).kind, 'hls');
  assert.deepEqual(eventPlayerSources({data:feed.data[0]}).map(s => s.url), [embed]);
});

test('uses the documented agenda on a transient service failure', async () => {
  const requests = [];
  await fetchZicoAgenda(async url => {
    requests.push(url);
    return requests.length === 1 ? {ok:false, status:503} : {ok:true, json:async () => payload()};
  });
  assert.deepEqual(requests, ['https://zicotvgo.sbs/api/v1/events', 'https://bp.zicotv.cc/api/v1/events']);
});

test('a large agenda prioritizes upcoming events and preserves the manual channel', () => {
  const channel = { id: 'own', name: 'Mi canal', streams: [direct] };
  const start = hours => new Date(now + hours * 3600000).toISOString();
  const old = { id: 'zico-event-4', name: 'Partido editado', channelId: channel.id,
    startAt: start(30), cover: '', imported: true, streams: [], zicoStreams: [] };
  const base = { ...catalog, channels: [channel], events: [old] };
  const nearby = row(1, { title: 'El primero', start_time: start(1) });
  const upcoming = row(2, { title: 'Otro partido', start_time: start(4) });
  const past = row(3, { title: 'Ya jugado', start_time: start(-10) });
  const manual = row(4, { start_time: old.startAt });
  const minimal = applyZicoAgenda(base, payload(nearby, manual)).data;
  const maxBytes = Buffer.byteLength(JSON.stringify(minimal));
  const { data, count, omitted } = applyZicoAgenda(base, payload(past, upcoming, manual, nearby), { maxBytes: maxBytes + 100, reserveBytes: 100, now });
  assert.equal(count, 2);
  assert.equal(omitted, 2);
  assert.equal(data.events.find(event => event.id === old.id).channelId, channel.id);
  assert.ok(data.events.some(event => event.id === 'zico-event-1'));
  assert.ok(Buffer.byteLength(JSON.stringify(data)) <= maxBytes);
});

test('matches the local channel and its exact number without publishing provider URLs', () => {
  const channel = (id, name, extra) => ({ id, name, streams: [direct], playable: true, ...extra });
  const channels = [
    channel('laliga', 'M+ LaLiga'), channel('laliga-2', 'M+ LaLiga 2'), channel('dazn', 'DAZN LaLiga'),
    channel('dazn-1', 'DAZN 1'), channel('liga-bar', 'LaLiga TV Bar'),
    channel('foreign', 'Eurosport 2', { tdt: true }), channel('hidden', 'DAZN 2', { hidden: true }),
  ];
  const source = (name, type = 'own') => ({ source: type, name, url: agendaPlayer });
  const feed = payload(
    row(1, { sources: [source('Movistar LaLiga 1'), source('Español | DAZN LaLiga · FHD', 'manual')] }),
    row(2, { sources: [source('Español | Movistar La Liga 2 · FHD', 'manual')] }),
    row(3, { sources: [source('Movistar LaLiga 20')] }),
    row(4, { sources: [source('Português | DAZN 1 · HD', 'manual'), source('DAZN 1 Portugal')] }),
    row(5, { sources: [source('Movistar LaLiga'), source('LaLiga TV Bar')] }),
    row(6, { sources: [source('Eurosport 2 Spain'), source('DAZN 2 Spain')] }),
  );
  const { data, assignedChannels } = applyZicoAgenda({ ...catalog, channels }, feed);
  assert.equal(assignedChannels, 2);
  assert.deepEqual(data.events.map(e => e.channelId), ['laliga', 'laliga-2', undefined, undefined, undefined, undefined]);
  assert.ok(data.events.every(e => !e.streams.length && !e.zicoStreams.length));
  assert.deepEqual(liveEvents(events(channels, data, now), now).map(e => e.streams), [[direct], [direct]]);
  assert.deepEqual(applyZicoAgenda(data, feed).data, data);
});

test('updates automatic selections and respects pinned or explicitly cleared channels', () => {
  const channels = [
    { id: 'one', name: 'M+ LaLiga', streams: [direct] },
    { id: 'two', name: 'M+ LaLiga 2', streams: [direct] },
  ];
  const feed = name => payload(row(1, { sources: [{ source: 'own', name }] }));
  const initial = applyZicoAgenda({ ...catalog, channels }, feed('Movistar LaLiga')).data;
  const auto = initial.events[0];
  assert.equal(auto.zicoChannelId, 'one');
  const edited = channelId => ({ ...initial, events: [selectEventChannel(auto, channelId)] });
  assert.equal(applyZicoAgenda(initial, feed('Movistar LaLiga 2')).data.events[0].channelId, 'two');
  assert.equal(applyZicoAgenda(initial, feed('Movistar LaLiga 20')).data.events[0].channelId, undefined);
  assert.equal(applyZicoAgenda(edited('one'), feed('Movistar LaLiga 2')).data.events[0].channelId, 'one');
  assert.equal(applyZicoAgenda(edited(''), feed('Movistar LaLiga 2')).data.events[0].channelId, '');
});

test('assigns a channel to the existing match instead of importing a second event', () => {
  const channel = { id: 'one', name: 'M+ LaLiga', streams: [direct] };
  const event = { id: 'existing', name: 'Equipo 1 vs Visitante', startAt: new Date(kickoff).toISOString(), cover, zicoEventId: '1' };
  const feed = payload(row(1, { sources: [{ source: 'own', name: 'Movistar LaLiga' }] }));
  const { data } = applyZicoAgenda({ ...catalog, events: [event], channels: [channel] }, feed);
  assert.equal(data.events.length, 1);
  assert.equal(data.events[0].id, 'existing');
  assert.equal(data.events[0].channelId, channel.id);
  const absent = applyZicoAgenda(data, payload()).data;
  assert.equal(absent.events[0].channelId, undefined);
  validateCatalog(absent);
});

test('a saved futsal team keeps its logo and main league and the edited event keeps its competition', () => {
  const prime = { id: 'prime-futsal', name: 'Liga Prime Futsal' };
  const jimbee = { id: 'jimbee-cartagena', name: 'Jimbee Cartagena', leagueId: prime.id, logo: 'https://example.com/saved-crest.png' };
  const feed = payload(row(1000, { title:'Jimbee vs rival', league:'DAZN', sport_category:'Other', home_team:'Jimbee Cartagena', home_team_badge:'https://example.com/other-crest.png' }));
  const base = { ...catalog, leagues:[prime], teams:[jimbee] };
  const initial = applyZicoAgenda(base, feed).data;
  assert.equal(initial.events[0].homeTeamId, jimbee.id);
  assert.deepEqual(initial.teams.find(team => team.id === jimbee.id), jimbee);
  assert.equal(initial.teams.filter(team => team.name === jimbee.name).length, 1);
  initial.events[0].leagueId = prime.id;
  const refreshed = applyZicoAgenda(initial, feed).data;
  assert.equal(refreshed.events[0].leagueId, prime.id);
  assert.deepEqual(refreshed.teams.find(team => team.id === jimbee.id), jimbee);
});

test('published iframe follows manual and assigned channel signals without acquiring media or tokens', () => {
  const local = {id:'local',name:'Mi canal',streams:[direct],playable:true};
  const old = {id:'zico-event-1',name:'Partido',imported:true,cover:'',channelId:local.id,streams:[]};
  const feed = payload(row(1,{sources:[ownSource]}));
  const result = applyZicoAgenda({...catalog,channels:[local],events:[old]},feed).data;
  assert.equal(result.events[0].channelId, local.id);
  const links = events([local],result,now)[0].streams;
  assert.deepEqual(links,[direct,officialAgendaFrame(agendaPlayer)]);
  const options = sourceOptions(links, now);
  assert.equal(options[0].how.kind,'hls');
  assert.equal(options[1].label,'ZicoTV · iframe oficial');
  assert.deepEqual(options[1].how,{ok:true,kind:'frame',page:true,address:agendaPlayer,officialAgenda:true});
  assert.equal(officialAgendaTarget(links[1]), agendaPlayer);
  const cleared = {...result,events:[selectEventChannel(result.events[0],'')]};
  const refreshed = applyZicoAgenda(cleared,feed).data;
  assert.equal(refreshed.events[0].channelId,'');
  assert.deepEqual(events([local],refreshed,now)[0].streams,[links[1]]);
});

test('agenda only accepts explicit non-premium provider iframe links with no token', () => {
  for (const source of [
    {...ownSource,is_premium:true},
    {...ownSource,source:'external'},
    {...ownSource,type:'hls'},
    {...ownSource,url:agendaPlayer+'?token=private'},
    {...ownSource,url:'https://bp.zicotv.cc.evil.example/api/player/8'},
    {...ownSource,url:'https://bp.zicotv.cc:443/api/player/8'},
    {...ownSource,url:'https://user@bp.zicotv.cc/api/player/8'},
    {...ownSource,url:'https://bp.zicotv.cc/events/8'},
    {source:'own',type:'iframe',channel_id:8}
  ]) {
    const data = applyZicoAgenda(catalog,payload(row(1,{sources:[source]}))).data;
    assert.equal(data.events[0].zicoIframe,undefined);
    assert.deepEqual(events([],data,now),[]);
  }
  assert.equal(officialAgendaTarget(officialAgendaFrame(agendaChannel)),agendaChannel);
  assert.equal(officialAgendaTarget(officialAgendaFrame(agendaPlayer)+'?token=private'),null);
});

test('Android iframe wrapper loads the exact published iframe without a hosting request', async () => {
  const prior = {location:globalThis.location,document:globalThis.document,fetch:globalThis.fetch};
  const frame = {addEventListener() {}};
  let rendered;
  const href = officialAgendaFrame(agendaPlayer);
  globalThis.location = {hash:new URL(href).hash,href};
  globalThis.document = {
    createElement(tag) { assert.equal(tag,'iframe'); return frame; },
    body:{replaceChildren(value) { rendered=value; }},
  };
  globalThis.fetch = () => { throw Error('Official iframe must never request a hosting signature'); };
  try {
    await import('../web/zico-player.js?unit=official');
    assert.equal(rendered,frame);
    assert.equal(frame.src,agendaPlayer);
    assert.equal(frame.allowFullscreen,true);
  } finally { Object.assign(globalThis,prior); }
});


test('agenda reports eligible and unavailable official iframes without changing source policy', () => {
  const local = {id:'local',name:'Mi canal',streams:[direct],playable:true};
  const old = {id:'zico-event-1',name:'Partido',imported:true,cover:'',channelId:local.id,streams:[]};
  const feed = payload(
    row(1,{sources:[ownSource]}),
    row(2,{sources:[{...ownSource,is_premium:true}]}),
    row(3,{sources:[]}),
    row(4,{status:'finished',sources:[ownSource]})
  );
  const result = applyZicoAgenda({...catalog,channels:[local],events:[old]},feed);
  assert.deepEqual(result.iframeSummary,{eligible:1,unavailable:2,imported:1});
  assert.equal(result.data.events.find(e=>e.id===old.id).channelId,local.id);
  assert.equal(result.data.events.find(e=>e.id===old.id).zicoIframe,agendaPlayer);
  assert.equal(result.data.events.find(e=>e.id==='zico-event-2').zicoIframe,undefined);
});

test('Go iframe from active events works with or without a channel and is safe for older catalogs', async () => {
  const url = 'https://zicotvgo.sbs/api/player/36';
  const source = {source:'own',type:'iframe',url,player_url:url,is_premium:false,channel_id:36};
  const local = {id:'local',name:'Mi canal',streams:[direct],playable:true};
  const old = {id:'zico-event-1',name:'Partido',imported:true,cover:'',channelId:local.id,streams:[],zicoIframe:agendaPlayer};
  const feed = payload(row(1,{status:'live',sources:[source]}),row(2,{sources:[{...source,player_url:undefined}]}),
    row(3,{status:'finished',sources:[source]}));
  const result = applyZicoAgenda({...catalog,channels:[local],events:[old]},feed);
  validateCatalog(result.data);
  assert.deepEqual(result.iframeSummary,{eligible:2,unavailable:0,imported:2});
  assert.ok(result.data.events.every(e=>e.zicoGoIframe===url && !('zicoIframe' in e)));
  const href = officialAgendaFrame(url);
  assert.equal(officialAgendaTarget(href),url);
  const items = events([local],result.data,now);
  assert.deepEqual(items.find(e=>e.id===old.id).streams,[direct,href]);
  assert.deepEqual(items.find(e=>e.id==='zico-event-2').streams,[href]);
  const option = sourceOptions([direct,href],now)[1];
  assert.equal(option.label,'ZicoTV · iframe oficial');
  assert.deepEqual(option.how,{ok:true,kind:'frame',page:true,address:url,officialAgenda:true});
  const refreshed = applyZicoAgenda(result.data,payload(row(1,{sources:[{...source,is_premium:true}]})));
  assert.equal(refreshed.data.events[0].zicoGoIframe,undefined);
  assert.deepEqual(events([local],refreshed.data,now)[0].streams,[direct]);
  for (const bad of [url+'?token=private',url+'#extra',url.replace('.sbs','.sbs.evil.example'),
    url.replace('https:', 'http:'),url.replace('/api/player/','/events/'),url.replace('.sbs','.sbs:443')]) {
    assert.equal(officialAgendaFrame(bad),null);
  }
  const prior = {location:globalThis.location,document:globalThis.document,fetch:globalThis.fetch};
  const frame = {addEventListener() {}};
  globalThis.location = {hash:new URL(href).hash,href};
  globalThis.document = {createElement:()=>frame,body:{replaceChildren(el){assert.equal(el,frame);}}};
  globalThis.fetch = () => { throw Error('Unexpected request'); };
  try {
    await import('../web/zico-player.js?unit=go');
    assert.equal(frame.src,url);
    assert.equal(frame.allowFullscreen,true);
  } finally { Object.assign(globalThis,prior); }
});

test('agenda errors name the failed downloads and stop on explicit refusals', async () => {
  const calls = [];
  await assert.rejects(fetchZicoAgenda(async url => {
    calls.push(url);
    throw new TypeError('Failed to fetch');
  }), /zicotvgo\.sbs.*bp\.zicotv\.cc/);
  assert.equal(calls.length, 2);
  for (const status of [401, 403, 429]) {
    const seen = [];
    await assert.rejects(fetchZicoAgenda(async url => {
      seen.push(url);
      return {ok:false,status};
    }), new RegExp('HTTP ' + status));
    assert.deepEqual(seen,['https://zicotvgo.sbs/api/v1/events']);
  }
  await assert.rejects(fetchZicoAgenda(async () => ({ok:true,json:async()=>JSON.parse('<html>')})), /agenda JSON/);
});

test('manual copy accepts the complete agenda and uses the same source filters', () => {
  for (const text of ['', '{', '{}', '{"total":0,"data":[]}', '{"total":2,"data":[{}]}']) {
    assert.throws(() => parseAgendaCopy(text));
  }
  const go = 'https://zicotvgo.sbs/api/player/36';
  const feed = payload(row(1,{sources:[{...ownSource,url:go}]}),
    row(2,{sources:[{...ownSource,is_premium:true}]}));
  const parsed = parseAgendaCopy(JSON.stringify(feed));
  assert.deepEqual(applyZicoAgenda(catalog,parsed).iframeSummary,{eligible:1,unavailable:1,imported:1});
});
