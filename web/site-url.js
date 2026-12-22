// Keep published links on the current official site. Local fixtures and packaged TVs retain the legacy default.
export const LEGACY_WEB_BASE = 'https://djyuanyo.github.io/Calamar-TV/';
export function siteBase(location = globalThis.location) {
  const origin = location?.origin;
  if (origin === 'https://calamartv.com' || origin === 'https://www.calamartv.com') return origin + '/';
  return LEGACY_WEB_BASE;
}
export const WEB_BASE = siteBase();
