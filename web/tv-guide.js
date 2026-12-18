import { dayWindow, loadGuide, epgSource, epgId, programmeOverlaps } from './epg.js';

const HOUR = 3600000, PX = 156;
const clock = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Shared time-axis and fixed logos; load only feeds whose channels enter the viewport. */
export function tvGuide(el, channels, { open, isFavorite, toggleFavorite, logo }) {
  const panel = el('section', { class: 'tv-guide', 'aria-label': 'Guía TV' });
  let offset = 0, favorites = false, observer, generation = 0, displayedStart = 0;
  const today = el('button', { type: 'button', class: 'chip', onclick: () => { offset = 0; draw(); } }, 'Hoy');
  const tomorrow = el('button', { type: 'button', class: 'chip', onclick: () => { offset = 1; draw(); } }, 'Mañana');
  const fav = el('button', { type: 'button', class: 'chip', onclick: () => { favorites = !favorites; draw(); } }, 'Favoritos');
  const toolbar = el('div', { class: 'chips tv-guide-filters', role: 'group', 'aria-label': 'Filtros de la guía' }, today, tomorrow, fav);
  const notice = el('p', { class: 'tv-guide-hint', role: 'status' }, 'Mantén pulsado el logo para marcar un favorito.');
  const scroller = el('div', { class: 'tv-guide-scroll', tabindex: '0', role: 'region', 'aria-label': 'Parrilla de programación por horas' });
  const empty = el('p', { class: 'status', role: 'status', hidden: true });
  panel.append(toolbar, notice, empty, scroller);

  function draw() {
    observer?.disconnect();
    const version = ++generation, now = Date.now(), [start, end] = dayWindow(now, offset);
    displayedStart = start;
    const width = (end - start) / HOUR * PX;
    // Only playable channels with an actual, valid EPG association enter the guide.
    const lineup = channels.filter(channel => epgSource(channel.epgUrl) && epgId(channel.epgId)
      && (!favorites || isFavorite(channel.id)));
    today.setAttribute('aria-pressed', String(offset === 0));
    tomorrow.setAttribute('aria-pressed', String(offset === 1));
    fav.setAttribute('aria-pressed', String(favorites));
    const axis = el('div', { class: 'tv-guide-axis', style: `width:${width}px` });
    for (let time = start; time < end; time += HOUR / 2) {
      axis.append(el('span', { class: 'tv-guide-time', style: `left:${(time - start) / HOUR * PX}px` }, clock.format(time)));
    }
    const header = el('div', { class: 'tv-guide-row tv-guide-header' },
      el('div', { class: 'tv-guide-logo-cell tv-guide-corner', 'aria-hidden': 'true' }), axis);
    const grid = el('div', { class: 'tv-guide-grid' }, header);
    const rowsByFeed = new Map();
    empty.textContent = favorites ? 'No hay favoritos con programación para este día.' : 'No hay canales con programación para este día.';
    const checkEmpty = () => {
      const hasRows = !!grid.querySelector('.tv-guide-logo');
      empty.hidden = hasRows;
      scroller.hidden = !hasRows;
    };
    const removeEmptyRows = (url, guide) => {
      for (const { row, channel } of rowsByFeed.get(url) || []) {
        if (!row.isConnected) continue;
        if (!(guide?.get(channel.epgId) || []).some(p => programmeOverlaps(p, start, end))) {
          observer?.unobserve(row);
          row.remove();
        }
      }
      checkEmpty();
    };
    const markNow = lane => {
      if (!offset && now >= start && now < end) lane.append(el('span', { class: 'tv-guide-now', 'aria-hidden': 'true', style: `left:${(now - start) / HOUR * PX}px` }));
    };
    markNow(axis);
    const load = async (channel, lane) => {
      if (version !== generation || !lane.isConnected) return;
      let guide;
      try { guide = await loadGuide(channel.epgUrl); }
      catch { /* No feed is better than a fabricated schedule. */ }
      if (version !== generation || !lane.isConnected) return;
      removeEmptyRows(channel.epgUrl, guide);
      if (!lane.isConnected) return;
      const items = (guide?.get(channel.epgId) || []).filter(p => programmeOverlaps(p, start, end)).sort((a,b) => a.start-b.start);
      lane.replaceChildren();
      for (const p of items) {
        const left = (Math.max(start, p.start) - start) / HOUR * PX;
        const w = (Math.min(end, p.stop) - Math.max(start, p.start)) / HOUR * PX;
        const airing = p.start <= now && now < p.stop;
        const hours = `${clock.format(p.start)} – ${clock.format(p.stop)}`;
        const cell = el('button', { type: 'button', class: `tv-guide-programme${airing ? ' airing' : ''}`,
          'data-start': p.start, 'data-stop': p.stop, style: `left:${left}px;width:${Math.max(1,w)}px`, title: `${p.title} · ${hours}`,
          'aria-label': `${p.title}, ${hours}. Ver ${channel.name} en directo`, onclick: () => open(channel) },
          el('strong', {}, p.title), p.subtitle ? el('span', { class: 'tv-guide-subtitle' }, p.subtitle) : null,
          el('small', {}, hours));
        lane.append(cell);
      }
      markNow(lane);
    };
    if (typeof IntersectionObserver !== 'undefined') observer = new IntersectionObserver(records => {
      for (const record of records) if (record.isIntersecting) {
        observer.unobserve(record.target);
        record.target.loadProgramme();
      }
    }, { root: scroller, rootMargin: '220px 0px' });
    for (const channel of lineup) {
      const image = logo(channel, 'tv-guide-image');
      if (image.tagName === 'IMG') image.loading = 'lazy';
      const star = el('span', { class: 'tv-guide-star', 'aria-hidden': 'true' }, '★');
      const logoButton = el('button', { type: 'button', class: 'tv-guide-logo-cell tv-guide-logo', 'aria-label': `Ver ${channel.name}`,
        title: `${channel.name} · Mantén pulsado para favoritos` }, image, star);
      const paint = () => { star.hidden = !isFavorite(channel.id); logoButton.setAttribute('aria-pressed', String(isFavorite(channel.id))); };
      paint();
      logoButton.refreshFavorite = paint;
      let timer, held = false, point;
      const cancel = () => { clearTimeout(timer); timer = null; };
      const favorite = () => {
        held = true;
        toggleFavorite(channel.id); paint();
        notice.textContent = isFavorite(channel.id) ? `${channel.name} añadido a favoritos.` : `${channel.name} quitado de favoritos.`;
        if (favorites && !isFavorite(channel.id)) draw();
      };
      logoButton.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        cancel(); held = false; point = [e.clientX, e.clientY]; timer = setTimeout(favorite, 550);
      });
      logoButton.addEventListener('pointermove', e => {
        if (point && Math.hypot(e.clientX-point[0], e.clientY-point[1]) > 10) cancel();
      });
      for (const event of ['pointerup','pointercancel','pointerleave']) logoButton.addEventListener(event, cancel);
      logoButton.addEventListener('contextmenu', e => { e.preventDefault(); cancel(); if (!held) favorite(); });
      logoButton.addEventListener('keydown', e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); favorite(); }
      });
      logoButton.addEventListener('click', () => { if (!held) open(channel); held = false; });
      const lane = el('div', { class: 'tv-guide-lane', style: `width:${width}px` },
        el('span', { class: 'tv-guide-empty' }, 'Cargando programación…'));
      const row = el('div', { class: 'tv-guide-row' }, logoButton, lane);
      row.loadProgramme = () => load(channel, lane);
      if (!rowsByFeed.has(channel.epgUrl)) rowsByFeed.set(channel.epgUrl, []);
      rowsByFeed.get(channel.epgUrl).push({ row, channel });
      grid.append(row);
      if (observer) observer.observe(row);
      else requestAnimationFrame(row.loadProgramme);
    }
    checkEmpty();
    scroller.replaceChildren(grid);
    scroller.scrollTop = 0;
    requestAnimationFrame(() => { if (version === generation) scroller.scrollLeft = offset ? 0 : Math.max(0, (now - start) / HOUR * PX - PX / 2); });
  }
  panel.refreshFavorites = () => {
    if (favorites) draw();
    else for (const button of panel.querySelectorAll('.tv-guide-logo')) button.refreshFavorite?.();
  };
  draw();
  const ticker = setInterval(() => {
    if (!panel.isConnected) { clearInterval(ticker); observer?.disconnect(); return; }
    const now = Date.now(), [start, end] = dayWindow(now, offset);
    if (start !== displayedStart) { draw(); return; }
    for (const programme of panel.querySelectorAll('.tv-guide-programme'))
      programme.classList.toggle('airing', Number(programme.dataset.start) <= now && now < Number(programme.dataset.stop));
    for (const marker of panel.querySelectorAll('.tv-guide-now')) {
      marker.hidden = now < start || now >= end;
      marker.style.left = `${(now-start)/HOUR*PX}px`;
    }
  }, 30000);
  return panel;
}
