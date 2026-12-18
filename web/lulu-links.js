import { LULU_PUBLIC_ORIGIN, lulustreamEmbed, canonicalDriveLink } from './catalog.js';

const LEGACY_APP_ORIGIN = 'https://luluvido.com';

function withOrigin(address, origin) {
  if (!lulustreamEmbed(address)) return address;
  const u = new URL(address.trim());
  return origin + u.pathname + u.search + u.hash;
}

function mapSources(sections, edit) {
  return Object.fromEntries(Object.entries(sections || {}).map(([section, items]) => [section, (items || []).map(item => (
    item.episodes ? { ...edit(item), episodes: item.episodes.map(edit) } : edit(item)
  ))]));
}

/** Existing and newly imported Drive media use the .es video host without changing identities or tokens. */
export function driveCatalogLinks(sections) {
  return mapSources(sections, item => ({
    ...item,
    ...(typeof item.url === 'string' ? { url: canonicalDriveLink(item.url) } : {}),
    ...(Array.isArray(item.mirrors) ? { mirrors: item.mirrors.map(canonicalDriveLink) } : {}),
  }));
}

/** Change only the host. Include additional video sources as well as movies and episodes. */
export function luluPublicLinks(sections) {
  let changed = 0;
  const move = address => {
    const next = withOrigin(address, LULU_PUBLIC_ORIGIN);
    if (next !== address) changed++;
    return next;
  };
  return {
    sections: mapSources(sections, item => ({
      ...item,
      ...(typeof item.url === 'string' ? { url: move(item.url) } : {}),
      ...(Array.isArray(item.mirrors) ? { mirrors: item.mirrors.map(move) } : {}),
    })),
    changed,
  };
}

/** The current Android app only reads url and only accepts the previous provider names. */
export function luluStorageLinks(sections) {
  return mapSources(sections, item => {
    if (typeof item.url !== 'string' || !item.url.startsWith(LULU_PUBLIC_ORIGIN + '/') || !lulustreamEmbed(item.url)) {
      if (!item.luluUrl) return item;
      const { luluUrl: obsolete, ...rest } = item;
      return rest;
    }
    return { ...item, url: withOrigin(item.url, LEGACY_APP_ORIGIN), luluUrl: item.url };
  });
}

/** Read the new URL on web, only if it represents the same exact legacy entry. */
export function luluWebLinks(sections) {
  return mapSources(sections, item => (
    typeof item.luluUrl === 'string' && item.luluUrl.startsWith(LULU_PUBLIC_ORIGIN + '/') &&
    lulustreamEmbed(item.luluUrl) &&
    withOrigin(item.luluUrl, LEGACY_APP_ORIGIN) === item.url
      ? { ...item, url: item.luluUrl }
      : item
  ));
}
