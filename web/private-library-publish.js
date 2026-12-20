import { libraryParts } from './library-tmdb.js';

const SECTIONS = ['movies', 'series', 'documentaries'];
const ID = /^[A-Za-z0-9_-]{20,80}$/;
const RAW = ['url','mirrors','link','source','sources','file','files','folderSources','signedUrl','driveId','resourceKey'];
const bytes = value => new TextEncoder().encode(value).length;

function validateMedia(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || RAW.some(key => Object.hasOwn(row,key)))
    throw Error('El catálogo privado no admite enlaces ni credenciales de origen.');
  if (Object.hasOwn(row, 'mediaId') && (typeof row.mediaId !== 'string' || !ID.test(row.mediaId)))
    throw Error('Vídeo privado no válido.');
  if (Object.hasOwn(row, 'mediaMirrors') && (!Array.isArray(row.mediaMirrors) || row.mediaMirrors.length > 9
      || row.mediaMirrors.some(id => typeof id !== 'string' || !ID.test(id))))
    throw Error('Fuentes privadas no válidas.');
}

export function preparePrivateLibraryWrite({ sections, baseRevision, revision, now = new Date().toISOString() }) {
  if (!sections || !SECTIONS.every(key=>Array.isArray(sections[key])) || typeof baseRevision !== 'string'
      || !ID.test(revision || '') || baseRevision === revision) throw Error('Falta una versión válida del catálogo.');
  const lists = {};
  for (const key of SECTIONS) {
    const seen = new Set();
    lists[key] = sections[key];
    for (const item of lists[key]) {
      validateMedia(item);
      if (typeof item.id !== 'string' || !item.id || seen.has(item.id)
          || item.pendingIdentification === true)
        throw Error('Hay títulos duplicados o pendientes de identificar.');
      if (item.episodes != null) {
        if (!Array.isArray(item.episodes)) throw Error('Capítulos no válidos.');
        for (const episode of item.episodes) validateMedia(episode);
      }
      seen.add(item.id);
    }
  }
  const { index, parts } = libraryParts(lists, now);
  if (Object.values(index.sections).some(count => count > 80) || Object.keys(parts).length > 100)
    throw Error('El catálogo es demasiado grande para una actualización.');
  const records = Object.entries({ index, ...parts }).map(([key, part]) => [key, JSON.stringify({ ...part, revision })]);
  if (records.some(([,raw]) => bytes(raw) > 875000) || records.reduce((n,[,raw])=>n+bytes(raw),0) > 8000000)
    throw Error('El catálogo es demasiado grande para guardar el lote de forma segura.');
  return { baseRevision, records };
}

/** The adapter exposes only the private index and private document writes. */
export async function publishPreparedPrivateLibrary(prepared, { transact }) {
  return transact(async ({ readRevision, set }) => {
    if (await readRevision() !== prepared.baseRevision)
      throw Error('El catálogo privado cambió. Vuelve a preparar la importación.');
    for (const [name, json] of prepared.records) set(name, json);
  });
}
