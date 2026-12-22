// Keep published links on the current official site. Local fixtures and packaged TVs retain the legacy default.
// The recipient of a shared catalog URL always receives the canonical public domain.
export const PUBLIC_SHARE_BASE = 'https://calamartv.com/';
export const LEGACY_WEB_BASE = 'https://djyuanyo.github.io/Calamar-TV/';
export function siteBase(location = globalThis.location) {
  const origin = location?.origin;
  if (origin === 'https://calamartv.com' || origin === 'https://www.calamartv.com') return origin + '/';
  return LEGACY_WEB_BASE;
}
export const WEB_BASE = siteBase();
