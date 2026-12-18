import test from 'node:test';
import assert from 'node:assert/strict';
import { epgSource, epgId, xmltvTime, onAir, dayWindow, programmeOverlaps } from '../web/epg.js';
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

test('Ripper matches conservatively and only changes channels without a guide', async () => {
  const { RIPPER_GUIDE, ripperMatches, assignRipper } = await import('../web/epg-ripper.js');
  const channels = [
    { id: 'm1', name: 'ES: M+ LaLiga 2 FHD', streams: ['a'] },
    { id: 'd', name: 'DAZN LaLiga', streams: ['b'] },
    { id: 'tdt', name: 'DAZN LaLiga', tdt: true, streams: ['c'] },
    { id: 'manual', name: 'DAZN LaLiga', epgUrl: 'existing', streams: ['d'] },
    { id: 'unknown', name: 'DAZN LaLiga eventos 25', streams: ['e'] },
    { id: 'ambiguous', name: 'Demo TV', streams: ['f'] },
  ];
  const guide = new Map(['M+.LALIGA.TV.2.es', 'DAZN.LaLiga.es', 'Demo.TV.es', 'Demo-TV.es'].map(id => [id, []]));
  const matches = ripperMatches(channels, guide);
  assert.deepEqual(matches.map(c => c.id), ['m1', 'd']);
  const result = assignRipper(channels, matches);
  assert.deepEqual(result[0], { ...channels[0], epgId: 'M+.LALIGA.TV.2.es', epgUrl: RIPPER_GUIDE });
  assert.deepEqual(result.slice(2), channels.slice(2));
  assert.deepEqual(assignRipper(result, matches), result);
  assert.deepEqual(assignRipper([{ ...channels[0], name: 'Renamed' }], matches)[0].name, 'Renamed');
});

test('the channel editor fills Ripper by ID without overriding other guides', async () => {
  const { RIPPER_GUIDE, channelGuideFields } = await import('../web/epg-ripper.js');
  assert.deepEqual(channelGuideFields(' ', 'LaLiga.TV.es '), { source: RIPPER_GUIDE, id: 'LaLiga.TV.es' });
  assert.deepEqual(channelGuideFields(source, 'custom.tv'), { source, id: 'custom.tv' });
  assert.deepEqual(channelGuideFields('', ''), { source: '', id: '' });
  assert.throws(() => channelGuideFields(source, ''));
  assert.throws(() => channelGuideFields('http://guide.example.org/tv.xml', 'custom.tv'));
});

test('guide day filters include all of tomorrow and respect Madrid summer and winter time', () => {
  const now = Date.parse('2026-12-18T21:30:00Z');
  assert.deepEqual(dayWindow(now).map(t => new Date(t).toISOString()), ['2026-12-17T23:00:00.000Z','2026-12-18T23:00:00.000Z']);
  assert.deepEqual(dayWindow(now, 1).map(t => new Date(t).toISOString()), ['2026-12-18T23:00:00.000Z','2026-12-19T23:00:00.000Z']);
  for (const [date,hours] of [['2026-03-29T12:00Z',23],['2026-10-25T12:00Z',25]]) {
    const [start,end] = dayWindow(Date.parse(date));
    assert.equal((end-start)/3600000, hours);
  }
});

test('the guide omits channels without a real programme on the selected day', () => {
  const [start,end] = dayWindow(Date.parse('2026-12-18T12:00Z'));
  assert.equal(programmeOverlaps({ start:start-1000,stop:start+1000 },start,end), true);
  assert.equal(programmeOverlaps({ start:end-1000,stop:end+1000 },start,end), true);
  assert.equal(programmeOverlaps({ start:start-1000,stop:start },start,end), false);
  assert.equal(programmeOverlaps({ start:end,stop:end+1000 },start,end), false);
  assert.equal(programmeOverlaps({ start:start+500,stop:start+500 },start,end), false);
});
