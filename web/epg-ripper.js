import { epgId, epgSource } from './epg.js';
import { WEB_BASE } from './site-url.js';
export const RIPPER_GUIDE = WEB_BASE + 'data/ripper-es.xml.gz';
export function channelGuideFields(url, rawId) {
  const override = url.trim(), value = rawId.trim();
  if (!override && !value) return { source: '', id: '' };
  const id = epgId(value);
  if (!id) throw new Error('Introduce un ID válido para el canal en la EPG.');
  const source = override ? epgSource(override) : RIPPER_GUIDE;
  if (!source) throw new Error('La URL de la guía debe ser HTTPS y no puede incluir contraseñas ni tokens.');
  return { source, id };
}

const normalized = value => String(value || '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\+/g, ' plus ')
  .replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(?:es|espana) /, '')
  .replace(/(?: (?:fhd|uhd|hd|sd|4k|hevc|1080p|720p))+$/, '')
  .replace(/ /g, '');

export function ripperMatches(channels, guide) {
  const aliases = new Map([
    ['laligahypermotion', 'LaLiga.TV.Hypermotion.es'],
    ['mpluslaliga', 'M+.LALIGA.TV.es'],
    ['ligadecampeones', 'Movistar.Liga.de.Campeones.es'],
    ['mplusligadecampeones', 'Movistar.Liga.de.Campeones.es'],
  ]);
  for (let n = 2; n <= 10; n++) {
    aliases.set('mpluslaliga' + n, 'M+.LALIGA.TV.' + n + '.es');
    aliases.set('laligahypermotion' + n, 'LaLiga.TV.Hypermotion.' + n + '.es');
    aliases.set('ligadecampeones' + n, 'Movistar.Liga.de.Campeones.' + n + '.es');
    aliases.set('mplusligadecampeones' + n, 'Movistar.Liga.de.Campeones.' + n + '.es');
  }
  const exact = new Map();
  for (const id of guide.keys()) {
    if (!epgId(id) || !id.endsWith('.es')) continue;
    const key = normalized(id.slice(0, -3));
    exact.set(key, exact.has(key) ? '' : id);
  }
  return channels.flatMap(({ id, name, tdt, epgUrl, epgId: existingId }) => {
    if (!id || tdt || epgUrl || existingId) return [];
    const key = normalized(name);
    const candidate = aliases.get(key) || exact.get(key);
    return candidate && guide.has(candidate) ? [{ id, name, epgId: candidate }] : [];
  });
}

export function assignRipper(channels, proposal) {
  const byId = new Map(proposal.map(row => [row.id, row]));
  return channels.map(channel => {
    const row = byId.get(channel.id);
    return row && channel.name === row.name && !channel.tdt && !channel.epgUrl && !channel.epgId
      ? { ...channel, epgUrl: RIPPER_GUIDE, epgId: row.epgId } : channel;
  });
}
