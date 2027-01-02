import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceOptions, selectedSource, preferDriveCompatibility, renderSourcePicker } from '../web/player-sources.js';
import { aceContentId, resolveAceStreams } from '../web/acestream.js';

test('Liga Campeones retains both sources when the second signed URL has expired', () => {
  const sources = sourceOptions([
    'https://one.example/channel.m3u8',
    'https://two.example/mono.m3u8?token=abc-def-1792498835-',
  ], Date.parse('2026-10-20T12:24:50Z'));
  assert.equal(sources.length, 2);
  assert.equal(sources[0].available, true);
  assert.equal(sources[1].label, 'Opción 2');
  assert.equal(sources[1].reason, 'Caducada');
  assert.equal(selectedSource(sources, 1).index, 0);
});

test('source numbering stays stable when earlier links cannot play', () => {
  const sources = sourceOptions(['http://one.example/a.m3u8', 'https://two.example/a.m3u8', 'https://three.example/b.m3u8']);
  assert.equal(sources[0].available, false);
  assert.equal(selectedSource(sources, 0).label, 'Opción 2');
  assert.equal(selectedSource(sources, 2).label, 'Opción 3');
  assert.equal(sources[0].index, 0);
});

test('single sources stay in the catalog and empty catalogs have no selection', () => {
  assert.equal(sourceOptions(['https://one.example/a.m3u8']).length, 1);
  assert.equal(selectedSource([], 0), null);
  assert.equal(selectedSource(sourceOptions(['https://one.example/a.m3u8?e=1000000000']), 0), null);
});

test('public ZicoTV links are distinguishable from links that request a Premium signature', () => {
  const sources = sourceOptions([
    'https://example.com/source.m3u8',
    'https://zicotv.gcorecdn.com/api/player/4',
    'https://bp.zicotv.cc/channels/4',
  ]);
  assert.deepEqual(sources.map(source => source.label), ['Opción 1', 'ZicoTV · público', 'ZicoTV']);
  assert.equal(sources[1].how.address, 'https://zicotv.gcorecdn.com/api/player/4');
  assert.ok(sources.every(source => source.available));
});

test('Ace Stream sources are normalized, registered once and stored as playable HLS', async () => {
  const id = 'a123456789'.repeat(4);
  const direct = `acestream://${id.toUpperCase()}`;
  const query = `acestream:?content_id=${id}&infohash=${'b'.repeat(40)}&title=M%2B%20LaLiga`;
  const regular = 'https://example.com/source.m3u8';
  const hls = `https://video.calamarmenciano.com/ace-hls/${'c'.repeat(32)}/index.m3u8`;
  const calls = [];
  const result = await resolveAceStreams([regular, direct, query, hls], async () => 'test-token', async (url, options) => {
    calls.push([url, options.headers.Authorization, JSON.parse(options.body)]);
    return new Response(JSON.stringify({ url: hls }));
  });
  assert.deepEqual(calls, [['https://video.calamarmenciano.es/ace-register', 'Bearer test-token', { contentId: id }]]);
  assert.deepEqual(result, [regular, hls]);
  assert.equal(sourceOptions(result)[1].available, true);
  assert.equal(aceContentId(regular), null);
  assert.throws(() => aceContentId('acestream:?infohash=' + id), /Content ID/);
  assert.throws(() => aceContentId(query + '&content_id=' + id), /Content ID/);
});

test('Ace registry accepts a result from the migrated host', async () => {
  const id = 'a'.repeat(40);
  const hls = `https://video.calamarmenciano.es/ace-hls/${'b'.repeat(32)}/index.m3u8`;
  const result = await resolveAceStreams([`acestream://${id}`], async () => 'test-token', async (url) => {
    assert.equal(url, 'https://video.calamarmenciano.es/ace-register');
    return new Response(JSON.stringify({ url: hls }));
  });
  assert.deepEqual(result, [hls]);
});

test('regular sources work without Ace Stream registration and failures surface in the editor', async () => {
  const regular = 'https://example.com/source.m3u8';
  assert.deepEqual(await resolveAceStreams([regular, regular], () => assert.fail('unexpected authentication')), [regular]);
  const direct = 'acestream://' + 'a'.repeat(40);
  await assert.rejects(resolveAceStreams([direct], async () => 'test', async () => new Response(null, { status: 401 })), /administración/);
  await assert.rejects(resolveAceStreams([direct], async () => 'test', async () => Response.json({ url: regular })), /IONOS/);
});


test('source selector appears only for multiple sources and disappears when returning to one', () => {
  const doc = { createElement: () => ({ children: [], setAttribute() {}, addEventListener() {},
    append(...items) { this.children.push(...items); } }) };
  const container = { ownerDocument: doc, children: [], hidden: false,
    replaceChildren(...items) { this.children = items; } };
  const sources = sourceOptions(['https://one.example/a.m3u8', 'https://two.example/a.m3u8']);
  renderSourcePicker(container, sources, 0, () => {});
  assert.equal(container.hidden, false);
  assert.equal(container.children[0].children[1].children.length, 2);
  renderSourcePicker(container, sources.slice(0, 1), 0, () => {});
  assert.equal(container.hidden, true);
  assert.equal(container.children.length, 0);
  renderSourcePicker(container, [], 0, () => {});
  assert.equal(container.hidden, true);
});

test('player pages of channels play through the hosting; elsewhere they still need the app', async () => {
  const { webPlayback } = await import('../web/catalog.js');
  const page = 'https://player.example/canal/primera-federacion?x=1';
  const [source] = sourceOptions([page]);
  assert.equal(source.available, true);
  assert.equal(source.how.kind, 'hls');
  assert.equal(source.how.page, true);
  assert.equal(source.how.address, 'https://calamarmenciano.com/calamar-player.php?page=https%3A%2F%2Fplayer.example%2Fcanal%2Fprimera-federacion%3Fx%3D1&hls=1');
  assert.equal(webPlayback(page).ok, false);
  assert.equal(sourceOptions(['https://cdn.example/live.m3u8'])[0].how.address, undefined);
});
test('zicotv player and channel pages use the renewable custom player', () => {
  for (const page of ['https://zicotv.cc/api/player/1', 'https://bp.zicotv.cc/channels/42898']) {
    const [source] = sourceOptions([page]);
    assert.equal(source.available, true);
    assert.equal(source.how.kind, 'hls');
    assert.equal(source.how.renewable, true);
    assert.equal(source.how.address, undefined);
  }
  assert.notEqual(sourceOptions(['http://zicotv.cc/api/player/1'])[0].how.kind, 'frame');
  assert.equal(sourceOptions(['https://zicotv.cc.evil.example/x'])[0].how.kind, 'hls');
});

test('Drive VOD skips the obsolete web host and starts directly in HLS on incompatible browsers', () => {
  const token = 'ABC_'.repeat(20);
  const old = 'https://calamarmenciano.com/calamar-drive.php?id=episode&v=' + token;
  const [drive, live, vidara] = sourceOptions([old, 'https://test.example/live.m3u8', 'https://vidara.to/e/AbC123xy']);
  const browser = { vod: true, canUseHls: true, canPlayDriveContainer: false };
  assert.equal(preferDriveCompatibility(drive, browser), true);
  assert.equal(drive.how.compatibility, 'https://video.calamarmenciano.es/calamar-drive.php?id=episode&v=' + token + '&hls=1');
  assert.equal(preferDriveCompatibility(drive, { ...browser, canUseHls: false }), false);
  assert.equal(preferDriveCompatibility(drive, { ...browser, canPlayDriveContainer: true }), false);
  assert.equal(preferDriveCompatibility(drive, { ...browser, vod: false }), false);
  assert.equal(preferDriveCompatibility(live, browser), false);
  assert.equal(preferDriveCompatibility(vidara, browser), false);
});
