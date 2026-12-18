import { lulustreamEmbed, luluCatalogLink, canonicalDriveLink } from './catalog.js';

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

/** Correct every video page, including episodes and additional sources, without changing identities. */
export function luluPublicLinks(sections) {
  let changed = 0;
  const move = address => {
    const next = luluCatalogLink(address);
    if (next !== address) changed++;
    return next;
  };
  return {
    sections: mapSources(sections, item => {
      const next = { ...item };
      const primary = lulustreamEmbed(item.url);
      const alternate = lulustreamEmbed(item.luluUrl);
      // The old companion field is accepted only for the same video, never for a replaced source.
      if (typeof item.url === 'string') next.url = move(item.url);
      if ((!item.url || !String(item.url).trim()) && alternate) {
        next.url = luluCatalogLink(item.luluUrl);
        changed++;
      }
      if (typeof item.luluUrl === 'string') {
        if (alternate && (alternate === primary || !item.url || !String(item.url).trim())) {
          next.luluUrl = move(item.luluUrl);
        } else {
          delete next.luluUrl;
          changed++;
        }
      }
      if (Array.isArray(item.mirrors)) next.mirrors = item.mirrors.map(move);
      return next;
    }),
    changed,
  };
}

/** Current clients support luplaylu directly; retain the companion field with the same canonical URL. */
export function luluStorageLinks(sections) {
  return mapSources(luluPublicLinks(sections).sections, item => (
    lulustreamEmbed(item.url) ? { ...item, luluUrl: item.url } : item
  ));
}

/** Normalize old publications immediately for viewing, even before an administrator republishes. */
export function luluWebLinks(sections) {
  return luluPublicLinks(sections).sections;
}
