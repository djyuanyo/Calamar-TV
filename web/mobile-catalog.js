import { LIBRARY_SECTIONS, itemPath, itemTitle, christmasMovies, CHRISTMAS_PAGE, CHRISTMAS_TITLE } from './library.js';

export const documentaryChapters = item => new Set((item.episodes || []).map(episode =>
  episode.episode != null ? `${episode.season || 1}/${episode.episode}` : episode.id).filter(Boolean)).size || 1;

/** The mobile shelf changes presentation, not catalogue identity or route. */
export function mobileEntries(library, target) {
  const sections = library?.sections || {};
  const primary = LIBRARY_SECTIONS.find(section => section.key === target);
  const documentaries = LIBRARY_SECTIONS.find(section => section.key === 'documentaries');
  const normal = (sections[target] || []).map(item => ({ section: primary, item, chapters: 0 }));
  const docs = (sections.documentaries || []).map(item => ({
    section: documentaries, item, chapters: documentaryChapters(item),
  })).filter(({ chapters }) => target === (chapters > 1 ? 'series' : 'movies'));
  return [...normal, ...docs].sort((a, b) => String(itemTitle(a.item) || '').localeCompare(String(itemTitle(b.item) || ''), 'es', { numeric: true }));
}

export function mobileLibraryPage(el, section, library) {
  const entries = mobileEntries(library, section.key);
  const christmas = section.key === 'movies' && christmasMovies(entries.filter(entry => !entry.chapters).map(entry => entry.item)).length > 0;
  return [el('h1', { class: 'mobile-page-title' }, section.label),
    christmas ? el('a', { class: 'chip mobile-collection', href: `#/${CHRISTMAS_PAGE}` }, CHRISTMAS_TITLE) : null,
    entries.length ? el('div', { class: 'mobile-library-grid' }, entries.map(({ section: original, item, chapters }) => {
      const title = itemTitle(item);
      const artwork = item.tmdb?.backdrop || item.tmdb?.poster || item.backdrop || item.poster;
      return el('a', { class: 'mobile-library-tile', href: itemPath(original, item) },
        artwork ? el('img', { src: artwork, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
        el('span', { class: 'mobile-tile-copy' }, el('strong', {}, title),
          chapters ? el('small', {}, `Documental · ${chapters} ${chapters === 1 ? 'capítulo' : 'capítulos'}`) : null));
    })) : el('p', { class: 'status' }, `Todavía no hay ${section.label.toLowerCase()}.`)].filter(Boolean);
}
