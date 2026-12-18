import test from 'node:test';
import assert from 'node:assert/strict';
import { browseRows, christmasMovies, christmasPage, filterLibrary, todaysPicks, dailyLuck, halloweenOn, horrorTitles, isSpanish, LIBRARY_SECTIONS, hasNewEpisode, posterLabel, freshTitles, heroTitles, platformsOf, platformRows, libraryTop } from '../web/library.js';
import { countriesOf, providerLogosOf, stampAdded, lastEpisodeOf } from '../web/library-tmdb.js';

const movies = LIBRARY_SECTIONS[0], docs = LIBRARY_SECTIONS[2];
const now = Date.parse('2026-10-28T12:00:00Z');
const item = (id, tmdb = {}, extra = {}) => ({ id, kind: 'movie', ...extra, tmdb: { id: id.length, genres: [], providers: ['Netflix'], ...tmdb } });

test('a section page is a stack of Netflix-style rows in a fixed order', () => {
  const items = [
    item('torrente', { genres: ['Comedia'], countries: ['ES'] }, { trend: 2, addedAt: '2026-10-01' }),
    item('weapons', { genres: ['Terror', 'Misterio'], countries: ['US'], providers: [], year: 2026 }, { trend: 1, addedAt: '2026-10-20' }),
    item('kraven', { genres: ['Acción', 'Ciencia ficción'], countries: ['US'] }),
    item('ozark', { genres: ['Western'], countries: ['US'] }),
  ];
  const rows = browseRows(movies, items, { now, name: 'Yuanyo' });
  assert.deepEqual(rows.map((r) => r.title), ['Películas españolas', 'Recomendaciones de hoy para ti', 'Seguir viendo para Yuanyo', 'Las 2 películas más populares de la semana',
    'Novedades en Calamar TV', 'Ciencia ficción y fantasía', '¿Quieres echarte unas risas?',
    'Acción a tope', 'Misterios por resolver', 'Películas de western']);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.deepEqual(by.top.items.map((i) => i.id), ['weapons', 'torrente']);
  assert.equal(by.top.kind, 'top'); assert.equal(by.new.kind, 'big'); assert.equal(by.continue.kind, 'continue');
  assert.deepEqual(by.new.items.map((i) => i.id), ['weapons'], 'only the new arrivals, with the large posters');
});

test('Navidad de cine matches story metadata and classic titles without replacing the Terror filter', () => {
  const holiday = [
    item('noel', { title: 'El rescate de Papá-Noel', genres: ['Aventura'] }),
    item('solo', { title: 'Solo en casa 2: Perdido en Nueva York' }),
    item('original', { title: 'Historias de invierno', original_title: 'A Christmas Story' }),
    item('plot', { title: 'El reencuentro', overview: 'Vuelve a su pueblo para la Nochebuena.' }),
    item('tagged', { title: 'Sorpresa', keywords: { keywords: [{ name: 'película navideña' }] } }),
    item('jack', { title: 'Pesadilla antes de Navidad', genres: ['Terror'] }),
  ];
  const horror = item('weapons', { title: 'Weapons', genres: ['Terror'] });
  const unrelated = item('unrelated', { title: 'Elfos del bosque', overview: 'Una aventura en la nieve.' });
  const tv = item('tv', { title: 'Navidad familiar' }, { kind: 'tv' });
  const catalog = [...holiday, horror, unrelated, tv];
  assert.deepEqual(new Set(christmasMovies(catalog)), new Set(holiday));
  const rows = browseRows(movies, catalog, { now });
  assert.equal(rows.find(({ key }) => key === 'christmas').title, 'Navidad de cine');
  assert.equal(rows.some(({ kind }) => kind === 'horror'), false);
  assert.deepEqual(filterLibrary(catalog, { genre: 'Terror' }), [holiday.at(-1), horror]);
  assert.equal(browseRows(LIBRARY_SECTIONS[1], catalog, { now }).some(({ key }) => key === 'christmas'), false);
});

test('the Christmas collection shows every matching film, not just the preview', () => {
  const moviesInCatalog = Array.from({ length: 60 }, (_, i) => item(`film-${i}`, { title: `Una Navidad ${i}` }));
  const preview = browseRows(movies, moviesInCatalog, { now }).find(({ key }) => key === 'christmas');
  assert.ok(preview.items.length < moviesInCatalog.length);
  const el = (tag, attrs, ...children) => ({ tag, attrs, children: children.flat().filter(Boolean) });
  const [header, grid] = christmasPage(el, { sections: { movies: moviesInCatalog,
    series: [item('unlisted', { title: 'Una Navidad' }, { kind: 'tv' })] } });
  assert.equal(header.children[2].children[0], 'Navidad de cine');
  assert.equal(header.children[3].children[0], '60 películas');
  assert.equal(grid.children.length, moviesInCatalog.length);
  assert.ok(grid.children.every(({ attrs }) => attrs.href.startsWith('#/peliculas/')));
});

test('the documentary section and home show the same top, using votes until ranks are published', () => {
  const popular = item('popular', { genres: ['Documental'], votes: 100 });
  const rated = item('rated', { genres: ['Documental'], votes: 5, rating: 9 });
  const unmatched = item('unmatched', { votes: 1000 }, { status: 'unmatched' });
  const others = Array.from({ length: 10 }, (_, i) => item(`doc-${i}`, { genres: ['Documental'] }));
  const items = [rated, ...others, popular, unmatched];
  const row = browseRows(docs, items, { now }).find(({ key }) => key === 'top');
  assert.equal(row.title, 'Top 10 de documentales');
  assert.equal(row.items.length, 10);
  assert.deepEqual(row.items.slice(0, 2), [popular, rated]);
  assert.deepEqual(libraryTop({ sections: { documentaries: items } }, docs.key).map(({ item }) => item), row.items);
  assert.deepEqual(browseRows(docs, [{ ...rated, trend: 1 }, popular], { now }).find(({ key }) => key === 'top').items.map(({ id }) => id), ['rated']);
  assert.equal(browseRows(docs, [unmatched], { now }).some(({ key }) => key === 'top'), false);
});

test('Spanish titles go by production country, or by language without one', () => {
  assert.equal(isSpanish(item('a', { countries: ['ES', 'FR'] })), true);
  assert.equal(isSpanish(item('b', { countries: ['MX'], language: 'es' })), false);
  assert.equal(isSpanish(item('c', { language: 'es' })), true);
  assert.deepEqual(countriesOf({ production_countries: [{ iso_3166_1: 'ES' }], origin_country: ['ES', 'AR', 'x'] }), ['ES', 'AR']);
});

test('today\'s picks change every day, put the genres already watched first and skip what was started', () => {
  const items = [item('a', { genres: ['Terror'] }), item('b', { genres: ['Comedia'] }), item('c', { genres: ['Terror'] }), item('d', { genres: ['Drama'] })];
  const picks = todaysPicks(items, ['a'], '2026-10-28');
  assert.equal(picks[0].id, 'c'); assert.ok(!picks.some((i) => i.id === 'a'));
  assert.notEqual(dailyLuck('2026-10-28', 'b'), dailyLuck('2026-10-29', 'b'));
  assert.equal(dailyLuck('2026-10-28', 'b'), dailyLuck('2026-10-28', 'b'));
});

test('Especial Halloween runs from 1 October to 2 November (Madrid) with every horror title', () => {
  assert.equal(halloweenOn(Date.parse('2026-09-30T12:00:00Z')), false);
  assert.equal(halloweenOn(Date.parse('2026-10-01T08:00:00Z')), true);
  assert.equal(halloweenOn(Date.parse('2026-11-02T22:30:00Z')), true, 'still 2 November in Madrid until 23:00 UTC');
  assert.equal(halloweenOn(Date.parse('2026-11-02T23:30:00Z')), false);
  const library = { sections: { movies: [item('m', { genres: ['Terror'] }), item('n', { genres: ['Drama'] })], series: [item('s', { genres: ['Terror'] }, { kind: 'tv' })] } };
  assert.deepEqual(horrorTitles(library).map(({ section, item: i }) => `${section.key}:${i.id}`), ['movies:m', 'series:s']);
});

const series = (id, addedAt, episodes, tmdb = {}) => ({ id, kind: 'tv', addedAt, episodes: episodes.map((day, i) => ({ id: `${id}${i}`, season: 1, episode: i + 1, ...(day ? { aired: day } : {}) })),
  tmdb: { id: 9, genres: ['Drama'], providers: ['Netflix'], year: 2019, ...tmdb } });

test('«Nuevo episodio» goes by the day the episode really aired, not the day it was uploaded', () => {
  assert.equal(hasNewEpisode(series('a', '2026-01-10', ['2026-01-10', '2026-10-25']), now), true);
  assert.equal(posterLabel(series('a', '2026-01-10', ['2026-01-10', '2026-10-25']), now), 'Nuevo episodio');
  assert.equal(hasNewEpisode(series('b', '2026-01-10', ['2026-01-10', '2026-10-01']), now), false, 'aired more than two weeks ago');
  assert.equal(hasNewEpisode(series('old', '2026-10-27', ['2009-03-01', '2009-03-08']), now), false, 'an old series uploaded today');
  assert.equal(hasNewEpisode(series('d', '2026-01-10', ['', '']), now), false, 'episodes without their air date');
  assert.equal(hasNewEpisode(series('soon', '2026-01-10', ['2026-11-20']), now), false, 'not aired yet');
  // The series' last aired episode (refreshed every day from TMDB) counts when that episode is in the library.
  assert.equal(hasNewEpisode(series('e', '2026-01-10', ['', ''], { lastEpisode: { season: 1, episode: 2, aired: '2026-10-26' } }), now), true);
  assert.equal(hasNewEpisode(series('f', '2026-01-10', ['', ''], { lastEpisode: { season: 1, episode: 3, aired: '2026-10-26' } }), now), false, 'not uploaded yet');
  const fresh = freshTitles([item('m', { year: 2026 }, { addedAt: '2026-10-20' }), series('a', '2026-01-10', ['2026-01-10', '2026-10-25']), item('old', { year: 2001 }, { addedAt: '2026-10-27' })], now);
  assert.deepEqual(fresh.map((i) => i.id), ['a', 'm']);
});

test('episodes keep the day they arrived and new ones get today', () => {
  const before = { series: [{ id: 's', addedAt: '2026-01-10', episodes: [{ id: 'e1', addedAt: '2026-01-10' }, { id: 'e2' }] }] };
  const next = { series: [{ id: 's', episodes: [{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }] }, { id: 'new', episodes: [{ id: 'n1' }] }] };
  const out = stampAdded(next, before, '2026-10-28').series;
  assert.deepEqual(out[0].episodes, [{ id: 'e1', addedAt: '2026-01-10' }, { id: 'e2' }, { id: 'e3', addedAt: '2026-10-28' }]);
  assert.equal(out[0].addedAt, '2026-01-10');
  assert.deepEqual(out[1], { id: 'new', episodes: [{ id: 'n1' }], addedAt: '2026-10-28' }, 'a new series arrives whole, without «Nuevo episodio»');
});

test('the slider shows what is new, then the weekly top', () => {
  const items = [item('top2', {}, { trend: 2 }), item('new', { year: 2026 }, { addedAt: '2026-10-20' }), item('top1', {}, { trend: 1 }), item('other', { rating: 9, poster: 'https://x/p.jpg' })];
  assert.deepEqual(heroTitles(items, now).map((i) => i.id), ['new', 'top1', 'top2']);
  assert.deepEqual(heroTitles([item('a', { rating: 5, poster: 'p' }), item('b', { rating: 8, poster: 'p' })], now).map((i) => i.id), ['b', 'a'], 'without news or top, the best rated');
});

test('platform buttons and the platform page with every section together', () => {
  const logos = { Netflix: 'https://image.tmdb.org/t/p/w154/n.jpg' };
  const library = { sections: {
    movies: [item('m1', { providers: ['Netflix', 'Disney Plus'], logos, genres: ['Terror'] }), item('m2', { providers: ['Disney Plus'], genres: ['Comedia'] })],
    series: [{ ...series('s1', '2026-01-10', ['2026-01-10']), tmdb: { id: 3, providers: ['Netflix'], genres: ['Drama'] } }] } };
  assert.deepEqual(platformsOf(library.sections.movies).map((p) => [p.name, p.count, p.logo]), [['Disney Plus', 2, ''], ['Netflix', 1, logos.Netflix]]);
  const { all, rows } = platformRows(library, 'Netflix', now);
  assert.equal(all.length, 2);
  assert.deepEqual(rows.map((r) => r.title), ['En primer plano', 'Películas', 'Series', 'Terror', 'Dramas que enganchan']);
  assert.deepEqual(providerLogosOf({ 'watch/providers': { results: { ES: { flatrate: [{ provider_name: 'Netflix', logo_path: '/n.jpg' }, { provider_name: 'Bad', logo_path: 'javascript:x' }] } } } }),
    { Netflix: 'https://image.tmdb.org/t/p/w154/n.jpg' });
});

import { luluPublicLinks, luluStorageLinks, luluWebLinks } from '../web/lulu-links.js';
test('all LuluStream catalogue links use the /d/ video page without changing other sources or the video code', () => {
  const direct = 'https://calamarmenciano.com/PELIS/C.mp4';
  const vidara = 'https://vidara.to/v/XYZ988654321';
  const already = 'https://luplaylu.com/d/xyz987654321';
  const movie = 'https://lulustream.com/abc123def456';
  const chapter = 'https://www.luluvdo.com/d/ep1code12345.html?track=es#t=15';
  const from = { movies: [{ id: 'a', url: movie, mirrors: [vidara, 'https://lplaygo.com/v/mirror123456'] }, { id: 'b', url: already }, { id: 'c', url: direct }],
    series: [{ id: 's', episodes: [{ id: 'e1', url: chapter }, { id: 'e2', url: 'https://luplaylu.com/e/ep2code12345' }] }],
    documentaries: [{ id: 'd', url: 'https://lplaygo.com.evil.test/notours1234' }, { id: 'd2', url:'https://www.luplaylu.com/doc123456789' }] };
  const { sections, changed } = luluPublicLinks(from);
  assert.equal(changed, 5);
  assert.deepEqual(sections.movies.map(m => m.url), ['https://luplaylu.com/d/abc123def456', already, direct]);
  assert.deepEqual(sections.movies[0].mirrors, [vidara, 'https://luplaylu.com/d/mirror123456']);
  assert.deepEqual(sections.series[0].episodes.map(e => e.url), ['https://luplaylu.com/d/ep1code12345?track=es#t=15', 'https://luplaylu.com/d/ep2code12345']);
  assert.equal(sections.documentaries[0].url, from.documentaries[0].url);
  assert.equal(sections.documentaries[1].url, 'https://luplaylu.com/d/doc123456789');
  assert.equal(from.movies[0].url, movie);
  assert.equal(luluPublicLinks(sections).changed, 0);
  const stored = luluStorageLinks(sections);
  assert.equal(stored.movies[0].url, sections.movies[0].url);
  assert.equal(stored.movies[0].luluUrl, sections.movies[0].url);
  assert.equal(stored.series[0].episodes[0].url, sections.series[0].episodes[0].url);
  assert.equal(stored.movies[2].url, direct);
  assert.equal(luluPublicLinks(stored).changed, 0);
  assert.equal(luluWebLinks(stored).movies[0].url, sections.movies[0].url);
  const edited = { movies: [{ ...stored.movies[0], url: direct }] };
  assert.equal(luluWebLinks(edited).movies[0].url, direct);
  assert.equal(luluStorageLinks(edited).movies[0].luluUrl, undefined);
  const old = { movies: [{ id:'old', url: 'https://luluvido.com/abc123def456', luluUrl:'https://www.luplaylu.com/abc123def456' }] };
  assert.equal(luluWebLinks(old).movies[0].url, 'https://luplaylu.com/d/abc123def456');
  assert.equal(luluPublicLinks(luluStorageLinks(old)).changed, 0);
});

test('loading an old publication repairs all LuluStream URLs on read and detects a missing part before any migration', async () => {
  const { fetchLibrary, LIBRARY_DOCS } = await import('../web/library.js');
  const docs = {
    index: { updatedAt: '2026-12-17T12:00:00Z', sections: { movies:1, series:1, documentaries:1 } },
    'movies-0': {items:[{id:'m',url:'https://www.luplaylu.com/11ef68t5dl11',mirrors:['https://example.com/movie.mp4']}]},
    'series-0': {items:[{id:'s',episodes:[{id:'e',url:'https://luluvido.com/episode12345'}]}]},
    'documentaries-0': {items:[{id:'d',url:'https://luplaylu.com/d/document1234'}]},
  };
  const fetcher = async url => {
    const name = url.slice(LIBRARY_DOCS.length).split('?')[0];
    return docs[name] ? { ok:true, status:200, json:async () => ({fields:{json:{stringValue:JSON.stringify(docs[name])}}}) }
      : {ok:false,status:404};
  };
  const read = await fetchLibrary({fresh:true,fetcher});
  assert.equal(read.luluMigrationCount,2);
  assert.equal(read.sections.movies[0].url,'https://luplaylu.com/d/11ef68t5dl11');
  assert.equal(read.sections.series[0].episodes[0].url,'https://luplaylu.com/d/episode12345');
  assert.equal(read.sections.documentaries[0].url,'https://luplaylu.com/d/document1234');
  assert.deepEqual(read.sections.movies[0].mirrors,['https://example.com/movie.mp4']);
  assert.equal(luluPublicLinks(luluStorageLinks(read.luluMigrationSections)).changed,0);
  delete docs['series-0'];
  await assert.rejects(() => fetchLibrary({fresh:true,fetcher}), /no se ha descargado completo/);
});

import { validateCatalog } from '../web/shared-catalog.js';
test('the platforms set in the admin page go first in their order, with their own logo, and hidden ones are left out', () => {
  const items = [item('a', { providers: ['Netflix', 'Max', 'Filmin'], logos: { Netflix: 'https://t/n.jpg', Max: 'https://t/m.jpg' } }), item('b', { providers: ['Netflix', 'Max'] })];
  const settings = [{ name: 'Filmin', logo: 'https://mio/filmin.png' }, { name: 'Max', hidden: true }];
  assert.deepEqual(platformsOf(items, settings).map((p) => [p.name, p.logo]), [['Filmin', 'https://mio/filmin.png'], ['Netflix', 'https://t/n.jpg']]);
  const base = { channels: [], featured: [], hidden: [] };
  assert.doesNotThrow(() => validateCatalog({ ...base, platforms: settings }));
  assert.throws(() => validateCatalog({ ...base, platforms: [{ name: 'X' }, { name: 'X' }] }), /plataforma/);
  assert.throws(() => validateCatalog({ ...base, platforms: [{ name: 'X', logo: 'javascript:alert(1)' }] }), /plataforma/);
});

import { similarTitles, resumeEpisode } from '../web/library.js';
import { trailerOf, creatorsOf } from '../web/library-tmdb.js';
test('the title page: trailer in Spanish, creators, similar titles and the episode to play', () => {
  const v = (key, extra) => ({ key, site: 'YouTube', iso_639_1: 'es', type: 'Trailer', ...extra });
  assert.equal(trailerOf({ videos: { results: [v('teaserTeaser', { type: 'Teaser', iso_3166_1: 'ES' }), v('latinoLatin', { iso_3166_1: 'MX' }), v('espanaSpain', { iso_3166_1: 'ES' })] } }), 'espanaSpain');
  assert.equal(trailerOf({ videos: { results: [v('englishOnly', { iso_639_1: 'en' }), v('bad', {})] } }), '');
  assert.deepEqual(creatorsOf({ created_by: [{ name: 'Said Chamie' }, { name: 'Claudia Sánchez' }] }), ['Said Chamie', 'Claudia Sánchez']);
  assert.deepEqual(creatorsOf({ credits: { crew: [{ job: 'Director', name: 'James Cameron' }, { job: 'Writer', name: 'X' }] } }), ['James Cameron']);
  const library = { sections: { series: [item('a', { genres: ['Drama', 'Crimen'] }), item('b', { genres: ['Drama', 'Crimen'], rating: 5 }), item('c', { genres: ['Drama'], rating: 9 }), item('d', { genres: ['Western'] })] } };
  assert.deepEqual(similarTitles(library, LIBRARY_SECTIONS[1], library.sections.series[0]).map((i) => i.id), ['b', 'c']);
  const show = { episodes: [{ id: 'e2', season: 1, episode: 2 }, { id: 'e1', season: 1, episode: 1 }, { id: 'f1', season: 2, episode: 1 }]
    .map(episode => ({ ...episode, url: 'https://example.com/episode.mp4' })) };
  assert.equal(resumeEpisode(show).id, 'e1');
  assert.equal(resumeEpisode(show, (id) => ({ e2: { at: 5 }, f1: { at: 9 } })[id] || null).id, 'f1');
});

test('the last aired episode comes from TMDB', () => {
  assert.deepEqual(lastEpisodeOf({ last_episode_to_air: { air_date: '2026-10-26', season_number: 2, episode_number: 5 } }), { season: 2, episode: 5, aired: '2026-10-26' });
  assert.equal(lastEpisodeOf({}), null);
});

import { anonmp4Embed, webPlayback } from '../web/catalog.js';
import { validVideoLink } from '../web/library.js';
test('AnonMP4 links play in its own embed page', () => {
  assert.equal(anonmp4Embed('https://anonmp4.art/v/ESuKsItGgV4rMAE'), 'https://anonmp4.art/embed/ESuKsItGgV4rMAE');
  assert.equal(anonmp4Embed('https://anonmp4.to/embed/NLEusIzEvLs3s3B'), 'https://anonmp4.to/embed/NLEusIzEvLs3s3B');
  assert.equal(anonmp4Embed('http://anonmp4.art/v/ESuKsItGgV4rMAE'), null);
  assert.equal(anonmp4Embed('https://anonmp4.art.evil.com/v/ESuKsItGgV4rMAE'), null);
  assert.equal(anonmp4Embed('https://anonmp4.art/api-docs'), null);
  assert.deepEqual(webPlayback('https://anonmp4.art/v/ESuKsItGgV4rMAE'), { ok: true, kind: 'frame', address: 'https://anonmp4.art/embed/ESuKsItGgV4rMAE' });
  assert.equal(validVideoLink('https://anonmp4.art/v/ESuKsItGgV4rMAE'), true);
});

test('manual trailer overrides TMDB, accepts YouTube links and can be cleared', async () => {
  const { youtubeId, trailerId } = await import('../web/trailer.js');
  const id = 'abcdefghijk';
  for (const link of [`https://youtu.be/${id}?si=abc`, `https://www.youtube.com/watch?v=${id}&t=2`, `https://www.youtube.com/shorts/${id}`, `https://www.youtube-nocookie.com/embed/${id}`]) assert.equal(youtubeId(link), id);
  for (const link of [`https://youtube.com.evil.test/watch?v=${id}`, 'javascript:alert(1)', 'https://youtube.com/watch?v=invalid']) assert.equal(youtubeId(link), '');
  assert.equal(trailerId({tmdb:{trailer:id}}), id);
  assert.equal(trailerId({trailerUrl:'',tmdb:{trailer:id}}), '');
  assert.equal(trailerId({trailerUrl:'https://youtu.be/12345678901',tmdb:{trailer:id}}), '12345678901');
});

test('«Similares» puts the same saga first (every «Torrente»), then shared genres', async () => {
  const { sagaName, titleRelation } = await import('../web/library.js');
  assert.equal(sagaName('Torrente 2: Misión en Marbella'), 'torrente');
  assert.equal(sagaName('Torrente, el brazo tonto de la ley'), 'torrente');
  assert.equal(sagaName('Rocky IV'), 'rocky');
  assert.equal(titleRelation('Torrente 3: El protector', 'Torrente 5: Operación Eurovegas'), 2);
  assert.equal(titleRelation('Harry Potter y la piedra filosofal', 'Harry Potter y la cámara secreta'), 1);
  assert.equal(titleRelation('El señor de los anillos: La comunidad del anillo', 'El señor de los anillos: Las dos torres'), 2);
  assert.equal(titleRelation('Torrente', 'Torrente 4: Lethal Crisis'), 2);
  assert.equal(titleRelation('La vida es bella', 'La vida de Brian'), 0);
  const movie = (id, title, genres, rating = 5) => ({ id, kind: 'movie', title, tmdb: { title, genres, rating } });
  const library = { sections: { movies: [movie('t1', 'Torrente, el brazo tonto de la ley', ['Comedia']), movie('c1', 'Otra comedia', ['Comedia'], 9),
    movie('t2', 'Torrente 2: Misión en Marbella', ['Comedia', 'Acción'], 4), movie('d1', 'Un drama', ['Drama'], 8), movie('t4', 'Torrente 4: Lethal Crisis', ['Acción'], 3)] } };
  assert.deepEqual(similarTitles(library, { key: 'movies' }, library.sections.movies[0]).map((i) => i.id), ['t2', 't4', 'c1']);
});

test('the home page search finds films, series and documentaries, never titles without a TMDB record', async () => {
  const { librarySearch } = await import('../web/library.js');
  const library = { sections: { movies: [{ id: 'm1', kind: 'movie', title: 'Torrente', tmdb: { id: 1, title: 'Torrente, el brazo tonto de la ley', genres: ['Comedia'] } },
    { id: 'u1', kind: 'movie', title: 'Torrente copia', status: 'unmatched' }],
    series: [{ id: 's1', kind: 'tv', title: 'Aída', tmdb: { id: 2, title: 'Aída', genres: ['Comedia'] }, episodes: [] }],
    documentaries: [{ id: 'd1', kind: 'movie', title: 'Topuria', tmdb: { id: 3, title: 'Topuria: Matador', genres: ['Documental'] } }] } };
  assert.deepEqual(librarySearch(library, 'torrente').map(({ section, item }) => [section.key, item.id]), [['movies', 'm1']]);
  assert.deepEqual(librarySearch(library, 'aida').map(({ item }) => item.id), ['s1']);
  assert.deepEqual(librarySearch(library, 'matador').map(({ item }) => item.id), ['d1']);
  assert.deepEqual(librarySearch(library, '  '), []);
});

test('«Recomendado para ti» weighs the categories the profile watches and likes, never what it already watched', async () => {
  const { recommendedTitles } = await import('../web/library.js');
  const movie = (id, genres, rating = 5) => ({ id, kind: 'movie', title: id, tmdb: { id: id.length, title: id, genres, rating } });
  const library = { sections: { movies: [movie('seen', ['Terror']), movie('t1', ['Terror'], 6), movie('t2', ['Terror', 'Suspense'], 7),
    movie('c1', ['Comedia'], 9), movie('d1', ['Drama'], 8)], series: [], documentaries: [] } };
  const picks = (seen, rated = []) => recommendedTitles(library, { seen, rated }).map(({ item }) => item.id);
  assert.deepEqual(picks([{ page: 'peliculas', item: 'seen' }]), ['t2', 't1']);
  assert.deepEqual(picks([{ page: 'peliculas', item: 'seen' }], [{ page: 'peliculas', item: 'd1', value: 1 }]), ['t2', 't1']);
  assert.deepEqual(picks([], [{ page: 'peliculas', item: 'c1', value: -1 }]), []);
  assert.deepEqual(picks([]), []);
});
