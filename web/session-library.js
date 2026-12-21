import { firebaseConfig } from './firebase-config.js';
const BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/calamarPrivateLibrary/`;
const SECTIONS = new Set(['movies','series','documentaries']);
const MEDIA_ID = /^[A-Za-z0-9_-]{20,80}$/;
const RAW = ['url','mirrors','link','source','sources','file','files','folderSources'];

function protectedRecord(record, mediaUrl) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw Error('Catálogo privado no válido.');
  if (RAW.some(key => Object.hasOwn(record,key))) throw Error('Un registro privado expone una fuente directa.');
  if (record.mediaMirrors != null && !Array.isArray(record.mediaMirrors)) throw Error('Fuentes privadas no válidas.');
  const rawIds = [record.mediaId, ...(record.mediaMirrors || [])].filter(Boolean);
  if (rawIds.length > 10 || rawIds.some(id => typeof id !== 'string' || !MEDIA_ID.test(id)))
    throw Error('Identificador de vídeo privado no válido.');
  const [url,...mirrors] = [...new Set(rawIds)].map(mediaUrl);
  return { ...record, ...(url ? { url, mirrors } : {}) };
}

export async function fetchSessionLibrary({ getToken, mediaUrl, fetcher = globalThis.fetch } = {}) {
  if (typeof mediaUrl !== 'function') throw Error('El reproductor con sesión no está activo.');
  const token = await getToken?.();
  if (typeof token !== 'string' || !token) throw Error('Inicia sesión para ver el catálogo.');
  async function part(partId) {
    const response = await fetcher(BASE + partId, { headers:{ Authorization:'Bearer '+token },
      redirect:'error', credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(20000) });
    if (!response.ok) throw Error(response.status === 401 || response.status === 403
      ? 'No tienes acceso al catálogo privado.' : 'No se pudo cargar el catálogo privado.');
    const raw = (await response.json()).fields?.json?.stringValue;
    if (typeof raw !== 'string' || raw.length > 900000) throw Error('Catálogo privado no válido.');
    return JSON.parse(raw);
  }
  const index = await part('index');
  const pages = Object.entries(index?.sections || {});
  if (!index.revision || !pages.length || pages.some(([s,n])=>!SECTIONS.has(s)||!Number.isInteger(n)||n<0||n>80)
      || pages.reduce((n,[,count])=>n+count,0)>100) throw Error('Índice privado no válido.');
  const sections = Object.fromEntries([...SECTIONS].map(name => [name, []]));
  for (const [section,count] of pages) {
    for (let at=0; at<count; at++) {
      const row = await part(`${section}-${at}`);
      if (row.revision !== index.revision || !Array.isArray(row.items))
        throw Error('El catálogo cambió durante la lectura. Vuelve a abrirlo.');
      for (const item of row.items) {
        const protectedItem = protectedRecord(item, mediaUrl);
        if (item.kind === 'tv') {
          if (!Array.isArray(item.episodes)) throw Error('Serie privada no válida.');
          protectedItem.episodes = item.episodes.map(e=>protectedRecord(e, mediaUrl));
        }
        sections[section].push(protectedItem);
      }
    }
  }
  return { sections, revision:index.revision, attribution:index.attribution || '', updatedAt:index.updatedAt || '' };
}
