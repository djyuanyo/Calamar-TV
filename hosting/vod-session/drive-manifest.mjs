/** Rewrites only the Calamar Drive bridge's own flat TS playlist.
 * Both bridgeEndpoint and registryLink come from server configuration.
 * Never use this for third-party or user-provided playlists.
 */
const TAG = /^#(?:EXTM3U|EXT-X-VERSION:[0-9]{1,2}|EXT-X-PLAYLIST-TYPE:VOD|EXT-X-TARGETDURATION:[0-9]{1,4}|EXT-X-MEDIA-SEQUENCE:0|EXT-X-INDEPENDENT-SEGMENTS|EXT-X-DISCONTINUITY|EXTINF:[0-9]{1,5}(?:\.[0-9]{1,6})?,|EXT-X-ENDLIST)$/;
const OPAQUE = /^[A-Za-z0-9_-]{20,80}$/;

export function rewriteDriveManifest(raw, { id, bridgeEndpoint, registryLink }) {
  if (!OPAQUE.test(id) || typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 1024 * 1024)
    throw Error('Invalid Drive manifest');
  const endpoint = new URL(bridgeEndpoint), registered = new URL(registryLink);
  const fields = ['id', 'v'];
  const expected = new Map(fields.map(k => [k, registered.searchParams.get(k)]));
  if (expected.get('id') == null || expected.get('v') == null) throw Error('Missing internal Drive reference');
  const lines = raw.trim().split(/\r?\n/);
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST') throw Error('Invalid Drive manifest');
  let sequence = 0, pending = false;
  const output = lines.map((line, i) => {
    if (TAG.test(line)) {
      if ((line === '#EXTM3U' && i !== 0) || (line === '#EXT-X-ENDLIST' && i !== lines.length - 1) || pending)
        throw Error('Invalid Drive manifest tags');
      if (line.startsWith('#EXTINF:')) pending = true;
      return line;
    }
    const url = new URL(line);
    if (!pending || sequence >= 100000 || url.origin !== endpoint.origin || url.pathname !== endpoint.pathname
      || url.username || url.password || url.hash) throw Error('Unexpected Drive segment');
    const params = url.searchParams;
    if ([...params.keys()].length !== 4
        || !fields.every(k => params.getAll(k).length === 1 && params.get(k) === expected.get(k))
        || params.getAll('hls').length !== 1 || params.get('hls') !== '1'
        || params.getAll('seg').length !== 1 || params.get('seg') !== String(sequence))
      throw Error('Unexpected Drive segment');
    pending = false;
    return `segment/${sequence++}.ts`;
  });
  if (!sequence || pending) throw Error('Empty Drive manifest');
  return output.join('\n') + '\n';
}
