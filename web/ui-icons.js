const paths = {
  play: 'M8 5l12 7-12 7z',
  trailer: 'M3 4h18v16H3z M9 8l7 4-7 4z M3 9h3 M3 15h3 M18 9h3 M18 15h3',
  add: 'M12 5v14 M5 12h14',
  check: 'M5 12l4 4L19 6',
  like: 'M7 10v10H3V10z M7 11l4-7a2 2 0 0 1 3 2l-.5 3.5H20a1.5 1.5 0 0 1 1.5 1.8l-1.6 7A2 2 0 0 1 18 20H7',
  dislike: 'M7 4v10H3V4z M7 4h11a2 2 0 0 1 1.9 1.7l1.6 7A1.5 1.5 0 0 1 20 14.5h-6.5l.5 3.5a2 2 0 0 1-3 2l-4-7',
  share: 'M7.6 10.6l8.8-4.2 M7.6 13.4l8.8 4.2 M8 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M22 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M22 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
};
export function uiIcon(name, make) {
  if (typeof document === 'undefined') return make('span', { 'aria-hidden': 'true' });
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  path.setAttribute('d', paths[name]);
  path.setAttribute('fill', name === 'play' ? 'currentColor' : 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}
