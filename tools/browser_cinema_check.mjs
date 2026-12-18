import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';
import { fakeFirebase } from './browser_fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.CALAMAR_PLAYWRIGHT || 'playwright');
const root = resolve('web');
const guide = 'https://guide.example.org/tv.xml.gz';
const xml = '<tv><programme channel="local.tv" start="20261216190000 +0000" stop="20261216200000 +0000"><title>Actual de prueba</title></programme><programme channel="local.tv" start="20261216200000 +0000" stop="20261216210000 +0000"><title>Próximo de prueba</title></programme></tv>';
const channel = { id: 'local', name: 'Canal de prueba', group: 'Generalistas', streams: ['https://video.example.org/live.m3u8'], epgId: 'local.tv', epgUrl: guide };
const unplayable = { id: 'sin-senal', name: 'Canal sin señal', group: 'Generalistas', epgId: 'local.tv', epgUrl: guide, streams: [] };
const matches = Array.from({ length: 42 }, (_, index) => ({ id: `match-${index}`, name: `Partido de prueba ${index + 1}`,
  featured: true, leagueId: 'l-fixture', channelId: 'local', startAt: '2026-12-16T19:00:00Z' }));
const otherMatch = { ...matches[0], id: 'm-no-feature', name: 'Evento en directo no destacado', featured: false };
const fixture = { channels: [channel, unplayable], featured: ['local'], hidden: [], events: [otherMatch, ...matches], leagues: [{ id: 'l-fixture', name: 'Liga de prueba' }], teams: [], libraryVisible: true };
const movie = { id: 'm101', trend: 1, featured: 1, kind: 'movie', title: 'Película de prueba', url: 'https://example.test/film.mp4',
  tmdb: { id: 101, year: 2026, overview: 'Una aventura para comprobar la ficha.', backdrop: '/assets/calamar-menciano-tv.png', runtime: 96, genres: ['Aventura'] } };
const series = { id: 's102', trend: 1, featured: 2, kind: 'tv', title: 'Serie de prueba',
  tmdb: { ...movie.tmdb, id: 102 }, episodes: [
    { id: 'e1', season: 1, episode: 1, name: 'Piloto', url: 'https://example.test/episode.mp4' },
    { id: 'e2', season: 2, episode: 1, name: 'Regreso', url: 'https://example.test/episode.mp4' },
  ] };
const docs = [{ ...movie, id: 'doc-film', title: 'Documental de una parte', tmdb: { ...movie.tmdb, genres: ['Historia', 'Documental'] } },
  { ...series, id: 'doc-series', title: 'Documental por capítulos' }];
let noFeatured = false;
const popular = { ...movie, id: 'not-featured', title: 'Película popular sin destacar', featured: 0, trend: 2 };
const library = { index: { sections: { movies: 1, series: 1, documentaries: 1 } }, 'movies-0': { items: [movie, popular] }, 'series-0': { items: [series] }, 'documentaries-0': { items: docs } };
const firebase = fakeFirebase(fixture);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/firebase.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(firebase); return; }
    if (path.startsWith('/data/')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(path.endsWith('/custom.json') ? fixture : {})); return; }
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + '/')) throw Error('Invalid path');
    const data = await readFile(file);
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true,
    ...(process.env.CALAMAR_CHROME_EXECUTABLE ? { executablePath: process.env.CALAMAR_CHROME_EXECUTABLE, args: JSON.parse(process.env.CALAMAR_CHROME_ARGS || '[]') } : {}),
    ...(process.env.CALAMAR_CHROME_CHANNEL ? { channel: process.env.CALAMAR_CHROME_CHANNEL } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(7500);
  await page.clock.install({ time: new Date('2026-12-16T19:30:00Z') });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const routeFixture = route => {
    const url = new URL(route.request().url()), part = url.pathname.match(/\/calamarLibrary\/([^/]+)$/)?.[1];
    if (url.hostname === 'firestore.googleapis.com' && part in library) return route.fulfill({ json: { fields: { json: { stringValue: JSON.stringify(noFeatured && library[part].items ? { items: library[part].items.map(item => ({ ...item, featured: 0 })) } : library[part]) } } }, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.href === guide) return route.fulfill({ contentType: 'application/gzip', body: gzipSync(xml), headers: { 'Access-Control-Allow-Origin': '*' } });
    return url.origin === base ? route.continue() : route.abort();
  };
  await page.route('**/*', routeFixture);
  const filmPage = base + '/#/peliculas/m101';
  await page.goto(filmPage);
  assert.ok(!(await page.locator('meta[name=viewport]').getAttribute('content')).includes('maximum-scale'));
  await page.getByRole('heading', { name: movie.title }).waitFor();
  const nav = page.getByRole('navigation', { name: 'Secciones' });
  assert.deepEqual(await nav.getByRole('link').allTextContents(), ['Inicio', 'TV', 'Películas', 'Series', 'Documentales']);
  assert.equal(await nav.getByRole('link', { name: 'Películas' }).getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('#account-link').isVisible(), true);
  await page.locator('.title-backdrop img').evaluate(img => img.decode());
  const geometry = await page.evaluate(() => {
    const rect = s => document.querySelector(s).getBoundingClientRect();
    return { full: rect('.title-backdrop').width === document.documentElement.clientWidth, title: rect('.title-heading').left < innerWidth / 3,
      beside: rect('.title-summary').left > rect('.title-controls').right, scroll: document.documentElement.scrollWidth };
  });
  assert.deepEqual(geometry, { full: true, title: true, beside: true, scroll: 1440 });
  for (const action of ['Mi lista', 'Me gusta', 'No me gusta', 'Compartir']) assert.equal(await page.getByRole('button', { name: action, exact: true }).isVisible(), true);
  assert.equal(await page.locator('.title-page [download], .title-page [aria-label*="Descargar"], .title-page [title*="Descargar"]').count(), 0);
  await page.getByRole('tab', { name: 'Detalles' }).click();
  await page.getByText('Géneros: Aventura').waitFor();
  await page.goto(base + '/#/series/s102');
  await page.getByRole('heading', { name: series.title }).waitFor();
  assert.equal(await nav.getByRole('link', { name: 'Series' }).getAttribute('aria-current'), 'page');
  assert.equal(await page.getByRole('tab', { name: 'Episodios' }).getAttribute('aria-selected'), 'true');
  await page.getByLabel('Temporada', { exact: true }).selectOption('2');
  await page.getByText('1. Regreso').waitFor();
  assert.equal(await page.locator('.title-page [download]').count(), 0);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'search');
  await page.locator('#search').press('Escape');
  assert.equal(await page.locator('#header-search').getAttribute('aria-expanded'), 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(filmPage);
  await page.getByRole('heading', { name: movie.title }).waitFor();
  assert.equal(await page.locator('#header-search').isVisible(), true);
  assert.equal(await page.getByRole('button', { name: '▶ Reproducir' }).isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const mobileNav = page.getByRole('navigation', { name: 'Navegación principal' });
  assert.deepEqual(await mobileNav.getByRole('link').allTextContents(), ['Inicio', 'TV', 'Películas', 'Series']);
  await mobileNav.getByRole('link', { name: 'Películas' }).click();
  const tile = page.locator('.mobile-library-tile').filter({ hasText: 'Documental de una parte' }).first();
  await tile.waitFor();
  assert.equal(await tile.getAttribute('href'), '#/documentales/doc-film');
  assert.equal(await page.getByRole('link', { name: /Documental por capítulos/ }).count(), 0);
  const categories = page.getByLabel('Categoría', { exact: true });
  assert.equal(await categories.locator('option[value="Documental"]').count(), 0);
  await categories.selectOption('Documentales');
  assert.equal(await page.locator('.mobile-library-grid a').count(), 1);
  assert.equal(await tile.locator('.mobile-tile-copy small').count(), 0);
  await categories.selectOption('Historia');
  await tile.waitFor();
  assert.equal(await page.locator('.mobile-library-grid a').count(), 1);
  await categories.selectOption('');
  await page.locator('.mobile-library-body .top-rail').first().waitFor();
  await page.getByRole('region', { name: 'Destacadas de películas' }).waitFor();
  assert.equal(await page.getByLabel('Orden', { exact: true }).isVisible(), true);
  assert.equal(await page.getByRole('button', { name: 'Estrenos', exact: true }).isVisible(), true);
  await mobileNav.getByRole('link', { name: 'Series' }).click();
  await page.locator('.mobile-library-tile').filter({ hasText: 'Documental por capítulos' }).first().waitFor();
  assert.equal(await page.getByRole('link', { name: /Documental de una parte/ }).count(), 0);
  await page.evaluate(() => localStorage.setItem('calamar-progress-v1', JSON.stringify({
    m101: { key: 'm101', page: 'peliculas', item: 'm101', episode: '', name: 'Película de prueba', sub: '2026', image: '', position: 1800, duration: 5400, at: Date.now() },
  })));
  await mobileNav.getByRole('link', { name: 'Películas' }).click();
  const resume = page.locator('.continue-card').filter({ hasText: 'Película de prueba' });
  await resume.waitFor();
  assert.equal(await resume.locator('.watch-progress span').evaluate(node => node.style.width), '33%');
  await resume.getByRole('link', { name: /^Película de prueba/ }).click();
  await page.waitForFunction(() => location.hash === '#/peliculas/m101/ver' && document.getElementById('player-title').textContent === 'Película de prueba');
  await page.waitForFunction(() => typeof document.querySelector('#video').onloadedmetadata === 'function');
  assert.equal(await page.evaluate(() => {
    const video = document.querySelector('#video');
    Object.defineProperty(video, 'duration', { configurable: true, value: 5400 });
    video.dispatchEvent(new Event('loadedmetadata'));
    return video.currentTime;
  }), 1800);
  await page.evaluate(() => { delete document.querySelector('#video').duration; });
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await mobileNav.getByRole('link', { name: 'TV' }).click();
  const row = page.getByRole('button', { name: /^Ver Canal de prueba/ });
  await page.locator('.tv-guide-programme.airing').getByText('Actual de prueba', { exact: true }).waitFor();
  assert.equal(await page.locator('.tv-guide-logo').count(), 1);
  assert.equal(await page.locator('.mobile-schedule').count(), 0);
  assert.equal(await page.getByRole('button', { name: /Canal sin señal/ }).count(), 0);
  assert.equal(await page.locator('.mobile-channel-card .card-viewers:visible').count(), 0);
  await row.click();
  await page.waitForFunction(() => document.getElementById('player-title').textContent === 'Canal de prueba');
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await mobileNav.getByRole('link', { name: 'Inicio' }).click();
  await page.getByRole('heading', { name: 'En emisión' }).waitFor();
  const hero = page.locator('.highlight-slider');
  const featuredLabels = () => hero.locator('.hero-picks .pick').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  const labels = await featuredLabels();
  assert.equal(labels.length, 44);
  assert.ok(labels.includes(movie.title) && labels.includes(series.title));
  for (const excluded of [otherMatch.name, popular.title, channel.name, ...docs.map(doc => doc.title)]) assert.ok(!labels.includes(excluded));
  await page.getByRole('region', { name: 'Eventos en directo' }).getByRole('button', { name: /Evento en directo no destacado/ }).waitFor();
  const headlines = await page.locator('main h2').allTextContents();
  assert.ok(headlines.indexOf('En emisión') < headlines.indexOf('Top 2 películas de la semana'));
  assert.ok(headlines.indexOf('Recomendado para ti') < headlines.indexOf('Top 2 películas de la semana'));
  assert.equal(await page.locator('.mobile-home-tabs').count(), 0);
  assert.ok((await page.locator('.mobile-title-kind').allTextContents()).every(kind => ['Película', 'Serie'].includes(kind)));
  const eventRail = page.getByRole('region', { name: 'Eventos en directo' });
  assert.equal(await eventRail.locator('.event-card').count(), 43);
  const scrollable = await eventRail.locator('.rail').evaluate(node => node.scrollWidth > node.clientWidth);
  assert.equal(scrollable, true);
  const allEvents = page.getByRole('link', { name: 'Ver todos', exact: true });
  assert.equal(await allEvents.getAttribute('href'), '#/directo');
  await allEvents.click();
  await page.getByRole('tablist', { name: 'Filtrar eventos por deporte' }).waitFor();
  assert.ok(page.url().endsWith('#/directo'));
  await mobileNav.getByRole('link', { name: 'Inicio' }).click();
  await page.getByRole('heading', { name: 'En emisión' }).waitFor();
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      viewport: innerWidth,
      header: document.querySelector('.top').getBoundingClientRect().width,
      hero: document.querySelector('.highlight-slider').getBoundingClientRect().width,
    }));
    assert.deepEqual(dimensions, { doc: width, viewport: width, header: width, hero: width });
    assert.equal(await page.locator('.slider-dots button').count(), 5);
  }
  const dot = page.locator('.slider-dots button').nth(1);
  const title = await dot.getAttribute('aria-label');
  await dot.click();
  assert.equal(await page.locator('.highlight-slider h1').textContent(), title);
  const { x, y, width, height } = await page.locator('.highlight-slider').boundingBox();
  await page.mouse.move(x + width * .8, y + height * .32);
  await page.mouse.down();
  await page.mouse.move(x + width * .2, y + height * .32, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await page.locator('.highlight-slider h1').textContent(), title);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  assert.equal(await page.locator('#search').evaluate(node => node === document.activeElement), true);
  await page.locator('#search').press('Escape');
  assert.equal(await page.locator('#header-search').evaluate(node => node === document.activeElement), true);
  // A real Chromium touch gesture must not increase the page's visual viewport scale.
  const touch = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await touch.route('**/*', routeFixture);
  await touch.goto(base + '/#/peliculas');
  await touch.getByRole('heading', { name: 'Películas', exact: true }).waitFor();
  assert.match(await touch.locator('meta[name=viewport]').getAttribute('content'), /maximum-scale=1, user-scalable=no/);
  const cdp = await touch.context().newCDPSession(touch);
  await cdp.send('Input.synthesizePinchGesture', { x: 180, y: 440, scaleFactor: 1.8, relativeSpeed: 600, gestureSourceType: 'touch' });
  assert.equal(await touch.evaluate(() => window.visualViewport.scale), 1);
  assert.equal(await touch.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 8, y: 680 }] });
  for (const y of [620, 550, 470, 380, 280]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 8, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.waitForFunction(() => window.scrollY > 0, null, { timeout: 5000 });
  await touch.close();
  noFeatured = true;
  await page.evaluate(catalog => sessionStorage.setItem('catalog', JSON.stringify(catalog)), { ...fixture, events: [otherMatch] });
  await page.reload();
  await page.getByRole('heading', { name: 'Recomendado para ti' }).waitFor();
  assert.equal(await page.locator('.highlight-slider').count(), 0, 'unmarked live event and popular titles must not create a mobile carousel');
  await page.getByRole('region', { name: 'Eventos en directo' }).getByRole('button', { name: /Evento en directo no destacado/ }).waitFor();
  assert.deepEqual(errors, []);
  console.log('Menú, ficha, temporadas, búsqueda y móvil verificados en Chromium.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
