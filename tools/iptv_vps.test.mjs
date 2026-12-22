import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createIptvHls, createPressureGate } from '../hosting/iptv-vps/hls.mjs';
import { openUpstream } from '../hosting/iptv-vps/upstream.mjs';
import { activeIptvViewers, iptvOverflow, isIptvOverflow } from '../web/iptv-vps.js';
import { webPlayback } from '../web/catalog.js';

test('IPTV pressure requires sustained load and has a lower recovery threshold', () => {
  const observe = createPressureGate();
  assert.deepEqual([0.9, 0.9, 0.50, 0.80, 0.81, 0.75].map(observe), [false, false, false, false, false, true]);
  assert.equal(observe(0.70), true);
  assert.deepEqual(Array.from({ length: 8 }, () => observe(0.60)), [true, true, true, true, true, true, true, false]);
});

test('overflow uses .es admission and the same local stream only on an explicit hosting decision', async () => {
  const key = '0'.repeat(32);
  const old = 'https://calamarmenciano.com/calamar-tv-relay.php';
  const relay = 'https://calamarmenciano.es/calamar-tv-relay.php';
  const origin = `https://video.calamarmenciano.es/iptv-hls/${key}/index.m3u8`;
  const stream = `${relay}?stream=1&backup=${key}`;
  const sample = Buffer.alloc(188 * 3);
  for (let i = 0; i < sample.length; i += 188) sample[i] = 0x47;
  const calls = [];
  const fixture = async (url, options) => {
    calls.push(url);
    if (url === `${relay}?admission=${key}`) {
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      return Response.json({ hosting: true, url: 'https://invalid.example/live.ts' });
    }
    assert.equal(url, stream);
    return new Response(sample, { headers: { 'Content-Type': 'video/mp2t' } });
  };
  const authorized = await iptvOverflow(origin, fixture);
  assert.equal(authorized, stream);
  assert.deepEqual(webPlayback(authorized, { pages: true }), { ok: true, kind: 'ts', relay: false });
  const reply = await fixture(authorized);
  assert.equal(reply.headers.get('content-type'), 'video/mp2t');
  assert.deepEqual(new Uint8Array(await reply.arrayBuffer()).filter((value, i) => i % 188 === 0), Uint8Array.from([0x47, 0x47, 0x47]));
  assert.deepEqual(calls, [`${relay}?admission=${key}`, stream]);
  assert.ok(isIptvOverflow(`${old}?stream=1&backup=${key}`));
  assert.ok(isIptvOverflow(stream));
  assert.equal(isIptvOverflow(stream + '&extra=1'), false);
  assert.equal(isIptvOverflow(stream.replace('.es/', '.es.example.org/')), false);

  for (const fail of [
    () => Response.json({ hosting: false }),
    () => Response.json({ hosting: 'true' }),
    () => new Response('', { status: 503 }),
    () => { throw new Error('admission unavailable'); },
  ]) assert.equal((await iptvOverflow(origin, async url => {
    assert.equal(url, `${relay}?admission=${key}`);
    return fail();
  })) || origin, origin, 'a false or unavailable response keeps the original VPS stream');
  assert.equal(await iptvOverflow('https://example.com/live.m3u8', async () => assert.fail('unexpected request')), null);
});

test('IPTV presence requires a matching VPS session and deduplicates reconnects', async () => {
  const rows = [
    { id: 'one', uid: 'a', target: 'c:one', title: 'Canal', vpsKey: 'key' },
    { id: 'two', uid: 'a', target: 'c:one', title: 'Canal', vpsKey: 'key' },
    { id: 'three', uid: 'b', target: 'c:one', title: 'Canal', vpsKey: 'key' },
    { id: 'four', uid: 'b', target: 'c:two', title: 'Otro', vpsKey: 'key' },
    { id: 'five', uid: 'b', target: 'l:series', title: 'Capítulo 2', vpsKey: null },
  ];
  const found = await activeIptvViewers('token', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer token');
    if (url.endsWith('/presence')) assert.equal(url, 'https://video.calamarmenciano.es/iptv-hls/presence');
    return Response.json(url.endsWith('/presence') ? { rows: [
      { id: 'one', key: 'key' }, { id: 'two', key: 'key' }, { id: 'three', key: 'other' },
    ] } : { rows });
  });
  assert.deepEqual(found.map(viewer => [viewer.uid, viewer.target, viewer.device]),
    [['a', 'c:one', 'iptv'], ['b', 'l:series', 'iptv']]);
});

test('the provider connection rejects private destinations', async () => {
  await assert.rejects(openUpstream('http://127.0.0.1:8080/test', AbortSignal.timeout(1000)), /dirección pública/);
});

test('reconnecting the provider keeps the sequence numbers of segments already in the HLS playlist', { timeout: 15000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'calamar-iptv-reconnect-'));
  const key = 'a'.repeat(32);
  let service;
  try {
    const sample = execFileSync('/usr/bin/ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=size=160x90:rate=25', '-t', '7', '-c:v', 'libx264', '-g', '50',
      '-f', 'mpegts', 'pipe:1']);
    service = await createIptvHls({ root: temp, channels: { [key]: 'test' },
      input: async () => Readable.from([sample]) });
    const { server } = service;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = `http://127.0.0.1:${server.address().port}/iptv-hls/${key}/index.m3u8`;
    async function readPlaylist() {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const text = await response.text();
      const first = Number(text.match(/^#EXT-X-MEDIA-SEQUENCE:(\d+)$/m)[1]);
      const segments = [...text.matchAll(/^seg(\d+)\.ts$/gm)].map(match => Number(match[1]));
      return { first, segments };
    }
    const initial = await readPlaylist();
    assert.equal(initial.first, initial.segments[0]);
    const deadline = Date.now() + 6000;
    let renewed;
    do {
      await delay(200);
      renewed = await readPlaylist();
    } while (renewed.segments.at(-1) < initial.first + 4 && Date.now() < deadline);
    assert(renewed.segments.at(-1) >= initial.first + 4, 'the provider must reconnect');
    assert(renewed.segments.includes(initial.segments.at(-1)), 'the previous segment must still be in the window');
    assert.deepEqual(renewed.segments, renewed.segments.map((_, index) => renewed.first + index));
  } finally {
    if (service) await service.close();
    await rm(temp, { recursive: true, force: true });
  }
});

test('three HLS channels play concurrently and viewers of the same channel share its input', { timeout: 15000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'calamar-iptv-test-'));
  const [first, second, third, unknown] = ['a', 'b', 'c', 'd'].map(value => value.repeat(32));
  const keys = [first, second, third];
  const channels = Object.fromEntries(keys.map((key, i) => [key, `http://example.com/private/account/${i + 1}`]));
  const inputs = [];
  let busy = false;
  let service;
  try {
    function sample(video, audio) {
      return execFileSync('/usr/bin/ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '7', '-c:v', video, '-g', '50',
        '-c:a', audio, '-f', 'mpegts', 'pipe:1'], { maxBuffer: 4 * 1024 * 1024 });
    }
    const samples = new Map([
      [channels[first], sample('mpeg2video', 'mp2')], [channels[second], sample('libx264', 'aac')],
      [channels[third], sample('libx264', 'mp2')],
    ]);
    service = await createIptvHls({ root: temp, channels, underPressure: () => busy, authorizePresence: async token => token === 'admin.test.token',
      input: async source => { inputs.push(source); return Readable.from([samples.get(source)]); } });
    const { server } = service;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${server.address().port}/iptv-hls`;
    const head = await fetch(`${endpoint}/${first}/index.m3u8`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'application/vnd.apple.mpegurl');
    assert.equal(head.headers.get('x-calamar-admission'), null);
    assert.equal((await fetch(`${endpoint}/${first}/index.m3u8?admission=1`, { method: 'HEAD' }))
      .headers.get('x-calamar-admission'), 'normal');
    assert.deepEqual(inputs, []);
    // Verify the canonical website's origin using HEAD only: no upstream media is requested.
    const websiteOrigin = 'https://calamartv.com';
    const websiteHead = await fetch(`${endpoint}/${first}/index.m3u8`, {
      method: 'HEAD', headers: { Origin: websiteOrigin }
    });
    assert.equal(websiteHead.status, 200);
    assert.equal(websiteHead.headers.get('access-control-allow-origin'), websiteOrigin);
    const foreignHead = await fetch(`${endpoint}/${first}/index.m3u8`, {
      method: 'HEAD', headers: { Origin: 'https://example.invalid' }
    });
    assert.equal(foreignHead.status, 403);
    assert.equal(foreignHead.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(inputs, []);
    const origin = 'https://djyuanyo.github.io';
    const viewers = [first, first, second, third];
    const manifests = await Promise.all(viewers.map(key => fetch(`${endpoint}/${key}/index.m3u8`, { headers: { Origin: origin } })));
    const segments = await Promise.all(manifests.map(async response => {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      const text = await response.text();
      assert.match(text, /^#EXTM3U/m);
      assert.doesNotMatch(text, /example\.com|private/);
      return text.match(/^seg\d+\.ts$/m)[0];
    }));
    assert.deepEqual(inputs.sort(), Object.values(channels).sort());
    const mediaFiles = await Promise.all(segments.map(async (segment, index) => {
      const file = await fetch(`${endpoint}/${viewers[index]}/${segment}`);
      assert.equal(file.status, 200);
      return Buffer.from(await file.arrayBuffer());
    }));
    for (const [index, media] of mediaFiles.entries()) {
      const probe = execFileSync('/usr/bin/ffprobe', ['-v', 'error', '-of', 'json', '-show_entries', 'stream=codec_name,r_frame_rate', 'pipe:0'], { input: media });
      const streams = JSON.parse(probe).streams;
      assert.deepEqual(streams.map(stream => stream.codec_name), ['h264', 'aac']);
      assert.equal(streams[0].r_frame_rate, viewers[index] === first ? '30/1' : '25/1');
    }
    // Only the later viewer requests another segment after all original responses have finished.
    busy = true;
    assert.equal((await fetch(`${endpoint}/${first}/index.m3u8?admission=1`, { method: 'HEAD' }))
      .headers.get('x-calamar-admission'), 'busy');
    const stillWatching = await fetch(`${endpoint}/${first}/${segments[1]}`);
    assert.equal(stillWatching.status, 200);
    assert.deepEqual(Buffer.from(await stillWatching.arrayBuffer()), mediaFiles[1]);
    assert.equal(inputs.filter(source => source === channels[first]).length, 1);
    const watch = '9'.repeat(32);
    const auth = { headers: { Authorization: 'Bearer admin.test.token' } };
    const present = async () => (await (await fetch(`${endpoint}/presence`, auth)).json()).rows;
    assert.equal((await fetch(`${endpoint}/presence`)).status, 401);
    const playlist = await (await fetch(`${endpoint}/${first}/index.m3u8?iptv_watch=${watch}`)).text();
    const tracked = playlist.match(/^seg\d+\.ts\?iptv_watch=[a-f0-9]{32}$/m)[0];
    assert.ok(tracked.endsWith(watch));
    assert.deepEqual(await present(), []);
    assert.equal((await fetch(`${endpoint}/${first}/${tracked}`, { method: 'HEAD' })).status, 200);
    assert.deepEqual(await present(), []);
    const media = await fetch(`${endpoint}/${first}/${tracked}`);
    assert.equal(media.status, 200);
    await media.arrayBuffer();
    assert.deepEqual(await present(), [{ id: watch, key: first }]);
    assert.equal((await fetch(`${endpoint}/${unknown}/index.m3u8`)).status, 404);
  } finally {
    if (service) await service.close();
    await rm(temp, { recursive: true, force: true });
  }
});
