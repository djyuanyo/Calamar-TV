/** The player only submits a report after the viewer confirms it. */
/** Wire format shared with Android and Firestore: c: channel, e: event, l: film. */
export function playbackReportTarget(item) {
  if (!item || item.pending) return null;
  if (item.vod && item.progress?.page !== 'peliculas') return null;
  const id = item.vod ? item.libraryId : item.eventId || item.id;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)) return null;
  return `${item.vod ? 'l' : item.event ? 'e' : 'c'}:${id}`;
}

export function offerChannelReport(el, player, channel, submit) {
  const status = el('p', { role: 'status', class: 'note' });
  const cancel = el('button', { type: 'button', class: 'ghost', onclick: () => { if (dialog.close) dialog.close(); else dialog.removeAttribute('open'); } }, 'Cerrar');
  const send = el('button', { type: 'button', class: 'btn', onclick: async () => {
    send.disabled = true;
    status.textContent = 'Enviando…';
    try {
      await submit(channel);
      status.textContent = 'Aviso enviado al administrador.';
      send.hidden = true;
    } catch (error) {
      status.textContent = error?.code === 'report-signin' ? 'Inicia sesión con tu cuenta verificada para enviar el aviso.'
        : 'No se pudo enviar el aviso. Vuelve a intentarlo.';
      send.disabled = false;
    }
  } }, 'Avisar al administrador');
  const dialog = el('dialog', { class: 'credits-dialog channel-report-dialog', 'aria-label': 'Avisar de un fallo de reproducción' },
    el('h2', {}, 'No se ha podido reproducir'),
    el('p', {}, `¿Quieres avisar al administrador del fallo en «${channel.name}»?`),
    status, el('div', { class: 'actions' }, cancel, send));
  player.append(dialog);
  const open = () => {
    if (!dialog.isConnected || dialog.hasAttribute('open')) return;
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
  };
  const button = el('button', { type: 'button', class: 'ghost', onclick: open }, 'Avisar al administrador');
  return { button, open, close: () => { dialog.remove(); button.remove(); } };
}

export function channelCorrectionNotice(el, load) {
  let account = null, stop = null, banner = null;
  return uid => {
    if (uid === account) return;
    account = uid;
    stop?.();
    stop = null;
    banner?.remove();
    banner = null;
    if (!uid) return;
    load().then(service => {
      if (account !== uid || !service.watchChannelCorrection) return;
      stop = service.watchChannelCorrection(uid, notice => {
        if (account !== uid) return;
        banner?.remove();
        banner = null;
        if (!notice) return;
        const status = el('p', { class: 'note', role: 'status' });
        const acknowledge = el('button', { class: 'ghost', type: 'button', onclick: async () => {
          acknowledge.disabled = true;
          try { await service.acknowledgeChannelCorrection(uid, notice.id); }
          catch {
            acknowledge.disabled = false;
            status.textContent = 'No se pudo cerrar el aviso. Vuelve a intentarlo.';
          }
        } }, 'Entendido');
        banner = el('aside', { class: 'channel-correction', 'aria-label': 'Notificación de Calamar TV' },
          el('p', { role: 'status' }, `«${notice.title}» ya está disponible.`), acknowledge, status);
        document.body.append(banner);
      }, () => {});
    }).catch(() => {});
  };
}
