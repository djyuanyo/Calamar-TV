import { fakeFirebase } from './browser_fixture.mjs';
// Exercise the real UI against an isolated catalog; never signs in or writes to Firebase.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.CALAMAR_PLAYWRIGHT || 'playwright');
const root = resolve('web');
const fixture = { channels: [
  { id: 'sport-one', name: 'Sports One', group: 'Deportes', streams: ['https://example.com/one.mp4'] },
  { id: 'sport-two', name: 'Sports Two', group: 'Deportes', streams: ['https://example.com/two.mp4'] },
], featured: ['sport-two'], hidden: [], events: [], leagues: [], teams: [] };
const firebase = fakeFirebase(fixture);
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/firebase.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(firebase); return; }
  if (path === '/data/sports.json') { res.setHeader('Content-Type', 'application/json'); res.end(await readFile('data/sports.json')); return; }
  if (path === '/data/custom.json' || path === '/data/tdt.json') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(path.includes('custom') ? fixture : { channels: [] })); return; }
  try {
    const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!file.startsWith(root + '/')) throw Error();
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(await readFile(file));
  } catch {
    // Like GitHub Pages: unknown addresses get 404.html.
    res.writeHead(404, { 'Content-Type': 'text/html' }); res.end(await readFile(resolve(root, '404.html')));
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CALAMAR_CHROME_EXECUTABLE ? { executablePath: process.env.CALAMAR_CHROME_EXECUTABLE, args: JSON.parse(process.env.CALAMAR_CHROME_ARGS || '[]') } : {}), ...(process.env.CALAMAR_CHROME_CHANNEL ? { channel: process.env.CALAMAR_CHROME_CHANNEL } : {}) });
  // This flow tests the category rails and full library filters, not the compact mobile catalog.
  const fullCatalogViewport = { width: 800, height: 900 };
  const page = await browser.newPage({ viewport: fullCatalogViewport });
  await page.clock.install({ time: new Date('2026-11-30T12:00:00Z') });
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  page.on('dialog', dialog => dialog.accept());
  await page.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + '/#/admin/ligas');
  await page.getByLabel('Nombre de liga', { exact: true }).fill('Liga de prueba');
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published?.leagues.length === 1);
  const leagueId = await page.evaluate(() => window.__published.leagues[0].id);
  await page.locator('.admin-stats a').filter({ hasText: 'Equipos' }).click();
  await page.getByLabel('Nombre de equipo', { exact: true }).fill('Local');
  await page.getByLabel('Liga principal', { exact: false }).selectOption(leagueId);
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published.teams.length === 1);
  await page.getByLabel('Nombre de equipo', { exact: true }).fill('Visitante');
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published.teams.length === 2);
  const teamIds = await page.evaluate(() => window.__published.teams.map(t => t.id));
  await page.locator('.admin-stats a').filter({ hasText: 'Eventos' }).click();
  await page.getByLabel('Liga', { exact: true }).selectOption(leagueId);
  await page.getByLabel('Equipo local', { exact: true }).selectOption(teamIds[0]);
  await page.getByLabel('Equipo visitante', { exact: true }).selectOption(teamIds[1]);
  await page.getByLabel('Nombre del evento', { exact: true }).fill('Local vs visitante');
  await page.getByLabel('Fecha y hora', { exact: false }).fill('2026-12-01T21:00');
  await page.getByLabel('Destacar en portada', { exact: true }).check();
  await page.locator('input[type=file]').setInputFiles({ name: 'portada.png', mimeType: 'image/png', buffer: await readFile('web/assets/calamar-menciano-tv.png') });
  await page.getByText('Portada preparada.', { exact: true }).waitFor();
  await page.getByPlaceholder('Buscar entre tus canales y los de TDT').fill('One');
  await page.getByRole('button', { name: 'Sports One', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published?.events.length === 1);
  const published = await page.evaluate(() => window.__published);
  assert.equal(published.events[0].channelId, 'sport-one');
  assert.equal(published.events[0].startAt, '2026-12-01T20:00:00.000Z');
  assert.equal(published.events[0].leagueId, leagueId);
  assert.equal(published.events[0].homeTeamId, teamIds[0]);
  // A transparent PNG keeps its transparency (PNG or WebP): as JPEG its transparent parts turned black.
  assert.match(published.events[0].cover, /^data:image\/(png|webp);base64,/);
  await page.locator('.nav a').filter({ hasText: 'Inicio' }).click();
  await page.locator('.event-card:not(.live-rail *)').waitFor();
  assert.equal(await page.locator('a[data-route=futbol]').count(), 0);
  // The home page lists only events, in one row per league with its name.
  assert.equal(await page.locator('main .rail .card:not(.event-card)').count(), 0);
  assert.equal(await page.locator('main .section-head h2').first().textContent(), 'Liga de prueba');
  // The league's name opens its page with every match that has a channel, and it can be shared.
  assert.equal(await page.locator('main .section-head h2 a.league-head').first().getAttribute('href'), '#/liga/liga-de-prueba');
  await page.locator('main .section-head h2 a.league-head').first().click();
  await page.locator('.league-hero h1', { hasText: 'Liga de prueba' }).waitFor();
  // Tomorrow's linked match belongs to this week, so it is visible on the league page.
  assert.equal(await page.locator('.league-grid .event-card').count(), 1);
  await page.getByText('1 partido esta semana con enlace', { exact: true }).waitFor();
  await page.getByRole('button', { name: '⤴ Compartir' }).waitFor();
  // The mixed live page has the same hero, using Calamar TV even with no live events.
  await page.goto(base + '/#/directo');
  await page.locator('.live-hero h1', { hasText: 'Eventos En Directo' }).waitFor();
  assert.equal(await page.locator('.live-hero .league-hero-logo').getAttribute('src'), './assets/calamar-menciano-tv.png');
  await page.getByText('Ahora mismo no hay eventos en directo.', { exact: false }).waitFor();
  await page.evaluate(() => { navigator.share = async (data) => { window.__liveShared = data; }; });
  await page.getByRole('button', { name: '⤴ Compartir' }).click();
  assert.equal(await page.evaluate(() => window.__liveShared.url), 'https://djyuanyo.github.io/Calamar-TV/directo/');

  await page.locator('.nav a').filter({ hasText: 'Inicio' }).click();
  await page.locator('.event-card:not(.live-rail *)').waitFor();
  const dimensions = await page.evaluate(() => {
    const cover = document.querySelector('.event-card:not(.live-rail *) .event-cover'), art = cover.parentElement;
    return { cover: cover.getBoundingClientRect().toJSON(), art: art.getBoundingClientRect().toJSON(), fit: getComputedStyle(cover).objectFit };
  });
  assert.equal(dimensions.fit, 'cover');
  assert.ok(Math.abs(dimensions.cover.width - dimensions.art.width) < 1);
  assert.ok(Math.abs(dimensions.cover.height - dimensions.art.height) < 1);
  assert.equal(await page.locator('.card:not(.event-card) .badge.live').count(), 0);
  // Until the event starts its badge shows when it starts instead of a live label.
  assert.equal(await page.locator('.event-card:not(.live-rail *) .badge').textContent(), 'mar 1 dic · 21:00');
  assert.equal(await page.locator('.highlight-slider .event-state').textContent(), 'mar 1 dic · 21:00');
  const heroTitle = () => page.locator('.highlight-slider .hero h1').textContent();
  assert.equal(await heroTitle(), 'Local vs visitante');
  assert.equal(await page.getByRole('button', { name: /Pausar portada|Reanudar portada/ }).count(), 0);
  await page.clock.fastForward(5001);
  assert.equal(await heroTitle(), 'Sports Two');
  await page.clock.fastForward(5001);
  assert.equal(await heroTitle(), 'Local vs visitante');
  // Swiping left shows the next highlight without opening the channel under the finger.
  const box = await page.locator('.highlight-slider .hero').boundingBox();
  const swipe = async (from, to) => {
    await page.mouse.move(box.x + box.width * from, box.y + box.height * 0.7);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to, box.y + box.height * 0.7, { steps: 5 });
    await page.mouse.up();
  };
  await swipe(0.8, 0.2);
  assert.equal(await heroTitle(), 'Sports Two');
  await swipe(0.2, 0.8);
  assert.equal(await heroTitle(), 'Local vs visitante');
  assert.equal(await page.locator('#player').isHidden(), true);
  await page.setViewportSize({ width: 390, height: 844 });
  // The hero title is the same in both layouts, so it alone cannot signal that
  // matchMedia's asynchronous rerender has replaced the desktop carousel.
  const mobileLiveHeading = page.getByRole('heading', { name: 'En emisión', exact: true });
  await mobileLiveHeading.waitFor({ state: 'visible' });
  assert.equal(await page.locator('.mobile-home-tabs').count(), 0);
  await page.waitForFunction(() => document.querySelector('.highlight-slider h1')?.textContent === 'Local vs visitante');
  assert.equal(await page.locator('.slider-dots button').count(), 0, 'a highlighted TV channel is not a mobile carousel entry');
  await page.setViewportSize(fullCatalogViewport);
  await mobileLiveHeading.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.slider-dots button').count(), 2, 'the full layout still includes both configured highlights');
  await Promise.all([page.waitForRequest('https://example.com/one.mp4'), page.locator('.event-card:not(.live-rail *)').click()]);
  await page.locator('#player:not([hidden])').waitFor();
  // Event links use the slug of the event name, like channels.
  assert.ok(page.url().endsWith('#/evento/local-vs-visitante'));
  assert.equal(await page.locator('#player-title').textContent(), 'Local vs visitante');
  // An event without a match link opens in full screen, with no match data.
  await page.waitForFunction(() => document.fullscreenElement?.id === 'player');
  assert.equal(await page.locator('#match-center').isHidden(), true);
  assert.ok(requests.includes('https://example.com/one.mp4'));
  // Sharing an event uses its preview page (cover and name in WhatsApp).
  await page.evaluate(() => { navigator.share = async data => { window.__shared = data; }; });
  await page.getByRole('button', { name: 'Compartir', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.__shared), { title: 'Local vs visitante', url: 'https://djyuanyo.github.io/Calamar-TV/evento/local-vs-visitante/' });
  await page.locator('#player-viewers:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-viewers b').textContent(), '3');
  assert.equal(await page.locator('#player-viewers .sr').textContent(), '3 personas viendo');
  // The event visit also counts for the channel it plays on.
  await page.waitForFunction(() => window.__visits.length === 2);
  assert.deepEqual(await page.evaluate(() => window.__visits), [['2026-11-30', `e_${published.events[0].id}`], ['2026-11-30', 'c_sport-one']]);
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  assert.equal(await page.locator('#player-viewers').isHidden(), true);
  // Multi-screen: two videos top and bottom, three in a 2x2 grid; tapping a tile gives it the sound.
  await page.goto(base + '/#/multipantalla');
  await page.getByRole('button', { name: 'Sports One', exact: true }).click();
  await page.getByRole('button', { name: 'Sports Two', exact: true }).click();
  await page.getByRole('button', { name: 'Ver 2 a la vez', exact: true }).click();
  await page.locator('.multi .multi-tile').nth(1).waitFor();
  assert.deepEqual(await page.locator('.multi-grid').evaluate(g => [getComputedStyle(g).gridTemplateRows.split(' ').length, getComputedStyle(g).gridTemplateColumns.split(' ').length]), [2, 1]);
  assert.ok(requests.includes('https://example.com/two.mp4'));
  assert.deepEqual(await page.locator('.multi-tile video').evaluateAll(v => v.map(x => x.muted)), [false, true]);
  // The buttons stay hidden until a tap; a tap shows them without changing the sound.
  assert.equal(await page.locator('.multi').evaluate(m => m.classList.contains('idle')), true);
  await page.locator('.multi-tile').nth(1).click();
  assert.equal(await page.locator('.multi').evaluate(m => m.classList.contains('idle')), false);
  assert.deepEqual(await page.locator('.multi-tile video').evaluateAll(v => v.map(x => x.muted)), [false, true]);
  await page.getByRole('button', { name: '✕ Salir', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.multi') && location.hash === '#/multipantalla');
  await page.getByRole('button', { name: 'Local vs visitante', exact: true }).click();
  await page.getByRole('button', { name: 'Ver 3 a la vez', exact: true }).click();
  await page.locator('.multi .multi-tile').nth(2).waitFor();
  assert.deepEqual(await page.locator('.multi-grid').evaluate(g => [getComputedStyle(g).gridTemplateRows.split(' ').length, getComputedStyle(g).gridTemplateColumns.split(' ').length]), [2, 2]);
  await page.locator('.multi-tile').nth(2).click();
  assert.deepEqual(await page.locator('.multi-tile video').evaluateAll(v => v.map(x => x.muted)), [false, true, true]);
  await page.getByRole('button', { name: 'Oír Local vs visitante', exact: true }).click();
  assert.deepEqual(await page.locator('.multi-tile video').evaluateAll(v => v.map(x => x.muted)), [true, true, false]);
  await page.clock.fastForward(4100);
  assert.equal(await page.locator('.multi').evaluate(m => m.classList.contains('idle')), true);
  await page.goBack();
  await page.waitForFunction(() => !document.querySelector('.multi'));
  assert.equal(await page.locator('header a[href="#/admin"]').count(), 0);
  await page.goto(base + '/#/admin');
  await page.evaluate(eventId => {
    window.__statsVisitDays = [{ id: '2026-11-30', data: { 'c_sport-one': 3, [`e_${eventId}`]: 1, 'e_old-event': 1, 'l_archived-movie': 2, 'l_guest-movie': 1 } }];
    window.__contentTestHistory = [
      { uid: 'member-fixture', target: 'c:sport-one', startedAt: '2026-11-30T10:00:00Z', device: 'web' },
      { uid: 'member-fixture', target: `e:${eventId}`, startedAt: '2026-11-30T11:00:00Z', device: 'tv' },
      { uid: 'admin-fixture', target: 'c:sport-one', startedAt: '2026-11-29T12:00:00Z', device: 'web' },
      { uid: 'member-fixture', target: 'e:old-event', startedAt: '2026-11-30T12:00:00Z', device: 'android' },
      { uid: 'member-fixture', target: 'l:archived-movie', startedAt: '2026-11-30T13:00:00Z', device: 'web' },
    ];
  }, published.events[0].id);
  await page.locator('.admin-stats a').filter({ hasText: 'Estadísticas' }).click();
  await page.getByRole('heading', { name: 'En vivo ahora', exact: true }).waitFor();
  await page.locator('.stats-table').filter({ hasText: 'Sports One' }).waitFor();
  assert.match(await page.locator('.stats-total').last().textContent(), /6 visitas/);
  assert.equal(await page.evaluate(() => window.__contentViewerQueries), undefined);
  const report = page.locator('.stats-history');
  const viewing = page.getByRole('dialog');
  await report.getByRole('button', { name: 'Sports One', exact: true }).click();
  await viewing.getByRole('link', { name: 'Álvaro', exact: true }).waitFor();
  assert.equal(await viewing.getByRole('link', { name: 'Álvaro', exact: true }).count(), 1);
  await viewing.getByText(/2 reproducciones.*Android TV/).waitFor();
  assert.equal(await viewing.getByRole('link', { name: 'Administrador' }).count(), 0);
  await viewing.getByRole('button', { name: 'Ver evolución' }).click();
  await report.getByRole('heading', { name: /Evolución de Sports One/ }).waitFor();
  await report.getByRole('button', { name: 'old-event (eliminado)', exact: true }).click();
  assert.equal(await viewing.getByRole('link', { name: 'Álvaro' }).getAttribute('href'), '#/admin/usuarios/member-fixture');
  await viewing.getByRole('button', { name: 'Cerrar' }).click();
  await report.getByRole('button', { name: 'archived-movie (eliminado)', exact: true }).click();
  await viewing.getByRole('link', { name: 'Álvaro' }).waitFor();
  await viewing.getByRole('button', { name: 'Cerrar' }).click();
  await report.getByRole('button', { name: 'guest-movie (eliminado)', exact: true }).click();
  const emptyHistory = 'No hay usuarios identificados en este periodo.';
  await viewing.getByText(emptyHistory, { exact: true }).waitFor();
  assert.equal(await viewing.locator('.stats-viewers-results').textContent(), emptyHistory);
  await page.keyboard.press('Escape');
  await viewing.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Año', exact: true }).click();
  assert.equal(await page.locator('.stats-chart .bar').count(), 12);
  await report.getByRole('button', { name: 'Sports One', exact: true }).click();
  await viewing.getByRole('link', { name: 'Administrador' }).waitFor();
  await viewing.getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.admin-stats a').filter({ hasText: 'Eventos' }).click();
  await page.locator('.item').filter({ hasText: 'Local vs visitante' }).getByRole('link', { name: 'Editar', exact: true }).click();
  await page.getByRole('heading', { name: 'Editar evento', exact: true }).waitFor();
  await page.getByLabel('Nombre del evento', { exact: true }).fill('Final');
  await page.getByPlaceholder('Buscar entre tus canales y los de TDT').fill('Two');
  await page.getByRole('button', { name: 'Sports Two', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  console.log('Editar evento', await page.locator('main form').evaluate(form => ({ valid: form.checkValidity(), invalid: [...form.elements].filter(e => e.checkValidity && !e.checkValidity()).map(e => ({type:e.type,value:e.value.slice(0,80),message:e.validationMessage})), message: form.querySelector('.error')?.textContent, name: form.querySelector('input[aria-label="Nombre del evento"]')?.value, published: window.__published.events.map(e => ({id:e.id,name:e.name})) })));
  await page.waitForFunction(() => window.__published.events[0].name === 'Final');
  assert.equal((await page.evaluate(() => window.__published)).events[0].channelId, 'sport-two');
  const eventId = published.events[0].id;
  assert.equal((await page.evaluate(() => window.__published)).events[0].id, eventId);
  await page.goto(base + '/#/evento/' + eventId);
  await page.locator('#player:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-title').textContent(), 'Final');
  // A direct link fills the window without match widgets, even for the administrator.
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  assert.equal(await page.locator('#match-center').isVisible(), false);
  assert.equal(await page.locator('#player').evaluate(n => n.classList.contains('with-match')), false);
  assert.equal(await page.locator('.player-screen').evaluate(n => Math.round(n.getBoundingClientRect().height)), await page.evaluate(() => innerHeight));
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.locator('.event-card:not(.live-rail *)').filter({ hasText: 'Final' }).click();
  await page.waitForFunction(() => document.fullscreenElement?.id === 'player');
  assert.equal(await page.getByRole('tab', { name: 'Estadísticas' }).count(), 0);
  assert.equal(await page.getByRole('tab', { name: 'Alineaciones' }).count(), 0);
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  // Old links with the id keep working; a preview page not yet published falls back to the event.
  await page.goto(base + '/evento/final/');
  await page.waitForURL(/#\/evento\/final$/);
  await page.locator('#player:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-title').textContent(), 'Final');
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.goto(base + '/#/admin');
  await page.locator('.admin-stats a').filter({ hasText: 'Canales' }).click();
  await page.locator('.item').filter({ hasText: 'Sports Two' }).filter({ hasText: 'enlace(s)' }).getByRole('button', { name: 'Eliminar', exact: true }).click();
  await page.waitForFunction(() => window.__published.events.length === 0 && window.__published.channels.length === 1);
  // A channel in a new category, then that category first in the channels menu.
  await page.getByLabel('Nombre', { exact: true }).fill('Cine Uno');
  await page.getByLabel('Categoría', { exact: true }).selectOption({ label: '+ Nueva categoría…' });
  await page.getByLabel('Nueva categoría', { exact: true }).fill('Cine');
  await page.getByLabel('Enlaces', { exact: true }).fill('https://example.com/cine.mp4');
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published.channels.some(c => c.group === 'Cine'));
  await page.getByRole('heading', { name: 'Categorías', exact: true }).waitFor();
  const names = () => page.locator('.order-list li input:not([type=color])').evaluateAll(inputs => inputs.map(i => i.value));
  assert.deepEqual((await names()).slice(-2), ['Autonómicos', 'Cine']);
  // Drag Cine to the top with the handle, rename Deportes, change its colour and add an empty category.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.locator('.order-list').scrollIntoViewIfNeeded();
  const from = await page.getByRole('button', { name: 'Mover Cine', exact: true }).boundingBox();
  const to = await page.getByRole('button', { name: 'Mover Calamar TV', exact: true }).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 12 });
  await page.mouse.up();
  assert.equal((await names())[0], 'Cine');
  await page.getByRole('button', { name: 'Mover Calamar TV', exact: true }).press('ArrowUp');
  assert.deepEqual((await names()).slice(0, 2), ['Calamar TV', 'Cine']);
  await page.getByLabel('Nombre de la categoría Deportes', { exact: true }).fill('Fútbol');
  await page.getByLabel('Color de Deportes', { exact: true }).fill('#aa0000');
  await page.getByLabel('Nombre de la nueva categoría', { exact: true }).fill('Series');
  await page.getByRole('button', { name: 'Añadir categoría', exact: true }).click();
  await page.getByRole('button', { name: 'Guardar categorías', exact: true }).click();
  await page.waitForFunction(() => window.__published.categories?.some(c => c.name === 'Fútbol'));
  const saved = await page.evaluate(() => window.__published.categories);
  assert.deepEqual(saved.slice(0, 2).map(c => c.id), ['Calamar TV', 'Cine']);
  assert.deepEqual(saved.find(c => c.id === 'Deportes'), { id: 'Deportes', name: 'Fútbol', color: '#aa0000' });
  assert.equal(saved.at(-1).name, 'Series');
  await page.setViewportSize(fullCatalogViewport);
  assert.equal(await page.evaluate(() => window.__published.groupOrder), undefined);
  await page.goto(base + '/#/canales');
  await page.getByRole('button', { name:'Guía TV', exact:true }).waitFor();
  assert.deepEqual(await page.getByRole('group', {name:'Categorías',exact:true}).locator('.chip').allTextContents(), ['Todos', 'Cine', 'Fútbol']);
  assert.equal(await page.locator('.tv-guide-logo').count(), 0);
  await page.getByRole('button', { name:'Canales', exact:true }).click();
  assert.ok(await page.getByRole('button', {name:'Ver Sports One',exact:true}).count());
  assert.equal(await page.locator('.tv-page-content .card', {hasText:'Sports One'}).evaluate(card => card.style.getPropertyValue('--c')), '#aa0000');
  // Add a Google share link to a fresh event; provider data is isolated from the live internet.
  let scoreFinished = false, scoreOffline = false;
  const matchFixture = () => ({ id: '401882870', date: '2026-11-30T12:00Z', competitions: [{ id: '401882870', status: { displayClock: "74'", type: { state: scoreFinished ? 'post' : 'in', name: scoreFinished ? 'STATUS_FULL_TIME' : 'STATUS_SECOND_HALF', completed: scoreFinished } }, competitors: [{ homeAway: 'home', score: '2', team: { displayName: 'Levante' } }, { homeAway: 'away', score: '1', team: { displayName: 'Athletic Club' } }] }] });
  await page.route('https://calamarmenciano.es/calamar-match.php?**', route => route.fulfill({ json: { url: 'https://www.google.com/search?q=levante+ud+contra+athletic+club' } }));
  // ESPN's summary as the match page reads it: key events, team statistics, line-ups and game information.
  const matchSummary = () => ({ header: { ...matchFixture(), league: { name: 'LaLiga', slug: 'esp.1' }, season: { year: 2026, type: 1, name: '2026-27' } },
    keyEvents: [{ type: { type: 'goal', text: 'Goal' }, scoringPlay: true, clock: { displayValue: "12'" }, team: { displayName: 'Levante' }, participants: [{ athlete: { displayName: 'Carlos Álvarez' } }] },
      { type: { type: 'yellow-card', text: 'Yellow Card' }, clock: { displayValue: "30'" }, team: { displayName: 'Athletic Club' }, participants: [{ athlete: { displayName: 'Oihan Sancet' } }] },
      { type: { type: 'substitution', text: 'Substitution' }, clock: { displayValue: "60'" }, team: { displayName: 'Athletic Club' }, participants: [{ athlete: { displayName: 'Nico Williams' } }, { athlete: { displayName: 'Iñaki Williams' } }] }],
    boxscore: { teams: [{ team: { displayName: 'Levante' }, statistics: [{ name: 'possessionPct', displayValue: '58' }, { name: 'totalShots', displayValue: '14' }, { name: 'shotsOnTarget', displayValue: '6' }, { name: 'wonCorners', displayValue: '9' }, { name: 'yellowCards', displayValue: '0' }] },
      { team: { displayName: 'Athletic Club' }, statistics: [{ name: 'possessionPct', displayValue: '42' }, { name: 'totalShots', displayValue: '9' }, { name: 'shotsOnTarget', displayValue: '3' }, { name: 'wonCorners', displayValue: '1' }, { name: 'yellowCards', displayValue: '1' }] }],
      form: [{ team: { displayName: 'Levante' }, events: [{ gameResult: 'W', score: '2-0' }, { gameResult: 'D', score: '1-1' }, { gameResult: 'L', score: '0-1' }] }] },
    headToHeadGames: [{ team: { id: '1', displayName: 'Levante' }, events: [{ id: 'g1', gameDate: '2025-03-01T20:00Z', homeTeamId: '1', score: '1-2', leagueName: 'LaLiga', opponent: { displayName: 'Athletic Club' } }] }],
    rosters: [{ homeAway: 'home', team: { id: '185' }, formation: '4-4-2', roster: [{ starter: true, jersey: '1', athlete: { id: '1001', displayName: 'Andrés Fernández' }, position: { abbreviation: 'G' }, formationPlace: '1' }, { starter: false, jersey: '20', athlete: { id: '1002', displayName: 'Roger Brugué' }, position: { abbreviation: 'F' } }] },
      { homeAway: 'away', formation: '4-2-3-1', roster: [{ starter: true, jersey: '13', athlete: { displayName: 'Julen Agirrezabala' }, position: { abbreviation: 'G' }, formationPlace: '1' }, { starter: true, jersey: '11', athlete: { displayName: 'Iñaki Williams' }, position: { abbreviation: 'F' }, subbedOut: true, formationPlace: '9' }] }],
    gameInfo: { venue: { fullName: 'Estadio Ciutat de València', address: { city: 'Valencia', country: 'España' } }, attendance: 21000, officials: [{ displayName: 'Mateu Lahoz', position: { displayName: 'Referee' } }] } });
  await page.route('https://site.api.espn.com/**', route => scoreOffline ? route.abort() : route.fulfill({ json: route.request().url().includes('scoreboard') ? { events: [matchFixture()] } : matchSummary() }));
  await page.goto(base + '/#/admin/evento');
  await page.getByRole('heading', { name: 'Crear evento', exact: true }).waitFor();
  await page.getByLabel('Nombre del evento', { exact: true }).fill('Levante vs Athletic');
  await page.getByLabel('Fecha y hora', { exact: false }).fill('2026-11-30T13:00');
  await page.getByLabel('O pega el enlace HTTPS de la portada', { exact: true }).fill('https://example.com/match.jpg');
  await page.getByRole('button', { name: 'Sports One', exact: true }).click();
  await page.getByLabel('Enlace del partido en Google', { exact: false }).fill('https://share.google/RSJmsOE0s8wgQUT3n');
  await page.getByRole('button', { name: 'Comprobar partido', exact: true }).click();
  await page.getByText(/^Partido: Levante – Athletic Club · 30 nov.* · 2 – 1 · En juego · 74′ · Resultados: ESPN$/).waitFor();
  // A link that is not recognised can be replaced by choosing the match from ESPN's list for that date.
  await page.getByRole('button', { name: 'Elegir el partido de la lista', exact: true }).click();
  await page.getByLabel('Buscar en ESPN', { exact: false }).fill('athletic');
  await page.locator('.match-option', { hasText: 'Levante – Athletic Club' }).click();
  await page.getByText(/^Partido elegido: Levante – Athletic Club · 30 nov/).waitFor();
  assert.equal(await page.getByLabel('Enlace del partido en Google', { exact: false }).inputValue(), 'https://share.google/RSJmsOE0s8wgQUT3n');
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published.events.some(e => e.matchId === '401882870'));
  await page.locator('.nav a').filter({hasText:'Inicio'}).click();
  await page.locator('.event-card:not(.live-rail *) [data-match-id]').getByText('2 – 1 · En juego · 74′',{exact:true}).waitFor();
  await page.locator('.event-card:not(.live-rail *) .card-viewers b').getByText('0',{exact:true}).waitFor();
  const cardPosition=await page.locator('.event-card:not(.live-rail *)').evaluate(c => {const a=c.querySelector('.art').getBoundingClientRect(),b=c.querySelector('.card-viewers').getBoundingClientRect();return {right:a.right-b.right,top:b.top-a.top};});
  assert.ok(Math.abs(cardPosition.right-8)<1.5);assert.ok(Math.abs(cardPosition.top-8)<1.5);
  await page.locator('.event-card:not(.live-rail *)').click();
  await page.locator('#player:not([hidden])').waitFor();
  // An event with a match link stays in the page: the match's information, statistics and line-ups under the video.
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), undefined);
  assert.equal(await page.locator('#player-title').textContent(),'Levante vs Athletic');
  await page.locator('#match-center .mc-board').waitFor();
  assert.match(await page.locator('.mc-board').textContent(), /Levante.*2 – 1.*En juego · 74′.*Athletic Club/);
  // The administrator gets «Seleccionar canal» at the end of the event's page, with a channel search.
  assert.match(await page.locator('.mc-events').textContent(), /12'.*Carlos Álvarez.*Gol.*30'.*Oihan Sancet.*Tarjeta amarilla.*60'.*Nico Williams.*Sale Iñaki Williams/);
  // General: timeline with the goal and the card on each side, key figures as donuts and the icon row, form.
  assert.equal(await page.locator('.mc-line-row.home .mc-mark.goal').count(), 1);
  assert.equal(await page.locator('.mc-line-row.away .mc-mark.yellow').count(), 1);
  assert.match(await page.locator('.mc-gauges').textContent(), /Posesión58%42%.*Tiros149.*Tiros a puerta63/);
  assert.match(await page.locator('.mc-icons').textContent(), /9.*0.*0.*6.*14.*3.*9.*1.*0.*1/);
  assert.match(await page.locator('.mc-forms').textContent(), /Levante.*VED/);
  assert.match(await page.locator('.mc-facts').textContent(), /LaLiga.*Estadio Ciutat de València.*Valencia, España.*21\.000.*Mateu Lahoz/);
  const screen = await page.evaluate(() => { const v = document.querySelector('.player-screen').getBoundingClientRect(), m = document.querySelector('#match-center').getBoundingClientRect(); return { below: m.top >= v.bottom - 1, ratio: v.width / v.height }; });
  assert.ok(screen.below, 'the match is under the video'); assert.ok(Math.abs(screen.ratio - 16 / 9) < 0.05);
  // The administrator gets a channel picker with a name search at the end of the event page.
  await page.locator('.event-admin').getByRole('button', { name: /^Seleccionar canal/ }).click();
  await page.locator('.event-admin').getByPlaceholder('Buscar canal por nombre').fill('One');
  await page.locator('.event-admin .channel-options').getByRole('button', { name: /Sports One/ }).waitFor();
  await page.evaluate(() => { document.querySelector('.player').scrollTop = 0; });
  await page.getByRole('tab', { name: 'Estadísticas' }).click();
  assert.match(await page.locator('.mc-stats').textContent(), /58%.*Posesión.*42%.*14.*Tiros.*9.*6.*Tiros a puerta.*3/);
  await page.getByRole('tab', { name: 'Estadísticas' }).press('ArrowRight');
  assert.equal(await page.getByRole('tab', { name: 'Alineaciones' }).getAttribute('aria-selected'), 'true');
  // Both elevens on one pitch (home from the top goal, away from the bottom one), then the benches.
  assert.match(await page.locator('.mc-pitch').textContent(), /Levante4-4-2.*1 Andrés Fernández.*Iñaki Williams.*Athletic Club4-2-3-1$/);
  assert.equal(await page.locator('.mc-half').count(), 2);
  assert.equal(await page.locator('.mc-man', { hasText: 'Iñaki Williams' }).locator('.mc-badge.out').count(), 1);
  assert.match(await page.locator('.mc-lineups').textContent(), /Suplentes · Levante.*20Roger Brugué/);
  let playerStatRequests = 0;
  await page.route('https://sports.core.api.espn.com/v2/sports/soccer/leagues/**', route => {
    playerStatRequests++;
    const season = route.request().url().includes('/seasons/2026/');
    return route.fulfill({ json: { splits: { categories: [{ stats: [
      { name: 'minutes', value: season ? 800 : 74, displayValue: season ? '800' : '74' },
      { name: 'totalGoals', value: season ? 7 : 1, displayValue: season ? '7' : '1' },
    ] }] } } });
  });
  assert.equal(playerStatRequests, 0, 'Player statistics are only requested on selection');
  await page.getByRole('button', { name: 'Ver estadísticas de Andrés Fernández', exact: true }).click();
  const playerCard = page.getByRole('dialog', { name: 'Estadísticas de Andrés Fernández', exact: true });
  await playerCard.getByRole('heading', { name: 'Este partido', exact: true }).waitFor();
  await playerCard.locator('.mc-player-section').filter({hasText:'En la competición'}).getByText('800', {exact:true}).waitFor();
  await playerCard.locator('.mc-player-section').filter({hasText:'Este partido'}).getByText('74', {exact:true}).waitFor();
  assert.equal(playerStatRequests, 2);
  await mkdir('tools/ui-artifacts', {recursive:true});
  await page.screenshot({path:'tools/ui-artifacts/player-statistics.png'});
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Ver estadísticas de Roger Brugué', exact: true }).click();
  const subCard = page.getByRole('dialog', { name: 'Estadísticas de Roger Brugué', exact: true });
  await subCard.locator('.mc-player-section').filter({hasText:'En la competición'}).getByText('800', {exact:true}).waitFor();
  await subCard.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('tab', { name: 'H2H' }).click();
  assert.match(await page.locator('.mc-h2h').textContent(), /2025.*LaLiga.*Levante.*1 – 2.*Athletic Club/);
  await page.getByRole('tab', { name: 'General' }).click();
  assert.equal(await page.locator('#player [data-match-id]').count(),0);
  // Scrolling or tapping the match data does not bring back the player controls over the video.
  await page.evaluate(() => document.querySelector('#player').classList.add('idle'));
  const board = await page.locator('#match-center').boundingBox();
  await page.mouse.move(board.x + 20, board.y + 20);
  await page.mouse.move(board.x + 40, board.y + 60);
  await page.getByRole('tab', { name: 'Estadísticas' }).click();
  await page.getByRole('tab', { name: 'General' }).click();
  assert.equal(await page.evaluate(() => document.querySelector('#player').classList.contains('idle')), true, 'the match panel woke the controls');
  // No «En directo» label: the controls take its place, beside the title on wide screens.
  assert.equal(await page.locator('#player .live-pill').count(), 0);
  for(const viewport of [{width:390,height:844},{width:844,height:390},{width:1280,height:900}]){
    await page.setViewportSize(viewport);
    const pos=await page.evaluate(() => {const root=document.querySelector('#player'),bar=root.querySelector('.player-toolbar'),title=root.querySelector('#player-title');return {bar:bar.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON(),right:root.querySelector('.player-screen').getBoundingClientRect().right,padding:parseFloat(getComputedStyle(root.querySelector('.player-top')).paddingRight),first:bar.firstElementChild.id};});
    assert.equal(pos.first,'player-viewers');assert.ok(Math.abs(pos.bar.right-(pos.right-pos.padding))<2);
    if (viewport.width > 720) assert.ok(pos.bar.top < pos.title.bottom && pos.bar.left >= pos.title.right, `Controls not beside the title: ${JSON.stringify(pos)}`);
    else assert.ok(pos.bar.top >= pos.title.bottom - 1 && pos.bar.top <= 70, `Controls too low: ${pos.bar.top}`);
  }
  await page.setViewportSize(fullCatalogViewport);
  scoreFinished = true;
  await page.clock.fastForward(31000);
  await page.locator('.event-card:not(.live-rail *) [data-match-id]').getByText('2 – 1 · Finalizado', { exact: true }).waitFor();
  assert.equal(await page.locator('#player-title').textContent(),'Levante vs Athletic');
  // Cards under an open player are not counted again (Firestore quota): they keep their number.
  assert.equal(await page.locator('.event-card:not(.live-rail *) .card-viewers b').first().textContent(),'0');
  scoreOffline = true;
  await page.clock.fastForward(31000);
  await page.locator('.event-card:not(.live-rail *) [data-match-id]').getByText('Marcador no disponible', { exact: true }).waitFor();
  assert.equal(await page.locator('#player [data-match-id]').count(),0);
  // Grace is kept across a page reload and an API outage. Expiring a card keeps admin data.
  const finishRegistry=await page.evaluate(() => JSON.parse(localStorage.getItem('calamar-match-finished-v1')));
  const graceEnd=finishRegistry['401882870']+300000;
  await page.goto(base + '/?expiry=1#/inicio');
  await page.locator('.event-card:not(.live-rail *)').waitFor();
  const remaining=graceEnd-await page.evaluate(() => Date.now());
  assert.ok(remaining>1500);
  await page.clock.fastForward(remaining-1500);
  assert.equal(await page.locator('.event-card:not(.live-rail *)').count(),1);
  await page.clock.fastForward(1501);
  await page.waitForFunction(() => !document.querySelector('.event-card:not(.live-rail *)'));
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('catalog')).events.length),1);
  scoreOffline=false;scoreFinished=false;
  await page.clock.fastForward(31000);
  await page.locator('.event-card:not(.live-rail *)').waitFor();
  // Every event card opens, including the second item of a rail (map's index is not a picker).
  await page.evaluate(() => {
    const c=JSON.parse(sessionStorage.getItem('catalog'));
    c.events.push({ ...c.events[0], id:'zz-other-event', name:'Otro partido', featured:false, matchUrl:'', matchId:'', matchDate:'' });
    sessionStorage.setItem('catalog',JSON.stringify(c));
  });
  await page.goto(base + '/?regression=2#/inicio');
  await page.locator('.event-card:not(.live-rail *)').filter({hasText:'Otro partido'}).click();
  assert.equal(await page.locator('#player-title').textContent(),'Otro partido');
  assert.equal(await page.locator('#player-refresh').count(), 0, 'no Refrescar button in the player');
  assert.equal(await page.locator('#player-share svg').count(), 1, 'sharing is an icon');
  assert.equal(await page.locator('.player-bottom #ctl-full').count(), 1, 'full screen is in the bottom controls');
  assert.equal(await page.locator('#match-center').isHidden(), true);
  // Films and series: hidden in the menu until the administrator switches them on.
  const library = { attribution: 'Datos e imágenes de TMDB.', sections: {
    movies: [{ id: 'mavatar', kind: 'movie', title: 'Avatar', year: 2009, file: 'Avatar.mp4', url: 'https://calamarmenciano.com/PELIS/Avatar.mp4', status: 'matched', trend: 1,
      tmdb: { title: 'Avatar', titleLogo: 'https://image.tmdb.org/t/p/w500/TestAvatar.png', year: 2009, overview: 'En el planeta Pandora…', genres: ['Ciencia ficción'], rating: 7.6, votes: 30000, runtime: 162, cast: [{ name: 'Sam Worthington', character: 'Jake Sully' }], poster: '', backdrop: '' } },
      { id: 'mtorrente', kind: 'movie', title: 'Torrente', year: 1998, file: 'Torrente.mp4', url: 'https://lulustream.com/torrente1998', status: 'matched', tmdb: { title: 'Torrente', genres: ['Comedia', 'Terror'] } }],
    series: [{ id: 'spaco', kind: 'tv', title: 'Los hombres de Paco', folder: 'Los Hombres de Paco', status: 'matched', tmdb: { title: 'Los hombres de Paco', titleLogo: 'https://image.tmdb.org/t/p/w500/NoSuchLogo.png', overview: 'Comisaría', genres: ['Comedia'] }, skip: { intro: [30, 90], credits: 40 },
      episodes: [{ id: 'e1001', season: 10, episode: 1, name: 'Vuelta a empezar', url: 'https://www.googleapis.com/drive/v3/files/fE1001?alt=media&key=AIzaTEST' }, { id: 'e1002', season: 10, episode: 2, url: 'https://www.googleapis.com/drive/v3/files/fE1002?alt=media&key=AIzaTEST' }] }],
    documentaries: [] } };
  // The library comes from Firestore (index + parts), published by the admin page; no hosting involved.
  const libraryDocs = { index: { sections: { movies: 1, series: 1, documentaries: 1 }, attribution: library.attribution },
    'movies-0': { items: library.sections.movies }, 'series-0': { items: library.sections.series }, 'documentaries-0': { items: [] } };
  await page.route('https://image.tmdb.org/t/p/w500/TestAvatar.png', route => route.fulfill({ path: 'web/assets/calamar-menciano-tv.png' }));
  await page.route('https://firestore.googleapis.com/v1/projects/menciamedia/databases/(default)/documents/calamarLibrary/**', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    let published;
    try { published = await page.evaluate(() => window.__libraryParts || null); }
    catch (error) {
      // A background catalog request can be overtaken by a full navigation in this test.
      if (!/Execution context was destroyed|Cannot find context with specified id/.test(error.message)) throw error;
      await route.abort().catch(() => {});
      return;
    }
    const doc = published ? (name === 'index' ? published.index : published.parts[name]) : libraryDocs[name];
    return doc ? route.fulfill({ json: { fields: { json: { stringValue: JSON.stringify(doc) } } } }) : route.fulfill({ status: 404, json: {} });
  });
  assert.equal(await page.locator('.nav a', { hasText: 'Películas' }).isHidden(), true);
  // While hidden for everyone, the administrator signed in on this browser still sees it, with a note.
  await page.evaluate(() => window.__authWatchers.forEach((w) => w({ email: 'admin@example.com' })));
  await page.waitForFunction(() => !document.querySelector('.nav a[href="#/peliculas"]').hidden);
  await page.evaluate(() => { location.hash = '#/peliculas'; });
  await page.getByText('Oculto para los usuarios: solo lo ves tú, como administrador.', { exact: false }).waitFor();
  await page.evaluate(() => window.__authWatchers.forEach((w) => w({ email: 'otra@example.com' })));
  await page.getByText('Películas no está disponible ahora.').waitFor();
  assert.equal(await page.locator('.nav a', { hasText: 'Películas' }).isHidden(), true);
  await page.evaluate(() => window.__authWatchers.forEach((w) => w(null)));
  await page.goto(base + '/#/admin/biblioteca');
  await page.getByRole('heading', { name: 'Pelis y series', exact: true }).waitFor();
  await page.locator('.library-item').filter({ hasText: 'Avatar (2009)' }).waitFor();
  // The isolated administrator publication automatically repairs existing LuluStream pages.
  await page.getByText(/Hecho: .*enlaces de LuluStream corregidos automáticamente a luplaylu\.com\/d\//).waitFor();
  const migrateLulu = page.getByRole('button', { name: 'Corregir enlaces de LuluStream (/d/)', exact: true });
  await migrateLulu.click();
  await page.getByText(/Todos los enlaces de LuluStream ya están en luplaylu\.com\/d\//).waitFor();
  // The administrator searches TMDB, chooses a title and pastes its LuluStream link; series season by season.
  await page.route('https://api.themoviedb.org/3/**', route => {
    const path = new URL(route.request().url()).pathname;
    const missing = ['Zzzz desconocida', 'Serie pendiente', 'Documental pendiente'].includes(new URL(route.request().url()).searchParams.get('query'));
    const body = missing ? { results: [] } : path.endsWith('/movie/9001') ? { title: 'Documental identificado', release_date: '2020-01-01', genres: [{ name: 'Documental' }] }
      : path.endsWith('/tv/9999') ? { name: 'Serie identificada', seasons: [{ season_number: 3, episode_count: 1 }] }
      : path.endsWith('/tv/9999/season/3') ? { episodes: [{ episode_number: 1, name: 'Capítulo conservado' }] }
      : path.endsWith('/search/movie') ? { results: [{ id: 76600, title: 'Avatar: El sentido del agua', release_date: '2022-12-14' }] }
      : path.endsWith('/search/tv') ? { results: [{ id: 4500, name: 'Los hombres de Paco', first_air_date: '2005-10-09' }] }
      : path.endsWith('/movie/76600') ? { title: 'Avatar: El sentido del agua', release_date: '2022-12-14', overview: 'Pandora otra vez', genres: [{ name: 'Ciencia ficción' }], credits: { cast: [] } }
      : path.endsWith('/tv/4500') ? { name: 'Los hombres de Paco', first_air_date: '2005-10-09', overview: 'Comisaría', seasons: [{ season_number: 1, name: 'Temporada 1', episode_count: 2 }, { season_number: 2, name: 'Temporada 2', episode_count: 1 }], credits: { cast: [] } }
      : path.endsWith('/tv/4500/season/1') ? { episodes: [{ episode_number: 1, name: 'Piloto' }, { episode_number: 2, name: 'Segundo' }] }
      : path.endsWith('/tv/4500/season/2') ? { episodes: [{ episode_number: 1, name: 'Vuelta' }] } : {};
    return route.fulfill({ json: body });
  });
  await page.getByText('Añadir un título con TMDB', { exact: true }).click();
  await page.getByLabel('Sección', { exact: true }).first().selectOption('movies');
  await page.getByLabel('Buscar en TMDB', { exact: true }).fill('Avatar');
  await page.locator('details').filter({ has: page.getByText('Añadir un título con TMDB', { exact: true }) }).getByRole('button', { name: 'Buscar en TMDB', exact: true }).click();
  await page.locator('.library-result', { hasText: 'Avatar: El sentido del agua' }).click();
  await page.getByLabel('Enlace del vídeo', { exact: false }).fill('https://lulustream.com/fld/h9vd4z179z');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByText(/^Enlace no válido/).waitFor(); // a folder link is refused
  await page.getByLabel('Enlace del vídeo', { exact: false }).fill('https://lulustream.com/abc123def456');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByText('Guardado y publicado.', { exact: true }).waitFor();
  let parts = await page.evaluate(() => window.__libraryParts);
  const added = parts.parts['movies-0'].items.find((m) => m.id === 'm76600');
  assert.deepEqual([added.url, added.luluUrl, added.tmdb.overview], ['https://luplaylu.com/d/abc123def456', 'https://luplaylu.com/d/abc123def456', 'Pandora otra vez']);
  // A series: the season picker, one link per episode; episodes without a link are left out.
  await page.getByLabel('Sección', { exact: true }).first().selectOption('series');
  await page.getByLabel('Buscar en TMDB', { exact: true }).fill('Paco');
  await page.locator('details').filter({ has: page.getByText('Añadir un título con TMDB', { exact: true }) }).getByRole('button', { name: 'Buscar en TMDB', exact: true }).click();
  await page.locator('.library-result', { hasText: 'Los hombres de Paco' }).click();
  await page.getByLabel('Título del capítulo 1', { exact: true }).fill('Piloto del catálogo');
  await page.getByLabel('Enlace del capítulo 1').fill('https://lulustream.com/paco1x01aaaa');
  await page.getByRole('button', { name: 'Guardar temporada', exact: true }).click();
  await page.getByText(/^Temporada 1 guardada y publicada: 1 capítulo con enlace/).waitFor();
  await page.getByLabel('Temporada', { exact: true }).selectOption('2');
  await page.getByLabel('Enlace del capítulo 1').fill('https://lulustream.com/paco2x01bbbb');
  await page.getByRole('button', { name: 'Guardar temporada', exact: true }).click();
  await page.getByText(/^Temporada 2 guardada y publicada/).waitFor();
  // The intro and credits times of the series, for «Saltar intro» and «Siguiente capítulo».
  await page.locator('summary', { hasText: 'Saltar intro y siguiente capítulo' }).click();
  await page.getByLabel('Intro desde', { exact: true }).fill('0:30');
  await page.getByLabel('hasta', { exact: true }).fill('1:45');
  await page.getByLabel('Créditos (duración)', { exact: true }).fill('50');
  await page.getByRole('button', { name: 'Guardar tiempos', exact: true }).click();
  await page.getByText(/^Guardado para toda la serie: intro de 0:30 a 1:45, «Siguiente capítulo» en los últimos 0:50\./).waitFor();
  await page.getByLabel('Tiempos para', { exact: true }).selectOption('season');
  await page.getByLabel('Intro desde', { exact: true }).fill('0:10');
  await page.getByLabel('hasta', { exact: true }).fill('0:05');
  await page.getByRole('button', { name: 'Guardar tiempos', exact: true }).click();
  await page.getByText('La intro tiene que acabar después de empezar.').waitFor();
  await page.getByLabel('hasta', { exact: true }).fill('1:00');
  await page.getByRole('button', { name: 'Guardar tiempos', exact: true }).click();
  await page.getByText(/^Guardado para la temporada 2: intro de 0:10 a 1:00/).waitFor();
  parts = await page.evaluate(() => window.__libraryParts);
  const paco = parts.parts['series-0'].items.find((m) => m.id === 's4500');
  assert.deepEqual(paco.episodes.map((e) => [e.season, e.episode, e.name, e.url]), [[1, 1, 'Piloto del catálogo', 'https://luplaylu.com/d/paco1x01aaaa'], [2, 1, 'Vuelta', 'https://luplaylu.com/d/paco2x01bbbb']]);
  assert.deepEqual(paco.skip, { intro: [30, 105], credits: 50, seasons: { 2: { intro: [10, 60], credits: 50 } } });
  // Published search is local and reopening the series shows its edited episode name.
  assert.equal(paco.episodes[0].sourceName, 'Piloto');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Buscar títulos publicados' }).fill('páco');
  assert.equal(await page.locator('.library-item').count(), 2);
  assert.equal(await page.locator('.library-item', { hasText: 'Los hombres de Paco' }).count(), 2);
  await page.getByLabel('Tipo de título').selectOption('movies');
  await page.getByText('No hay títulos publicados que coincidan.', { exact: true }).waitFor();
  await page.getByLabel('Tipo de título').selectOption('series');
  await page.locator('[data-library-id="s4500"]').getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByRole('button', { name: 'Editar enlaces y temporadas', exact: true }).click();
  await page.getByLabel('Título del capítulo 1', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Título del capítulo 1', { exact: true }).inputValue(), 'Piloto del catálogo');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByLabel('Tipo de título').selectOption('');
  await page.getByRole('searchbox', { name: 'Buscar títulos publicados' }).fill('');
  await page.locator('.library-item', { hasText: 'Avatar: El sentido del agua' }).getByRole('button', { name: 'Editar' }).click();
  await page.getByRole('button', { name: 'Editar enlaces y temporadas', exact: true }).click();
  assert.equal(await page.getByLabel('Enlace del vídeo', { exact: false }).inputValue(), 'https://luplaylu.com/d/abc123def456');
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  // Artwork is edited without asking TMDB; both uploaded images and HTTPS URLs persist.
  assert.equal(await page.getByRole('link', { name: 'Descargar app Android' }).getAttribute('href'), 'https://github.com/djyuanyo/Calamar-TV/releases/latest/download/Calamar-TV.apk');
  assert.equal(await page.locator('#download-app .download-app-icon svg').count(), 1);
  assert.equal(await page.locator('#download-app .download-app-arrow').count(), 1);
  assert.equal(await page.locator('#open-in-app').count(), 0);
  for (const id of ['m76600', 's4500']) {
    await page.locator(`[data-library-id="${id}"]`).getByRole('button', { name: 'Editar', exact: true }).click();
    await page.getByLabel('Enlace de carátula', { exact: true }).fill('https://img.example/poster.jpg');
    await page.getByLabel('Subir imagen de portada', { exact: true }).setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: await readFile('web/assets/calamar-menciano-tv.png') });
    await page.getByText('Imagen preparada. Pulsa Guardar cambios para publicarla.').waitFor();
    await page.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
    await page.getByText('Carátula y portada guardadas y publicadas.').waitFor();
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.locator(`[data-library-id="${id}"]`).getByRole('button', { name: 'Editar', exact: true }).click();
    assert.equal(await page.getByLabel('Enlace de carátula', { exact: true }).inputValue(), 'https://img.example/poster.jpg');
    assert.equal(await page.getByLabel('Enlace de imagen de portada', { exact: true }).inputValue(), '');
    assert.match(await page.getByRole('img', { name: 'Vista previa de imagen de portada', exact: true }).getAttribute('src'), /^data:image\/(png|jpeg|webp);base64,/);
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  }
  parts = await page.evaluate(() => window.__libraryParts);
  assert.equal(parts.parts['movies-0'].items.find(m => m.id === 'm76600').url, 'https://luplaylu.com/d/abc123def456');
  assert.equal(parts.parts['series-0'].items.find(m => m.id === 's4500').episodes.length, 2);
  // Or the LuluStream folders are read: Peliculas/ and Series/<Nombre>/Temporada N/, matched in TMDB.
  const luluFolders = { 0: { folders: [{ fld_id: 10, name: 'Películas' }, { fld_id: 20, name: 'Series' }] },
    10: { folders: [], files: [{ file_code: 'avatarlulu12', title: 'Avatar.El.sentido.del.agua.2022.1080p.mkv' }, { file_code: 'nadanada1234', title: 'Zzzz desconocida.mp4' }] },
    20: { folders: [{ fld_id: 21, name: 'Los hombres de Paco' }] }, 21: { folders: [{ fld_id: 22, name: 'Temporada 1' }] },
    22: { folders: [], files: [{ file_code: 'paco1x02cccc', title: 'Los hombres de Paco 1x02.mp4' }] } };
  await page.route('https://luluvido.com/api/**', route => route.fulfill({ json: { status: 200, msg: 'OK', result: luluFolders[new URL(route.request().url()).searchParams.get('fld_id')] || {} }, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.locator('summary', { hasText: 'Configuración' }).click();
  await page.getByLabel('Clave de LuluStream', { exact: true }).fill('clave1234567890');
  await page.getByRole('button', { name: 'Guardar clave de LuluStream', exact: true }).click();
  await page.getByText(/Clave de LuluStream guardada \(privada\)\. Carpetas: Películas, Series/).waitFor();
  await page.getByRole('button', { name: 'Leer carpetas de LuluStream', exact: true }).click();
  await page.getByText(/^Hecho: 0 películas y documentales y 1 serie \(1 capítulos\) publicados, y 1 sin ficha de TMDB/).waitFor();
  assert.match(await page.locator('.library-scan-report').textContent(), /Zzzz desconocida\.mp4: pendiente de identificar en TMDB/);
  assert.equal(await page.evaluate(() => window.__libraryParts.parts['movies-0'].items.some(item => item.title === 'Zzzz desconocida')), false);
  assert.ok(await page.evaluate(() => JSON.parse(window.__librarySettings.importState).pending.movies.some(item => item.title === 'Zzzz desconocida')));
  // Mixed folders preserve the film already on LuluStream and add a missing episode from Drive.
  await page.getByLabel('Clave de Google Drive',{exact:true}).fill('AIza'+'x'.repeat(35));
  await page.getByRole('button',{name:'Guardar clave de Google Drive',exact:true}).click();
  await page.getByText('Clave de Drive guardada. Se comprobará al leer una carpeta.').waitFor();
  const driveMovie='https://video.calamarmenciano.es/calamar-drive.php?id=avatar&v='+ 'A'.repeat(80);
  const driveEpisode='https://video.calamarmenciano.es/calamar-drive.php?id=paco103&v='+ 'A'.repeat(80);
  await page.route('https://calamarmenciano.es/calamar-drive.php',route=>{
    const id=new URLSearchParams(route.request().postData()).get('id');
    const data=id==='films'?{name:'Películas',files:[{title:'Avatar.El.sentido.del.agua.2022.mp4',link:driveMovie}]}:
      {name:'Los hombres de Paco',files:[{title:'1x01.mp4',link:driveMovie},{title:'1x03.mp4',link:driveEpisode}]};
    return route.fulfill({json:data,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  await page.getByLabel('Carpetas de Películas',{exact:true}).fill('https://drive.google.com/drive/folders/films');
  await page.getByLabel('Carpetas de Series',{exact:true}).fill('https://drive.google.com/drive/folders/paco');
  await page.getByRole('button',{name:'Buscar e importar carpetas',exact:true}).click();
  await page.getByText(/Hecho: 0 películas o documentales, 1 capítulos nuevos.*Omitidos: 1 títulos y 1 capítulos duplicados/).waitFor().catch(async error => {
    console.log('Mixed folder status', await page.locator('[role=status]').allTextContents());
    throw error;
  });
  let mixed=await page.evaluate(()=>window.__libraryParts);
  assert.equal(mixed.parts['movies-0'].items.find(m=>m.id==='m76600').url,'https://luplaylu.com/d/abc123def456');
  assert.equal(mixed.parts['series-0'].items.find(m=>m.id==='s4500').episodes.find(e=>e.season===1&&e.episode===3).url,driveEpisode);
  assert.equal(mixed.parts['series-0'].items.find(m=>m.id==='s4500').episodes.find(e=>e.season===1&&e.episode===1).url,'https://luplaylu.com/d/paco1x01aaaa');
  // The platform buttons are ordered, given a logo and hidden from the same page.
  await page.getByRole('heading', { name: 'Plataformas', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Guardar plataformas', exact: true }).waitFor();
  parts = await page.evaluate(() => window.__libraryParts);
  assert.equal(parts.parts['movies-0'].items.find((m) => m.id === 'm76600').url, 'https://luplaylu.com/d/abc123def456');
  assert.deepEqual(parts.parts['series-0'].items.find((m) => m.id === 's4500').episodes.map((e) => [e.season, e.episode, e.url]),
    [[1, 1, 'https://luplaylu.com/d/paco1x01aaaa'], [1, 2, 'https://luplaylu.com/d/paco1x02cccc'], [1, 3, driveEpisode], [2, 1, 'https://luplaylu.com/d/paco2x01bbbb']]);
  // Review queue: real hash pages, all three categories, and exact record URLs when name lookup fails.
  await page.evaluate((video) => {
    window.__libraryParts.parts['series-0'].items.push({ id: 'u-review-series', status: 'unmatched', kind: 'tv', title: 'Serie pendiente', folder: 'Serie pendiente',
      episodes: [{ id: 'u-review-e1', season: 3, episode: 1, url: 'https://luplaylu.com/d/episodiotest1' }] });
    window.__libraryParts.parts['documentaries-0'].items.push({ id: 'u-review-documentary', status: 'unmatched', kind: 'movie', title: 'Documental pendiente', url: video });
  }, driveMovie);
  await page.getByRole('link', { name: /^No identificadas/ }).click();
  assert.ok(page.url().endsWith('#/admin/biblioteca/no-identificadas'));
  await page.getByRole('heading', { name: 'No identificadas', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Todas · 6', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Películas · 3', exact: true }).click();
  assert.ok(page.url().endsWith('/no-identificadas/peliculas'));
  await page.getByRole('heading', { name: 'Películas · 3', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('nav[aria-label="No identificadas por tipo"] a[aria-current="page"]')?.textContent === 'Películas · 3');
  assert.equal(await page.getByRole('heading', { name: /^Series ·/ }).count(), 0);
  const pendingRow = page.locator('.library-item', { hasText: 'Zzzz desconocida' });
  await pendingRow.getByRole('button', { name: 'Buscar en TMDB', exact: true }).click();
  assert.equal(await page.getByLabel('Buscar su ficha en TMDB', { exact: true }).inputValue(), 'Zzzz desconocida');
  await page.locator('.library-editor').getByText(/^Sin resultados/).waitFor();
  await page.getByLabel('Buscar su ficha en TMDB', { exact: true }).fill('https://www.themoviedb.org/movie/76600-avatar-the-way-of-water?language=es-ES');
  await page.locator('.library-editor').getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.locator('.library-editor .library-result', { hasText: 'Avatar: El sentido del agua' }).click();
  await page.getByText(/«Zzzz desconocida» es ahora «Avatar: El sentido del agua», con su vídeo/).waitFor();
  parts = await page.evaluate(() => window.__libraryParts);
  assert.equal(parts.parts['movies-0'].items.some((m) => m.id === 'unadanada1234'), false);
  assert.equal(parts.parts['movies-0'].items.find((m) => m.id === 'm76600').url, 'https://luplaylu.com/d/nadanada1234');
  assert.equal(await page.getByLabel('Enlace del vídeo', { exact: false }).inputValue(), 'https://luplaylu.com/d/nadanada1234');
  await page.getByRole('link', { name: 'Películas · 2', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('link', { name: 'Series · 2', exact: true }).click();
  await page.getByRole('heading', { name: 'Series · 2', exact: true }).waitFor();
  await page.locator('.library-item', { hasText: 'Serie pendiente' }).getByRole('button', { name: 'Buscar en TMDB', exact: true }).click();
  await page.locator('.library-editor').getByText(/^Sin resultados/).waitFor();
  await page.getByLabel('Buscar su ficha en TMDB', { exact: true }).fill('https://www.themoviedb.org/tv/9999-serie-identificada');
  await page.locator('.library-editor').getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.locator('.library-editor .library-result', { hasText: 'Serie identificada' }).click();
  await page.getByText(/«Serie pendiente» es ahora «Serie identificada»/).waitFor();
  parts = await page.evaluate(() => window.__libraryParts);
  assert.equal(parts.parts['series-0'].items.some((m) => m.id === 'u-review-series'), false);
  assert.equal(parts.parts['series-0'].items.find((m) => m.id === 's9999').episodes[0].url, 'https://luplaylu.com/d/episodiotest1');
  await page.getByRole('link', { name: 'Series · 1', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('link', { name: 'Documentales · 1', exact: true }).click();
  await page.getByRole('heading', { name: 'Documentales · 1', exact: true }).waitFor();
  await page.locator('.library-item', { hasText: 'Documental pendiente' }).getByRole('button', { name: 'Buscar en TMDB', exact: true }).click();
  await page.getByLabel('Buscar su ficha en TMDB', { exact: true }).fill('https://www.themoviedb.org/movie/9001-documental-identificado');
  await page.locator('.library-editor').getByRole('button', { name: 'Buscar', exact: true }).click();
  await page.locator('.library-editor .library-result', { hasText: 'Documental identificado' }).click();
  await page.getByText(/«Documental pendiente» es ahora «Documental identificado»/).waitFor();
  parts = await page.evaluate(() => window.__libraryParts);
  assert.equal(parts.parts['documentaries-0'].items[0].url, driveMovie);
  await page.getByRole('link', { name: 'Documentales · 0', exact: true }).waitFor();
  await page.getByText('No quedan títulos sin identificar en esta sección.', { exact: true }).waitFor();
  await page.getByRole('link', { name: 'Volver a Pelis y series', exact: true }).click();
  await page.getByRole('heading', { name: 'Pelis y series', exact: true }).waitFor();
  await page.getByLabel('Mostrar Películas, Series y Documentales a los usuarios (web y app)').check();
  await page.waitForFunction(() => window.__published.libraryVisible === true);
  // Reset only the library fixture; keep the event-publication state used by later checks.
  await page.evaluate(async () => { window.__libraryParts = null; await (await import('./library.js')).fetchLibrary({ fresh: true }); });
  await page.goto(base + '/#/');
  await page.locator('.nav a', { hasText: 'Películas' }).click();
  // Category drop-down (TMDB genres of the section) next to the section search; no channels search here.
  await page.locator('.poster-card').first().waitFor();
  assert.equal(await page.locator('#search').isHidden(), true, 'the channels and events search is hidden in the library');
  // Netflix-style rows without filters: today's picks and the genre rows, under «Todas las categorías».
  await page.getByRole('heading', { name: 'Recomendaciones de hoy para ti', exact: true }).waitFor();
  assert.ok(await page.locator('.browse-rail').count() > 0);
  assert.equal(await page.getByText('Colección de terror', { exact: true }).count(), 0);
  await page.getByLabel('Categoría', { exact: true }).selectOption('Terror');
  assert.deepEqual(await page.locator('.poster-card .name').allTextContents(), ['Torrente']);
  await page.getByLabel('Categoría', { exact: true }).selectOption('');
  await page.locator('.top-rail').waitFor();
  assert.equal(await page.getByText('Según TMDB', { exact: true }).count(), 0);
  assert.equal(await page.locator('main').getByText(/Datos e imágenes de TMDB/).count(), 0);
  await page.getByRole('button', { name: 'Créditos', exact: true }).click();
  const creditDialog = page.getByRole('dialog', { name: 'Créditos' });
  await creditDialog.getByText(/Este producto usa la API de TMDB/).waitFor();
  await creditDialog.getByRole('img', { name: 'The Movie Database (TMDB)' }).waitFor();
  await creditDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await creditDialog.waitFor({ state: 'hidden' });
  await page.getByLabel('Categoría', { exact: true }).selectOption('Ciencia ficción');
  assert.equal(await page.locator('.poster-card').count(), 1);
  await page.getByLabel('Categoría', { exact: true }).selectOption('');
  // A LuluStream video always plays in our player, through the hosting (LuluStream only serves who opened
  // its page). hls.js (from its CDN, blocked here) is replaced by a stand-in whose list fails, to see that a
  // failure shows our message with «Reintentar» and never LuluStream's player.
  await page.evaluate(() => {
    window.Hls = class {
      static isSupported() { return true; }
      static Events = { ERROR: 'hlsError' };
      on(name, handler) { if (name === 'hlsError') this.failed = handler; }
      loadSource(url) { window.__hlsSource = url; setTimeout(() => this.failed?.('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 502 }, url }), 50); }
      attachMedia() {} destroy() {} stopLoad() {} startLoad() {}
      get levels() { return []; }
    };
  });
  await page.locator('.poster-card', { hasText: 'Torrente' }).first().click();
  assert.equal(await page.locator('main').getByRole('button', { name: 'Descargar', exact: true }).count(), 0);
  assert.equal(await page.locator('main').getByText(/Datos e imágenes de TMDB/).count(), 0);
  await page.getByRole('button', { name: '▶ Reproducir', exact: true }).click();
  await page.locator('#player-status').getByRole('button', { name: '↻ Reintentar' }).waitFor();
  assert.equal(await page.evaluate(() => window.__hlsSource), 'https://calamarmenciano.es/calamar-lulu.php?code=torrente1998&hls=1');
  assert.equal(await page.locator('#player iframe').count(), 0);
  const retryMovie = page.locator('#player-status').getByRole('button', { name: '↻ Reintentar' });
  const movieReport = page.getByRole('dialog', { name: 'Avisar de un fallo de reproducción' });
  assert.equal(await movieReport.isVisible(), false, 'a movie error must not block other player controls');
  await retryMovie.click();
  const reportButton = page.locator('#player-status').getByRole('button', { name: 'Avisar al administrador' });
  await reportButton.click();
  await movieReport.getByText(/fallo en «Torrente/).waitFor();
  await movieReport.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await movieReport.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.locator('.nav a', { hasText: 'Películas' }).click();
  await page.locator('.poster-card').first().waitFor();
  await page.locator('.poster-card', { hasText: 'Avatar' }).first().click();
  await page.getByRole('heading', { name: 'Avatar', exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.title-logo')?.naturalWidth > 0);
  assert.equal(await page.locator('.title-body h1').textContent(), '');
  assert.match(await page.locator('.library-facts').textContent(), /2009 · 162 min · Ciencia ficción/);
  await page.getByRole('tab', { name: 'Detalles' }).click();
  assert.match(await page.locator('.cast-list').textContent(), /Sam Worthington/);
  await page.locator('.title-panel').getByText(/★ 7,6/).waitFor();
  // Simulate an iPhone media element that freezes at minute 15 without reporting an error.
  await page.evaluate(() => {
    const video = document.getElementById('video');
    let address = '', position = 0;
    window.__avatarLoads = 0;
    Object.defineProperties(video, {
      paused: { configurable: true, get: () => false },
      duration: { configurable: true, get: () => 9720 },
      currentTime: { configurable: true, get: () => position, set: value => { position = value; } },
      src: { configurable: true, get: () => address, set: value => {
        address = value;
        window.__avatarLoads++;
        queueMicrotask(() => video.dispatchEvent(new Event('loadedmetadata')));
      } },
    });
    video.load = () => { address = ''; position = 0; };
    video.play = async () => { video.dispatchEvent(new Event('playing')); };
  });
  await page.getByRole('button', { name: '▶ Reproducir', exact: true }).click();
  await page.locator('#player:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-title').textContent(), 'Avatar');
  await page.waitForFunction(() => window.__audienceTargets().includes('l:mavatar')
    && window.__privateHistory.some(record => record.target === 'l:mavatar' && record.uid === 'admin-fixture'));
  assert.ok(page.url().endsWith('#/peliculas/mavatar/ver'));
  assert.equal(await page.locator('#ctl-multi').isVisible(),false);
  await page.waitForFunction(() => document.getElementById('video').src === 'https://calamarmenciano.com/PELIS/Avatar.mp4');
  // Films are not live: no «En directo» pill or live button, whatever the stream says.
  await page.evaluate(() => document.getElementById('video').dispatchEvent(new Event('durationchange')));
  assert.equal(await page.locator('#player .live-pill').count(), 0);
  await page.waitForFunction(() => document.fullscreenElement?.id === 'player');
  await page.evaluate(() => {
    const video = document.getElementById('video');
    video.currentTime = 900;
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('waiting'));
  });
  await page.clock.fastForward(30000);
  await page.getByText('El vídeo se ha cortado. Reconectando…').waitFor();
  await page.clock.fastForward(2000);
  await page.waitForFunction(() => window.__avatarLoads === 2 && document.getElementById('video').currentTime === 900);
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.waitForFunction(() => location.hash === '#/peliculas/mavatar');
  await page.waitForFunction(() => !window.__audienceTargets().includes('l:mavatar'));
  await page.evaluate(() => {
    const video = document.getElementById('video');
    for (const name of ['paused', 'duration', 'currentTime', 'src', 'load', 'play']) delete video[name];
  });
  const youtubeEmbed = 'https://www.youtube-nocookie.com/embed/12345678901?playsinline=1&rel=0';
  const youtubeWatch = 'https://www.youtube.com/watch?v=12345678901';
  const refreshLibrary = () => page.evaluate(async () => (await import('./library.js')).fetchLibrary({ fresh: true }));
  library.sections.movies.push({ id: 'myoutube', kind: 'movie', title: 'Vídeo de YouTube', url: 'https://youtu.be/12345678901' });
  let youtubeReferer;
  await page.route(youtubeEmbed, async route => {
    youtubeReferer = await route.request().headerValue('referer');
    await route.fulfill({ contentType: 'text/html', body: '<p>Reproductor de YouTube</p>' });
  });
  await refreshLibrary();
  await page.goto(base + '/#/peliculas/myoutube');
  await page.getByRole('button', { name: '▶ Reproducir', exact: true }).click();
  await page.frameLocator('#player-frame').getByText('Reproductor de YouTube').waitFor();
  assert.equal(youtubeReferer, base + '/');
  assert.equal(await page.getByRole('link', { name: 'Abrir en YouTube' }).getAttribute('href'), youtubeWatch);
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.waitForFunction(() => location.hash === '#/peliculas/myoutube');
  library.sections.movies.pop();
  await refreshLibrary();
  await page.locator('.nav a', { hasText: 'Series' }).click();
  await page.locator('.poster-card', { hasText: 'Los hombres de Paco' }).first().click();
  // A series' page as on Netflix: «Reproducir» the first episode, the tabs, and the season drop-down.
  await page.waitForFunction(() => document.querySelector('.title-body h1')?.textContent === 'Los hombres de Paco');
  assert.equal(await page.getByLabel('Temporada', { exact: true }).inputValue(), '10');
  await page.getByRole('button', { name: '▶ Reproducir T10:E1', exact: true }).waitFor();
  assert.equal(await page.locator('main').getByRole('button', { name: /Descargar/ }).count(), 0);
  await page.getByRole('tab', { name: 'Extras' }).click();
  await page.getByText('Este título no tiene tráiler en español.').waitFor();
  await page.getByRole('tab', { name: 'Sugerencias' }).click();
  await page.getByRole('tab', { name: 'Episodios' }).click();
  // An episode opens its own page (its name, or «Capítulo N» without one, and synopsis) with the play button.
  assert.equal(await page.locator('.episode b').nth(1).textContent(), 'Capítulo 2');
  await page.locator('.episode', { hasText: 'Vuelta a empezar' }).click();
  await page.getByRole('heading', { name: 'Vuelta a empezar', exact: true }).waitFor();
  assert.ok(page.url().endsWith('#/series/spaco/capitulo/e1001'));
  assert.equal(await page.locator('#player').isHidden(), true);
  await page.getByRole('button', { name: '▶ Reproducir', exact: true }).click();
  await page.locator('#player:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-title').textContent(), 'Los hombres de Paco · T10 · Vuelta a empezar');
  assert.equal(await page.locator('#player-share').isHidden(), true, 'films and episodes are not shared');
  // «Saltar intro» during the series' intro; «Siguiente capítulo» with its count during the credits.
  await page.evaluate(() => { const v = document.getElementById('video'); let t = 40;
    Object.defineProperty(v, 'currentTime', { configurable: true, get: () => t, set: (x) => { t = x; } });
    Object.defineProperty(v, 'duration', { configurable: true, get: () => 2400 });
    v.dispatchEvent(new Event('timeupdate')); });
  await page.getByRole('button', { name: 'Saltar intro', exact: true }).click();
  assert.equal(await page.evaluate(() => document.getElementById('video').currentTime), 90);
  assert.equal(await page.locator('#player-skip-intro').isHidden(), true);
  await page.evaluate(() => { const v = document.getElementById('video'); v.currentTime = 2370; v.dispatchEvent(new Event('timeupdate')); });
  assert.equal(await page.locator('#player-next').textContent(), 'Siguiente capítulo · 10');
  await page.getByRole('button', { name: 'Seguir viendo los créditos' }).click();
  assert.equal(await page.locator('#player-next').isHidden(), true);
  await page.evaluate(() => { const v = document.getElementById('video'); delete v.currentTime; delete v.duration; });
  // When it ends the next episode starts by itself.
  await page.evaluate(() => document.getElementById('video').dispatchEvent(new Event('ended')));
  await page.waitForFunction(() => document.getElementById('player-title').textContent === 'Los hombres de Paco · T10 · Capítulo 2');
  assert.ok(page.url().endsWith('#/series/spaco/ver/e1002'));
  await page.waitForFunction(() => document.getElementById('video').src === 'https://www.googleapis.com/drive/v3/files/fE1002?alt=media&key=AIzaTEST');
  // A series counts in the statistics as itself (all its episodes), without «people watching» in its player.
  await page.waitForFunction(() => window.__visits.some(([, key]) => key.startsWith('l_')));
  assert.equal(await page.locator('#player-viewers').isHidden(), true);
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  // «Continuar viendo» heads the home page (after «Eventos En Directo», the first row of all when there are
  // events today) and opens the film where it was left.
  await page.evaluate(() => localStorage.setItem('calamar-progress-v1', JSON.stringify({ mavatar: { key: 'mavatar', page: 'peliculas', item: 'mavatar', episode: '',
    name: 'Avatar', sub: '2009', image: '', position: 1800, duration: 9720, at: Date.now() } })));
  await page.goto(base + '/#/inicio');
  await page.getByRole('heading', { name: 'Seguir viendo', exact: true }).waitFor();
  assert.equal(await page.locator('#search').isVisible(), true, 'the channels and events search is back outside the library');
  const heads = await page.locator('main h2').allTextContents();
  assert.ok(heads.includes('Seguir viendo'));
  if (heads.includes('Recomendado para ti')) assert.ok(heads.indexOf('Recomendado para ti') < heads.indexOf('Seguir viendo'));
  if (heads.includes('Eventos En Directo')) assert.equal(heads[0], 'Eventos En Directo', '«Eventos En Directo» is the first row of all');
  assert.equal(await page.locator('.highlight-slider').count(), 0,
    'An empty selection does not create a featured slider for a playable channel');
  assert.match(await page.locator('.continue-card').textContent(), /Avatar.*quedan 132 min/);
  await page.locator('.continue-card > a:first-child').click();
  await page.locator('#player:not([hidden])').waitFor();
  assert.equal(await page.locator('#player-title').textContent(), 'Avatar');
  await page.getByRole('button', { name: 'Volver', exact: true }).click();
  await page.goto(base + '/#/peliculas/mavatar');
  await page.getByRole('button', { name: '▶ Continuar · 30:00', exact: true }).waitFor();
  await page.goto(base + '/#/inicio');
  await page.getByRole('button', { name: 'Quitar Avatar de Continuar viendo' }).click();
  await page.waitForFunction(() => !document.querySelector('.continue-card'));
  // Signing in the app from a phone: the QR opens the page with the app's key and code; the short link only the key.
  await page.goto(base + '/#/tv/K7Q2/AB3D');
  await page.getByRole('heading', { name: 'Iniciar sesión en la app', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Código que muestra la app').inputValue(), 'AB3D');
  await page.getByRole('button', { name: 'Confirmar e iniciar sesión con Google', exact: true }).click();
  await page.getByText('Esperando a la app…').waitFor();
  assert.equal(await page.evaluate(() => window.__deviceLogin), 'K7Q2AB3D');
  await page.evaluate(() => window.__deviceUsed());
  await page.getByText('✓ Listo: la app ya tiene la sesión iniciada.').waitFor();
  await page.goto(base + '/#/tv/k7q2');
  await page.getByLabel('Código que muestra la app').fill('ab-3');
  await page.getByRole('button', { name: 'Confirmar e iniciar sesión con Google', exact: true }).click();
  await page.getByText('Escribe los 4 caracteres que muestra la app (letras y números).').waitFor();
  await page.getByLabel('Código que muestra la app').fill('xy9z');
  await page.getByRole('button', { name: 'Confirmar e iniciar sesión con Google', exact: true }).click();
  await page.waitForFunction(() => window.__deviceLogin === 'K7Q2XY9Z');
  await page.goto(base + '/#/tv/zz');
  await page.getByText(/Este enlace no es válido/).waitFor();
  // Importar competición: ESPN's calendar (mocked) becomes the league, its teams and the week's matches.
  const crestPng = await readFile(resolve(root, 'assets/favicon-192.png')).catch(() => Buffer.alloc(0));
  await page.route('https://a.espncdn.com/**', route => route.fulfill({ contentType: 'image/png', body: crestPng }));
  await page.route('https://example.com/fondo.jpg', route => route.fulfill({ contentType: 'image/png', body: crestPng }));
  const espnTeam = (id, name) => ({ id, displayName: name, logo: `https://a.espncdn.com/i/teamlogos/soccer/500/${id}.png` });
  const espnMatch = (id, date, home, away, done = false) => ({ id, date, season: { year: 2026 }, competitions: [{ status: { type: { completed: done } },
    competitors: [{ homeAway: 'home', team: home }, { homeAway: 'away', team: away }] }] });
  const [rm, fcb, atm, sev] = [espnTeam('86', 'Real Madrid'), espnTeam('83', 'Barcelona'), espnTeam('1068', 'Atlético Madrid'), espnTeam('243', 'Sevilla')];
  await page.route('https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/**', route => {
    const url = route.request().url();
    const body = !url.includes('dates=') ? { leagues: [{ name: 'Spanish LALIGA', season: { year: 2026, startDate: '2026-06-01T04:00Z', endDate: '2027-06-01T03:59Z' }, logos: [{ href: 'https://a.espncdn.com/l.png', rel: ['default'] }] }], events: [] }
      : url.includes('dates=2026') ? { events: [espnMatch('900', '2026-11-29T20:00Z', fcb, rm, true), espnMatch('901', '2026-12-01T20:00Z', rm, fcb),
        espnMatch('902', '2026-12-06T20:00Z', atm, sev), espnMatch('903', '2026-12-08T20:00Z', sev, rm)] } : { events: [] };
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(base + '/#/admin/ligas');
  await page.getByLabel('O elige la competición', { exact: true }).selectOption('esp.1');
  await page.getByRole('button', { name: 'Importar', exact: true }).click();
  await page.waitForFunction(() => window.__published.fixtures?.length === 3);
  const imported = await page.evaluate(() => window.__published);
  const laliga = imported.leagues.find(l => l.espn === 'esp.1');
  assert.equal(laliga.season, '2026/2027');
  assert.deepEqual(imported.fixtures.map(f => f.matchId), ['901', '902', '903']);
  await page.getByText(/LaLiga 2026\/2027: 3 partidos de las próximas 5 semanas importados/).waitFor();
  await page.goto(base + `/#/admin/ligas/${encodeURIComponent(laliga.id)}`);
  await page.getByLabel('O enlace HTTPS del fondo', { exact: true }).fill('https://example.com/fondo.jpg');
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(() => window.__published.leagues.some(l => l.background === 'https://example.com/fondo.jpg'));
  const atleti = imported.fixtures.find(f => f.matchId === '902');
  await page.goto(base + `/#/admin/editar-evento/${encodeURIComponent(atleti.id)}`);
  await page.getByText('Añade enlaces manuales o selecciona un canal.').waitFor();
  await page.locator('.channel-options button').filter({ hasText: 'Sports One' }).click();
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction((id) => window.__published.fixtures.find(f => f.id === id)?.channelId === 'sport-one', atleti.id);
  const savedFixture = await page.evaluate((id) => window.__published.fixtures.find(f => f.id === id), atleti.id);
  assert.equal(savedFixture.name, undefined, 'the name keeps following the teams');
  assert.equal(savedFixture.matchUrl, undefined, 'the Google link keeps following the teams');
  await page.goto(base + '/#/');
  const weekRow = page.locator('.event-card:not(.live-rail *)');
  await weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).waitFor();
  await weekRow.filter({ hasText: 'Atlético Madrid vs Sevilla' }).waitFor();
  assert.equal(await weekRow.filter({ hasText: 'Sevilla vs Real Madrid' }).count(), 0, 'next week stays hidden');
  assert.match(await weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).innerText(), /Canal por confirmar/);
  assert.equal(await weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).locator('.event-generic img.crest').count(), 2);
  const leagueBackground = weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).locator('.event-background');
  assert.match(await leagueBackground.getAttribute('src'), /fondo\.jpg/);
  assert.equal(await leagueBackground.getAttribute('loading'), 'lazy');
  if (process.env.CALAMAR_SHOTS) await page.screenshot({ path: `${process.env.CALAMAR_SHOTS}/competition-home.png`, fullPage: true });
  await weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).click();
  await page.getByText('Canal por confirmar. El partido se verá aquí en cuanto tenga canal.').waitFor();
  assert.equal(await page.locator('#player').evaluate(n => n.classList.contains('with-match')), true);
  if (process.env.CALAMAR_SHOTS) await page.screenshot({ path: `${process.env.CALAMAR_SHOTS}/competition-pending.png` });
  await page.getByRole('button', { name: 'Cerrar', exact: false }).first().click().catch(() => {});
  // Once the last match of the week is over, the next week's appear.
  await page.clock.setFixedTime(new Date('2026-12-07T01:00:00Z'));
  await page.goto(base + '/#/canales'); await page.goto(base + '/#/');
  await weekRow.filter({ hasText: 'Sevilla vs Real Madrid' }).waitFor();
  assert.equal(await weekRow.filter({ hasText: 'Real Madrid vs Barcelona' }).count(), 0);
  // A shared link opened while the live catalog is still arriving waits for it instead of saying it does not exist.
  await page.evaluate(() => sessionStorage.setItem('slowCatalog', '1'));
  await page.goto(base + '/?slow=1#/evento/sevilla-vs-real-madrid');
  await page.getByText('Abriendo el evento…').waitFor();
  assert.equal(await page.getByText(/No existe el evento/).count(), 0);
  await page.locator('#player-title').getByText('Sevilla vs Real Madrid', { exact: true }).waitFor();
  await page.evaluate(() => sessionStorage.removeItem('slowCatalog'));
  // A player page (read by the hosting) that keeps failing: the web asks the hosting again, from another
  // of the page's videos (intento=1, 2, 3), before showing the failure.
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem('catalog'));
    saved.channels.push({ id: 'pagina', name: 'Canal Página', group: 'Deportes', streams: ['https://player.example/canal/uno'] });
    sessionStorage.setItem('catalog', JSON.stringify(saved));
  });
  await page.addInitScript(() => {
    window.__hlsSources = [];
    window.Hls = class {
      static isSupported() { return true; }
      static Events = { ERROR: 'hlsError' };
      on(name, handler) { if (name === 'hlsError') this.failed = handler; }
      loadSource(url) { window.__hlsSources.push(url); setTimeout(() => this.failed?.('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError', response: { code: 502 }, url }), 50); }
      attachMedia() {} destroy() {} stopLoad() {} startLoad() {}
      get levels() { return []; }
    };
  });
  await page.goto(base + '/?pagina=1#/canal/canal-pagina');
  await page.getByText('La emisión se ha cortado. Reconectando…').waitFor();
  await page.clock.runFor(10000);
  await page.locator('#player-status').getByRole('button', { name: '↻ Reintentar' }).waitFor();
  const asked = await page.evaluate(() => window.__hlsSources);
  const relay = 'https://calamarmenciano.com/calamar-player.php?page=https%3A%2F%2Fplayer.example%2Fcanal%2Funo&hls=1';
  assert.deepEqual(asked, [relay, `${relay}&intento=1`, `${relay}&intento=2`, `${relay}&intento=3`]);
  assert.match(await page.locator('#player-status').innerText(), /ninguna de sus fuentes funciona/);
  // A Zico channel opens the provider frame with the URL from the web hosting.
  let premiumZicoRequests = 0;
  await page.route('https://calamarmenciano.com/calamar-player.php?*', route => {
    const url = new URL(route.request().url());
    const player = url.searchParams.get('zico_embed');
    if (!player) return route.fulfill({status:403});
    assert.equal(url.searchParams.get('zico_mode'), 'signed');
    premiumZicoRequests++;
    return route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{zicoEmbed:1,url:player+'?st=sample-embed-signature-test'}});
  });
  await page.route('https://bp.zicotv.cc/api/player/*', route =>
    route.fulfill({ contentType: 'text/html', body: '<p>Reproductor Zico de prueba</p>' }));
  const expectZicoFrame = async (channel, query = '?st=sample-embed-signature-test') => {
    const frame = page.locator(`#player-frame[src="https://bp.zicotv.cc/api/player/${channel}${query}"]`);
    await frame.contentFrame().getByText('Reproductor Zico de prueba').waitFor();
    assert.equal(await frame.getAttribute('referrerpolicy'), 'origin');
    assert.deepEqual(await page.evaluate(() => window.__hlsSources), []);
  };
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem('catalog'));
    saved.channels.push({ id: 'zico', name: 'Canal Zico', group: 'Deportes', streams: ['https://zicotv.cc/api/player/1'] });
    sessionStorage.setItem('catalog', JSON.stringify(saved));
  });
  await page.goto(base + '/?zico=1#/canal/canal-zico');
  await expectZicoFrame(1);
  assert.equal(await page.locator('#player-close').isVisible(), true);
  assert.equal(premiumZicoRequests, 1);
  await page.locator('#player-close').click();
  // Event page URLs expand into named public players, never an iframe of /events/.
  let eventReady = true;
  await page.route('https://bp.zicotv.cc/api/v1/events/98019', route => route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ data: { sources: eventReady ? [
    {name:'Canal A', player_url:'https://bp.zicotv.cc/api/player/22'},
    {name:'Canal B', player_url:'https://bp.zicotv.cc/api/player/23'}
  ] : [] } }) }));
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem('catalog'));
    saved.events.push({id:'manual-zico',name:'Evento Zico Manual',cover:'https://example.com/cover.jpg',channelId:'',streams:['https://bp.zicotv.cc/events/98019']});
    sessionStorage.setItem('catalog', JSON.stringify(saved));
  });
  await page.goto(base + '/?event-zico=1#/evento/evento-zico-manual');
  await expectZicoFrame(22);
  assert.deepEqual(await page.locator('#player-source-select option').allTextContents(), ['Canal A','Canal B']);
  await page.getByLabel('Cambiar fuente').selectOption('1');
  await expectZicoFrame(23);
  assert.equal(await page.locator('#player-source-select').inputValue(), '1');
  await page.locator('#player-close').click();
  eventReady = false;
  await page.goto(base + '/?event-zico=2#/evento/evento-zico-manual');
  await page.locator('#player-status').filter({hasText:'Zico TV todavía no ofrece una señal disponible para este evento. Vuelve a intentarlo en unos minutos.'}).waitFor();
  assert.ok(page.url().endsWith('#/evento/evento-zico-manual'));
  assert.equal(await page.locator('#player').isVisible(), true);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('catalog')).events.some(event => event.id === 'manual-zico')), true);
  eventReady = true;
  await page.goto(base + '/?event-zico=3#/evento/evento-zico-manual');
  await expectZicoFrame(22);
  await page.locator('#player-close').click();
  // A player link from the provider can carry its short-lived signature.
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem('catalog'));
    saved.channels.find(c => c.id === 'zico').streams = ['https://bp.zicotv.cc/api/player/4?st=example-signed-link-for-test'];
    sessionStorage.setItem('catalog', JSON.stringify(saved));
  });
  await page.goto(base + '/?without-hosting=1#/canal/canal-zico');
  await expectZicoFrame(4, '?st=example-signed-link-for-test');
  await page.locator('#player-close').click();
  // Dailymotion is shown in the video screen with the original provider configuration.
  const dmPage = 'https://geo.dailymotion.com/player/x1k3pa.html?video=k5cyQ3rl70nCl7Fhb5W';
  await page.route(dmPage, route => route.fulfill({ body: '<video controls></video>', contentType: 'text/html' }));
  await page.evaluate(url => {
    const saved = JSON.parse(sessionStorage.getItem('catalog'));
    saved.channels.find(c => c.id === 'zico').streams = [url];
    sessionStorage.setItem('catalog', JSON.stringify(saved));
  }, dmPage);
  await page.goto(base + '/?dailymotion=1#/canal/canal-zico');
  await page.locator('#player-frame').waitFor();
  assert.equal(await page.locator('#player-frame').getAttribute('src'), dmPage);
  await page.locator('#player-close').click();
  // A sync that only deletes files must publish too. Exercise the actual admin handlers and readers.
  const syncPage = await browser.newPage();
  const driveLink = id => `https://calamarmenciano.com/calamar-drive.php?id=${id}&v=${'A'.repeat(80)}`;
  const syncSeed = { index: { sections: { movies: 1, series: 1, documentaries: 1 } }, parts: {
    'movies-0': { items: [{ id: 'm-sync-drive', kind: 'movie', title: 'Retirar Drive', url: driveLink('film'), fromFolder: true },
      { id: 'm-sync-lulu', kind: 'movie', title: 'Retirar Lulu', url: 'https://luplaylu.com/d/removed12345', fromFolder: true }] },
    'series-0': { items: [{ id: 's-sync', kind: 'tv', title: 'Serie borrada', episodes: [
      { id: 'e-sync', season: 1, episode: 1, url: driveLink('episode'), fromFolder: true }] }] },
    'documentaries-0': { items: [] },
  } };
  await syncPage.addInitScript(seed => {
    window.__libraryParts = seed;
    window.__librarySettings = { tmdb: 'abcdef0123456789abcdef0123456789', lulu: 'clave123456', drive: 'AIza' + 'x'.repeat(35), sourceFolders: [
      { section: 'movies', url: 'https://drive.google.com/drive/folders/movies' },
      { section: 'series', url: 'https://drive.google.com/drive/folders/series' },
    ] };
  }, syncSeed);
  await syncPage.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await syncPage.route('https://firestore.googleapis.com/**/calamarLibrary/*', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const data = await syncPage.evaluate(name => name === 'index' ? window.__libraryParts.index : window.__libraryParts.parts[name], name);
    await route.fulfill({ json: { fields: { json: { stringValue: JSON.stringify(data) } } } });
  });
  let failSeries = true;
  await syncPage.route('https://calamarmenciano.es/calamar-drive.php', route => {
    const id = new URLSearchParams(route.request().postData()).get('id');
    return route.fulfill({ status: failSeries && id === 'series' ? 502 : 200, json: failSeries && id === 'series'
      ? { error: 'Falló la carpeta de series: catálogo conservado' } : { name: id, files: [], folders: [] } });
  });
  await syncPage.route('https://luluvido.com/api/folder/list*', route => route.fulfill({ json: { status: 200, result: { files: [], folders: [] } } }));
  await syncPage.goto(base + '/#/admin/biblioteca');
  await syncPage.getByText('Retirar Drive', { exact: false }).waitFor();
  await syncPage.getByRole('button', { name: 'Buscar e importar carpetas', exact: true }).click();
  await syncPage.getByText('Falló la carpeta de series: catálogo conservado', { exact: true }).waitFor();
  assert.equal(await syncPage.evaluate(() => window.__libraryPublishCount || 0), 0, 'a failure after an empty folder never publishes deletions');
  assert.deepEqual(await syncPage.evaluate(() => window.__libraryParts), syncSeed);
  failSeries = false;
  await syncPage.getByRole('button', { name: 'Buscar e importar carpetas', exact: true }).click();
  await syncPage.getByText(/Retirados: 1 películas o documentales, 1 series y 1 capítulos/).waitFor();
  assert.equal(await syncPage.evaluate(() => window.__libraryPublishCount), 1, 'zero additions still publishes the removals');
  assert.deepEqual(await syncPage.evaluate(() => window.__libraryParts.parts['movies-0'].items.map(item => item.id)), ['m-sync-lulu']);
  assert.deepEqual(await syncPage.evaluate(() => window.__libraryParts.parts['series-0'].items), []);
  await syncPage.getByRole('button', { name: 'Leer carpetas de LuluStream', exact: true }).click();
  await syncPage.getByText(/Retirados: 1 películas o documentales, 0 series y 0 capítulos/).waitFor();
  assert.equal(await syncPage.evaluate(() => window.__libraryPublishCount), 2);
  assert.deepEqual(await syncPage.evaluate(() => window.__libraryParts.parts['movies-0'].items), []);
  await syncPage.close();
  // Vidara uses the administrator's key in POST, and publishes only the video link.
  const vidaraPage = await browser.newPage();
  await vidaraPage.addInitScript(() => {
    window.__libraryParts = { index: { sections: { movies: 1, series: 0, documentaries: 0 } },
      parts: { 'movies-0': { items: [{ id: 'm90001', kind: 'movie', title: 'Ficha equivocada', status: 'matched',
        tmdb: { id: 90001, title: 'Ficha equivocada' }, url: 'https://example.test/video.mp4' }] } } };
  });
  await vidaraPage.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await vidaraPage.route('https://firestore.googleapis.com/**/calamarLibrary/*', async route => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const data = await vidaraPage.evaluate(name => name === 'index' ? window.__libraryParts.index : window.__libraryParts.parts[name], name);
    await route.fulfill({ json: { fields: { json: { stringValue: JSON.stringify(data) } } } });
  });
  await vidaraPage.route('https://api.themoviedb.org/**', route => route.fulfill({
    json: new URL(route.request().url()).pathname.endsWith('/movie/90002')
      ? { id: 90002, title: 'Ficha correcta', release_date: '2024-01-02' } : { results: [] },
  }));
  let updatedVidaraBridge = false;
  await vidaraPage.route('https://calamarmenciano.es/calamar-vidara.php', route => {
    const body = new URLSearchParams(route.request().postData());
    assert.equal(route.request().method(), 'POST');
    assert.equal(body.get('key'), 'vidara-test-key');
    if (updatedVidaraBridge && body.get('id') === '4') return route.fulfill({ status: 502,
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { bridge: 3, error: 'vidara_upstream', upstream_http: 500, upstream_status: 0 } });
    const json = body.get('action') === 'folders' ? { folders: [
      { fld_id: 4, name: 'Documentales' }, { fld_id: 5, name: 'Películas', videos: 2 },
    ] }
      : updatedVidaraBridge ? { complete_inventory: true, page: 1, total_pages: 1, total: 2, videos: [
        { filecode: 'KILxn38HjQjsv', title: 'Película Vidara 2024.mp4', file_active: 1 },
        { filecode: 'VIDQUEUE1234', title: 'Película en cola.mp4', file_active: 0 },
      ] } : { page: 1, total_pages: 0, total: 0, videos: [] };
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await vidaraPage.goto(base + '/#/admin/biblioteca');
  await vidaraPage.locator('summary', { hasText: 'Configuración' }).click();
  await vidaraPage.getByLabel('Clave de Vidara', { exact: true }).fill('vidara-test-key');
  await vidaraPage.getByRole('button', { name: 'Guardar clave de Vidara', exact: true }).click();
  const category = vidaraPage.getByLabel('Categoría para Películas', { exact: true });
  await category.waitFor();
  assert.equal(await category.inputValue(), 'movies');
  await vidaraPage.getByText('Archivos en Vidara · 2', { exact: true }).waitFor();
  await vidaraPage.getByRole('button', { name: 'Buscar e importar carpetas', exact: true }).click();
  await vidaraPage.getByText(/«Películas».*Sustituye calamar-vidara.php/).waitFor();
  assert.deepEqual(await vidaraPage.evaluate(() => window.__libraryParts.parts['movies-0'].items.map(item => item.id)), ['m90001']);
  updatedVidaraBridge = true;
  const driveFolderUrl = 'https://drive.google.com/drive/folders/old_root';
  await vidaraPage.getByLabel('Carpetas de Películas', { exact: true }).fill(driveFolderUrl);
  await vidaraPage.getByRole('button', { name: 'Guardar carpetas', exact: true }).click();
  await vidaraPage.getByText('Carpetas guardadas.', { exact: true }).waitFor();
  let foreignFolderRequests = 0;
  await vidaraPage.route('https://calamarmenciano.es/calamar-drive.php', route => {
    foreignFolderRequests++;
    return route.abort();
  });
  await vidaraPage.getByRole('button', { name: 'Importar solo Vidara', exact: true }).click();
  await vidaraPage.getByText(/2 archivos detectados \(1 sin reproducción disponible\)/).waitFor();
  await vidaraPage.getByText(/«Documentales».*Vidara HTTP 500/).waitFor();
  await vidaraPage.waitForFunction(() => JSON.parse(window.__librarySettings.importState || '{}').pending?.movies.some(item => item.url === 'https://vidara.to/v/KILxn38HjQjsv'));
  assert.equal(foreignFolderRequests, 0);
  assert.ok(await vidaraPage.evaluate(url => window.__librarySettings.sourceFolders.some(source => source.url === url), driveFolderUrl));
  assert.equal(await vidaraPage.evaluate(() => JSON.stringify(window.__libraryParts).includes('KILxn38HjQjsv')), false);
  assert.equal(await vidaraPage.evaluate(() => JSON.stringify(window.__libraryParts).includes('vidara-test-key')), false);
  await vidaraPage.locator('[data-library-id="m90001"]').getByRole('button', { name: 'Editar', exact: true }).click();
  await vidaraPage.getByRole('button', { name: 'Corregir ficha de TMDB', exact: true }).click();
  await vidaraPage.getByLabel('Buscar su ficha en TMDB', { exact: true }).fill('https://www.themoviedb.org/movie/90002-ficha-correcta');
  await vidaraPage.locator('.library-editor').getByRole('button', { name: 'Buscar', exact: true }).click();
  await vidaraPage.locator('.library-editor .library-result', { hasText: 'Ficha correcta' }).click();
  await vidaraPage.getByRole('heading', { name: 'Editar · Ficha correcta', exact: true }).waitFor();
  const fixed = await vidaraPage.evaluate(() => window.__libraryParts.parts['movies-0'].items.find(item => item.id === 'm90001'));
  assert.equal(fixed.tmdb.id, 90002);
  assert.equal(fixed.url, 'https://example.test/video.mp4');
  await vidaraPage.close();

  // Several competitions keep their own groups under one Calamar TV header.
  const crestImage = 'data:image/png;base64,' + (await readFile('web/assets/favicon-32.png')).toString('base64');
  const livePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await livePage.clock.install({ time: new Date('2026-11-30T12:00:00Z') });
  await livePage.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await livePage.addInitScript(seed => sessionStorage.setItem('catalog', JSON.stringify(seed)), {
    ...fixture, leagues: [{ id: 'l1', name: 'Liga Uno' }, { id: 'l2', name: 'Liga Dos' }],
    teams: [{ id: 'home', name: 'Local', logo: crestImage }, { id: 'away', name: 'Visitante', logo: crestImage }],
    events: [{ id: 'e1', sport: 'Soccer', name: 'Partido Uno', leagueId: 'l1', homeTeamId: 'home', awayTeamId: 'away', cover: crestImage, channelId: 'sport-one', startAt: '2026-11-30T11:00:00Z' },
      { id: 'e2', sport: 'Basketball', name: 'Partido Dos', leagueId: 'l2', channelId: 'sport-two', startAt: '2026-11-30T13:00:00Z' },
      { id: 'e3', name: 'Partido de mañana', leagueId: 'l1', channelId: 'sport-one', startAt: '2026-12-01T13:00:00Z' }],
  });
  livePage.on('pageerror', error => errors.push(error.message));
  await livePage.goto(base + '/');
  await livePage.getByRole('button', { name: 'Buscar', exact: true }).click();
  const homeSearch = livePage.getByRole('searchbox', { name: 'Buscar canales y eventos' });
  assert.equal(await homeSearch.getAttribute('autocomplete'), 'off');
  assert.ok(await livePage.evaluate(() => document.querySelector('#catalog-search-form').getBoundingClientRect().top >= document.querySelector('.brand').getBoundingClientRect().bottom), 'the mobile search opens below the logo');
  assert.equal(await homeSearch.getAttribute('data-1p-ignore'), '');
  await homeSearch.fill('LÍGA UNO');
  await homeSearch.press('Enter');
  await livePage.getByRole('heading', { name: /Resultados para/ }).waitFor();
  assert.equal(await livePage.locator('main .event-card').count(), 1);
  assert.match(await livePage.locator('main .event-card').innerText(), /Partido Uno/);
  await homeSearch.fill('');
  await livePage.getByRole('link', { name: 'Ver todos', exact: true }).click();
  await livePage.locator('.live-hero h1', { hasText: 'Eventos En Directo' }).waitFor();
  assert.equal(await livePage.locator('.league-grid .event-card').count(), 2);
  assert.equal(await livePage.locator('.league-grid .event-generic img.crest').count(), 2);
  assert.match(await livePage.locator('.league-grid .event-background').first().getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal(await livePage.locator('.live-hero img').getAttribute('src'), './assets/calamar-menciano-tv.png');
  assert.deepEqual(await livePage.locator('main .section-head h2').allTextContents(), ['Liga Uno', 'Liga Dos']);
  await livePage.getByRole('tab', {name:/Baloncesto/}).click();
  assert.equal(await livePage.locator('.league-grid .event-card').count(), 1);
  assert.match(await livePage.locator('.league-grid .event-card').innerText(), /Partido Dos/);
  assert.equal(await livePage.getByRole('tab', {name:/Baloncesto/}).getAttribute('aria-selected'), 'true');
  assert.match(await livePage.locator('.live-hero').innerText(), /1 evento hoy/);
  await mkdir('tools/ui-artifacts', {recursive:true});
  await livePage.screenshot({path:'tools/ui-artifacts/live-sport-tabs.png',fullPage:true});
  await livePage.getByRole('tab', {name:/Baloncesto/}).press('ArrowLeft');
  await livePage.waitForFunction(() => document.querySelector('#sport-tab-soccer')?.getAttribute('aria-selected') === 'true');
  assert.match(await livePage.locator('.league-grid .event-card').innerText(), /Partido Uno/);
  await livePage.getByRole('tab', {name:/Fútbol/}).press('Home');
  await livePage.waitForFunction(() => document.querySelectorAll('.league-grid .event-card').length === 2);

  assert.equal(await livePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await livePage.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await livePage.locator('.league-grid .event-card').count(), 2);
  await livePage.locator('main a[href="#/liga/liga-uno"]').click();
  await livePage.locator('.league-hero h1', { hasText: 'Liga Uno' }).waitFor();
  assert.equal(await livePage.locator('.league-grid img.crest').count(), 2);
  await livePage.close();
  assert.deepEqual(errors, []);
  // All types offer deletion, including unmatched titles, without loading TMDB.
  await page.goto(base + '/#/admin/biblioteca');
  await page.locator('.library-admin-list .library-item').first().waitFor();
  const beforeDelete = await page.locator('.library-admin-list .library-item').count();
  await page.locator('.library-admin-list .library-item').first().getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByRole('button', { name: 'Eliminar del catálogo', exact: true }).click();
  await page.waitForFunction(n => document.querySelectorAll('.library-admin-list .library-item').length === n - 1, beforeDelete);
  // Add events from the player, retaining the initial channel and the live tile elements.
  const multiPage = await browser.newPage({viewport:{width:390,height:844}});
  const multiFixture={...fixture,events:[
    {id:'mp1',name:'Águilas vs Betis',channelId:'sport-two',cover:'https://example.com/cover.png'},
    {id:'mp2',name:'Evento Beta',channelId:'sport-two',cover:'https://example.com/cover.png'},
    {id:'mp3',name:'Evento Gamma',channelId:'sport-two',cover:'https://example.com/cover.png'},
    {id:'mp4',name:'Evento Delta',channelId:'sport-two',cover:'https://example.com/cover.png'},
    {id:'mp5',name:'Evento Quinto',channelId:'sport-two',cover:'https://example.com/cover.png'}]};
  await multiPage.addInitScript(seed=>sessionStorage.setItem('catalog',JSON.stringify(seed)),multiFixture);
  await multiPage.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort());
  multiPage.on('pageerror',e=>errors.push(e.message));
  await multiPage.goto(base+'/#/canal/sports-one');
  await multiPage.locator('#ctl-multi').click();
  const pick = multiPage.getByRole('dialog',{name:'Añadir evento',exact:true});
  assert.equal(await pick.locator('.multi-event-choice').count(),5);
  await pick.getByRole('button',{name:'Cancelar',exact:true}).click();
  assert.equal(await multiPage.locator('#player').isVisible(),true);
  assert.equal(await multiPage.locator('#player-title').textContent(),'Sports One');
  await multiPage.locator('#ctl-multi').click();
  await pick.getByRole('searchbox').fill('aguilas');
  assert.equal(await pick.locator('.multi-event-choice').count(),1);
  await pick.getByRole('button',{name:'Águilas vs Betis',exact:true}).click();
  await multiPage.locator('.multi-tile').nth(1).waitFor();
  assert.equal(await multiPage.locator('.multi-name').first().textContent(),'Sports One');
  await multiPage.locator('.multi-tile video').first().evaluate(v=>v.dataset.retained='yes');
  const addEvent=async name=>{
    await multiPage.locator('.multi-tile').first().click();
    await multiPage.getByRole('button',{name:'Añadir evento a multipantalla',exact:true}).click();
    await pick.getByRole('searchbox').fill(name);
    await pick.getByRole('button',{name,exact:true}).click();
  };
  await addEvent('Evento Beta');await addEvent('Evento Gamma');
  assert.equal(await multiPage.locator('.multi-tile').count(),4);
  assert.equal(await multiPage.locator('.multi-tile video').first().getAttribute('data-retained'),'yes');
  assert.equal(await multiPage.getByRole('button',{name:'Añadir evento a multipantalla',exact:true}).isEnabled(),false);
  assert.deepEqual(await multiPage.locator('.multi-tile video').evaluateAll(v=>v.map(x=>x.muted)),[false,true,true,true]);
  await multiPage.getByRole('button',{name:'Oír Evento Gamma',exact:true}).click();
  assert.deepEqual(await multiPage.locator('.multi-tile video').evaluateAll(v=>v.map(x=>x.muted)),[true,true,true,false]);
  await multiPage.getByRole('button',{name:'Quitar Evento Gamma',exact:true}).click();
  assert.equal(await multiPage.locator('.multi-tile').count(),3);
  assert.deepEqual(await multiPage.locator('.multi-tile video').evaluateAll(v=>v.map(x=>x.muted)),[false,true,true]);
  assert.equal(await multiPage.locator('.multi-tile video').first().getAttribute('data-retained'),'yes');
  await multiPage.getByRole('button',{name:'✕ Salir',exact:true}).click();
  await multiPage.locator('#player').waitFor({state:'visible'});
  assert.equal(await multiPage.locator('#player-title').textContent(),'Sports One');
  assert.equal(await multiPage.locator('.multi').count(),0);
  await multiPage.close();
  // Channel images can be chosen from a device when creating or editing; untouched images persist.
  const channelPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  channelPage.on('pageerror', error => errors.push(error.message));
  await channelPage.route('**/*', route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  const logoFile = { name: 'canal.png', mimeType: 'image/png', buffer: await readFile('web/assets/calamar-menciano-tv.png') };
  await channelPage.goto(base + '/#/admin');
  await channelPage.getByLabel('Nombre', { exact: true }).fill('Canal con imagen');
  await channelPage.getByLabel('Enlaces', { exact: true }).fill('https://example.com/channel.m3u8');
  await channelPage.getByLabel('Subir imagen del canal', { exact: true }).setInputFiles(logoFile);
  await channelPage.getByText('Imagen preparada.', { exact: true }).waitFor();
  const uploadedLogo = await channelPage.getByRole('img', { name: 'Vista previa del logo del canal' }).getAttribute('src');
  assert.match(uploadedLogo, /^data:image\/(png|webp);base64,/);
  await channelPage.evaluate(() => {
    window.__beforeCatalogPublish = () => { throw new Error('Conexión interrumpida durante la publicación.'); };
  });
  await channelPage.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await channelPage.getByText('Conexión interrumpida durante la publicación.', { exact: true }).waitFor();
  assert.equal(await channelPage.getByLabel('Nombre', { exact: true }).inputValue(), 'Canal con imagen');
  assert.equal(await channelPage.getByLabel('Enlaces', { exact: true }).inputValue(), 'https://example.com/channel.m3u8');
  await channelPage.evaluate(() => {
    window.__beforeCatalogPublish = catalog => {
      catalog.channels.push({ id: 'concurrent-channel', name: 'Canal de otro dispositivo', streams: ['https://example.com/other.m3u8'] });
      return catalog;
    };
  });
  await channelPage.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await channelPage.waitForFunction(() => window.__published?.channels.some(c => c.name === 'Canal con imagen'));
  assert.equal(await channelPage.evaluate(() => window.__published.channels.filter(c => c.name === 'Canal con imagen').length), 1);
  assert.equal(await channelPage.evaluate(() => window.__published.channels.some(c => c.id === 'concurrent-channel')), true);
  await channelPage.reload();
  await channelPage.getByText('Canal con imagen', { exact: true }).waitFor();
  await channelPage.getByText('Canal de otro dispositivo', { exact: true }).waitFor();
  const imageChannelId = await channelPage.evaluate(() => JSON.parse(sessionStorage.getItem('catalog')).channels.find(c => c.name === 'Canal con imagen').id);
  const editChannel = async () => {
    await channelPage.goto(base + '/#/admin/editar/' + imageChannelId);
    await channelPage.getByRole('heading', { name: /Editar Canal con imagen/ }).waitFor();
  };
  const saveChannel = async expected => {
    await channelPage.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
    await channelPage.getByText('Guardado. Los cambios ya están publicados para la web y la app.', { exact: true }).waitFor();
    await channelPage.waitForFunction(([id, expected]) => window.__published?.channels.find(c => c.id === id)?.logo === expected, [imageChannelId, expected]);
  };
  await editChannel();
  assert.equal(await channelPage.getByLabel('Logo (opcional)', { exact: true }).inputValue(), '');
  assert.equal(await channelPage.getByRole('img', { name: 'Vista previa del logo del canal' }).getAttribute('src'), uploadedLogo);
  await channelPage.getByLabel('Nombre', { exact: true }).fill('Canal con imagen editado');
  await saveChannel(uploadedLogo);
  await editChannel();
  await channelPage.getByLabel('Subir imagen del canal', { exact: true }).setInputFiles([]);
  assert.equal(await channelPage.getByRole('img', { name: 'Vista previa del logo del canal' }).getAttribute('src'), uploadedLogo);
  await channelPage.getByLabel('Subir imagen del canal', { exact: true }).setInputFiles({ name: 'archivo.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await channelPage.getByText('Elige una imagen.', { exact: true }).waitFor();
  assert.equal(await channelPage.getByRole('button', { name: 'Guardar y publicar', exact: true }).isEnabled(), true);
  assert.equal(await channelPage.getByRole('img', { name: 'Vista previa del logo del canal' }).getAttribute('src'), uploadedLogo);
  await channelPage.getByLabel('Logo (opcional)', { exact: true }).fill('https://example.com/new-logo.png');
  await saveChannel('https://example.com/new-logo.png');
  await editChannel();
  assert.equal(await channelPage.getByLabel('Logo (opcional)', { exact: true }).inputValue(), 'https://example.com/new-logo.png');
  await channelPage.getByLabel('Subir imagen del canal', { exact: true }).setInputFiles(logoFile);
  await channelPage.getByText('Imagen preparada.', { exact: true }).waitFor();
  await saveChannel(uploadedLogo);
  await editChannel(); await channelPage.getByRole('button', { name: 'Quitar imagen', exact: true }).click(); await saveChannel('');
  assert.equal(await channelPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // Only test against an isolated, private admin snapshot. A lost film and two
  // gaps should appear without modifying the published library.
  await channelPage.evaluate(() => {
    window.__publishedLibrarySnapshot = {index:{sections:{series:1}},parts:{'series-0':{items:[
      {id:'s42',kind:'tv',tmdb:{id:42,title:'Águilas'},episodes:[{season:1,episode:1,url:'https://example.com/episode'}]}
    ]}}};
    window.__librarySettings = {tmdb:'fake',importState:JSON.stringify({losses:[
      {section:'movies',kind:'movie',title:'Película retirada',id:'m5',lostAt:'2026-01-11',removed:true}
    ]})};
  });
  await channelPage.route('https://api.themoviedb.org/3/tv/42**',route=>{
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith('/42') ? {seasons:[{season_number:1,episode_count:3},{season_number:2,episode_count:1}]}
      : {episodes:[{episode_number:path.endsWith('/1')?2:1,air_date:'2025-01-01'},{episode_number:3,air_date:'2099-12-01'}]};
    return route.fulfill({headers:{'access-control-allow-origin':'*'},json});
  });
  await channelPage.getByRole('link',{name:/Pendientes del catálogo/}).click();
  await channelPage.getByText(/^Revisión terminada/).waitFor();
  const findings = channelPage.locator('.health-results article');
  assert.equal(await findings.count(),3);
  assert.match(await findings.allTextContents().then(lines=>lines.join(' ')),/Película retirada/);
  const season = findings.filter({hasText:'Falta la temporada 2'});
  assert.equal(await season.locator('a').getAttribute('href'),'#/admin/biblioteca/reparar/s42/2');
  await channelPage.getByLabel('Buscar en pendientes').fill('aguilas');
  assert.equal(await findings.count(),2);
  await channelPage.getByRole('button',{name:'Capítulos · 1',exact:true}).click();
  assert.equal(await findings.count(),1);
  assert.match(await findings.innerText(),/T1 · Capítulo 2/);
  assert.equal(await channelPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await channelPage.close(); assert.deepEqual(errors, []);
  console.log('UI verificada: crear y editar canales con subida de imagen, URL, transparencia y cancelación; crear evento, subir portada, buscar canal, fecha antes del inicio, carrusel automático y deslizable, espectadores y visitas, estadísticas, portada solo con eventos por liga, importar competición con jornadas de la semana, fondo de liga con escudos y «Canal por confirmar», multipantalla, categorías con orden arrastrable, nombre y color, pelis y series, editar y retirar eventos asociados; buscador bajo cabecera.');
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
