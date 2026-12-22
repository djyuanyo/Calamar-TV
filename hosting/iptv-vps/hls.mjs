import { createServer } from 'node:http';
import { cpus } from 'node:os';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { spawn } from 'node:child_process';
import { mkdir, open, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { openUpstream } from './upstream.mjs';
import { createRegistry } from './register.mjs';
import { verifyViewer } from './access.mjs';

const route = /^\/iptv-hls\/([a-f0-9]{32})\/(index\.m3u8|seg[0-9]{1,16}\.ts)$/;
const origins = new Set(['https://djyuanyo.github.io', 'https://calamarmenciano.com', 'https://www.calamarmenciano.com', 'https://calamartv.com']);
const wordpressPlayback = new Set(['https://calamarmenciano.es', 'https://www.calamarmenciano.es']);
const sampleBytes = 256 * 1024;
const presenceIdle = 45000;
const watchId = /^[a-f0-9]{32}$/;

function serviceCpu() {
  try {
    const group = /^0::(.+)$/m.exec(readFileSync('/proc/self/cgroup', 'utf8'))?.[1];
    if (!group) return null;
    const dir = join('/sys/fs/cgroup', group);
    const [quota, period] = readFileSync(join(dir, 'cpu.max'), 'utf8').trim().split(/\s+/).map(Number);
    const used = Number(/^usage_usec (\d+)$/m.exec(readFileSync(join(dir, 'cpu.stat'), 'utf8'))?.[1]);
    return quota > 0 && period > 0 && Number.isFinite(used) ? { used, cores: quota / period } : null;
  } catch { return null; }
}

function snapshot() {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += Object.values(times).reduce((sum, time) => sum + time, 0);
  }
  return { idle, total, service: serviceCpu(), at: performance.now() };
}

function cpuLoad(before, after) {
  const elapsed = after.at - before.at;
  const total = after.total - before.total;
  const system = total > 0 ? 1 - (after.idle - before.idle) / total : 0;
  const service = elapsed > 0 && before.service && after.service
    ? (after.service.used - before.service.used) / (1000 * elapsed * after.service.cores) : 0;
  return Math.max(system, service);
}

export function createPressureGate() {
  let busy = false;
  let consecutive = 0;
  return load => {
    const beyondThreshold = busy ? load <= 0.60 : load >= 0.75;
    consecutive = beyondThreshold ? consecutive + 1 : 0;
    if (consecutive >= (busy ? 8 : 3)) {
      busy = !busy;
      consecutive = 0;
    }
    return busy;
  };
}

function startPressureSampler() {
  const observe = createPressureGate();
  let previous = snapshot();
  let busy = false;
  const timer = setInterval(() => {
    const next = snapshot();
    busy = observe(cpuLoad(previous, next));
    previous = next;
  }, 2000);
  timer.unref();
  return { busy: () => busy, close: () => clearInterval(timer) };
}

async function inspectInput(source, signal, ffprobe) {
  const iterator = source[Symbol.asyncIterator]();
  const prefix = [];
  const deadline = sleep(1500, null, { signal, ref: false });
  let size = 0;
  let pending;
  while (size < sampleBytes) {
    pending = iterator.next();
    const chunk = await Promise.race([pending, deadline]);
    if (!chunk) {
      pending.catch(() => {}); // The probe can still be running if the live input closes.
      break;
    }
    pending = null;
    if (chunk.done) break;
    prefix.push(chunk.value);
    size += chunk.value.length;
  }
  const probe = spawn(ffprobe, ['-v', 'error', '-f', 'mpegts', '-protocol_whitelist', 'pipe',
    '-probesize', String(sampleBytes), '-analyzeduration', '1000000', '-i', 'pipe:0',
    '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height', '-of', 'json'],
  { signal, killSignal: 'SIGKILL', stdio: ['pipe', 'pipe', 'ignore'] });
  const timeout = setTimeout(() => probe.kill('SIGKILL'), 1800);
  let output = '';
  probe.stdout.setEncoding('utf8').on('data', data => { output += data; });
  probe.stdin.on('error', () => {});
  const closed = new Promise(resolve => { probe.on('error', () => {}); probe.once('close', resolve); });
  probe.stdin.end(Buffer.concat(prefix, size).subarray(0, sampleBytes));
  await closed;
  clearTimeout(timeout);
  let streams;
  try { streams = JSON.parse(output).streams; } catch { streams = []; }

  // Replay the bytes inspected by FFprobe so it and the player share one provider connection.
  const replay = Readable.from((async function* () {
    yield* prefix;
    let chunk = await (pending || iterator.next());
    while (!chunk.done) {
      yield chunk.value;
      chunk = await iterator.next();
    }
  })());
  const video = streams?.find(s => s.codec_type === 'video');
  const audio = streams?.find(s => s.codec_type === 'audio');
  return { replay, copyVideo: video?.codec_name === 'h264' && video.pix_fmt === 'yuv420p'
    && video.width > 0 && video.width <= 1920 && video.height > 0 && video.height <= 1080,
  copyAudio: audio?.codec_name === 'aac' };
}

export async function createIptvHls({ channels, root, register, input = openUpstream, underPressure = () => false,
  authorizePresence = async () => false,
  idleMs = 45000, startupMs = 9000, ffmpeg = '/usr/bin/ffmpeg', ffprobe = '/usr/bin/ffprobe' }) {
  await mkdir(root, { recursive: true, mode: 0o750 });
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-f0-9]{32}$/.test(entry.name)) await rm(join(root, entry.name), { recursive: true });
  }
  const running = new Map();
  const viewers = new Map();

  async function packageStream({ dir, source, stop, startNumber }) {
    await mkdir(dir, { recursive: true, mode: 0o750 });
    const stream = await input(source, stop.signal);
    try {
      const { replay, copyVideo, copyAudio } = await inspectInput(stream, stop.signal, ffprobe);
      stop.signal.throwIfAborted();
      const video = copyVideo ? ['-c:v', 'copy'] : [
        '-vf', "scale=-2:'min(720,trunc(ih/2)*2)',fps=30", '-c:v', 'libx264', '-preset', 'superfast',
        '-pix_fmt', 'yuv420p', '-threads:v', '1', '-crf', '22', '-maxrate', '2500k', '-bufsize', '5000k',
        '-force_key_frames', 'expr:gte(t,n_forced*2)',
      ];
      const audio = copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2'];
      const child = spawn(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-fflags', '+genpts+discardcorrupt', '-filter_threads', '1',
        '-threads', '1', '-f', 'mpegts', '-protocol_whitelist', 'pipe', '-i', 'pipe:0',
        '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', ...video, ...audio,
        '-f', 'hls', '-hls_time', '2', '-hls_list_size', '8', '-hls_delete_threshold', '4',
        // Keep the existing sequence when the provider reconnects during the same session.
        '-start_number', String(startNumber), '-hls_flags', 'delete_segments+temp_file+omit_endlist+append_list+independent_segments',
        '-hls_segment_filename', 'seg%d.ts', 'index.m3u8',
      ], { cwd: dir, signal: stop.signal, killSignal: 'SIGKILL', stdio: ['pipe', 'ignore', 'ignore'] });
      const closed = new Promise(resolve => { child.on('error', () => {}); child.once('close', resolve); });
      const transfer = pipeline(replay, child.stdin, { signal: stop.signal }).catch(() => {});
      await closed;
      stream.destroy();
      await transfer;
    } finally { stream.destroy(); }
  }

  function run(session) {
    session.work = packageStream(session).catch(() => {}).finally(() => {
      session.work = null;
      session.retryAt = Date.now() + 2000;
    });
  }

  async function dispose(key, session) {
    if (session.stop.signal.aborted) return;
    session.stop.abort();
    await session.work;
    try { await rm(session.dir, { recursive: true, force: true }); }
    finally { running.delete(key); }
  }

  const interval = setInterval(() => {
    const now = Date.now();
    for (const [key, session] of running) {
      if (session.stop.signal.aborted) continue;
      if (now - session.used >= idleMs) void dispose(key, session).catch(() => {});
      else if (!session.work && now >= session.retryAt) run(session);
    }
    for (const [id, viewer] of viewers) {
      if (viewer.at <= now - presenceIdle) viewers.delete(id);
    }
  }, 1000);
  interval.unref();

  const reply = (res, status) => {
    if (status === 503) res.setHeader('Retry-After', '2');
    res.writeHead(status).end();
  };

  async function serve(req, res) {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const origin = req.headers.origin;
    // WordPress only needs the HLS playlists and segments, not the service APIs.
    if (origin && !origins.has(origin) && !(wordpressPlayback.has(origin)
        && ['GET', 'HEAD', 'OPTIONS'].includes(req.method) && route.test(req.url.split('?', 1)[0]))) {
      return reply(res, 403);
    }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    if ((req.url === '/iptv-hls/register' || req.url === '/iptv-hls/original') && register) return register(req, res);
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/iptv-hls/presence') {
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization');
        return reply(res, 204);
      }
      if (req.method !== 'GET') return reply(res, 405);
      const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(req.headers.authorization || '')?.[1];
      if (!token || token.length > 8192 || !await authorizePresence(token)) return reply(res, 401);
      const rows = [];
      const cutoff = Date.now() - presenceIdle;
      for (const [id, viewer] of viewers) if (viewer.at > cutoff) rows.push({ id, key: viewer.key });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ rows }));
      return;
    }
    const match = route.exec(url.pathname);
    if (!match || !Object.hasOwn(channels, match[1])) return reply(res, 404);
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Range');
      return reply(res, 204);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405);

    const [, key, name] = match;
    const watch = url.searchParams.get('iptv_watch');
    const tracked = watchId.test(watch ?? '');
    const manifest = name === 'index.m3u8';
    if (manifest && req.method === 'HEAD') {
      if (url.searchParams.get('admission') === '1') {
        res.setHeader('X-Calamar-Admission', underPressure() ? 'busy' : 'normal');
      }
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }).end();
      return;
    }
    let session = running.get(key);
    if (!session) {
      if (!manifest) return reply(res, 404);
      const now = Date.now();
      session = { dir: join(root, key), source: channels[key], stop: new AbortController(),
        used: now, startNumber: Math.floor(now / 1000) };
      running.set(key, session);
      run(session);
    }
    if (session.stop.signal.aborted) return reply(res, 503);
    if (req.method === 'GET') session.used = Date.now();

    const deadline = Date.now() + startupMs;
    while (!res.destroyed && !session.stop.signal.aborted) {
      let file;
      try { file = await open(join(session.dir, name), 'r'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (file) {
        try {
          const { size, mtimeMs } = await file.stat();
          if (res.destroyed) return;
          if (!manifest || Date.now() - mtimeMs < 12000) {
            if (manifest && tracked) {
              const playlist = (await file.readFile('utf8')).replace(/^(seg\d{1,16}\.ts)(?=\r?$)/gm, `$1?iptv_watch=${watch}`);
              res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': Buffer.byteLength(playlist) }).end(playlist);
              return;
            }
            res.writeHead(200, { 'Content-Type': manifest ? 'application/vnd.apple.mpegurl' : 'video/mp2t', 'Content-Length': size });
            if (req.method === 'HEAD') res.end();
            else {
              await pipeline(file.createReadStream({ autoClose: false }), res);
              if (!manifest && tracked && size > 0 && (viewers.size < 4096 || viewers.has(watch))) {
                viewers.set(watch, { key, at: Date.now() });
              }
            }
            return;
          }
        } finally { await file.close(); }
      }
      if (!manifest || Date.now() >= deadline) return reply(res, manifest ? 503 : 404);
      await sleep(200);
    }
    if (!res.destroyed) reply(res, 503);
  }

  const server = createServer({ headersTimeout: 10000, requestTimeout: 15000 }, (req, res) => {
    void serve(req, res).catch(() => {
      if (res.destroyed) return;
      if (res.headersSent) res.destroy();
      else reply(res, 503);
    });
  });
  return { server, async close() {
    clearInterval(interval);
    server.close();
    server.closeAllConnections();
    await Promise.all([...running].map(([key, session]) => dispose(key, session)));
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raw = await readFile(process.argv[2] || '/etc/calamar-iptv-vps/sources.json', 'utf8');
  const channels = JSON.parse(raw);
  if (!channels || typeof channels !== 'object' || Array.isArray(channels)
      || Object.entries(channels).some(([key, value]) => !/^[a-f0-9]{32}$/.test(key) || typeof value !== 'string')) {
    throw new Error('Registro IPTV no válido');
  }
  const [{ verifyAdmin }, { vpsIptvSource }] = await Promise.all([
    import('file:///opt/calamar-acestream/registry.mjs'), import('./http-stream.mjs'),
  ]);
  const registry = await createRegistry({ seed: channels, authorize: verifyAdmin, authorizeViewer: verifyViewer, accepts: vpsIptvSource,
    stateFile: join(process.env.STATE_DIRECTORY || '/var/lib/calamar-iptv-vps', 'registered.json') });
  const pressure = startPressureSampler();
  const service = await createIptvHls({ ...registry, underPressure: pressure.busy, authorizePresence: verifyAdmin,
    root: process.env.CACHE_DIRECTORY || '/var/cache/calamar-iptv-vps' });
  service.server.listen(6883, '127.0.0.1');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    pressure.close();
    void service.close();
  });
}
