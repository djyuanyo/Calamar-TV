import { dayWindow, loadGuide, epgSource, epgId, programmeOverlaps } from './epg.js';

const HOUR = 3600000, PX = 156;
const clock = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** Shared time-axis and fixed logos; load only feeds whose channels enter the viewport. */
export function tvGuide(el, channels, { open, isFavorite, toggleFavorite, logo }) {
  const panel = el('section', { class: 'tv-guide', 'aria-label': 'Guía TV' });
  let offset = 0, favorites = false, observer, generation = 0, displayedStart = 0;
  let refreshListings = () => {};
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
    const rowsByFeed = new Map(), visible = new Set(), pending = new Map(), rendered = new WeakMap();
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
      if (offset) return;
      const current = Date.now();
      lane.append(el('span', { class: 'tv-guide-now', 'aria-hidden': 'true', style: `left:${(current - start) / HOUR * PX}px` }));
    };
    markNow(axis);
    const paint = (channel, lane, guide) => {
      if (rendered.get(lane) === guide) return;
      rendered.set(lane, guide);
      const items = (guide.get(channel.epgId) || []).filter(p => programmeOverlaps(p, start, end)).sort((a,b) => a.start-b.start);
      const cells = [...lane.querySelectorAll('.tv-guide-programme')];
      const byStart = new Map();
      for (const cell of cells) {
        const key = Number(cell.dataset.start);
        if (!byStart.has(key)) byStart.set(key, []);
        byStart.get(key).push(cell);
      }
      lane.querySelector('.tv-guide-empty')?.remove();
      const current = Date.now();
      for (const p of items) {
        const left = (Math.max(start, p.start) - start) / HOUR * PX;
        const w = (Math.min(end, p.stop) - Math.max(start, p.start)) / HOUR * PX;
        const hours = `${clock.format(p.start)} – ${clock.format(p.stop)}`;
        const cell = byStart.get(p.start)?.shift() || el('button', { type: 'button', class: 'tv-guide-programme', onclick: () => open(channel) });
        cell.classList.toggle('airing', p.start <= current && current < p.stop);
        cell.dataset.start = p.start; cell.dataset.stop = p.stop;
        cell.style.left = `${left}px`; cell.style.width = `${Math.max(1,w)}px`;
        cell.title = `${p.title} · ${hours}`;
        cell.setAttribute('aria-label', `${p.title}, ${hours}. Ver ${channel.name} en directo`);
        cell.replaceChildren(el('strong', {}, p.title), ...(p.subtitle ? [el('span', { class: 'tv-guide-subtitle' }, p.subtitle)] : []), el('small', {}, hours));
        if (!cell.parentNode) lane.append(cell);
      }
      for (const leftover of byStart.values()) for (const cell of leftover) cell.remove();
      if (!lane.querySelector('.tv-guide-now')) markNow(lane);
    };
    const load = url => {
      if (version !== generation || pending.has(url) || !grid.isConnected) return;
      const request = loadGuide(url).then(guide => {
        if (version !== generation || !grid.isConnected) return;
        removeEmptyRows(url, guide);
        for (const { row, lane, channel } of rowsByFeed.get(url) || [])
          if (row.isConnected && visible.has(row)) paint(channel, lane, guide);
      }).catch(() => { /* Keep the last known schedule on temporary errors. */ })
        .finally(() => pending.delete(url));
      pending.set(url, request);
    };
    refreshListings = () => {
      for (const [url, rows] of rowsByFeed) if (rows.some(({ row }) => row.isConnected && visible.has(row))) load(url);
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
      row.loadProgramme = () => { visible.add(row); load(channel.epgUrl); };
      if (!rowsByFeed.has(channel.epgUrl)) rowsByFeed.set(channel.epgUrl, []);
      rowsByFeed.get(channel.epgUrl).push({ row, lane, channel });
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
  function tick() {
    if (!panel.isConnected) {
      clearInterval(ticker);
      document.removeEventListener('visibilitychange', tick);
      observer?.disconnect();
      return;
    }
    if (document.hidden) return;
    const now = Date.now(), [start, end] = dayWindow(now, offset);
    if (start !== displayedStart) { draw(); return; }
    for (const programme of panel.querySelectorAll('.tv-guide-programme'))
      programme.classList.toggle('airing', Number(programme.dataset.start) <= now && now < Number(programme.dataset.stop));
    for (const marker of panel.querySelectorAll('.tv-guide-now')) {
      marker.hidden = now < start || now >= end;
      marker.style.left = `${(now-start)/HOUR*PX}px`;
    }
    refreshListings();
  }
  const ticker = setInterval(tick, 15000);
  document.addEventListener('visibilitychange', tick);
  return panel;
}
