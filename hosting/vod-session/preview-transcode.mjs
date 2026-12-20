import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MAX_SOURCE = 32 * 1024 * 1024;
const MAX_OUTPUT = 4 * 1024 * 1024;

/** A deliberately bounded browser preview. No file, URL, credentials or user
 * input are passed to FFmpeg; the caller provides the authenticated byte stream.
 */
export async function makeBrowserPreview(source, { signal, binary = '/usr/bin/ffmpeg' } = {}) {
  if (!source || typeof source.getReader !== 'function') throw Error('Missing private preview input');
  let consumed = 0, produced = 0;
  const abort = AbortSignal.any([AbortSignal.timeout(24000), ...(signal ? [signal] : [])]);
  const child = spawn(binary, ['-hide_banner','-nostdin','-loglevel','error',
    '-protocol_whitelist','pipe','-threads','2','-i','pipe:0','-t','4',
    '-map','0:v:0','-map','0:a:0?','-sn','-dn','-vf','scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2',
    '-c:v','libx264','-preset','veryfast','-threads','2','-crf','25','-pix_fmt','yuv420p',
    '-c:a','aac','-b:a','96k','-movflags','+empty_moov+frag_keyframe+default_base_moof',
    '-f','mp4','pipe:1'], {stdio:['pipe','pipe','ignore'],signal:abort,killSignal:'SIGKILL'});
  const monitor = new Transform({
    transform(chunk,encoding,cb) {
      consumed += chunk.length;
      cb(consumed > MAX_SOURCE ? Error('Private preview source limit reached') : null, chunk);
    }
  });
  const result = new Promise((resolve,reject) => {
    child.once('error',reject);
    child.once('close',code => code === 0 ? resolve() : reject(Error('Private preview encoder failed')));
  });
  const chunks = [];
  child.stdout.on('data', chunk => {
    produced += chunk.length;
    if (produced > MAX_OUTPUT) child.kill('SIGKILL');
    else chunks.push(chunk);
  });
  const input = pipeline(Readable.fromWeb(source),monitor,child.stdin);
  try {
    await Promise.all([result,input.catch(error => {
      // FFmpeg finishes a short clip before consuming the entire movie.
      if (error?.code !== 'EPIPE' && error?.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
    })]);
    const preview = Buffer.concat(chunks);
    if (produced > MAX_OUTPUT || preview.length < 1024 || preview.subarray(4,8).toString() !== 'ftyp')
      throw Error('Invalid browser preview');
    return preview;
  } finally { if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL'); }
}
