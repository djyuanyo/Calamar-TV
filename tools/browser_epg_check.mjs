import { gzipSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, resolve } from 'node:path';
import { fakeFirebase } from './browser_fixture.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.CALAMAR_PLAYWRIGHT || 'playwright');
const root = resolve('web');
const ripperSource = 'https://djyuanyo.github.io/Calamar-TV/data/ripper-es.xml.gz';
const source = 'https://guide.example.org/tv.xml.gz';
const fixture = { channels: [{ id: 'custom', name: 'Canal propio', group: 'Generalistas',
  streams: ['https://video.example.org/current.m3u8'], epgId: 'custom.tv', epgUrl: source },
  { id: 'dazn', name: 'DAZN LaLiga', group: 'Generalistas', streams: ['https://video.example.org/dazn.m3u8'] }],
  featured: [], hidden: [], events: [], leagues: [], teams: [], tdtEpgEnabled: true, tdtEpgUrl: source };
const tdt = { channels: [
  { id: 'la1', name: 'La 1', group: 'Generalistas', streams: ['https://video.example.org/la1.m3u8'], epgId: 'La1.TV' },
  { id: 'local', name: 'Local sin EPG', group: 'Generalistas', streams: ['https://video.example.org/local.m3u8'] },
  { id: 'missing', name: 'EPG sin programas', group: 'Generalistas', streams: ['https://video.example.org/missing.m3u8'], epgId: 'missing.tv' },
] };
const xml = '<tv><channel id="La1.TV"/><programme channel="La1.TV" start="20261216200000 +0100" stop="20261216210000 +0100"><title>Telediario</title></programme><programme channel="La1.TV" start="20261216210000 +0100" stop="20261216220000 +0100"><title>Programa siguiente</title></programme><programme channel="custom.tv" start="20261216200000 +0100" stop="20261216210000 +0100"><title>Cine nocturno</title><sub-title>Temporada 1</sub-title></programme><programme channel="La1.TV" start="20261217220000 +0100" stop="20261217230000 +0100"><title>Noticias mañana</title></programme></tv>';
const firebase = fakeFirebase(fixture);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/firebase.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(firebase); return; }
    if (path.startsWith('/data/')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(path.endsWith('/custom.json') ? fixture : path.endsWith('/tdt.json') ? tdt : {})); return; }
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
  const errors = [], requests = [];
  let adjusted = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-16T19:30:00Z') });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.href === source) {
      requests.push(url.href);
      return route.fulfill({ contentType: 'application/gzip', body: gzipSync(adjusted ? xml.replace('Programa siguiente', 'Horario corregido por la fuente') : xml), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.href === ripperSource) {
      const ripper = '<tv><programme channel="DAZN.LaLiga.es" start="20261216200000 +0100" stop="20261216210000 +0100"><title>Partido de prueba</title></programme></tv>';
      return route.fulfill({ contentType: 'application/gzip', body: gzipSync(ripper), headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return url.origin === base ? route.continue() : route.abort();
  });
  await page.goto(base + '/#/canales');
  const la1 = page.getByRole('button', { name: 'Ver La 1', exact: true });
  await page.locator('.tv-guide-programme.airing').getByText('Telediario').waitFor();
  await page.getByText('Cine nocturno').waitFor();
  await page.getByText('Temporada 1').waitFor();
  assert.equal(await page.locator('.tv-guide-logo .name').count(), 0);
  assert.equal(await page.locator('.tv-guide-logo').count(), 2);
  assert.equal(await page.getByRole('button', {name:'Ver Local sin EPG',exact:true}).count(), 0);
  assert.equal(await page.getByRole('button', {name:'Ver EPG sin programas',exact:true}).count(), 0);
  await page.getByRole('button', {name:'Mañana', exact:true}).click();
  await page.getByText('Noticias mañana', {exact:true}).waitFor({state:'attached'});
  assert.equal(await page.locator('.tv-guide-logo').count(), 1);
  await page.getByRole('button', {name:'Hoy', exact:true}).click();
  await page.getByText('Telediario',{exact:true}).waitFor();
  await page.getByRole('button', { name:'Canales', exact:true }).click();
  assert.equal(await page.getByRole('button', {name:'Ver Local sin EPG',exact:true}).count(), 1);
  assert.equal(await page.getByRole('button', {name:'Ver EPG sin programas',exact:true}).count(), 1);
  await page.getByRole('button', { name:'Guía TV', exact:true }).click();
  await page.getByText('Telediario',{exact:true}).waitFor();
  await la1.click({button:'right'});
  assert.equal(await la1.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', {name:'Favoritos', exact:true}).click();
  assert.equal(await page.locator('.tv-guide-logo').count(), 1);
  await page.getByRole('button', {name:'Mañana', exact:true}).click();
  await page.getByText('Noticias mañana', {exact:true}).waitFor({state:'attached'});
  assert.equal(await page.getByText('Telediario', {exact:true}).count(), 0);
  await page.getByRole('button', {name:'Hoy', exact:true}).click();
  await page.getByRole('button', {name:'Favoritos', exact:true}).click();
  assert.equal(requests.length, 1, 'one fetch for both channels sharing the guide');
  await page.goto(base + '/#/canal/la-1');
  const overlay = page.locator('#player-programme');
  await overlay.getByText('Telediario', { exact: true }).waitFor();
  await page.evaluate(() => {
    const video = document.querySelector('#video');
    Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
    video.dispatchEvent(new Event('play'));
  });
  // Moving away from the controls lets the real auto-hide timer fire.
  await page.mouse.move(600, 320);
  await page.clock.runFor(3600);
  await overlay.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#player').evaluate(node => node.classList.contains('idle')), true);
  await page.mouse.move(620, 340);
  await overlay.getByText('Telediario', { exact: true }).waitFor();
  await page.goto(base + '/#/canal/local-sin-epg');
  await page.waitForFunction(() => document.getElementById('player-title').textContent === 'Local sin EPG');
  await overlay.waitFor({ state: 'hidden' });
  await page.goto(base + '/#/admin/editar/custom');
  await page.getByLabel('Enlace EPG (opcional)', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('ID de canal en la EPG', { exact: true }).inputValue(), 'custom.tv');
  await page.getByRole('button', { name: 'Probar guía EPG' }).click();
  await page.getByText('Ahora: Cine nocturno').waitFor();
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.waitForFunction(url => window.__published?.channels[0].epgUrl === url, source);
  assert.deepEqual(await page.evaluate(() => window.__published.channels[0].streams), fixture.channels[0].streams);
  await page.goto(base + '/#/admin');
  await page.getByText('Importar guía Ripper España', { exact: true }).click();
  await page.getByRole('button', { name: 'Buscar coincidencias' }).click();
  await page.getByText('DAZN LaLiga → DAZN.LaLiga.es').waitFor();
  assert.equal(await page.evaluate(() => window.__published.channels[1].epgUrl ?? ''), '');
  await page.getByRole('button', { name: 'Vincular coincidencias' }).click();
  await page.waitForFunction(url => window.__published?.channels[1].epgUrl === url, ripperSource);
  const updated = await page.evaluate(() => window.__published);
  assert.deepEqual(updated.channels.map(({ streams }) => streams), fixture.channels.map(({ streams }) => streams));
  assert.equal(updated.tdtEpgUrl, source);
  await page.goto(base + '/#/admin/editar/dazn');
  const defaultGuide = page.getByLabel('Enlace EPG (opcional)', { exact: true });
  await defaultGuide.waitFor();
  assert.equal(await defaultGuide.inputValue(), '');
  await page.getByLabel('ID de canal en la EPG', { exact: true }).fill('DAZN.LaLiga.es');
  await page.getByRole('button', { name: 'Probar guía EPG' }).click();
  await page.getByText('Ahora: Partido de prueba').waitFor();
  await page.getByRole('button', { name: 'Guardar y publicar', exact: true }).click();
  await page.getByText('Guardado. Los cambios ya están publicados para la web y la app.').first().waitFor();
  assert.equal(await page.evaluate(() => window.__published.channels[1].epgUrl), ripperSource);
  await page.goto(base + '/#/canales');
  const current = page.locator('.tv-guide-programme.airing');
  await current.getByText('Telediario').waitFor();
  const following = page.getByRole('button', { name: /Programa siguiente/ });
  await following.focus();
  await page.clock.setSystemTime(new Date('2026-12-16T19:58:00Z'));
  await page.clock.runFor(15000);
  await page.waitForFunction(() => Number.parseFloat(document.querySelector('.tv-guide-axis .tv-guide-now').style.left) > 3200);
  const priorRequests = requests.length;
  const marker = page.locator('.tv-guide-axis .tv-guide-now');
  const before = await marker.evaluate(node => node.style.left);
  await page.clock.setSystemTime(new Date('2026-12-16T20:00:00Z'));
  await page.clock.runFor(15000);
  await current.getByText('Programa siguiente').waitFor({ state: 'attached' });
  assert.equal(await following.evaluate(node => node === document.activeElement), true);
  assert.notEqual(await marker.evaluate(node => node.style.left), before);
  adjusted = true;
  await page.clock.setSystemTime(new Date('2026-12-16T20:06:00Z'));
  await page.clock.runFor(15000);
  await current.getByText('Horario corregido por la fuente').waitFor({state:'attached'});
  assert.equal(await page.getByRole('button', { name: /Horario corregido por la fuente/ })
    .evaluate(node => node === document.activeElement), true);
  assert.equal(requests.length, priorRequests + 1, 'one revalidation for a feed used by several channels');
  assert.deepEqual(errors, []);
  console.log('EPG XMLTV comprimida, asociación TDT, barra, caché y edición verificados.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
