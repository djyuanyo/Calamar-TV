import { driveRenewalPublication, parseDriveRenewalPlan, previewDriveRenewal } from './drive-renewal.js';

export function driveRenewalPanel(el, { read, publish, requestPlan = null }) {
  const label = el('label', {}, 'Elegir plan privado de Drive');
  const input = el('input', { type: 'file', accept: '.json,application/json' });
  label.append(input);
  const status = el('p', { class: 'note', role: 'status' }, 'Aún no se ha leído ni cambiado el catálogo.');
  const inventory = el('button', { type: 'button', class: 'btn secondary' }, 'Descargar IDs de Drive');
  const fetchButton = requestPlan ? el('button', { type: 'button', class: 'btn secondary' }, 'Solicitar plan seguro de Drive') : null;
  const previewButton = el('button', { type: 'button', class: 'btn secondary' }, 'Preparar vista previa');
  const backup = el('button', { type: 'button', class: 'btn secondary', disabled: true }, 'Guardar copia privada');
  const apply = el('button', { type: 'button', class: 'btn', disabled: true }, 'Publicar renovación de Drive');
  const confirm = el('input', { type: 'checkbox', disabled: true });
  const partial = el('input', { type: 'number', min: 1, step: 1, inputmode: 'numeric', disabled: true });
  const partialLabel = el('label', { hidden: true }, 'Cantidad autorizada de vídeos a renovar (sin tocar los demás)', partial);
  let prepared, backedUp = false, busy = false;
  const say = (text, error = false) => { status.textContent = text; status.className = error ? 'error' : 'note'; };
  const sync = () => {
    input.disabled = busy; inventory.disabled = previewButton.disabled = busy;
    if (fetchButton) fetchButton.disabled = busy;
    backup.disabled = busy || !prepared;
    partialLabel.hidden = !prepared?.partial;
    partial.disabled = busy || !prepared?.partial;
    confirm.disabled = busy || !prepared || !backedUp
      || (prepared.partial && !validPartialCount());
    apply.disabled = confirm.disabled || !confirm.checked;
  };
  const validPartialCount = () => /^[1-9]\d*$/.test(partial.value)
    && Number(partial.value) === prepared?.preview.matched;
  const reset = () => { prepared = undefined; backedUp = false; partial.value = ''; confirm.checked = false; sync(); };
  const download = (name, data) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const anchor = el('a', { href: url, download: name });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  const run = async action => {
    if (busy) return;
    busy = true;
    sync();
    try { await action(); }
    catch (error) {
      // Never echo JSON fragments, a media URL or raw provider errors into the admin UI.
      const detail = error instanceof Error && !/https?:|\bv=|["{}]/i.test(error.message) ? error.message : '';
      say(detail || 'No se pudo completar la operación. No se ha confirmado ninguna publicación.', true);
    }
    finally { busy = false; sync(); }
  };
  input.addEventListener('change', () => { reset(); say('Archivo seleccionado. Prepara la vista previa antes de publicar.'); });
  confirm.addEventListener('change', sync);
  partial.addEventListener('input', () => { confirm.checked = false; sync(); });
  inventory.addEventListener('click', () => run(async () => {
    reset();
    const snapshot = await read();
    const { ids, unsupported } = previewDriveRenewal(snapshot, new Map());
    download('calamar-drive-ids-privado.json', { version: 1, ids });
    say(`Lista local de ${ids.length} IDs (sin claves ni enlaces). ${unsupported ? `${unsupported} enlaces tienen opciones no reconocidas.` : 'No se ha cambiado el catálogo.'}`);
  }));
  const review = async (parsed, fromServer = false) => {
    const plan = parseDriveRenewalPlan(parsed);
    const snapshot = await read();
    const preview = previewDriveRenewal(snapshot, plan);
    const summary = `${preview.changed} de ${preview.total} enlaces de vídeo cambiarían. ${preview.missing} IDs sin sustitución, ${preview.unused} IDs ajenos al catálogo y ${preview.unsupported} formatos no reconocidos.`;
    const partialPlan = preview.missing > 0;
    if ((partialPlan && (!fromServer || preview.changedIds !== preview.matched))
        || preview.unused || preview.unsupported || !preview.changed) {
      say(`${summary} No se puede publicar este plan.`, true);
      return;
    }
    prepared = { snapshot, preview, partial: partialPlan };
    const scope = partialPlan ? ` Lote parcial: ${preview.matched} vídeos; los ${preview.missing} restantes no se tocarán.` : '';
    say(`${summary}${scope} No se ha publicado nada. Guarda la copia privada antes de aplicar.`);
  };
  previewButton.addEventListener('click', () => run(async () => {
    reset();
    const file = input.files?.[0];
    if (!file || file.size > 20000000) throw Error('Selecciona el archivo JSON privado del plan (máximo 20 MB).');
    let parsed;
    try { parsed = JSON.parse(await file.text()); } catch { throw Error('El plan no es un archivo JSON válido.'); }
    await review(parsed);
  }));
  fetchButton?.addEventListener('click', () => run(async () => {
    reset();
    say('Solicitando un plan verificado al servidor .es…');
    await review(await requestPlan(), true);
  }));
  backup.addEventListener('click', () => run(async () => {
    if (!prepared) return;
    download('calamar-drive-copia-privada.json', {
      version: 1, index: prepared.snapshot.index, parts: prepared.preview.originals,
    });
    backedUp = true;
    const scope = prepared.partial ? ` Confirma la cantidad autorizada: ${prepared.preview.matched} vídeos, sin cambiar ${prepared.preview.missing}.` : '';
    say(`Copia de respaldo descargada. Contiene enlaces privados: guárdala en tu equipo y no la compartas.${scope}`);
  }));
  apply.addEventListener('click', () => run(async () => {
    if (!prepared || !backedUp || !confirm.checked || (prepared.partial && !validPartialCount())) return;
    const { snapshot, preview } = prepared;
    const publication = driveRenewalPublication(snapshot, preview, Date.now(), prepared.partial ? Number(partial.value) : null);
    reset();
    await publish(publication);
    input.value = '';
    say(`Publicado: ${preview.changed} enlaces de Drive renovados; ${preview.missing} vídeos sin sustitución. No se han cambiado los demás campos ni los ajustes privados.`);
  }));
  sync();
  return el('section', { class: 'panel' }, el('h1', {}, 'Renovar enlaces de Drive'),
    el('a', { href: '#/admin', class: 'btn secondary' }, 'Volver a Administración'),
    el('p', { class: 'note' }, 'Importa únicamente el plan verificado del servidor. La vista previa muestra cantidades, no enlaces, y no guarda el archivo. Solo los planes solicitados al servidor admiten una renovación parcial, con confirmación de la cantidad.'),
    label, el('div', { class: 'actions' }, inventory, previewButton, fetchButton, backup),
    partialLabel, el('label', {}, confirm, ' Confirmo que guardé la copia y quiero sustituir los enlaces de Drive.'),
    apply, status);
}
