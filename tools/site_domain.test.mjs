import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { siteBase, LEGACY_WEB_BASE } from '../web/site-url.js';

test('only the two exact Calamar TV origins select the root domain', () => {
  for (const host of ['calamartv.com', 'www.calamartv.com']) {
    assert.equal(siteBase(new URL('https://' + host + '/canal/la-1/')), 'https://' + host + '/');
  }
  for (const origin of ['https://djyuanyo.github.io', 'https://calamartv.com.example.org', 'http://calamartv.com', 'null']) {
    assert.equal(siteBase({ origin }), LEGACY_WEB_BASE);
  }
  assert.equal(siteBase(undefined), LEGACY_WEB_BASE);
});

test('shared URLs use the canonical domain without changing local navigation', () => {
  for (const base of [LEGACY_WEB_BASE, 'https://calamartv.com/', 'https://www.calamartv.com/']) {
    const script = [
      "import assert from 'node:assert/strict';",
      "globalThis.location = new URL(" + JSON.stringify(base + 'series/s123/') + ");",
      "const s = await import('./web/sports.js');",
      "const l = await import('./web/library-links.js');",
      "const d = await import('./web/device-login.js');",
      "assert.equal(s.channelShareLink({slug:'la-1'}), " + JSON.stringify('https://calamartv.com/canal/la-1/') + ");",
      "assert.equal(s.eventShareLink({slug:'local-visitante'}), " + JSON.stringify('https://calamartv.com/evento/local-visitante/') + ");",
      "assert.equal(l.libraryShareUrl('peliculas', 'm 123'), 'https://calamartv.com/peliculas/m%20123/');",
      "assert.equal(l.libraryShareUrl('series', 's123'), 'https://calamartv.com/series/s123/');",
      "assert.equal(l.libraryItemHref('series', 's123'), " + JSON.stringify(base + 'series/s123/') + ");",
      "assert.equal(l.currentRouteHash(), '#/series/s123');",
      "assert.equal(d.DEVICE_LOGIN_URL, " + JSON.stringify(base + 'tv/') + ");",
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
  }
});

test('404 fallback retains slugs, episode routes and TV login codes on the new and old hosts', () => {
  const html = readFileSync(new URL('../web/404.html', import.meta.url), 'utf8');
  const js = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  function redirect(url) {
    const loc = new URL(url);
    let target;
    loc.replace = value => { target = value; };
    runInNewContext(js, { location: loc });
    return target;
  }
  for (const [base, prefix] of [[LEGACY_WEB_BASE, '/Calamar-TV/'], ['https://calamartv.com/', '/']]) {
    assert.equal(redirect(base + 'canal/la-1/'), prefix + '#/canal/la-1');
    assert.equal(redirect(base + 'evento/local-visitante/'), prefix + '#/evento/local-visitante');
    assert.equal(redirect(base + 'series/s123/capitulo/e1/'), prefix + '#/series/s123/capitulo/e1');
    assert.equal(redirect(base + 'tv/k7q2/?c=ab3d'), prefix + '#/tv/K7Q2/AB3D');
    assert.equal(redirect(base + 'directo/'), prefix + '#/directo');
    assert.equal(redirect(base + 'desconocido/'), prefix);
  }
  assert.equal(redirect('https://calamartv.com/Calamar-TV/canal/la-1/'), '/#/canal/la-1');
});
