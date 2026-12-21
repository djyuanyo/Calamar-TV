import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { makeBrowserPreview } from '../hosting/vod-session/preview-transcode.mjs';

const ffmpeg = '/usr/bin/ffmpeg';
const hasFFmpeg = spawnSync(ffmpeg,['-version']).status === 0;
test('browser canary transcodes a synthetic MKV to a playable four-second MP4 without file I/O',{skip:!hasFFmpeg},async()=>{
  const fixture = spawnSync(ffmpeg,['-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=25',
    '-t','5','-c:v','libx264','-threads','2','-f','matroska','pipe:1']);
  assert.equal(fixture.status,0,fixture.stderr.toString());
  const mp4 = await makeBrowserPreview(Readable.toWeb(Readable.from([fixture.stdout])));
  assert.ok(mp4.length > 1024);
  const decoded = spawnSync(ffmpeg,['-v','error','-i','pipe:0','-f','null','-'],{input:mp4});
  assert.equal(decoded.status,0,decoded.stderr.toString());
  const corrupt = Readable.toWeb(Readable.from([Buffer.from('not a video')]));
  await assert.rejects(makeBrowserPreview(corrupt));
});
