export const ZICO_EMBED_ORIGIN = 'https://zicotv.gcorecdn.com';

// An explicitly published iframe is kept separate from resolved/renewable channel links.
// Never generate a player from an event ID, obtain a signature, or substitute another origin.
const AGENDA_FRAME_PAGE = 'https://djyuanyo.github.io/Calamar-TV/zico-player.html';
const AGENDA_FRAME_HOSTS = { bp: 'bp.zicotv.cc', main: 'zicotv.cc', cdn: 'zicotv.gcorecdn.com', go: 'zicotvgo.sbs' };
export function officialAgendaFrame(address) {
  if (typeof address !== 'string' || address !== address.trim()) return null;
  const match = /^https:\/\/(bp\.zicotv\.cc|zicotv\.cc|zicotv\.gcorecdn\.com|zicotvgo\.sbs)\/api\/player\/([1-9][0-9]{0,15})$/.exec(address);
  if (!match) return null;
  const origin = Object.entries(AGENDA_FRAME_HOSTS).find(([, host]) => match[1] === host);
  return AGENDA_FRAME_PAGE + '#official/' + origin[0] + '/' + match[2];
}

export function officialAgendaTarget(address) {
  if (typeof address !== 'string' || address !== address.trim() || !address.startsWith(AGENDA_FRAME_PAGE + '#')) return null;
  const match = /^official\/(bp|main|cdn|go)\/([1-9][0-9]{0,15})$/.exec(address.slice(AGENDA_FRAME_PAGE.length + 1));
  return match ? 'https://' + AGENDA_FRAME_HOSTS[match[1]] + '/api/player/' + match[2] : null;
}

/** Stable public iframe URL. Only a numeric channel ID crosses into the embed. */
export function zicoPublicIframe(address) {
  try {
    const u = new URL(address);
    const match = /^\/(?:api\/player|channels)\/([1-9][0-9]{0,15})\/?$/.exec(u.pathname);
    return u.origin === ZICO_EMBED_ORIGIN && !u.username && !u.password && match
      ? ZICO_EMBED_ORIGIN + '/api/player/' + match[1] : null;
  } catch { return null; }
}

export function zicoHost(host) {
  return host === 'zicotv.cc' || host.endsWith('.zicotv.cc');
}

/** Fixed channel and API player pages can be re-read when their video token expires. */
export function renewablePage(address) {
  try {
    const u = new URL(address);
    return u.protocol === 'https:' && !u.username && !u.password && zicoHost(u.hostname)
      && (/^\/api\/player\/\d+\/?$/.test(u.pathname) || !!zicoChannelPlayer(address));
  } catch { return false; }
}

/** Channel detail pages and API players share the provider's channel id. */
export function zicoChannelPlayer(address) {
  try {
    const u = new URL(address);
    const match = /^\/channels\/([0-9]{1,16})\/?$/.exec(u.pathname);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port
      && ['zicotv.cc', 'bp.zicotv.cc'].includes(u.hostname) && match
      ? `https://bp.zicotv.cc/api/player/${match[1]}` : null;
  } catch { return null; }
}

/** Public embed or an official short-lived link, without forwarding an API token. */
export function zicoPlayerIframe(address) {
  const channel = zicoChannelPlayer(address);
  if (channel) return channel;
  try {
    const u = new URL(address);
    const player = /^\/api\/player\/([0-9]{1,16})\/?$/.exec(u.pathname);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !player
      || !['zicotv.cc', 'bp.zicotv.cc'].includes(u.hostname)) return null;
    const embed = new URL(`https://bp.zicotv.cc/api/player/${player[1]}`);
    const signature = u.searchParams.get('st');
    if (signature) embed.searchParams.set('st', signature);
    return embed.href;
  } catch { return null; }
}

export async function premiumZicoIframe(page, endpoint, { event, signal, fetcher = globalThis.fetch } = {}) {
  const player = zicoPlayerIframe(page);
  if (!player) throw Error('Canal de ZicoTV no válido.');
  const canonical = player.split('?')[0];
  if (validSignedPlayer(player, canonical)) return player;
  const request = new URL(endpoint);
  const originalQuery = new URL(page).search;
  const proof = /^\?ct_event=\d{1,16}&ct_sig=[a-f0-9]{32}$/.test(originalQuery) ? originalQuery : '';
  request.searchParams.set('zico_embed', canonical + proof);
  request.searchParams.set('zico_mode', 'signed');
  if (event) request.searchParams.set('zico_event', event);
  const response = await fetcher(request.href, {
    method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
  });
  const data = await response.json().catch(() => null);
  if (data?.zicoEmbed !== 1) throw Error('El hosting no devolvió un enlace Premium de ZicoTV.');
  if (!response.ok) throw Error(data.error || 'No se pudo pedir el enlace Premium de ZicoTV.');
  if (!validSignedPlayer(data.url, canonical)) {
    throw Error('El hosting devolvió un enlace Premium no válido para este canal.');
  }
  return data.url;
}

function validSignedPlayer(address, player) {
  if (typeof address !== 'string' || !address.startsWith(player + '?st=')) return false;
  return /^[A-Za-z0-9_.~%+=/-]{16,8192}$/.test(address.slice(player.length + 4));
}
