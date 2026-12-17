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
const fixture = { channels: [channel], featured: ['local'], hidden: [], events: [], leagues: [], teams: [], libraryVisible: true };
const movie = { id: 'm101', kind: 'movie', title: 'Película de prueba', url: 'https://example.test/film.mp4',
  tmdb: { id: 101, year: 2026, overview: 'Una aventura para comprobar la ficha.', backdrop: '/assets/calamar-menciano-tv.png', runtime: 96, genres: ['Aventura'] } };
const series = { id: 's102', kind: 'tv', title: 'Serie de prueba',
  tmdb: { ...movie.tmdb, id: 102 }, episodes: [
    { id: 'e1', season: 1, episode: 1, name: 'Piloto', url: 'https://example.test/episode.mp4' },
    { id: 'e2', season: 2, episode: 1, name: 'Regreso', url: 'https://example.test/episode.mp4' },
  ] };
const docs = [{ ...movie, id: 'doc-film', title: 'Documental de una parte' },
  { ...series, id: 'doc-series', title: 'Documental por capítulos' }];
const library = { index: { sections: { movies: 1, series: 1, documentaries: 1 } }, 'movies-0': { items: [movie] }, 'series-0': { items: [series] }, 'documentaries-0': { items: docs } };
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
  await page.route('**/*', route => {
    const url = new URL(route.request().url()), part = url.pathname.match(/\/calamarLibrary\/([^/]+)$/)?.[1];
    if (url.hostname === 'firestore.googleapis.com' && part in library) return route.fulfill({ json: { fields: { json: { stringValue: JSON.stringify(library[part]) } } }, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.href === guide) return route.fulfill({ contentType: 'application/gzip', body: gzipSync(xml), headers: { 'Access-Control-Allow-Origin': '*' } });
    return url.origin === base ? route.continue() : route.abort();
  });
  const filmPage = base + '/#/peliculas/m101';
  await page.goto(filmPage);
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
  const tile = page.getByRole('link', { name: /Documental de una parte/ });
  await tile.waitFor();
  assert.equal(await tile.getAttribute('href'), '#/documentales/doc-film');
  assert.equal(await page.getByRole('link', { name: /Documental por capítulos/ }).count(), 0);
  await mobileNav.getByRole('link', { name: 'Series' }).click();
  await page.getByRole('link', { name: /Documental por capítulos/ }).waitFor();
  assert.equal(await page.getByRole('link', { name: /Documental de una parte/ }).count(), 0);
  await mobileNav.getByRole('link', { name: 'TV' }).click();
  const row = page.getByRole('button', { name: /^Ver Canal de prueba/ });
  await row.getByText('Actual de prueba', { exact: true }).waitFor();
  assert.equal(await row.locator('progress').getAttribute('value'), '50');
  await page.locator('.mobile-schedule').getByText('Próximo de prueba').waitFor();
  await mobileNav.getByRole('link', { name: 'Inicio' }).click();
  await page.getByRole('heading', { name: 'En emisión' }).waitFor();
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  assert.equal(await page.locator('#search').evaluate(node => node === document.activeElement), true);
  await page.locator('#search').press('Escape');
  assert.equal(await page.locator('#header-search').evaluate(node => node === document.activeElement), true);
  assert.deepEqual(errors, []);
  console.log('Menú, ficha, temporadas, búsqueda y móvil verificados en Chromium.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
