import { fetchDriveRenewalPlan } from './drive-renewal.js';
import { driveRenewalPanel } from './admin-drive-renewal.js';
import { foldSearchText } from './search-text.js';
import { RIPPER_GUIDE, ripperMatches, assignRipper, channelGuideFields } from './epg-ripper.js';
import { epgSource, loadGuide, onAir } from './epg.js';
import { usersAdmin } from './users-admin.js';
import { iptvAdmin } from './iptv-lists.js';
import { mergeUserDirectory } from './access-policy.js';
import { zicoPlayerIframe } from './zico-channel.js';
import { viewerDevice } from './user-playback.js';
import * as userService from './firebase.js';
import { coverFromFile } from './image-file.js';
import { resolveMatch, googleMatchUrl, listMatches, googleSearchFor, matchResult } from './match-scores.js';
import { eventOrder, eventMeta, eventPath, eventShareLink, localDateTime, madridInstant, EVENT_STATES } from './sports.js';
import { el, fetchJson } from './app.js';
import { OWN_GROUP, merge, byChannelName, categoryList, resolveCategory, defaultColor, eventSlugs, syncTdtCopies } from './catalog.js';
import { validCover, CATALOG_MAX_BYTES, validateCatalog } from './shared-catalog.js';
import { auth, ready, administrator, watchAuth, logout, readCatalog, publishCatalog, explain, audience, purgeAudience, visits, imageService, connectImageService, readLibrarySettings, saveLibrarySettings, publishLibraryParts, readPublishedLibrarySnapshot } from './firebase.js';
import { liveCounts, summarize, visitKey, madridDay } from './audience.js';
import { libraryAdmin, fetchLibrary, itemTitle, LIBRARY_SECTIONS } from './library.js';
import { zicoTokenStatus, saveZicoToken } from './zico-admin.js';
import { ZICO_AGENDA_URL, parseAgendaCopy, applyZicoAgenda, fetchZicoAgenda, isZicoAgendaEvent, usesZicoAgenda, manualEventStreams, editedZicoEventStreams, selectEventChannel } from './zico-agenda.js';
import { COMPETITIONS, competitionFromLink, fetchSeason, applySeason, fixtureEvent } from './competitions.js';
import { aceContentId, resolveAceStreams } from './acestream.js';
import { vpsIptvSource } from './http-stream.js';
import { findIptvOriginal, iptvHlsKey, resolveIptvStreams, webIptvLink } from './iptv-vps.js';
import { vpsPanel } from './vps-panel.js';
import { notificationsPanel } from './admin-notifications.js';

// Imported competitions keep only their next five weeks (applySeason): once a day, opening the admin
// reads their calendars from ESPN again and publishes the weeks that come in, in a single save.
const CALENDARS_KEY = 'calamar-calendars-refreshed';
let calendarsChecked = false;
async function refreshCalendars(rerender) {
  if (calendarsChecked || saving || !file?.data) return;
  calendarsChecked = true;
  let last = 0;
  try { last = Number(localStorage.getItem(CALENDARS_KEY)) || 0; } catch {}
  const leagues = (file.data.leagues || []).filter((l) => l.espn && COMPETITIONS.some((c) => c.slug === l.espn));
  if (!leagues.length || Date.now() - last < 20 * 3600000) return;
  const seasons = [];
  for (const l of leagues) { try { seasons.push(await fetchSeason(l.espn)); } catch { /* That league waits for the next day. */ } }
  if (!seasons.length || saving || !file?.data) return;
  let next = file.data;
  for (const season of seasons) next = applySeason(next, season).data;
  try {
    validateCatalog(next);
    Object.assign(file.data, { leagues: next.leagues, teams: next.teams, fixtures: next.fixtures });
    await saveFile();
    try { localStorage.setItem(CALENDARS_KEY, String(Date.now())); } catch {}
    notice = `Guardado. Calendarios actualizados: ${seasons.length} competiciones con sus próximas 5 semanas.`;
  } catch (error) { notice = `No se pudieron actualizar los calendarios: ${explain(error)}`; }
  // Calendar changes do not affect the channel list. Keep a channel draft on screen.
  if (location.hash.startsWith('#/admin/') && !location.hash.startsWith('#/admin/editar/')) rerender();
}

let saving = false;
let file = null;
let notice = '';
let watching = false;
let fallbackLoaded = false;
let fallback = { featured: [], hidden: [], channels: [] };
async function loadFile() { file = await readCatalog(fallback); }
async function saveFile() {
  if (saving) throw new Error('Espera a que termine la publicación.');
  saving = true;
  try {
    file.revision = await publishCatalog(file.data, file.revision);
    notice = 'Guardado. Los cambios ya están publicados para la web y la app.';
  } catch (error) {
    // Never keep an unsuccessful mutation in the editor or show it as published.
    try { await loadFile(); } catch { file = null; }
    throw error;
  } finally { saving = false; }
}

function field(label, input, hint) {
  input.setAttribute('aria-label', label);
  return el('label', {}, label, input, hint ? el('small', {}, hint) : null);
}

/** Administration is not signed into separately: the administrator's own account, signed in from «Entrar», opens it. */
function loginView() {
  const signed = !!auth.currentUser;
  return [el('section', { class: 'panel' }, el('h1', {}, 'Administración'),
    el('p', { class: 'note', role: 'status' }, notice || (signed ? 'Esta cuenta no es de administración. Entra con la cuenta de administración desde «Entrar».' : 'Entra con tu cuenta de administración de Google desde «Entrar»: el panel aparece en tu perfil.')),
    el('a', { class: 'btn', href: '#/cuenta' }, signed ? 'Ir a mi cuenta' : 'Entrar'))];
}

function slug(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'canal';
}

function checkYouTubeIngest(links) {
  for (const link of links) {
    if (/^rtmps?:\/\/(?:[a-z0-9.-]+\.)?(?:rtmp\.youtube\.com|rtmps\.youtube\.com)\//i.test(link)) {
      throw new Error('Esa dirección de YouTube es para emitir. Pega el enlace del directo que aparece en Compartir.');
    }
  }
}

function validStreams(text) {
  const out = [];
  const inputs = text.split(/\r?\n/).flatMap(line => /^acestream:/i.test(line.trim()) ? [line.trim()] : line.split(/\s+/));
  for (const line of inputs) {
    if (!line) continue;
    if (aceContentId(line)) {
      out.push(line);
      continue;
    }
    let url;
    try {
      url = new URL(line);
    } catch {
      throw new Error(`Enlace no válido: ${line}`);
    }
    checkYouTubeIngest([line]);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`Usa un enlace HTTP, HTTPS o Ace Stream válido: ${line}`);
    const source = zicoPlayerIframe(url.href)?.split('?')[0] || url.href;
    if (!out.includes(source)) out.push(source);
  }
  if (!out.length) throw new Error('Añade al menos un enlace');
  return out;
}

async function administratorToken() {
  if (!administrator()) throw new Error('Entra con la cuenta de administración de Google.');
  return auth.currentUser.getIdToken();
}

function publishableStreams(links) {
  checkYouTubeIngest(links);
  const sources = [...new Set(links.map(link => zicoPlayerIframe(link)?.split('?')[0] || link))];
  return resolveAceStreams(sources, administratorToken);
}

/** Saved categories in order, then any other category a channel uses (TDT or own), with its default colour. */
function allCategories(state, data = file.data) {
  const list = categoryList(data);
  const used = [...merge(state.tdt || { channels: [] }, null).map((c) => c.category), ...data.channels.map((c) => c.group || OWN_GROUP)];
  for (const g of used) if (!list.some((c) => c.id === g || c.name === g)) list.push({ id: g, name: g, color: defaultColor(g) });
  return list;
}

async function saveChannel(change, retryConflict) {
  if (!file) await loadFile();
  file.data = change(file.data);
  try {
    await saveFile();
  } catch (error) {
    // saveFile has reloaded the catalog. Reapply a new channel once over concurrent changes.
    if (!retryConflict || error.code !== 'catalog-conflict' || !file) throw error;
    file.data = change(file.data);
    await saveFile();
  }
}

const NEW_GROUP = '\u0000nueva';
function channelForm(existing, rerender, state) {
  let draftId = existing?.id;
  const name = el('input', { required: true, value: existing ? existing.name : '' });
  // Pick an existing category or write a new one.
  const categories = allCategories(state);
  const current = resolveCategory(existing ? existing.group || OWN_GROUP : OWN_GROUP, categories).id;
  const groupSelect = el('select', {}, categories.map((c) => el('option', { value: c.id }, c.name)), el('option', { value: NEW_GROUP }, '+ Nueva categoría…'));
  groupSelect.value = categories.some((c) => c.id === current) ? current : NEW_GROUP;
  const groupNew = el('input', { placeholder: 'Nombre de la nueva categoría', maxlength: '80', value: categories.some((c) => c.id === current) ? '' : current });
  const groupNewField = field('Nueva categoría', groupNew);
  groupNewField.hidden = groupSelect.value !== NEW_GROUP;
  groupSelect.addEventListener('change', () => { groupNewField.hidden = groupSelect.value !== NEW_GROUP; if (!groupNewField.hidden) groupNew.focus(); });
  const group = { get value() { return groupSelect.value === NEW_GROUP ? groupNew.value : groupSelect.value; } };
  let selectedLogo = existing?.logo || '', imageRevision = 0, preparingLogo = false, submitting = false;
  const logo = el('input', { type: 'url', placeholder: 'https://…/logo.png', value: selectedLogo.startsWith('https://') ? selectedLogo : '' });
  const preview = el('img', { class: 'channel-logo-preview', alt: 'Vista previa del logo del canal', hidden: true });
  const updatePreview = () => { preview.hidden = !validCover(selectedLogo); if (!preview.hidden) preview.src = selectedLogo; else preview.removeAttribute('src'); };
  const submit = el('button', { class: 'btn', type: 'submit' }, 'Guardar y publicar');
  const streams = el('textarea', { required: true, placeholder: 'https://servidor/canal/index.m3u8', spellcheck: 'false' }, existing ? [...new Set((existing.streams || []).map(webIptvLink))].join('\n') : '');
  const guideUrl = el('input', { type: 'url', maxlength: '700', value: existing?.epgUrl === RIPPER_GUIDE ? '' : existing?.epgUrl || '', placeholder: 'Por defecto: Ripper España' });
  const guideId = el('input', { maxlength: '120', value: existing?.epgId || '', placeholder: 'Ejemplo: Estrenos.por.M+.es', spellcheck: 'false' });
  const guideStatus = el('p', { class: 'note', role: 'status' });
  const tryGuide = el('button', { type: 'button', class: 'ghost', onclick: async () => {
    let fields;
    try { fields = channelGuideFields(guideUrl.value, guideId.value); }
    catch (error) { guideStatus.textContent = error.message; return; }
    if (!fields.id) { guideStatus.textContent = 'Introduce el ID del canal para probar la guía.'; return; }
    tryGuide.disabled = true;
    guideStatus.textContent = 'Comprobando la guía…';
    try {
      const guide = await loadGuide(fields.source), airing = onAir(guide, fields.id);
      guideStatus.textContent = airing ? `Ahora: ${airing.title}` : guide.has(fields.id) ? 'Hay programación, pero no una emisión en curso.' : 'Ese ID no tiene programación vigente.';
    } catch { guideStatus.textContent = 'La guía no se pudo abrir. Comprueba el enlace y que el servidor permita leerlo desde Calamar TV (CORS).'; }
    finally { tryGuide.disabled = false; }
  } }, 'Probar guía EPG');
  const star = el('input', { type: 'checkbox', checked: existing ? file.data.featured.includes(existing.id) : false });
  const status = el('p', { class: 'note', 'aria-live': 'polite' });
  const registeredLinks = new Map();
  const originalLinks = existing?.streams?.some(iptvHlsKey)
    ? el('button', { class: 'ghost', type: 'button', onclick: async () => {
      const before = streams.value;
      originalLinks.disabled = true;
      status.className = 'note';
      status.textContent = 'Cargando enlaces originales…';
      try {
        const token = await administratorToken();
        const links = before.split('\n');
        const originals = await Promise.all(links.map(link => findIptvOriginal(link.trim(), token)));
        if (!streams.isConnected || submitting) return;
        if (streams.value !== before) {
          status.textContent = 'Se ha conservado lo que estás editando.';
          return;
        }
        originals.forEach((original, i) => {
          if (original) registeredLinks.set(original, links[i].trim());
        });
        streams.value = links.map((link, i) => originals[i] || link).join('\n');
        const missing = links.filter((link, i) => iptvHlsKey(link.trim()) && !originals[i]).length;
        status.textContent = missing ? 'Algún enlace original no está disponible en el VPS.'
          : 'Ya puedes ver y editar los enlaces originales.';
      } catch (error) {
        if (!submitting) { status.className = 'error'; status.textContent = explain(error); }
      } finally { originalLinks.disabled = false; }
    } }, 'Ver enlaces originales')
    : null;
  const upload = el('input', { type: 'file', accept: 'image/*', onchange: async () => {
    const image = upload.files?.[0]; if (!image) return;
    const request = ++imageRevision; preparingLogo = true; submit.disabled = true;
    status.className = 'note'; status.textContent = 'Preparando imagen…';
    try {
      const prepared = await coverFromFile(image, [512, 384, 256, 192]);
      if (request !== imageRevision) return;
      selectedLogo = prepared; logo.value = ''; updatePreview(); status.textContent = 'Imagen preparada.';
    } catch (error) {
      if (request === imageRevision) { status.textContent = error.message; status.className = 'error'; }
    } finally {
      if (request === imageRevision) { preparingLogo = false; submit.disabled = submitting; }
    }
  } });
  logo.addEventListener('input', () => {
    imageRevision++; preparingLogo = false; submit.disabled = submitting; upload.value = '';
    selectedLogo = logo.value.trim(); updatePreview(); status.textContent = ''; status.className = 'note';
  });
  const clearLogo = el('button', { class: 'ghost', type: 'button', onclick: () => {
    logo.value = ''; logo.dispatchEvent(new Event('input'));
  } }, 'Quitar imagen');
  updatePreview();
  return el(
    'form',
    {
      class: 'form',
      onsubmit: async (e) => {
        e.preventDefault();
        if (preparingLogo || submitting) return;
        if (saving) {
          status.textContent = 'Hay otra publicación en curso. Tu canal sigue en el formulario; vuelve a pulsar Guardar.';
          return;
        }
        submitting = true;
        try {
          if (selectedLogo && !validCover(selectedLogo)) throw new Error('El logo debe ser una imagen o un enlace HTTPS válido.');
          draftId ||= `mio-${slug(name.value)}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`;
          const channel = {
            id: draftId,
            name: name.value.trim(),
            group: group.value.trim(),
            logo: selectedLogo,
            streams: validStreams(streams.value).map(link => webIptvLink(registeredLinks.get(link) || link)),
          };
          const { source, id } = channelGuideFields(guideUrl.value, guideId.value);
          if (!channel.name) throw new Error('Escribe el nombre del canal.');
          if (!channel.group) throw new Error('Escribe el nombre de la nueva categoría.');
          const newGroup = groupSelect.value === NEW_GROUP;
          const highlighted = star.checked;
          status.className = 'note';
          submit.disabled = true;
          status.textContent = channel.streams.some(link => aceContentId(link) || vpsIptvSource(link)) ? 'Preparando enlaces en IONOS…' : 'Guardando…';
          channel.streams = await resolveIptvStreams(await publishableStreams(channel.streams), administratorToken, fetch, true);
          status.textContent = 'Guardando…';
          await saveChannel(data => {
            const next = { ...data };
            const previous = data.channels.find(c => c.id === channel.id);
            if (existing && !previous) throw new Error('El canal ya no está en el catálogo. Recarga la lista de canales.');
            const entry = { ...previous, ...channel };
            if (source && id) Object.assign(entry, { epgUrl: source, epgId: id });
            else { delete entry.epgUrl; delete entry.epgId; }
            if (newGroup) {
              const options = allCategories(state, data);
              const same = options.find(c => c.name.toLocaleLowerCase('es') === entry.group.toLocaleLowerCase('es'));
              if (same) entry.group = same.id;
              else next.categories = [...options, { id: entry.group, name: entry.group, color: defaultColor(entry.group) }];
            }
            next.channels = previous ? data.channels.map(c => c.id === entry.id ? entry : c) : [...data.channels, entry];
            next.featured = data.featured.filter(id => id !== entry.id);
            if (highlighted) next.featured.unshift(entry.id);
            return next;
          }, !existing);
          rerender();
        } catch (err) {
          status.textContent = explain(err);
          status.className = 'error';
        } finally {
          submitting = false;
          submit.disabled = preparingLogo;
        }
      },
    },
    el('h2', {}, existing ? `Editar ${existing.name}` : 'Crear canal'),
    field('Nombre', name, 'Por ejemplo «Canal Menciana».'),
    field('Categoría', groupSelect, 'Elige una de la lista o «Nueva categoría» para escribirla.'),
    groupNewField,
    field('Logo (opcional)', logo, 'Pega un enlace HTTPS o sube una imagen desde tu dispositivo.'),
    field('Subir imagen del canal', upload, 'La imagen se adapta automáticamente y conserva la transparencia.'),
    preview, clearLogo,
    field('Enlaces', streams, 'Uno por línea. IONOS registra la señal IPTV original y devuelve un enlace HTTPS para el catálogo. También puedes pegar HLS, MP4, Ace Stream o enlaces de Google Drive. Si hay varios, se prueban en orden.'),
    originalLinks,
    field('Enlace EPG (opcional)', guideUrl, 'Déjalo vacío para usar Ripper España. Solo escribe una URL si quieres usar otra guía XMLTV.'),
    field('ID de canal en la EPG', guideId, 'Cópialo tal como sale en la guía. Una misma guía puede servir para varios canales.'),
    tryGuide, guideStatus,
    el('label', { class: 'actions' }, star, 'Destacar en la portada'),
    el('div', { class: 'actions' }, submit, existing ? el('a', { class: 'ghost', href: '#/admin' }, 'Cancelar') : null),
    status,
  );
}

function ripperGuidePanel() {
  let matches = [];
  const status = el('p', { class: 'note', role: 'status' });
  const list = el('ul', {});
  const preview = el('button', { type: 'button', class: 'btn secondary', onclick: async () => {
    apply.disabled = true;
    preview.disabled = true;
    list.replaceChildren();
    status.textContent = 'Buscando coincidencias en la guía…';
    try {
      matches = ripperMatches(file.data.channels, await loadGuide(RIPPER_GUIDE));
      status.textContent = matches.length ? `${matches.length} canales coinciden y no tienen EPG.` : 'No hay más coincidencias exactas sin EPG.';
      list.replaceChildren(...matches.map(row => el('li', {}, `${row.name} → ${row.epgId}`)));
      apply.disabled = !matches.length;
    } catch (error) { matches = []; status.textContent = explain(error); }
    finally { preview.disabled = false; }
  } }, 'Buscar coincidencias');
  const apply = el('button', { type: 'button', class: 'btn', disabled: true, onclick: async () => {
    preview.disabled = apply.disabled = true;
    try {
      let count = 0;
      await saveChannel(data => {
        const channels = assignRipper(data.channels, matches);
        count = channels.filter((channel, i) => channel !== data.channels[i]).length;
        if (!count) throw new Error('Las coincidencias ya tienen guía o han cambiado.');
        return { ...data, channels };
      }, true);
      matches = [];
      list.replaceChildren();
      status.textContent = `Guía Ripper guardada en ${count} canales para web y app.`;
    } catch (error) { status.textContent = explain(error); }
    finally { preview.disabled = false; }
  } }, 'Vincular coincidencias');
  return el('details', { class: 'image-settings' }, el('summary', {}, 'Importar guía Ripper España'),
    el('p', { class: 'note' }, 'Completa la programación de los canales propios. Respeta las guías que ya tengas y no cambia las señales.'),
    el('div', { class: 'actions' }, preview, apply), status, list);
}

function tdtGuideForm(state) {
  const url = el('input', { type: 'url', maxlength: '700', value: file.data.tdtEpgUrl || '', placeholder: 'https://…/tdt.xml.gz' });
  const status = el('p', { class: 'note', role: 'status' });
  const submit = el('button', { class: 'btn secondary', type: 'submit' }, 'Guardar guía de TDT');
  const form = el('form', { class: 'form', onsubmit: async event => {
    event.preventDefault();
    const source = epgSource(url.value);
    if (url.value.trim() && !source) { status.textContent = 'Introduce una URL HTTPS pública sin credenciales.'; return; }
    submit.disabled = true;
    try {
      if (source) {
        status.textContent = 'Comprobando la guía de TDT…';
        const guide = await loadGuide(source);
        if (!state.tdt?.channels?.some(c => c.epgId && guide.has(c.epgId)))
          throw new Error('La guía no coincide con los IDs de la lista importada.');
      }
      await saveChannel(data => {
        const next = { ...data, tdtEpgEnabled: !!source };
        if (source) next.tdtEpgUrl = source;
        else delete next.tdtEpgUrl;
        return next;
      }, false);
      status.textContent = source ? 'Guía asociada automáticamente a los canales de TDT con un ID compatible.' : 'Guía de TDT desactivada. No se han cambiado los canales.';
    } catch (error) { status.textContent = explain(error); }
    finally { submit.disabled = false; }
  } }, field('URL de la guía XMLTV de TDT', url, 'Usa una fuente autorizada que permita leerla desde la web de Calamar TV (CORS). Déjala vacía para desactivar la guía.'), submit, status);
  return el('details', { class: 'image-settings' }, el('summary', {}, 'Guía automática de TDTChannels'), form);
}

function ownList(rerender) {
  const data = file.data;
  const own = data.channels.filter((c) => !c.tdt).sort(byChannelName); // TDT copies kept for events are not channels of yours
  if (!own.length) return el('p', { class: 'note' }, 'Aún no has añadido canales propios.');
  return el(
    'div',
    { class: 'list' },
    own.map((c) =>
      el(
        'div',
        { class: 'item' },
        c.logo ? el('img', { src: c.logo, alt: '' }) : el('span', { class: 'thumb' }),
        el('div', { class: 'meta' }, el('b', {}, `${data.featured.includes(c.id) ? '★ ' : ''}${c.name}`), el('span', {}, `${resolveCategory(c.group || OWN_GROUP, categoryList(data)).name} · ${(c.streams || []).length} enlace(s)`)),
        el(
          'div',
          { class: 'actions' },
          el('a', { class: 'btn small secondary', href: `#/admin/editar/${encodeURIComponent(c.id)}` }, 'Editar'),
          el(
            'button',
            {
              class: 'btn small danger',
              type: 'button',
              onclick: async () => {
                if (saving || !confirm(`¿Eliminar ${c.name} y sus eventos asociados?`)) return;
                data.events = (data.events || []).filter((e) => e.channelId !== c.id);
                // Imported matches of that channel go back to «Canal por confirmar».
                data.fixtures = (data.fixtures || []).map(({ channelId, ...f }) => (channelId && channelId !== c.id ? { ...f, channelId } : f));
                data.channels = data.channels.filter((x) => x.id !== c.id);
                data.featured = data.featured.filter((id) => id !== c.id);
                await guarded(() => saveFile(`admin: eliminar ${c.name}`), rerender);
              },
            },
            'Eliminar',
          ),
        ),
      ),
    ),
  );
}

/**
 * Categories of the channels menu: order (drag the handle, or arrow keys on it), name and card colour,
 * plus new categories. Saved in the catalog as `categories`; an `id` never changes so channels keep it.
 */
function categoriesPanel(state, rerender) {
  const rows = allCategories(state).map((c) => ({ ...c }));
  const merged = merge(state.tdt || { channels: [] }, file.data);
  const count = (row) => merged.filter((c) => resolveCategory(c.category, rows).id === row.id).length
    + file.data.channels.filter((c) => !merged.some((m) => m.id === c.id) && resolveCategory(c.group || OWN_GROUP, rows).id === row.id).length;
  const list = el('ol', { class: 'order-list' });
  const status = el('p', { class: 'note', role: 'status' });
  const changed = () => { status.textContent = 'Cambios sin guardar.'; status.className = 'note'; };
  const move = (li, to) => {
    const items = [...list.children];
    to = Math.max(0, Math.min(items.length - 1, to));
    const from = items.indexOf(li);
    if (from === to) return;
    list.insertBefore(li, items[to + (to > from ? 1 : 0)] || null);
    numbers(); changed();
  };
  const numbers = () => [...list.children].forEach((li, i) => { li.querySelector('.order-n').textContent = i + 1; });
  const item = (row) => {
    const n = count(row);
    const handle = el('button', { class: 'drag-handle', type: 'button', 'aria-label': `Mover ${row.name}`, title: 'Arrastra para cambiar el orden (o usa las flechas)' }, '⠿');
    const color = el('input', { type: 'color', value: row.color, 'aria-label': `Color de ${row.name}` });
    const name = el('input', { value: row.name, maxlength: '80', 'aria-label': `Nombre de la categoría ${row.name}` });
    color.addEventListener('input', () => { row.color = color.value; li.style.setProperty('--c', row.color); changed(); });
    name.addEventListener('input', () => { row.name = name.value; handle.setAttribute('aria-label', `Mover ${name.value}`); changed(); });
    const remove = n ? null : el('button', { class: 'btn small danger', type: 'button', 'aria-label': `Eliminar ${row.name}`, onclick: () => { li.remove(); numbers(); changed(); } }, 'Eliminar');
    const li = el('li', { style: `--c:${row.color}` }, handle, el('b', { class: 'order-n' }), el('span', { class: 'swatch', 'aria-hidden': 'true' }), name, color,
      el('small', {}, n === 1 ? '1 canal' : `${n} canales`), remove);
    li._row = row;
    handle.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault(); move(li, [...list.children].indexOf(li) + (e.key === 'ArrowUp' ? -1 : 1)); handle.focus();
    });
    // Dragging works with mouse, finger or pen: the row follows the pointer and drops between the others.
    handle.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Listen on the window: moving the row in the page drops any pointer capture on it.
      e.preventDefault(); li.classList.add('dragging');
      const follow = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        const others = [...list.children].filter((x) => x !== li);
        const to = others.filter((x) => { const r = x.getBoundingClientRect(); return ev.clientY > r.top + r.height / 2; }).length;
        if (to !== [...list.children].indexOf(li)) { list.insertBefore(li, others[to] || null); numbers(); changed(); }
      };
      const drop = (ev) => {
        if (ev.pointerId !== e.pointerId) return;
        li.classList.remove('dragging');
        window.removeEventListener('pointermove', follow); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', drop);
      };
      window.addEventListener('pointermove', follow); window.addEventListener('pointerup', drop); window.addEventListener('pointercancel', drop);
    });
    return li;
  };
  list.append(...rows.map(item)); numbers();
  const newName = el('input', { maxlength: '80', placeholder: 'Por ejemplo «Cine»' });
  const newColor = el('input', { type: 'color', value: '#2d5a8a' });
  newName.addEventListener('input', () => { if (!newColor.dataset.picked) newColor.value = defaultColor(newName.value.trim()); });
  newColor.addEventListener('input', () => { newColor.dataset.picked = '1'; });
  const add = () => {
    const value = newName.value.trim();
    if (!value) { status.textContent = 'Escribe el nombre de la nueva categoría.'; status.className = 'error'; return; }
    const taken = [...list.children].some((li) => li._row.name.trim().toLocaleLowerCase('es') === value.toLocaleLowerCase('es') || li._row.id === value);
    if (taken) { status.textContent = `Ya existe la categoría «${value}».`; status.className = 'error'; return; }
    list.append(item({ id: value, name: value, color: newColor.value })); numbers(); changed();
    newName.value = ''; delete newColor.dataset.picked;
  };
  newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  return [el('div', { class: 'section-head' }, el('h2', {}, 'Categorías')),
    el('p', { class: 'note' }, 'Arrastra ⠿ para ordenar el menú Canales de la web y de la app. Cambia el nombre o el color de fondo de las tarjetas de cada categoría.'),
    list,
    el('div', { class: 'category-add' }, field('Nombre de la nueva categoría', newName), field('Color de la nueva categoría', newColor), el('button', { class: 'btn secondary', type: 'button', onclick: add }, 'Añadir categoría')),
    el('div', { class: 'actions' },
      el('button', { class: 'btn', type: 'button', onclick: () => {
        if (saving) return;
        const categories = [...list.children].map((li) => ({ id: li._row.id, name: li._row.name.trim(), color: li._row.color.toLowerCase() }));
        try { validateCatalog({ ...file.data, categories }); }
        catch (error) { status.textContent = error.message; status.className = 'error'; return; }
        file.data.categories = categories; delete file.data.groupOrder;
        guarded(() => saveFile(), rerender);
      } }, 'Guardar categorías'),
      file.data.categories || file.data.groupOrder ? el('button', { class: 'ghost', type: 'button', onclick: () => {
        if (saving || !confirm('¿Volver a los nombres, colores y orden por defecto? Las categorías creadas sin canales se perderán.')) return;
        delete file.data.categories; delete file.data.groupOrder; guarded(() => saveFile(), rerender);
      } }, 'Restablecer') : null),
    status];
}

async function guarded(action, rerender) {
  try {
    await action();
  } catch (err) {
    notice = explain(err);

  }
  rerender();
}

function tdtTools(state, rerender) {
  const data = file.data;
  const query = el('input', { type: 'search', placeholder: 'Buscar canal de TDT' });
  const out = el('div', { class: 'list' });
  const all = merge(state.tdt || { channels: [] }, null);
  const draw = () => {
    const q = foldSearchText(query.value).trim();
    const found = q ? all.filter((c) => foldSearchText(c.name).includes(q)).slice(0, 30) : all.filter((c) => data.hidden.includes(c.id) || data.featured.includes(c.id));
    out.replaceChildren(
      ...(found.length
        ? found.map((c) => {
            const hidden = data.hidden.includes(c.id);
            const star = data.featured.includes(c.id);
            return el(
              'div',
              { class: 'item' },
              c.logo ? el('img', { src: c.logo, alt: '', referrerpolicy: 'no-referrer' }) : el('span', { class: 'thumb' }),
              el('div', { class: 'meta' }, el('b', {}, `${star ? '★ ' : ''}${c.name}`), el('span', {}, `${c.region || c.group}${hidden ? ' · oculto' : ''}${c.playable ? '' : ' · solo web oficial'}`)),
              el(
                'div',
                { class: 'actions' },
                el('button', { class: 'btn small secondary', type: 'button', disabled: !c.playable && !star, onclick: () => { if (saving) return; data.featured = star ? data.featured.filter((id) => id !== c.id) : [...data.featured, c.id]; guarded(() => saveFile(`admin: ${star ? 'quitar destacado' : 'destacar'} ${c.name}`), rerender); } }, star ? 'Quitar destacado' : 'Destacar'),
                el('button', { class: 'btn small secondary', type: 'button', onclick: () => { if (saving) return; data.hidden = hidden ? data.hidden.filter((id) => id !== c.id) : [...data.hidden, c.id]; guarded(() => saveFile(`admin: ${hidden ? 'mostrar' : 'ocultar'} ${c.name}`), rerender); } }, hidden ? 'Mostrar' : 'Ocultar'),
              ),
            );
          })
        : [el('p', { class: 'note', style: 'padding:12px' }, q ? 'Sin resultados.' : 'Busca un canal para destacarlo u ocultarlo.')]),
    );
  };
  query.addEventListener('input', draw);
  draw();
  return [el('div', { class: 'section-head' }, el('h2', {}, 'Canales TDT')), el('div', { class: 'form' }, field('Buscar', query)), out];
}

function githubImagesPanel(rerender) {
  const message = el('p', { class: 'note', role: 'status' });
  const token = el('input', { type: 'password', autocomplete: 'off', placeholder: 'Credencial de GitHub', 'aria-label': 'Credencial de GitHub' });
  const connect = el('button', { class: 'btn secondary', type: 'button', onclick: async () => {
    connect.disabled = true;
    try { message.textContent = 'Conectando…'; const value = token.value.trim(); token.value = ''; await connectImageService(value); message.textContent = 'GitHub conectado. Las fotos nuevas se guardarán allí.'; }
    catch (e) { message.textContent = e.message; } finally { connect.disabled = false; }
  } }, 'Conectar GitHub');
  const check = el('button', { class: 'ghost', type: 'button', onclick: async () => {
    try { message.textContent = (await imageService()).configured ? 'GitHub conectado.' : 'Archivo instalado. Falta conectar la credencial de GitHub.'; }
    catch(e) { message.textContent = e.message; }
  } }, 'Comprobar conexión');
  return el('details', { class: 'image-settings' }, el('summary', {}, 'Imágenes en GitHub'),
    el('p', { class: 'note' }, 'Las imágenes se guardan en GitHub y el catálogo conserva solo sus enlaces. La primera vez, sube el archivo al hosting y conecta GitHub.'),
    el('a', { class: 'btn secondary', href: 'downloads/Calamar-Imagenes-GitHub.zip', download: '' }, 'Descargar archivo para el hosting'),
    el('p', { class: 'note' }, 'Crea una credencial de GitHub solo para Calamar-TV, con Contents: lectura y escritura. Se envía por HTTPS a tu hosting y se guarda fuera de la carpeta pública.'),
    el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener noreferrer' }, 'Crear credencial en GitHub'),
    token, el('div', { class: 'actions' }, connect, check), message,
    el('button', { class: 'ghost', type: 'button', onclick: () => guarded(() => saveFile(), rerender) }, 'Guardar catálogo y liberar espacio de las portadas antiguas'));
}

let stopUnreadReports, stopReports;
export function closeNotifications() {
  stopUnreadReports?.();
  stopReports?.();
  stopUnreadReports = stopReports = null;
}

export async function render(state) {
  const view = document.getElementById('view');
  const rerender = async () => {
    const nodes = await render(state);
    if (location.hash.startsWith('#/admin')) view.replaceChildren(...nodes);
  };
  await ready;
  if (!fallbackLoaded) {
    fallback = await fetchJson('data/custom.json');
    fallbackLoaded = true;
  }
  if (!watching) {
    watching = true;
    watchAuth(() => {
      file = null;
      if (location.hash.startsWith('#/admin')) rerender();
    });
  }
  if (!location.hash.startsWith('#/admin')) return [];
  closeNotifications();
  if (!administrator()) return loginView(rerender);
  if (location.hash === '#/admin/biblioteca/renovar-drive')
    return [driveRenewalPanel(el, { read: readPublishedLibrarySnapshot, publish: publishLibraryParts,
      requestPlan: () => fetchDriveRenewalPlan(() => administrator() ? auth.currentUser.getIdToken() : null),
    })];
  if (!file) {
    try { await loadFile(); }
    catch (error) { notice = explain(error); return loginView(rerender); }
  }
  if (!state.tdt) {
    try {
      state.tdt = await fetchJson('data/tdt.json');
    } catch {
      state.tdt = { channels: [] };
    }
  }
  refreshCalendars(rerender);
  // Keep the public view in this tab consistent with what was just saved.
  state.custom = file.data;
  state.channels = merge(state.tdt, file.data);
  file.data.events ||= []; file.data.leagues ||= []; file.data.teams ||= [];
  const eventRoute = decodeURIComponent(location.hash).match(/^#\/admin\/(?:evento|editar-evento(?:\/(.+))?)$/);
  const editing = decodeURIComponent(location.hash).match(/^#\/admin\/editar\/(.+)$/);
  const reviewRoute = decodeURIComponent(location.hash).match(/^#\/admin\/biblioteca\/no-identificadas(?:\/(peliculas|series|documentales))?\/?$/);
  const existing = editing ? file.data.channels.find((c) => c.id === editing[1]) : null;
  const userRoute = location.hash.match(/^#\/admin\/usuarios(?:\/([a-zA-Z0-9_-]{1,128}))?\/?$/);
  if (userRoute) return usersAdmin(el, userService, state, userRoute[1]);
  if (/^#\/admin\/iptv\/?$/.test(location.hash)) return iptvAdmin(el, userService, state);
  const inbox = location.hash === '#/admin/notificaciones';
  const section = inbox ? 'notifications' : location.hash === '#/admin/servidor' ? 'vps' : location.hash.startsWith('#/admin/biblioteca') ? 'library' : location.hash.startsWith('#/admin/estadisticas') ? 'stats' : location.hash.startsWith('#/admin/ligas') ? 'leagues' : location.hash.startsWith('#/admin/equipos') ? 'teams' : eventRoute ? 'events' : 'channels';
  if (!location.hash.startsWith('#/admin') || !administrator()) return [];
  closeNotifications();
  const unreadDot = el('span', { class: 'report-unread', hidden: true, role: 'img', 'aria-label': 'Hay notificaciones sin leer' });
  stopUnreadReports = userService.watchUnreadChannelReports(unread => { unreadDot.hidden = !unread; }, () => {});
  const notifications = inbox ? notificationsPanel(el, userService) : null;
  stopReports = notifications?.stop;
  const shown = notice;
  notice = '';
  return [
    el(
      'section',
      { class: 'panel' },
      el('div', { class: 'section-head' }, el('h1', {}, 'Administración'), el('button', { class: 'ghost', type: 'button', onclick: async () => { await logout(); file = null; rerender(); } }, 'Cerrar sesión')),
      el('p', { class: 'lead' }, 'Los cambios se guardan en Firebase y se comparten con la web y la app. Tu cuenta de Google es la única autorizada para editar.'),
      shown ? el('p', { class: shown.startsWith('Guardado') ? 'ok' : 'error', role: 'status' }, shown) : null,
      appUpdatesPanel(rerender),
      githubImagesPanel(rerender),
      el('a', { class: 'btn secondary', href: '#/admin/biblioteca/renovar-drive' }, 'Renovar enlaces de Drive'),
      file.revision === 0 ? el('button', { class: 'btn', type: 'button', onclick: () => guarded(() => saveFile(), rerender) }, 'Activar catálogo compartido') : null,
      el('div', { class: 'admin-stats' }, [['channels','Canales','#/admin'], ['events','Eventos','#/admin/evento'], ['leagues','Ligas','#/admin/ligas'], ['teams','Equipos','#/admin/equipos'], ['stats','Estadísticas','#/admin/estadisticas'], ['vps','Servidor','#/admin/servidor'], ['users','Usuarios','#/admin/usuarios'], ['library','Pelis y series','#/admin/biblioteca'], ['iptv','Lista IPTV','#/admin/iptv'], ['notifications','Notificaciones','#/admin/notificaciones']].map(([key,label,href]) => el('a', { href, 'aria-current': section === key ? 'page' : null }, key === 'notifications' ? el('b', {}, '🔔', unreadDot) : key === 'stats' ? liveTile() : key === 'vps' ? el('b', {}, 'CPU') : key === 'users' ? el('b', {}, '👤') : key === 'iptv' ? el('b', {}, '📺') : key === 'library' ? el('b', {}, file.data.libraryVisible ? 'On' : 'Off') : el('b', {}, file.data[key].length), label))),
      ...(inbox ? [notifications.panel] : section === 'vps' ? [vpsPanel(el, () => auth.currentUser.getIdToken())] : section === 'library' ? libraryAdmin(el, {
        unidentified: !!reviewRoute, unidentifiedSection: reviewRoute?.[1] || '',
        visible: file.data.libraryVisible === true,
        // The switch is part of the catalog, so the web and the app pick it up like any other change.
        setVisible: async (on) => { if (saving) throw new Error('Espera a que termine la publicación.'); file.data.libraryVisible = on; await saveFile(); state.custom = file.data; },
        field, readSettings: readLibrarySettings, saveSettings: saveLibrarySettings, publish: publishLibraryParts,
      }).concat(reviewRoute ? [] : platformsPanel(rerender, state)) : section === 'stats' ? statsPanel(state) : section === 'leagues' || section === 'teams' ? entityPanel(section, rerender) : section === 'events' ? [
        eventRoute[1] ? null : zicoAgendaPanel(rerender, state),
        eventRoute[1] ? null : zicoTokenPanel(),
        eventForm(eventRoute[1] ? findEvent(eventRoute[1]) : null, rerender, state),
        el('div', { class: 'section-head' }, el('h2', {}, 'Eventos publicados')), eventList(rerender, state)
      ] : [channelForm(existing, rerender, state), el('div', { class: 'section-head' }, el('h2', {}, 'Canales creados')), ownList(rerender), ...categoriesPanel(state, rerender), ...tdtTools(state, rerender), tdtGuideForm(state), ripperGuidePanel()]),
    ),
  ];
}

/** Publish the already released APK, without requiring another GitHub release. */
function appUpdatesPanel(rerender) {
  const mode = file.data.appUpdates === 'admin' ? 'admin' : 'all';
  const choose = (next) => guarded(async () => {
    file.data.appUpdates = next;
    if (next === 'all') file.data.appUpdateRollout = crypto.randomUUID();
    await saveFile();
    notice = next === 'admin'
      ? 'Guardado: solo tu cuenta de administración verá las próximas actualizaciones en las APK compatibles.'
      : 'Guardado: la última APK publicada queda disponible para todos. Los móviles compatibles con avisos activados recibirán una notificación.';
  }, rerender);
  const option = (value, label) => el('button', { class: `chip${mode === value ? ' on' : ''}`, type: 'button', 'aria-pressed': String(mode === value), onclick: () => { if (mode !== value) choose(value); } }, label);
  return el('div', { class: 'app-updates' }, el('b', {}, 'Disponibilidad de la APK'),
    el('div', { class: 'chips', role: 'group', 'aria-label': 'Quién recibe la última APK publicada' }, option('all', 'Para todos'), option('admin', 'Solo para mí')),
    el('p', { class: 'note' }, 'Al pasar a «Para todos», las APK compatibles muestran la última actualización publicada. Los avisos en el móvil requieren activarlos en Mi cuenta.'));
}

/** True when some pixel is not fully opaque (RGBA data of a canvas). */
export function hasTransparency(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 255) return true;
  return false;
}


/** An event, or an imported match shown as one (`imported`), by its id. */
function findEvent(id) {
  const event = file.data.events.find((e) => e.id === id);
  if (event) return event;
  const fixture = (file.data.fixtures || []).find((f) => f.id === id);
  return fixture ? fixtureEvent(fixture, file.data) : null;
}

function zicoAgendaPanel(rerender, state) {
  const status = el('p', { class: 'note', role: 'status' });
  const button = el('button', { class: 'btn secondary', type: 'button', onclick: () => run(false) },
    'Importar / actualizar agenda de ZicoTV');
  const copy = el('textarea', { rows: 4, autocomplete: 'off', spellcheck: 'false', placeholder: 'Pega la respuesta completa de la agenda' });
  const review = el('button', { class: 'btn secondary', type: 'button', onclick: () => run(true) }, 'Revisar agenda JSON');
  const manual = el('div', { hidden: true },
    el('p', { class: 'note' }, 'Si la agenda abre en tu navegador, copia todo el texto y pégalo aquí. No incluyas tokens ni contraseñas.'),
    el('a', { class: 'btn ghost', href: ZICO_AGENDA_URL, target: '_blank', rel: 'noopener', referrerpolicy: 'origin' }, 'Abrir agenda JSON'),
    field('Agenda JSON de ZicoTV', copy), review);
  async function run(fromCopy) {
    if (saving || button.disabled) return;
    button.disabled = review.disabled = true;
    status.className = 'note';
    status.textContent = fromCopy ? 'Revisando la agenda…' : 'Consultando la agenda de ZicoTV…';
    let phase = fromCopy ? 'validate' : 'download';
    try {
      const payload = fromCopy ? parseAgendaCopy(copy.value) : await fetchZicoAgenda();
      if (!button.isConnected) return;
      phase = 'validate';
      if (!file || saving) throw Error('Vuelve a abrir Eventos cuando termine de cargar el catálogo.');
      // Leave room in Firestore to assign manual channels and links after importing.
      const { data, count, linked, omitted, assignedChannels, iframeSummary } = applyZicoAgenda(file.data, payload, {
        maxBytes: CATALOG_MAX_BYTES, reserveBytes: 16_000,
      });
      data.channels = syncTdtCopies(data, state.tdt);
      validateCatalog(data, { checkSize: false });
      if (!count && !linked) throw Error('No hay eventos en directo o programados para guardar. Se conserva la agenda anterior.');
      if (fromCopy && !confirm(`Se actualizarán ${count} eventos y ${linked} partidos con ${iframeSummary.imported} iframes oficiales. Los eventos importados que falten en esta lista se retirarán. ¿Publicar la agenda en la web y la app?`)) {
        status.textContent = 'Importación cancelada. No se han guardado cambios.';
        return;
      }
      phase = 'save';
      if (JSON.stringify(data) !== JSON.stringify(file.data)) {
        file.data = data;
        status.textContent = 'Publicando la agenda…';
        await saveFile();
      }
      if (!button.isConnected) return;
      notice = `Guardado. Agenda de ZicoTV: ${count} eventos y ${linked} coincidencias con partidos existentes. Canales asignados: ${assignedChannels}. Iframes oficiales importados: ${iframeSummary.imported}. Eventos con iframe oficial compatible en la agenda: ${iframeSummary.eligible}; sin iframe compatible: ${iframeSummary.unavailable}.${omitted ? ` ${omitted} eventos quedaron fuera por el límite del catálogo.` : ''}`;
      rerender();
    } catch (error) {
      if (phase === 'download') manual.hidden = false;
      status.textContent = phase === 'save' ? 'No se pudo confirmar el guardado en Firebase. ' + explain(error)
        : phase === 'download' ? error.message + ' No se ha modificado el catálogo.' : explain(error);
      status.className = 'error';
    } finally {
      button.disabled = review.disabled = false;
    }
  }
  return el('div', { class: 'form' }, el('h2', {}, 'Agenda de ZicoTV'),
    el('p', { class: 'note' }, 'Busca los canales que ya tienes creados a partir de los nombres de la agenda de ZicoTV. Si la agenda publica un iframe oficial compatible, se añade como señal alternativa. Si un partido queda sin fuentes, puedes asignarle un canal desde Editar evento.'), button, status, manual);
}

function zicoTokenPanel() {
  const input = el('input', { type: 'password', autocomplete: 'new-password', maxlength: '512', required: true });
  const status = el('p', { class: 'note', role: 'status' }, 'Comprobando la configuración de ZicoTV en el hosting…');
  const save = el('button', { type: 'submit', class: 'btn secondary', disabled: true }, 'Guardar token Premium');
  const remove = el('button', { type: 'button', class: 'ghost', hidden: true, onclick: () => {
    if (confirm('¿Quitar el token Premium de ZicoTV?')) update('');
  } }, 'Quitar token');
  const show = result => {
    remove.hidden = !result.configured;
    status.textContent = result.configured ? 'Token Premium guardado en el hosting.' : 'Puedes guardar el token de tu perfil de ZicoTV.';
  };
  async function update(token) {
    save.disabled = remove.disabled = true;
    status.textContent = 'Actualizando el token…';
    try {
      const result = await saveZicoToken(token, await auth.currentUser.getIdToken());
      input.value = '';
      show(result);
    } catch (error) { status.textContent = explain(error); }
    finally { save.disabled = remove.disabled = false; }
  }
  auth.currentUser.getIdToken().then(zicoTokenStatus).then(result => {
    show(result); save.disabled = false;
  }).catch(error => { status.textContent = explain(error); });
  return el('form', { class: 'form', onsubmit: event => { event.preventDefault(); if (!save.disabled && input.value.trim()) update(input.value.trim()); } },
    el('h2', {}, 'ZicoTV Premium'), field('Token Premium', input, 'Se guarda en el hosting y se usa para pedir enlaces firmados al reproductor de ZicoTV.'), el('div', { class: 'actions' }, save, remove), status);
}

function eventForm(existing, rerender, catalogState) {
  const data = file.data;
  // Imported matches may have no cover (the league's background and crests) and no channel yet.
  const imported = !!existing?.imported;
  const fixtureImport = imported && !isZicoAgendaEvent(existing);
  const name = el('input', { required: true, value: existing?.name || '', placeholder: 'Local vs visitante' });
  const league = selectField(data.leagues, existing?.leagueId, 'Sin liga');
  const home = selectField(data.teams, existing?.homeTeamId, 'Seleccionar local');
  const away = selectField(data.teams, existing?.awayTeamId, 'Seleccionar visitante');
  let lastAuto = '';
  const fillName = () => {
    const local = data.teams.find(t => t.id === home.value), visitor = data.teams.find(t => t.id === away.value);
    if (local && visitor && (!name.value.trim() || name.value === lastAuto)) name.value = lastAuto = `${local.name} vs ${visitor.name}`;
  };
  home.addEventListener('change', fillName); away.addEventListener('change', fillName);
  const matchLink = el('input', { type: 'url', value: existing?.matchUrl || '', placeholder: 'https://share.google/… o https://www.google.com/search?…' });
  const matchPreview = el('p', { class: 'note', role: 'status' });
  let checkedMatch = null, checking = false;
  const checkMatch = async () => {
    if (checking) throw Error('Espera a que termine la comprobación del partido.');
    checking = true; matchPreview.textContent = 'Identificando partido…';
    try {
      const resolved = await resolveMatch(matchLink.value.trim(), madridInstant(start.value));
      checkedMatch = { ...resolved, start: start.value };
      const when = new Date(resolved.matchDate).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      matchPreview.textContent = `Partido: ${resolved.result.home} – ${resolved.result.away} · ${when} · ${resolved.result.text} · Resultados: ESPN${resolved.bothTeams ? '' : ' · Solo se reconoció un equipo: comprueba que sea el partido correcto.'}`;
      return resolved;
    } finally { checking = false; }
  };
  const matchCheck = el('button', { type: 'button', class: 'btn secondary', onclick: async () => { try { await checkMatch(); } catch (e) { matchPreview.textContent = `${e.message} Si no lo reconoce, pulsa «Elegir el partido de la lista».`; } } }, 'Comprobar partido');
  // When a link is not recognised (or there is none), the match can be chosen from ESPN's list for that date.
  const pickList = el('div', { class: 'match-picker', hidden: true });
  const norm = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const choose = (m) => {
    const url = matchLink.value.trim() || googleSearchFor(m.home, m.away);
    matchLink.value = url;
    checkedMatch = { matchUrl: url, matchId: m.id, matchDate: m.date, start: start.value, result: matchResult(m.event), bothTeams: true };
    const when = new Date(m.date).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    matchPreview.textContent = `Partido elegido: ${m.home} – ${m.away} · ${when}. Pulsa «Guardar y publicar».`;
    pickList.hidden = true;
  };
  const openPicker = async () => {
    pickList.hidden = false;
    pickList.replaceChildren(el('p', { class: 'note' }, 'Cargando los partidos de ESPN de esa fecha…'));
    let all;
    try { all = await listMatches(madridInstant(start.value)); }
    catch (e) { pickList.replaceChildren(el('p', { class: 'error' }, e.message)); return; }
    const search = el('input', { type: 'search', placeholder: 'Buscar equipo, por ejemplo «Celtic»' });
    const rows = el('div', { class: 'match-options' });
    const draw = () => {
      const words = norm(search.value).split(/\s+/).filter(Boolean);
      const found = all.filter((m) => words.every((w) => norm(`${m.home} ${m.away} ${m.league}`).includes(w))).slice(0, 40);
      rows.replaceChildren(...found.map((m) => el('button', { type: 'button', class: 'btn secondary match-option', onclick: () => choose(m) },
        `${new Date(m.date).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${m.home} – ${m.away}${m.league ? ` · ${m.league}` : ''}`)));
      if (!found.length) rows.append(el('p', { class: 'note' }, all.length ? 'Ningún partido con ese nombre en ESPN para esa fecha.' : 'ESPN no tiene partidos para esa fecha.'));
    };
    search.addEventListener('input', draw);
    pickList.replaceChildren(field('Buscar en ESPN (del día anterior al siguiente)', search), rows);
    draw(); search.focus();
  };
  const matchPick = el('button', { type: 'button', class: 'btn secondary', onclick: openPicker }, 'Elegir el partido de la lista');
  const start = el('input', { type: 'datetime-local', required: true, value: localDateTime(existing?.startAt), step: '60' });
  const star = el('input', { type: 'checkbox', checked: !!existing?.featured });
  const state = selectField(Object.entries(EVENT_STATES).map(([id,name]) => ({id,name})), existing?.status || 'scheduled');
  const season = el('input', { value: existing?.season || '', placeholder: '2026/2027' });
  const round = el('input', { value: existing?.round || '', placeholder: 'Jornada 1 / Final' });
  const venue = el('input', { value: existing?.venue || '' });
  const description = el('textarea', {}, existing?.description || '');
  let selectedCover = existing?.cover || '';
  const cover = el('input', { type: 'url', value: selectedCover.startsWith('https://') ? selectedCover : '', placeholder: 'https://…/partido.jpg' });
  const preview = el('img', { class: 'event-preview', alt: 'Vista previa de la portada', hidden: !existing?.cover, src: existing?.cover });
  const updatePreview = () => { preview.hidden = !validCover(selectedCover); if (!preview.hidden) preview.src = selectedCover; };
  cover.addEventListener('input', () => { selectedCover = cover.value.trim(); updatePreview(); });
  const status = el('p', { class: 'note', role: 'status' });
  const upload = el('input', { type: 'file', accept: 'image/*', onchange: async () => {
    try { status.textContent = 'Preparando portada…'; selectedCover = await coverFromFile(upload.files[0]); cover.value = ''; updatePreview(); status.textContent = 'Portada preparada.'; }
    catch (error) { status.textContent = error.message; }
  } });
  const links = el('textarea', { rows: 4, placeholder: 'https://… (un enlace por línea)' }, [...new Set(manualEventStreams(existing).map(webIptvLink))].join('\n'));
  const agendaIframe = (existing?.zicoGoIframe || existing?.zicoIframe)
    ? el('p', { class: 'note' }, 'ZicoTV · iframe oficial importado (señal alternativa).')
    : usesZicoAgenda(existing) ? el('p', { class: 'note' }, 'ZicoTV · sin iframe oficial compatible en la última importación. Se mantienen los canales y enlaces manuales.') : null;
  const submit = el('button', { class: 'btn', type: 'submit' }, 'Guardar y publicar');
  let submitting = false;
  let selected = existing?.channelId || '';
  let channelSelectedByAdmin = false;
  const chosen = el('p', { class: 'note' });
  const query = el('input', { type: 'search', placeholder: 'Buscar entre tus canales y los de TDT' });
  const options = el('div', { class: 'channel-options', role: 'group', 'aria-label': 'Elegir canal' });
  // First the channels created here, then the TDT channels shown in the catalog (not hidden) that play here.
  const own = data.channels.filter((c) => !c.tdt);
  const tdt = merge(catalogState?.tdt || { channels: [] }, { ...data, channels: [] }).filter((c) => !c.own && c.playable && !own.some((o) => o.id === c.id));
  const choices = [...own.map((c) => ({ id: c.id, name: c.name })), ...tdt.map((c) => ({ id: c.id, name: c.name, tdt: true }))];
  const draw = () => {
    const channel = choices.find((c) => c.id === selected) || data.channels.find((c) => c.id === selected);
    chosen.textContent = channel ? `Canal seleccionado: ${channel.name}${channel.tdt ? ' (TDT)' : ''}` : (existing?.zicoGoIframe || existing?.zicoIframe) ? 'Sin canal asignado: se usará el iframe oficial de ZicoTV.' : 'Añade enlaces manuales o selecciona un canal.';
    const q = foldSearchText(query.value).trim();
    const found = choices.filter((c) => foldSearchText(c.name).includes(q)).sort(byChannelName);
    const button = (c) => el('button', { class: 'btn secondary', type: 'button', 'aria-pressed': String(c.id === selected), onclick: () => { selected = c.id; channelSelectedByAdmin = true; draw(); } }, `${c.id === selected ? '✓ ' : ''}${c.name}`);
    const mine = found.filter((c) => !c.tdt), public_ = found.filter((c) => c.tdt);
    options.replaceChildren(...([el('button', { class: 'btn secondary', type: 'button', 'aria-pressed': String(!selected), onclick: () => { selected = ''; channelSelectedByAdmin = true; draw(); } }, `${selected ? '' : '✓ '}Sin canal seleccionado`)]),
      ...(mine.length ? [el('p', { class: 'note channel-group' }, 'Tus canales'), ...mine.map(button)] : []),
      ...(public_.length ? [el('p', { class: 'note channel-group' }, 'Canales de TDT'), ...public_.map(button)] : []));
    if (!found.length) options.append(el('p', { class: 'note' }, choices.length ? 'Sin resultados.' : 'Puedes añadir enlaces manuales arriba.'));
  };
  query.addEventListener('input', draw); draw();
  return el('form', { class: 'form', onsubmit: async (event) => {
    event.preventDefault(); if (saving || submitting) return;
    submitting = true;
    submit.disabled = true;
    try {
      if (!name.value.trim()) throw new Error('Escribe el nombre del evento.');
      if (!(imported && !selectedCover) && !validCover(selectedCover)) throw new Error('Añade una portada o un enlace de imagen HTTPS.');
      const streams = [...new Set(links.value.split(/\r?\n/).map((s) => webIptvLink(s.trim())).filter(Boolean))];
      if (!streams.length && !((imported || usesZicoAgenda(existing)) && !selected) && !choices.some((c) => c.id === selected) && !data.channels.some((c) => c.id === selected)) throw new Error('Selecciona un canal de la lista.');
      let entry = { ...(existing || {}), id: existing?.id || `evento-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: name.value.trim(), cover: selectedCover, channelId: selected, streams, startAt: madridInstant(start.value), featured: star.checked, leagueId: league.value, homeTeamId: home.value, awayTeamId: away.value, status: state.value, season: season.value.trim(), round: round.value.trim(), venue: venue.value.trim(), description: description.value.trim() };
      const link = matchLink.value.trim();
      if (link) {
        googleMatchUrl(link);
        const resolved = checkedMatch?.matchUrl === link && checkedMatch.start === start.value ? checkedMatch
          : existing?.matchUrl === link && existing.startAt === entry.startAt && existing.matchId ? existing : await checkMatch();
        Object.assign(entry, { matchUrl: link, matchId: resolved.matchId, matchDate: resolved.matchDate });
      } else { delete entry.matchUrl; delete entry.matchId; delete entry.matchDate; }
      if (streams.some(aceContentId)) status.textContent = 'Preparando Ace Stream en IONOS…';
      entry = editedZicoEventStreams(entry, await publishableStreams(streams));
      if (channelSelectedByAdmin) entry = selectEventChannel(entry, selected);
      if (fixtureImport) {
        // Only what differs from the import is kept, so the catalog stays small.
        const fixture = { ...entry };
        delete fixture.imported;
        if (!fixture.matchId) throw new Error('Los partidos importados necesitan su enlace del partido.');
        const bare = { ...fixture }; for (const key of ['name', 'matchUrl', 'matchDate', 'season']) delete bare[key];
        const plain = fixtureEvent(bare, data);
        if (fixture.name === plain.name) delete fixture.name;
        if (fixture.matchUrl === plain.matchUrl) { delete fixture.matchUrl; delete fixture.matchDate; }
        if (fixture.season === plain.season) delete fixture.season;
        for (const key of ['cover', 'channelId', 'venue', 'description', 'round']) if (!fixture[key]) delete fixture[key];
        if (!fixture.featured) delete fixture.featured;
        if (fixture.status === 'scheduled') delete fixture.status;
        const fixtures = data.fixtures.map((f) => f.id === existing.id ? fixture : f);
        const channels = syncTdtCopies({ ...data, fixtures }, catalogState?.tdt);
        validateCatalog({ ...data, channels, fixtures }, { checkSize: false });
        data.fixtures = fixtures; data.channels = channels;
        status.textContent = 'Publicando…'; await saveFile(); location.hash = '#/admin/evento'; rerender();
        return;
      }
      const updated = existing ? data.events.map((e) => e.id === existing.id ? entry : e) : [...data.events, entry];
      const channels = syncTdtCopies({ ...data, events: updated }, catalogState?.tdt);
      validateCatalog({ ...data, channels, events: updated }, { checkSize: false });
      data.events = updated; data.channels = channels;
      status.textContent = 'Publicando…'; await saveFile(); rerender();
    } catch (error) { status.textContent = explain(error); status.className = 'error'; }
    finally { submitting = false; submit.disabled = false; }
  } }, el('h2', {}, existing ? 'Editar evento' : 'Crear evento'), field('Nombre del evento', name), el('div', { class: 'event-fields' }, field('Liga', league), field('Fecha y hora', start, 'Horario de Madrid (España), con cambio de hora automático.'), field('Equipo local', home), field('Equipo visitante', away), field('Temporada', season), field('Jornada o fase', round), field('Estado', state), field('Lugar', venue)), field('Descripción', description), field('Enlace del partido en Google (opcional)', matchLink, 'Pega el enlace de Compartir de Google del partido. Se reconoce por el propio enlace, aunque el nombre, los equipos o la fecha del evento no coincidan. Marcador, estadísticas y alineaciones: ESPN; solo partidos de su cobertura.'), el('div', { class: 'actions' }, matchCheck, matchPick), matchPreview, pickList, el('label', { class: 'actions' }, star, 'Destacar en portada'), field(imported ? 'Foto de portada (opcional)' : 'Foto de portada', upload, imported ? 'Sin portada se usa el fondo de la liga con los escudos de los dos equipos.' : 'La imagen ocupa toda la carátula. Se comprime y se guarda en GitHub al publicar.'), field('O pega el enlace HTTPS de la portada', cover), preview, field('Enlaces adicionales del evento', links, 'Un enlace por línea, incluidos enlaces Ace Stream. Se añaden a las fuentes del canal, o puedes usarlos sin seleccionar canal. La reproducción depende del proveedor.'), agendaIframe, field('Buscar canal (opcional si añades enlaces)', query), chosen, options,
  el('div', { class: 'actions' }, submit, existing ? el('a', { class: 'ghost', href: '#/admin/evento' }, 'Cancelar edición') : null), status);
}


function eventList(rerender, state) {
  const data = file.data;
  const query = el('input', { type: 'search', placeholder: 'Buscar evento o equipo' });
  const league = selectField(data.leagues, '', 'Todas las ligas');
  const output = el('div', { class: 'list' });
  const slugs = eventSlugs(data);
  const draw = () => {
    const found = [...data.events, ...(data.fixtures || []).map((f) => fixtureEvent(f, data))].sort(eventOrder).filter(e => (!league.value || e.leagueId === league.value) && `${e.name} ${eventMeta(e, data)}`.toLocaleLowerCase('es').includes(query.value.trim().toLocaleLowerCase('es')));
    output.replaceChildren(...found.map(event => el('div', { class: 'item' },
      el('img', { src: event.cover || data.teams.find((t) => t.id === event.homeTeamId)?.logo || undefined, alt: '', style: event.cover ? 'object-fit:cover' : 'object-fit:contain' }),
      el('div', { class: 'meta' }, el('b', {}, `${event.featured ? '★ ' : ''}${event.name}`), el('span', {}, eventMeta(event, data)), el('span', {}, data.channels.find(c => c.id === event.channelId)?.name || (state?.channels || []).find((c) => c.id === event.channelId)?.name || (manualEventStreams(event).length ? `${manualEventStreams(event).length} fuentes del evento` : event.imported || usesZicoAgenda(event) ? 'Canal por confirmar · Importado' : 'Canal no disponible'))),
      el('div', { class: 'actions' }, el('a', { class: 'btn small secondary', href: eventPath({ ...event, slug: slugs.get(event.id) }) }, 'Abrir evento'),
        el('button', { class: 'btn small secondary', type: 'button', onclick: async (e) => {
          try { const button = e.currentTarget; await navigator.clipboard.writeText(eventShareLink({ ...event, slug: slugs.get(event.id) })); button.textContent = 'Copiado'; }
          catch { notice = 'No se pudo copiar. Usa Abrir evento y copia la dirección.'; rerender(); }
        } }, 'Copiar enlace'),
        el('a', { class: 'btn small secondary', href: `#/admin/editar-evento/${encodeURIComponent(event.id)}` }, 'Editar'),
        el('button', { class: 'btn small danger', type: 'button', onclick: () => {
          if (saving || !confirm(`¿Eliminar el evento ${event.name}?`)) return;
          data.events = data.events.filter(e => e.id !== event.id); data.fixtures = (data.fixtures || []).filter(f => f.id !== event.id); data.channels = syncTdtCopies(data, state?.tdt); guarded(() => saveFile(), rerender);
        } }, 'Eliminar')))));
    if (!found.length) output.append(el('p', { class: 'note' }, 'No hay eventos para esta búsqueda.'));
  };
  query.addEventListener('input', draw); league.addEventListener('change', draw); draw();
  return el('div', {}, el('div', { class: 'event-fields form' }, field('Buscar eventos', query), field('Filtrar por liga', league)), output);
}

function selectField(items, selected = '', empty = null) {
  const select = el('select', {}, empty !== null ? el('option', { value: '' }, empty) : null, items.map(item => el('option', { value: item.id }, item.name)));
  select.value = selected || ''; return select;
}

function entityPanel(kind, rerender) {
  const data = file.data, team = kind === 'teams', title = team ? 'equipo' : 'liga';
  const key = decodeURIComponent(location.hash.split('/')[3] || '');
  const existing = data[kind].find(item => item.id === key);
  const name = el('input', { required: true, value: existing?.name || '' });
  let selectedLogo = existing?.logo || '';
  const logo = el('input', { type: 'url', value: selectedLogo.startsWith('https://') ? selectedLogo : '', placeholder: 'https://…/escudo.png' });
  logo.addEventListener('input', () => { selectedLogo = logo.value.trim(); });
  const preview = el('img', { class: 'event-preview', alt: 'Logo', src: selectedLogo || undefined, hidden: !selectedLogo, style: 'object-fit:contain;max-height:120px' });
  const status = el('p', { class: 'note', role: 'status' });
  const upload = el('input', { type: 'file', accept: 'image/*', onchange: async () => {
    try { selectedLogo = await coverFromFile(upload.files[0]); logo.value = ''; preview.src = selectedLogo; preview.hidden = false; status.textContent = 'Imagen preparada.'; }
    catch (error) { status.textContent = error.message; }
  } });
  const league = selectField(data.leagues, existing?.leagueId, 'Sin liga principal');
  // Leagues: the background of the cards of their matches without a cover, with both crests on top.
  let selectedBackground = existing?.background || '';
  const background = el('input', { type: 'url', value: selectedBackground.startsWith('https://') ? selectedBackground : '', placeholder: 'https://…/fondo.jpg' });
  const backgroundPreview = el('img', { class: 'event-preview', alt: 'Fondo', src: selectedBackground || undefined, hidden: !selectedBackground });
  background.addEventListener('input', () => { selectedBackground = background.value.trim(); backgroundPreview.hidden = !validCover(selectedBackground); if (!backgroundPreview.hidden) backgroundPreview.src = selectedBackground; });
  const backgroundUpload = el('input', { type: 'file', accept: 'image/*', onchange: async () => {
    try { selectedBackground = await coverFromFile(backgroundUpload.files[0]); background.value = ''; backgroundPreview.src = selectedBackground; backgroundPreview.hidden = false; status.textContent = 'Fondo preparado.'; }
    catch (error) { status.textContent = error.message; }
  } });
  const form = el('form', { class: 'form', onsubmit: async e => {
    e.preventDefault(); if (saving) return;
    try {
      if (!name.value.trim()) throw new Error('Escribe el nombre.');
      if ((selectedLogo && !validCover(selectedLogo)) || (!team && selectedBackground && !validCover(selectedBackground))) throw new Error('Usa una imagen o un enlace HTTPS.');
      const entry = { ...(existing || {}), id: existing?.id || `${team ? 'equipo' : 'liga'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`, name: name.value.trim(), logo: selectedLogo, ...(team ? { leagueId: league.value } : { background: selectedBackground }) };
      if (!team && !entry.background) delete entry.background;
      const updated = existing ? data[kind].map(item => item.id === existing.id ? entry : item) : [...data[kind], entry];
      validateCatalog({ ...data, [kind]: updated }, { checkSize: false }); data[kind] = updated;
      await saveFile(); location.hash = `#/admin/${team ? 'equipos' : 'ligas'}`; rerender();
    } catch (error) { status.textContent = explain(error); }
  } }, el('h2', {}, `${existing ? 'Editar' : 'Crear'} ${title}`), field(`Nombre de ${title}`, name), field(team ? 'Escudo (opcional)' : 'Logo (opcional)', upload), field('O enlace HTTPS de la imagen', logo), preview, team ? field('Liga principal', league, 'Un equipo puede participar en eventos de otras ligas.') : [field('Fondo de las tarjetas (opcional)', backgroundUpload, 'Portada genérica de los partidos de esta liga: cada tarjeta pone encima los escudos del local y el visitante.'), field('O enlace HTTPS del fondo', background), backgroundPreview],
  el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'submit' }, 'Guardar y publicar'), existing ? el('a', { class: 'ghost', href: `#/admin/${team ? 'equipos' : 'ligas'}` }, 'Cancelar edición') : null), status);
  const query = el('input', { type: 'search', placeholder: team ? 'Buscar equipo' : 'Buscar liga' }), output = el('div', { class: 'list' });
  const draw = () => output.replaceChildren(...data[kind].filter(item => item.name.toLocaleLowerCase('es').includes(query.value.trim().toLocaleLowerCase('es'))).sort((a,b) => a.name.localeCompare(b.name,'es')).map(item => el('div', { class: 'item' },
    item.logo ? el('img', { src: item.logo, alt: '' }) : null, el('div', { class: 'meta' }, el('b', {}, item.name), team ? el('span', {}, data.leagues.find(l => l.id === item.leagueId)?.name || '') : null),
    el('div', { class: 'actions' }, !team && item.espn ? el('button', { class: 'btn small secondary', type: 'button', title: 'Vuelve a leer de ESPN las fechas y horas de sus partidos', onclick: () => guarded(() => importCompetition(item.espn, rerender), rerender) }, 'Actualizar calendario') : null,
      el('a', { class: 'btn small secondary', href: `#/admin/${team ? 'equipos' : 'ligas'}/${encodeURIComponent(item.id)}` }, 'Editar'),
    el('button', { class: 'btn small danger', type: 'button', onclick: () => {
      if (saving) return;
      const used = [...data.events, ...(data.fixtures || [])].some(e => team ? e.homeTeamId === item.id || e.awayTeamId === item.id : e.leagueId === item.id) || (!team && data.teams.some(t => t.leagueId === item.id));
      if (used) { notice = 'No se puede eliminar: está en uso. Cambia primero sus equipos o eventos asociados.'; rerender(); return; }
      if (!confirm(`¿Eliminar ${item.name}?`)) return;
      data[kind] = data[kind].filter(x => x.id !== item.id); guarded(() => saveFile(), rerender);
    } }, 'Eliminar')))));
  query.addEventListener('input', draw); draw();
  return [form, team ? null : importPanel(rerender), team ? null : leagueOrderPanel(rerender), el('h2', {}, team ? 'Equipos creados' : 'Ligas creadas'), field('Buscar', query), output];
}

/** Lets a row of an ordered list be dragged by its handle (mouse, finger or pen) or moved with the arrow keys. */
function sortable(list, li, handle, changed) {
  const numbers = () => [...list.children].forEach((x, i) => { const n = x.querySelector('.order-n'); if (n) n.textContent = i + 1; });
  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const items = [...list.children], from = items.indexOf(li), to = Math.max(0, Math.min(items.length - 1, from + (e.key === 'ArrowUp' ? -1 : 1)));
    if (from !== to) { list.insertBefore(li, items[to + (to > from ? 1 : 0)] || null); numbers(); changed(); }
    handle.focus();
  });
  handle.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); li.classList.add('dragging');
    const follow = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const others = [...list.children].filter((x) => x !== li);
      const to = others.filter((x) => { const r = x.getBoundingClientRect(); return ev.clientY > r.top + r.height / 2; }).length;
      if (to !== [...list.children].indexOf(li)) { list.insertBefore(li, others[to] || null); numbers(); changed(); }
    };
    const drop = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      li.classList.remove('dragging');
      window.removeEventListener('pointermove', follow); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', drop);
    };
    window.addEventListener('pointermove', follow); window.addEventListener('pointerup', drop); window.addEventListener('pointercancel', drop);
  });
  numbers();
}

/**
 * The platform buttons of Películas, Series and Documentales (web and app): their order, a logo of
 * their own (uploaded or a link; without one, TMDB's) and which are hidden. Saved as `platforms`.
 */
function platformsPanel(rerender, state) {
  const data = file.data;
  const list = el('ol', { class: 'order-list platform-order' });
  const status = el('p', { class: 'note', role: 'status' }, 'Cargando las plataformas de las películas y series…');
  const changed = () => { status.textContent = 'Cambios sin guardar.'; status.className = 'note'; };
  const row = (p) => {
    let logo = p.logo || '';
    const handle = el('button', { class: 'drag-handle', type: 'button', 'aria-label': `Mover ${p.name}`, title: 'Arrastra para cambiar el orden (o usa las flechas)' }, '⠿');
    const preview = el('img', { class: 'order-logo', alt: '', src: logo || p.tmdbLogo || undefined, hidden: !(logo || p.tmdbLogo) });
    const link = el('input', { type: 'url', placeholder: 'Enlace HTTPS del logo', 'aria-label': `Enlace del logo de ${p.name}`, value: logo.startsWith('https://') ? logo : '' });
    link.addEventListener('input', () => { logo = link.value.trim(); if (!logo || validCover(logo)) { preview.src = logo || p.tmdbLogo || ''; preview.hidden = !(logo || p.tmdbLogo); } changed(); });
    const upload = el('input', { type: 'file', accept: 'image/*', 'aria-label': `Subir logo de ${p.name}`, onchange: async () => {
      try { logo = await coverFromFile(upload.files[0], [256, 192, 128]); link.value = ''; preview.src = logo; preview.hidden = false; changed(); }
      catch (error) { status.textContent = error.message; status.className = 'error'; }
    } });
    const clear = el('button', { class: 'btn small secondary', type: 'button', onclick: () => { logo = ''; link.value = ''; preview.src = p.tmdbLogo || ''; preview.hidden = !p.tmdbLogo; changed(); } }, 'Logo de TMDB');
    const hidden = el('input', { type: 'checkbox', checked: !!p.hidden, onchange: changed });
    const li = el('li', { class: 'platform-row' }, handle, el('b', { class: 'order-n' }), preview,
      el('span', { class: 'platform-name' }, el('b', {}, p.name), el('small', {}, p.count === 1 ? '1 título' : `${p.count} títulos`)),
      el('span', { class: 'platform-edit' }, upload, link, clear, el('label', { class: 'check' }, hidden, ' Ocultar')));
    li._read = () => ({ name: p.name, ...(logo ? { logo } : {}), ...(hidden.checked ? { hidden: true } : {}) });
    list.append(li);
    sortable(list, li, handle, changed);
  };
  fetchLibrary().then((library) => {
    const items = LIBRARY_SECTIONS.flatMap((section) => library.sections[section.key] || []);
    const counts = new Map(), logos = new Map();
    for (const item of items) for (const name of item.tmdb?.providers || []) {
      counts.set(name, (counts.get(name) || 0) + 1);
      if (!logos.has(name) && item.tmdb?.logos?.[name]) logos.set(name, item.tmdb.logos[name]);
    }
    const saved = Array.isArray(data.platforms) ? data.platforms : [];
    const names = [...saved.map((p) => p.name).filter((n) => counts.has(n)), ...[...counts.keys()].filter((n) => !saved.some((p) => p.name === n)).sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'es'))];
    for (const name of names) row({ ...(saved.find((p) => p.name === name) || { name }), count: counts.get(name), tmdbLogo: logos.get(name) || '' });
    status.textContent = names.length ? '' : 'Todavía no hay plataformas. Se rellenan desde Pelis y series → «Actualizar top, plataformas y logos con TMDB».';
  }).catch((error) => { status.textContent = error.message; status.className = 'error'; });
  return [el('section', { class: 'league-order' },
    el('div', { class: 'section-head' }, el('h2', {}, 'Plataformas')),
    el('p', { class: 'note' }, 'Los botones de plataformas de Películas, Series y Documentales (web y app). Arrastra ⠿ para ordenarlos, sube un logo propio (mejor PNG cuadrado con fondo transparente, unos 256×256) o pega su enlace, y marca «Ocultar» para quitar un botón. Sin logo propio se usa el de TMDB.'),
    list,
    el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => {
      if (saving) return;
      const platforms = [...list.children].map((li) => li._read());
      try { validateCatalog({ ...data, platforms }); }
      catch (error) { status.textContent = explain(error); status.className = 'error'; return; }
      data.platforms = platforms;
      if (state) state.custom = data;
      guarded(() => saveFile(), rerender);
    } }, 'Guardar plataformas')), status)];
}

/** The order of the league rows on the home page (web and app): saved as `leagueOrder`. */
function leagueOrderPanel(rerender) {
  const data = file.data;
  if (!data.leagues.length) return null;
  const order = Array.isArray(data.leagueOrder) ? data.leagueOrder : [];
  const place = (l) => { const i = order.indexOf(l.id); return i < 0 ? order.length : i; };
  const leagues = [...data.leagues].sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name, 'es'));
  const list = el('ol', { class: 'order-list' });
  const status = el('p', { class: 'note', role: 'status' });
  const changed = () => { status.textContent = 'Cambios sin guardar.'; status.className = 'note'; };
  for (const league of leagues) {
    const handle = el('button', { class: 'drag-handle', type: 'button', 'aria-label': `Mover ${league.name}`, title: 'Arrastra para cambiar el orden (o usa las flechas)' }, '⠿');
    const li = el('li', {}, handle, el('b', { class: 'order-n' }), league.logo ? el('img', { class: 'order-logo', src: league.logo, alt: '' }) : null, el('span', {}, league.name));
    li._id = league.id;
    list.append(li);
    sortable(list, li, handle, changed);
  }
  return el('section', { class: 'league-order' },
    el('div', { class: 'section-head' }, el('h2', {}, 'Orden de las filas en la portada')),
    el('p', { class: 'note' }, 'Arrastra ⠿ para elegir en qué orden salen las filas de cada liga en la portada de la web y de la app. Solo salen las ligas con eventos esta semana.'),
    list,
    el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => {
      if (saving) return;
      const leagueOrder = [...list.children].map((li) => li._id);
      try { validateCatalog({ ...data, leagueOrder }, { checkSize: false }); }
      catch (error) { status.textContent = error.message; status.className = 'error'; return; }
      data.leagueOrder = leagueOrder;
      guarded(() => saveFile(), rerender);
    } }, 'Guardar orden')), status);
}

/**
 * For the administrator watching an event: a «Seleccionar canal» button at the end of its page with the
 * search of the event form (own channels first, then TDT). Choosing one publishes the change at once.
 * Returns null for everybody else.
 */
export async function eventChannelPanel(eventId, state) {
  await ready;
  if (!administrator()) return null;
  if (!file) {
    if (!fallbackLoaded) { fallback = await fetchJson('data/custom.json'); fallbackLoaded = true; }
    await loadFile();
  }
  if (!state.tdt) { try { state.tdt = await fetchJson('data/tdt.json'); } catch { state.tdt = { channels: [] }; } }
  const data = file.data;
  const current = findEvent(eventId);
  if (!current) return null;
  const own = data.channels.filter((c) => !c.tdt);
  const tdt = merge(state.tdt, { ...data, channels: [] }).filter((c) => !c.own && c.playable && !own.some((o) => o.id === c.id));
  const choices = [...own.map((c) => ({ id: c.id, name: c.name })), ...tdt.map((c) => ({ id: c.id, name: c.name, tdt: true }))];
  let selected = current.channelId || '';
  const status = el('p', { class: 'note', role: 'status' });
  const query = el('input', { type: 'search', placeholder: 'Buscar canal por nombre', 'aria-label': 'Buscar canal por nombre' });
  const options = el('div', { class: 'channel-options', role: 'group', 'aria-label': 'Elegir canal' });
  const box = el('div', { class: 'event-admin-box', hidden: true }, query, options, status);
  const nameOf = (id) => (choices.find((c) => c.id === id) || data.channels.find((c) => c.id === id))?.name || '';
  const save = async (id) => {
    if (saving || id === selected) return;
    status.textContent = 'Publicando…'; status.className = 'note';
    try {
      const raw = data.events.find((e) => e.id === eventId);
      if (raw) {
        if (!id && !raw.streams?.length) throw new Error('Este evento no tiene enlaces manuales: elige un canal.');
        const events = data.events.map((e) => (e.id === eventId ? selectEventChannel(e, id) : e));
        const channels = syncTdtCopies({ ...data, events }, state.tdt);
        validateCatalog({ ...data, channels, events }, { checkSize: false });
        data.events = events; data.channels = channels;
      } else {
        const fixtures = (data.fixtures || []).map((f) => {
          if (f.id !== eventId) return f;
          const next = selectEventChannel(f, id);
          if (!id) delete next.channelId;
          return next;
        });
        const channels = syncTdtCopies({ ...data, fixtures }, state.tdt);
        validateCatalog({ ...data, channels, fixtures }, { checkSize: false });
        data.fixtures = fixtures; data.channels = channels;
      }
      await saveFile();
      selected = id;
      status.textContent = id ? `Publicado: el evento usa ahora «${nameOf(id)}». Vuelve a abrirlo para verlo con este canal.` : 'Publicado: el evento ya no tiene canal.';
      draw();
    } catch (error) { status.textContent = explain(error); status.className = 'error'; }
  };
  const draw = () => {
    const q = foldSearchText(query.value).trim();
    const found = choices.filter((c) => foldSearchText(c.name).includes(q)).sort(byChannelName);
    const button = (c) => el('button', { class: 'btn secondary', type: 'button', 'aria-pressed': String(c.id === selected), onclick: () => save(c.id) }, `${c.id === selected ? '✓ ' : ''}${c.name}`);
    const mine = found.filter((c) => !c.tdt), public_ = found.filter((c) => c.tdt);
    options.replaceChildren(
      ...(mine.length ? [el('p', { class: 'note channel-group' }, 'Tus canales'), ...mine.map(button)] : []),
      ...(public_.length ? [el('p', { class: 'note channel-group' }, 'Canales de TDT'), ...public_.map(button)] : []));
    if (!found.length) options.append(el('p', { class: 'note' }, 'Sin resultados.'));
    toggle.textContent = `Seleccionar canal${selected ? ` · ahora: ${nameOf(selected) || selected}` : ' · sin canal'}`;
  };
  const toggle = el('button', { class: 'btn secondary', type: 'button', 'aria-expanded': 'false', onclick: () => {
    box.hidden = !box.hidden; toggle.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) query.focus();
  } });
  query.addEventListener('input', draw); draw();
  return el('div', {}, el('h3', {}, 'Administración'), toggle, box);
}

/** Reads a competition's season from ESPN and publishes its league, teams and upcoming matches. */
async function importCompetition(slug, rerender, report = (text) => { notice = text; }) {
  if (saving) throw new Error('Espera a que termine la publicación.');
  report('Leyendo el calendario de ESPN…');
  const season = await fetchSeason(slug);
  const { data: next, league, count } = applySeason(file.data, season);
  validateCatalog(next);
  Object.assign(file.data, { leagues: next.leagues, teams: next.teams, fixtures: next.fixtures });
  await saveFile();
  notice = `${league.name} ${league.season || ''}: ${count} partidos de las próximas 5 semanas importados con su enlace de estadísticas. Elige el canal de cada uno en Eventos (los que no tengan canal salen como «Canal por confirmar»).`.replace('  ', ' ');
  rerender();
}

function importPanel(rerender) {
  const link = el('input', { type: 'url', placeholder: 'https://share.google/… de la competición' });
  const pick = selectField(COMPETITIONS.map((c) => ({ id: c.slug, name: c.name })), '', 'Reconocer por el enlace');
  const status = el('p', { class: 'note', role: 'status' });
  return el('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault(); if (saving) return;
    status.className = 'note';
    try {
      let slug = pick.value;
      if (!slug) {
        if (!link.value.trim()) throw new Error('Pega el enlace de Google de la competición o elígela en la lista.');
        status.textContent = 'Abriendo el enlace…';
        const found = await competitionFromLink(link.value.trim());
        if (!found.competition) throw new Error(`No reconozco la competición «${found.query}». Elígela en la lista.`);
        slug = found.competition.slug;
      }
      await importCompetition(slug, rerender, (text) => { status.textContent = text; });
    } catch (error) { status.textContent = explain(error); status.className = 'error'; }
  } }, el('h2', {}, 'Importar competición'),
  el('p', { class: 'note' }, 'Crea la liga, sus equipos con escudo y sus partidos de las próximas 5 semanas, cada uno con su enlace de Google para las estadísticas; al abrir el administrador, una vez al día, se añaden las semanas siguientes. Después, en Eventos, eliges el canal de cada partido. Pon un fondo a la liga para las tarjetas.'),
  field('Enlace de Google de la competición', link, 'Por ejemplo, busca «LaLiga» en Google, pulsa Compartir y pega el enlace.'), field('O elige la competición', pick),
  el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'submit' }, 'Importar')), status);
}

// ---- Statistics ---------------------------------------------------------------------------------
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const statsView = { mode: 'day', day: '', month: '', year: '', only: null };

/** Names for every channel and event, including TDT channels that are hidden from the public. */
function statsCatalog(state) {
  const names = new Map(), targets = new Map(), channelEvents = new Map();
  const add = (kind, id, label) => {
    const key = visitKey(kind, id), target = `${key[0]}:${id}`;
    names.set(key, label); names.set(target, label); targets.set(key, target);
  };
  for (const c of [...merge(state.tdt || { channels: [] }, null), ...file.data.channels]) {
    add('channel', c.id, c.name);
  }
  // Manual events and imported matches («Levante - Athletic» rather than partido-401874993).
  for (const e of [...file.data.events, ...(file.data.fixtures || []).map((f) => fixtureEvent(f, file.data))]) {
    const label = `${e.name}${e.startAt ? ` · ${eventMeta({ startAt: e.startAt }, null)}` : ''}`;
    add('event', e.id, label);
    if (e.channelId) {
      const key = visitKey('channel', e.channelId);
      if (!channelEvents.has(key)) channelEvents.set(key, []);
      channelEvents.get(key).push(`e:${e.id}`);
    }
  }
  return { names, targets, channelEvents, add };
}
/** Films, series and documentaries by their statistics keys (l:<id> live, l_<id> visits), with their section. */
async function libraryNames(add) {
  try {
    const library = await fetchLibrary();
    for (const section of LIBRARY_SECTIONS) for (const item of library.sections?.[section.key] || []) {
      add('library', item.id, `${itemTitle(item)} · ${section.label}`);
    }
  } catch {}
}

const plural = (n, one, many) => `${n.toLocaleString('es-ES')} ${n === 1 ? one : many}`;
const shiftDay = (day, delta) => new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86400000).toISOString().slice(0, 10);

/** People watching right now, shown on the statistics tab. */
function combinedLiveCounts(docs, rows) {
  const counts = liveCounts(docs);
  const named = new Map();
  for (const row of rows) {
    if (!named.has(row.target)) named.set(row.target, []);
    named.get(row.target).push(row);
  }
  for (const [target, sessions] of named) {
    const external = new Set(sessions.filter(row => row.device === 'iptv').map(row => row.uid)).size;
    const native = sessions.filter(row => row.device !== 'iptv').length;
    counts.set(target, Math.max(counts.get(target) || 0, native) + external);
  }
  return counts;
}

function liveTile() {
  const value = el('b', { title: 'Personas viendo ahora' }, '…');
  if (location.hash === '#/admin/estadisticas') return value;
  Promise.all([audience(), userService.readLiveViewers().catch(() => [])])
    .then(([docs, rows]) => { value.textContent = [...combinedLiveCounts(docs, rows).values()].reduce((a, b) => a + b, 0).toLocaleString('es-ES'); })
    .catch(() => { value.textContent = '–'; });
  return value;
}

function viewingDialog(findPeople, showGraph) {
  const title = el('h2', { id: 'stats-viewers-title' });
  const body = el('div', { class: 'stats-viewers-results', 'aria-live': 'polite' });
  const graph = el('button', { type: 'button', class: 'ghost' }, 'Ver evolución');
  const close = el('button', { type: 'button', class: 'btn secondary', autofocus: '' }, 'Cerrar');
  const dialog = el('dialog', { class: 'stats-viewers-dialog', 'aria-labelledby': 'stats-viewers-title' },
    title, el('p', { class: 'note' }, 'Cuentas con una reproducción o una apertura desde IPTV en el periodo seleccionado.'), body,
    el('div', { class: 'actions' }, graph, close));
  close.addEventListener('click', () => dialog.close());
  const format = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Madrid' });
  let request = 0;
  const open = async (key, name, from, to) => {
    const mine = ++request;
    title.textContent = name;
    body.replaceChildren(el('p', { role: 'status', class: 'note' }, 'Cargando usuarios…'));
    graph.onclick = () => { dialog.close(); showGraph(key); };
    dialog.showModal();
    try {
      const people = await findPeople(key, from, to);
      if (mine !== request || !dialog.open) return;
      body.replaceChildren(el('p', { class: 'note' },
        people.length ? plural(people.length, 'usuario', 'usuarios') : 'No hay usuarios identificados en este periodo.'));
      if (people.length) body.append(el('ul', { class: 'stats-viewer-names' }, people.map(person =>
        el('li', {}, el('a', { href: '#/admin/usuarios/' + encodeURIComponent(person.uid) }, person.name),
          el('small', {}, [person.count ? plural(person.count, 'reproducción', 'reproducciones') : '',
            person.iptvCount ? plural(person.iptvCount, 'apertura IPTV', 'aperturas IPTV') : '', format.format(person.at),
            viewerDevice(person.latest.device), person.latest.profile !== person.name ? person.latest.profile : ''].filter(Boolean).join(' · '))))));
    } catch (error) {
      if (mine === request && dialog.open) body.replaceChildren(el('p', { class: 'error' }, `No se pudo leer el historial: ${explain(error)}`));
    }
  };
  return { dialog, open };
}

function statsPanel(state) {
  const { names, targets, channelEvents, add } = statsCatalog(state);
  // The library's titles arrive a moment later; the live lists and the visits are drawn again with them.
  libraryNames(add).then(() => { if (liveBody.isConnected) { drawLive(); load(); } });
  const today = madridDay();
  statsView.day ||= today; statsView.month ||= today.slice(0, 7); statsView.year ||= today.slice(0, 4);

  // Live: refreshed every 20 seconds while this page is open.
  const liveBody = el('div', { class: 'stats-live' }, el('p', { class: 'note' }, 'Cargando espectadores…'));
  const liveTotal = el('b', {}, '–');
  const updated = el('span', { class: 'note' });
  const drawLive = async () => {
    try {
      const [docs, viewersResult] = await Promise.all([
        audience(), userService.readLiveViewers().then(rows => ({ rows })).catch(() => ({ rows: [], unavailable: true })),
      ]);
      const counts = combinedLiveCounts(docs, viewersResult.rows);
      const named = new Map();
      for (const row of viewersResult.rows) {
        if (!named.has(row.target)) named.set(row.target, []);
        named.get(row.target).push(row);
      }
      const lists = { c: [], e: [], l: [] };
      for (const [target, viewers] of counts) {
        const people = named.get(target) || [];
        lists[target[0]]?.push({ target, name: names.get(target) || people[0]?.title || target.slice(2), viewers, people });
      }
      liveTotal.textContent = [...counts.values()].reduce((a, b) => a + b, 0).toLocaleString('es-ES');
      const tile = document.querySelector('.admin-stats a[href="#/admin/estadisticas"] b');
      if (tile) tile.textContent = liveTotal.textContent;
      updated.textContent = `Actualizado a las ${new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
      const viewer = (person, title, sessions) => {
        const subtitle = sessions.map(session => [
          session.profile !== person.name ? session.profile : '',
          session.device === 'iptv' ? 'App IPTV' : viewerDevice(session.device), session.title !== title ? session.title : '',
        ].filter(Boolean).join(' · ')).filter(Boolean);
        return el('li', {}, el('a', { href: '#/admin/usuarios/' + encodeURIComponent(person.uid) }, person.name),
          el('small', {}, [...new Set(subtitle)].join(' / ')));
      };
      const open = new Set([...liveBody.querySelectorAll('details[open]')].map(item => item.dataset.target));
      const focused = liveBody.contains(document.activeElement) ? document.activeElement.closest('details') : null;
      const focusedLink = focused && document.activeElement.getAttribute('href');
      const rank = item => {
        const label = [el('span', {}, item.name), el('b', {}, plural(item.viewers, 'persona', 'personas'))];
        const accounts = new Map();
        for (const person of item.people) {
          if (!accounts.has(person.uid)) accounts.set(person.uid, []);
          accounts.get(person.uid).push(person);
        }
        return el('li', { class: 'stats-watching' },
          el('details', { class: 'stats-disclosure', 'data-target': item.target, ...(open.has(item.target) ? { open: '' } : {}) },
            el('summary', {}, label),
            accounts.size ? el('ul', { class: 'stats-viewer-names' }, [...accounts.values()].map(sessions => viewer(sessions[0], item.name, sessions)))
              : el('p', { class: 'note' }, viewersResult.unavailable ? 'No se pudieron cargar los nombres.' : 'No hay usuarios identificados en este momento.')));
      };
      const column = (title, list, empty) => el('div', { class: 'stats-card' }, el('h3', {}, title),
        list.length ? el('ol', { class: 'stats-rank' },
          list.sort((a, b) => b.viewers - a.viewers || a.name.localeCompare(b.name, 'es')).map(rank))
          : el('p', { class: 'note' }, empty));
      liveBody.replaceChildren(column('Canales', lists.c, 'Nadie está viendo canales ahora.'), column('Eventos', lists.e, 'Nadie está viendo eventos ahora.'),
        column('Películas, series y documentales', lists.l, 'Nadie está viendo títulos ahora.'),
        viewersResult.unavailable ? el('p', { class: 'note' }, 'Los nombres de los espectadores no están disponibles en este momento.') : null);
      if (focused) {
        const replacement = [...liveBody.querySelectorAll('details')].find(item => item.dataset.target === focused.dataset.target);
        const next = focusedLink && [...(replacement?.querySelectorAll('a') || [])].find(link => link.getAttribute('href') === focusedLink);
        (next || replacement?.querySelector('summary'))?.focus({ preventScroll: true });
      }
    } catch (error) { liveBody.replaceChildren(el('p', { class: 'error' }, `No se pudieron leer los espectadores: ${explain(error)}`)); }
  };
  // Stops by itself once the panel leaves the page; a redrawn panel starts its own timer.
  const tick = () => { if (!liveBody.isConnected) return; drawLive(); setTimeout(tick, 20000); };
  drawLive(); setTimeout(tick, 20000);
  purgeAudience().catch(() => {});

  // History: one document per Madrid day with one counter per channel and event.
  const history = el('div', { class: 'stats-history' }, el('p', { class: 'note' }, 'Cargando visitas…'));
  let directory, report = null;
  const viewers = viewingDialog(async (key, from, to) => {
    directory ||= userService.readUserDirectory().then(({ members, profiles, access }) => mergeUserDirectory(members, profiles, access))
      .catch(error => { directory = null; throw error; });
    const target = targets.get(key) || `${key[0]}:${key.slice(2)}`;
    return userService.readContentViewers(await directory, [...new Set([target, ...(channelEvents.get(key) || [])])], from, to);
  }, key => {
    statsView.only = key;
    drawReport();
    history.querySelector('.stats-chart-card')?.scrollIntoView({ block: 'nearest' });
  });
  const drawReport = () => {
    if (report) history.replaceChildren(...visitReport(report.days, names, report.from, report.to, viewers.open,
      () => { statsView.only = null; drawReport(); }));
  };
  const modes = [['day', 'Día'], ['month', 'Mes'], ['year', 'Año'], ['all', 'Por años']];
  const modeButtons = el('div', { class: 'chips', role: 'group', 'aria-label': 'Periodo' }, modes.map(([mode, label]) =>
    el('button', { class: 'chip', type: 'button', 'aria-pressed': String(statsView.mode === mode), onclick: () => { statsView.mode = mode; statsView.only = null; redraw(); } }, label)));
  const picker = el('div', { class: 'stats-picker' });
  const redraw = () => {
    for (const [i, button] of [...modeButtons.children].entries()) button.setAttribute('aria-pressed', String(modes[i][0] === statsView.mode));
    const input = statsView.mode === 'day' ? el('input', { type: 'date', value: statsView.day, max: today })
      : statsView.mode === 'month' ? el('input', { type: 'month', value: statsView.month, max: today.slice(0, 7) })
      : statsView.mode === 'year' ? el('select', {}, Array.from({ length: Number(today.slice(0, 4)) - 2025 }, (_, i) => String(2026 + i)).reverse().map((y) => el('option', { value: y }, y))) : null;
    if (input) {
      if (statsView.mode === 'year') input.value = statsView.year;
      input.addEventListener('change', () => { if (input.value) { statsView[statsView.mode] = input.value; statsView.only = null; load(); } });
      picker.replaceChildren(field(statsView.mode === 'day' ? 'Día' : statsView.mode === 'month' ? 'Mes' : 'Año', input));
    } else picker.replaceChildren();
    load();
  };
  let request = 0;
  const load = async () => {
    const mine = ++request;
    const { mode } = statsView;
    const [from, to] = mode === 'day' ? [shiftDay(statsView.day, -29), statsView.day]
      : mode === 'month' ? [`${statsView.month}-01`, `${statsView.month}-31`]
      : mode === 'year' ? [`${statsView.year}-01-01`, `${statsView.year}-12-31`] : ['2000-01-01', '2999-12-31'];
    report = null;
    history.replaceChildren(el('p', { class: 'note' }, 'Cargando visitas…'));
    try {
      const [webDays, iptv] = await Promise.all([visits(from, to), userService.readIptvActivity?.('activity', { from, to })]);
      const eventChannels = new Map([...channelEvents].flatMap(([key, events]) => events.map(event => [event, key])));
      const iptvDays = Object.entries(iptv?.days || {}).map(([id, openings]) => {
        const data = {};
        for (const [target, count] of Object.entries(openings)) {
          const kind = target.startsWith('e:') ? 'event' : target.startsWith('l:') ? 'library' : 'channel';
          const key = visitKey(kind, target.slice(2));
          data[key] = (data[key] || 0) + count;
          const channel = eventChannels.get(target);
          if (channel) data[channel] = (data[channel] || 0) + count;
        }
        return { id, data };
      });
      const days = [...webDays, ...iptvDays];
      if (mine === request) { report = { days, from, to }; drawReport(); }
    } catch (error) { if (mine === request) history.replaceChildren(el('p', { class: 'error' }, `No se pudieron leer las visitas: ${explain(error)}`)); }
  };
  redraw();
  return [
    el('div', { class: 'section-head' }, el('h2', {}, 'En vivo ahora'), updated),
    el('p', { class: 'stats-total' }, liveTotal, ' personas viendo en este momento'),
    liveBody,
    el('div', { class: 'section-head' }, el('h2', {}, 'Visitas')),
    el('p', { class: 'note' }, 'Las visitas incluyen las aperturas desde apps IPTV. Cada evento también suma a su canal y cada capítulo a su serie. Las fechas siguen la hora de Madrid.'),
    el('div', { class: 'stats-controls' }, modeButtons, picker),
    history, viewers.dialog,
  ];
}

function visitReport(days, names, from, to, openViewers, resetGraph) {
  const { mode, only } = statsView;
  // Tables: the selected day, month, year or everything.
  const tableDays = mode === 'day' ? days.filter((d) => d.id === statsView.day) : days;
  const { totals } = summarize(tableDays);
  const sum = (prefix) => [...totals].filter(([k]) => k.startsWith(prefix)).reduce((a, [, v]) => a + v, 0);
  const period = mode === 'day' ? new Date(`${statsView.day}T12:00:00Z`).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : mode === 'month' ? `${MONTHS[Number(statsView.month.slice(5)) - 1]} ${statsView.month.slice(0, 4)}` : mode === 'year' ? statsView.year : 'desde el principio';
  const table = (title, prefix) => {
    const rows = [...totals].filter(([k]) => k.startsWith(prefix)).sort((a, b) => b[1] - a[1]);
    const top = rows[0]?.[1] || 1;
    return el('div', { class: 'stats-card' }, el('h3', {}, `${title} · ${plural(sum(prefix), 'visita', 'visitas')}`),
      rows.length ? el('table', { class: 'stats-table' }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, prefix === 'c_' ? 'Canal' : prefix === 'l_' ? 'Título' : 'Evento'), el('th', { scope: 'col' }, 'Visitas'))),
        el('tbody', {}, rows.map(([key, value]) => el('tr', { 'aria-selected': String(key === only) },
          el('td', {}, el('button', { type: 'button', class: 'linkish', title: 'Ver quién lo ha visto', 'aria-haspopup': 'dialog',
            onclick: () => openViewers(key, names.get(key) || `${key.slice(2)} (eliminado)`, mode === 'day' ? to : from, to) },
            el('span', { class: 'share', style: `--w:${Math.max(2, Math.round(value / top * 100))}%`, 'aria-hidden': 'true' }), names.get(key) || `${key.slice(2)} (eliminado)`)),
          el('td', {}, value.toLocaleString('es-ES'))))))
        : el('p', { class: 'note' }, `Sin visitas a ${title.toLowerCase()} en este periodo.`));
  };
  // Chart: day by day (30 days or one month), month by month, or year by year.
  // Every opening adds to a channel (events also add to theirs) or to a film or series: those are the total.
  const { buckets } = summarize(days, mode === 'year' ? 'month' : mode === 'all' ? 'year' : 'day', only || ['c_', 'l_']);
  let keys;
  if (mode === 'year') keys = Array.from({ length: 12 }, (_, i) => `${statsView.year}-${String(i + 1).padStart(2, '0')}`);
  else if (mode === 'all') { const years = days.map((d) => Number(d.id.slice(0, 4))); keys = years.length ? Array.from({ length: Math.max(...years) - Math.min(...years) + 1 }, (_, i) => String(Math.min(...years) + i)) : []; }
  else { keys = []; for (let d = from; d <= to && keys.length < 31; d = shiftDay(d, 1)) if (d.slice(0, 7) === from.slice(0, 7) || mode === 'day') keys.push(d); }
  const label = (key) => key.length === 4 ? key : key.length === 7 ? MONTHS[Number(key.slice(5)) - 1] : String(Number(key.slice(8)));
  const full = (key) => key.length === 4 ? key : key.length === 7 ? `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}` : new Date(`${key}T12:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const max = Math.max(1, ...keys.map((k) => buckets.get(k) || 0));
  const chart = keys.length ? el('div', { class: 'stats-chart', role: 'img', 'aria-label': `Visitas por ${mode === 'year' ? 'mes' : mode === 'all' ? 'año' : 'día'}` },
    keys.map((key) => { const value = buckets.get(key) || 0; return el('div', { class: 'bar', 'data-current': String(mode === 'day' && key === statsView.day), title: `${full(key)}: ${plural(value, 'visita', 'visitas')}` },
      el('span', { class: 'value' }, value ? value.toLocaleString('es-ES') : ''), el('span', { class: 'fill', style: `--h:${value / max * 100}%` }), el('span', { class: 'tick' }, label(key))); }))
    : el('p', { class: 'note' }, 'Todavía no hay visitas registradas.');
  return [
    el('p', { class: 'stats-total' }, el('b', {}, plural(sum('c_') + sum('l_'), 'visita', 'visitas')), ` · ${period}`),
    el('div', { class: 'stats-card stats-chart-card' },
      el('h3', {}, `${only ? `Evolución de ${names.get(only) || only.slice(2)}` : 'Evolución de todas las visitas'} · ${mode === 'day' ? 'últimos 30 días' : mode === 'month' ? 'día a día' : mode === 'year' ? 'mes a mes' : 'año a año'}`),
      only ? el('button', { type: 'button', class: 'ghost', onclick: resetGraph }, 'Ver todas') : null,
      chart),
    el('div', { class: 'stats-live' }, table('Canales', 'c_'), table('Eventos', 'e_'), table('Pelis y series', 'l_')),
  ];
}
