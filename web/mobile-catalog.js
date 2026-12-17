import { LIBRARY_SECTIONS, itemPath, itemTitle, browseCard, libraryTop, topRow, recommendedTitles, unidentifiedItem, filterLibrary, christmasMovies, CHRISTMAS_PAGE, CHRISTMAS_TITLE } from './library.js';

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

export function mobileRecommendations(library, history = {}, size = 18) {
  const personal = recommendedTitles(library, history, size * 2);
  const recent = new Set([...(history.seen || []), ...(history.rated || [])].map(entry => `${entry.page}/${entry.item}`));
  const queues = LIBRARY_SECTIONS.map(section => {
    const chosen = personal.filter(entry => entry.section.key === section.key);
    const known = new Set(chosen.map(entry => entry.item.id));
    const fallback = (library?.sections?.[section.key] || []).filter(item =>
      !unidentifiedItem(item) && !known.has(item.id) && !recent.has(`${section.page}/${item.id}`))
      .sort((a, b) => Number(!!b.featured) - Number(!!a.featured)
        || (a.trend || Infinity) - (b.trend || Infinity)
        || (b.tmdb?.votes || 0) - (a.tmdb?.votes || 0)
        || (b.tmdb?.rating || 0) - (a.tmdb?.rating || 0))
      .map(item => ({ section, item }));
    return [...chosen, ...fallback];
  });
  const result = [];
  while (result.length < size && queues.some(queue => queue.length))
    for (const queue of queues) if (queue.length && result.length < size) result.push(queue.shift());
  return result;
}

export function mobileRecommendationRow(el, entries) {
  if (!entries.length) return [];
  return [el('div', { class: 'section-head' }, el('h2', {}, 'Recomendado para ti')),
    el('div', { class: 'rail browse-rail mobile-recommendation-rail' }, entries.map(({ section, item }) => {
      const card = browseCard(el, section, item);
      const kind = { movies: 'Película', series: 'Serie', documentaries: 'Documental' }[section.key];
      card.append(el('span', { class: 'mobile-title-kind' }, kind));
      card.setAttribute('aria-label', `${itemTitle(item)} · ${kind}`);
      return card;
    }))];
}

export function mobileLibraryPage(el, section, library) {
  const entries = mobileEntries(library, section.key);
  const christmas = section.key === 'movies' && christmasMovies(entries.filter(entry => !entry.chapters).map(entry => entry.item)).length > 0;
  const categories = [...new Set(entries.flatMap(({ item }) => item.tmdb?.genres || []))]
    .filter(genre => !/^documental(?:es)?$/i.test(genre)).sort((a, b) => a.localeCompare(b, 'es'));
  const picked = el('select', { 'aria-label': 'Categoría' }, el('option', { value: '' }, 'Todas las categorías'),
    categories.map(genre => el('option', { value: genre }, genre)));
  const query = el('input', { type: 'search', placeholder: 'Buscar títulos', 'aria-label': 'Buscar títulos' });
  const grid = el('div', { class: 'mobile-library-grid' });
  const top = libraryTop(library, section.key);
  const ranking = el('section', { class: 'mobile-library-ranking' }, top.length ? topRow(el, top, section.label.toLowerCase()) : []);
  const empty = el('p', { class: 'status', role: 'status', hidden: true });
  const draw = () => {
    const filtered = new Set(filterLibrary(entries.map(entry => entry.item), { genre: picked.value, q: query.value }));
    grid.replaceChildren(...entries.filter(entry => filtered.has(entry.item)).map(({ section: original, item, chapters }) => {
      const title = itemTitle(item);
      const card = browseCard(el, original, item);
      card.classList.add('mobile-library-tile');
      if (chapters) card.setAttribute('aria-label', `${title} · Documental · ${chapters} ${chapters === 1 ? 'capítulo' : 'capítulos'}`);
      card.append(el('span', { class: 'mobile-tile-copy' }, el('strong', {}, title),
        chapters ? el('small', {}, `Documental · ${chapters} ${chapters === 1 ? 'capítulo' : 'capítulos'}`) : null));
      return card;
    }));
    ranking.hidden = !top.length || !!picked.value || !!query.value.trim();
    empty.textContent = entries.length ? 'No hay títulos con esos filtros.' : `Todavía no hay ${section.label.toLowerCase()}.`;
    empty.hidden = filtered.size > 0;
  };
  picked.addEventListener('change', draw);
  query.addEventListener('input', draw);
  draw();
  return [el('h1', { class: 'mobile-page-title' }, section.label),
    el('div', { class: 'mobile-library-filters' }, picked, query),
    christmas ? el('a', { class: 'chip mobile-collection', href: `#/${CHRISTMAS_PAGE}` }, CHRISTMAS_TITLE) : null,
    ranking, grid, empty].filter(Boolean);
}
