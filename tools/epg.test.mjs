import test from 'node:test';
import assert from 'node:assert/strict';
import { epgSource, epgId, xmltvTime, onAir } from '../web/epg.js';
import { validateCatalog } from '../web/shared-catalog.js';
import { merge } from '../web/catalog.js';
const source = 'https://guide.example.org/tv.xml.gz';

test('EPG accepts a public HTTPS guide and rejects credentials, tokens and local endpoints', () => {
  assert.equal(epgSource(source), source);
  for (const bad of ['http://guide.example.org/tv', 'https://u:p@guide.example.org/tv', source + '?password=hidden',
    'https://127.0.0.1/tv', 'https://example.local/tv', 'https://[::1]/tv', 'https://example.org:9443/tv']) assert.equal(epgSource(bad), '');
  assert.equal(epgId('  Hits.Por.M+.es '), 'Hits.Por.M+.es');
  assert.equal(epgId('M+ Estrenos HD'), 'M+ Estrenos HD');
  assert.equal(epgId('<falso>'), '');
});

test('EPG XMLTV time offsets and boundaries are respected', () => {
  const start = xmltvTime('20261216200000 +0100'), stop = xmltvTime('20261216210000 +0100');
  assert.equal(new Date(start).toISOString(), '2026-12-16T19:00:00.000Z');
  assert.equal(xmltvTime('20261216133000 -0530'), start);
  assert.ok(Number.isNaN(xmltvTime('20260230000000 +0000')));
  const guide = new Map([['La1.TV', [{ start, stop, title: 'Telediario' }]]]);
  assert.equal(onAir(guide, 'La1.TV', start).percent, 0);
  assert.equal(onAir(guide, 'La1.TV', (start + stop) / 2).percent, 50);
  assert.equal(onAir(guide, 'La1.TV', stop), null);
  assert.equal(onAir(guide, 'la1.tv', start), null);
});

test('TDT guides attach only to existing imports by exact ID and never change their signal', () => {
  const tdt = { channels: [{ id: 'la1', name: 'La 1', streams: ['https://video.example.org/la1.m3u8'], epgId: 'La1.TV' }] };
  const blank = { channels: [], featured: [], hidden: [] };
  assert.equal(merge(tdt, blank)[0].epgUrl, '');
  const cfg = { ...blank, tdtEpgEnabled: true, tdtEpgUrl: source };
  assert.equal(validateCatalog(cfg), cfg);
  const out = merge(tdt, cfg);
  assert.equal(out.length, 1);
  assert.equal(out[0].epgId, 'La1.TV');
  assert.equal(out[0].epgUrl, source);
  assert.deepEqual(out[0].streams, tdt.channels[0].streams);
  assert.throws(() => validateCatalog({ ...blank, tdtEpgEnabled: true }), /guía automática/);
  const c = { id: 'mio', name: 'Mío', streams: ['https://video.example.org/1.m3u8'], epgUrl: source };
  assert.throws(() => validateCatalog({ ...blank, channels: [c] }), /guía EPG/);
  assert.doesNotThrow(() => validateCatalog({ ...blank, channels: [{ ...c, epgId: 'mio' }] }));
});
