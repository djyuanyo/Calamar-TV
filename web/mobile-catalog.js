import { LIBRARY_SECTIONS, itemTitle, browseCard, topRow, browseRows, heroSlider, heroTitles, platformsOf, platformButtons, continueRow, LIBRARY_ORDERS, itemYear, recommendedTitles, unidentifiedItem, filterLibrary, christmasMovies, CHRISTMAS_TITLE } from './library.js';

export const documentaryChapters = item => new Set((item.episodes || []).map(episode =>
  episode.episode != null ? `${episode.season || 1}/${episode.episode}` : episode.id).filter(Boolean)).size || 1;

/** The mobile shelf changes presentation, not catalogue identity or route. */
export function mobileEntries(library, target, { originalOrder = false } = {}) {
  const sections = library?.sections || {};
  const primary = LIBRARY_SECTIONS.find(section => section.key === target);
  const documentaries = LIBRARY_SECTIONS.find(section => section.key === 'documentaries');
  const normal = (sections[target] || []).map(item => ({ section: primary, item, chapters: 0 }));
  const docs = (sections.documentaries || []).map(item => ({
    section: documentaries, item, chapters: documentaryChapters(item),
  })).filter(({ chapters }) => target === (chapters > 1 ? 'series' : 'movies'));
  const entries = [...normal, ...docs];
  return originalOrder ? entries : entries.sort((a, b) => String(itemTitle(a.item) || '').localeCompare(String(itemTitle(b.item) || ''), 'es', { numeric: true }));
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

export function mobileLibraryPage(el, section, library, options = {}) {
  const { watching = [], name = '', open, remove, platforms = [] } = options;
  // Android 2.21.48 uses the catalogue's original order before the user chooses a sort.
  const entries = mobileEntries(library, section.key, { originalOrder: true });
  const items = entries.map(({ item }) => item);
  const original = new Map(entries.map(entry => [entry.item, entry]));
  const originOf = item => original.get(item).section;
  const genres = [...new Set(items.flatMap(item => item.tmdb?.genres || []))]
    .filter(genre => !/^documental(?:es)?$/i.test(genre)).sort((a, b) => a.localeCompare(b, 'es'));
  const christmas = section.key === 'movies' && christmasMovies(items).length > 0;
  if (christmas) genres.push(CHRISTMAS_TITLE);
  const years = [...new Set(items.map(item => Number(itemYear(item))).filter(Boolean))].sort((a, b) => b - a);
  const providers = [...new Set(items.flatMap(item => item.tmdb?.providers || []))].sort((a, b) => a.localeCompare(b, 'es'));
  const select = (label, all, values) => el('select', { 'aria-label': label },
    [['', all], ...values.map(value => Array.isArray(value) ? value : [value, value])]
      .map(([value, text]) => el('option', { value }, text)));
  const genre = select('Categoría', 'Todas las categorías', genres);
  const year = select('Año', 'Todos los años', years);
  const platform = select('Plataforma', 'Todas las plataformas', providers);
  const order = select('Orden', LIBRARY_ORDERS[0][1], LIBRARY_ORDERS.slice(1));
  const query = el('input', { type: 'search', placeholder: 'Buscar títulos', 'aria-label': 'Buscar títulos' });
  let only = '';
  const count = el('span', { class: 'mobile-library-count' });
  const heading = el('h1', { class: 'mobile-page-title' }, section.label);
  const body = el('div', { class: 'mobile-library-body' });
  const mine = watching.filter(({ page, item }) => entries.some(entry => entry.section.page === page && entry.item.id === item));
  const chips = ['estrenos', 'nuevas'].map((value, i) => el('button', { type: 'button', class: 'chip', 'aria-pressed': 'false',
    onclick: () => { only = only === value ? '' : value; chips.forEach((chip, j) => chip.setAttribute('aria-pressed', String(only === ['estrenos', 'nuevas'][j]))); draw(); }
  }, i ? 'Recién llegadas' : 'Estrenos'));
  const poster = (item, big = false) => {
    const { chapters, section: actual } = original.get(item);
    const card = browseCard(el, actual, item, { big });
    card.classList.add('mobile-library-tile');
    if (chapters) card.setAttribute('aria-label', `${itemTitle(item)} · Documental · ${chapters} ${chapters === 1 ? 'capítulo' : 'capítulos'}`);
    card.append(el('span', { class: 'mobile-tile-copy' }, el('strong', {}, itemTitle(item)),
      chapters ? el('small', {}, `Documental · ${chapters} ${chapters === 1 ? 'capítulo' : 'capítulos'}`) : null));
    return card;
  };
  const top = el('div', { class: 'mobile-library-heading' }, heading, count);
  const pickGenre = value => { genre.value = value; draw(); top.scrollIntoView({ block: 'start' }); genre.focus({ preventScroll: true }); };
  const rowNodes = () => browseRows(section, items, { watchedIds: mine.map(entry => entry.item), name }).flatMap(row => {
    if (row.kind === 'continue') return mine.length ? continueRow(el, mine, { open, remove }, row.title) : [];
    if (row.kind === 'top') return topRow(el, row.items.map(item => ({ section: originOf(item), item })), '', row.title);
    const collection = row.kind === 'christmas' || row.kind === 'horror';
    return [el('section', { class: collection ? 'mobile-2148-collection' : '' },
      el('div', { class: 'section-head' }, el('h2', {}, row.title)),
      el('div', { class: `rail browse-rail${row.kind === 'big' ? ' big-rail' : ''}` },
        row.items.map(item => poster(item, row.kind === 'big'))),
      collection ? el('button', { class: 'btn', type: 'button', onclick: () => pickGenre(row.kind === 'christmas' ? CHRISTMAS_TITLE : 'Terror') }, 'Descubrir todo') : null)];
  });
  const draw = () => {
    const selectedChristmas = genre.value === CHRISTMAS_TITLE;
    const filtered = genre.value || year.value || platform.value || order.value || only || query.value.trim();
    const found = filterLibrary(selectedChristmas ? christmasMovies(items) : items, {
      q: query.value, genre: selectedChristmas ? '' : genre.value, year: year.value, platform: platform.value, only, order: order.value,
    });
    count.textContent = found.length === 1 ? '1 título' : `${found.length} títulos`;
    heading.textContent = selectedChristmas ? CHRISTMAS_TITLE : section.label;
    body.replaceChildren(...(!found.length ? [el('p', { class: 'status', role: 'status' },
      items.length ? 'No hay títulos con esos filtros.' : 'Todavía no hay vídeos en esta sección.')]
      : filtered ? [el('div', { class: 'mobile-library-grid' }, found.map(item => poster(item)))]
      : [...heroSlider(el, section, heroTitles(items), originOf), ...platformButtons(el, platformsOf(items, platforms)), ...rowNodes()]));
  };
  query.addEventListener('input', draw);
  for (const control of [genre, year, platform, order]) control.addEventListener('change', draw);
  draw();
  return [top, query, el('div', { class: 'mobile-library-filters mobile-2148-filters', role: 'group', 'aria-label': 'Filtros de títulos', tabindex: '0' },
    genres.length ? genre : null, years.length > 1 ? year : null, providers.length ? platform : null, order, chips), body];
}
