import { WEB_BASE, PUBLIC_SHARE_BASE } from './site-url.js';

const titleRoute = /^#\/(peliculas|series|documentales)\/([^/?#]+)$/;
const onPages = () => globalThis.location?.href.startsWith(WEB_BASE);

const libraryPagePath = (page, id) => page + '/' + encodeURIComponent(id) + '/';
export const libraryShareUrl = (page, id) => PUBLIC_SHARE_BASE + libraryPagePath(page, id);
export const libraryItemHref = (page, id) => onPages() ? WEB_BASE + libraryPagePath(page, id) : '#/' + page + '/' + encodeURIComponent(id);

function titleHash(url) {
  if (!url.startsWith(WEB_BASE)) return '';
  const path = new URL(url).pathname.slice(new URL(WEB_BASE).pathname.length).replace(/\/$/, '');
  const hash = '#/' + path;
  return titleRoute.test(hash) ? hash : '';
}

export function currentRouteHash() {
  return location.hash || titleHash(location.href);
}

// On Pages the browser's address is also the URL a messaging app will fetch.
// Keep relative assets at the app root as history moves into a title directory.
export function syncLibraryAddress() {
  if (!onPages() || !location.hash) return;
  const title = titleRoute.exec(location.hash);
  if (!title && !titleHash(location.href)) return;
  if (!document.querySelector('base')) {
    const base = document.createElement('base');
    base.href = WEB_BASE;
    document.head.prepend(base);
  }
  const address = title ? WEB_BASE + title[1] + '/' + title[2] + '/' : WEB_BASE + location.hash;
  history.replaceState(history.state, '', address);
}

// Keep in-app navigation in the same document. Modified clicks and link copies
// continue to use the anchor's public URL.
export function followLibraryLink(event) {
  if (!onPages() || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (!link || link.target || link.hasAttribute('download')) return;
  const href = link.getAttribute('href');
  const hash = href.startsWith('#/') ? href : titleHash(link.href);
  if (!hash || (href.startsWith('#/') && !titleHash(location.href))) return;
  event.preventDefault();
  location.hash = hash;
}
