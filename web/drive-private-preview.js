import { folderReference } from './library-folders.js';
export const PRIVATE_DRIVE_PREVIEW = 'https://video.calamarmenciano.es/calamar-drive.php?private-preview=1';

export async function previewPrivateDrive(url, getToken, fetcher = globalThis.fetch) {
  const ref = folderReference(url);
  if (ref.provider !== 'drive') throw Error('Añade un enlace de carpeta de Google Drive.');
  const token = await getToken();
  if (!token) throw Error('Inicia sesión como administrador.');
  const result = await fetcher(PRIVATE_DRIVE_PREVIEW, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` },
    body: new URLSearchParams({ id: ref.id }),
    cache: 'no-store', credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000),
  });
  const data = await result.json().catch(() => null);
  if (!result.ok) throw Error(data?.error || 'No se pudo comprobar la carpeta privada.');
  if (typeof data?.name !== 'string' || typeof data?.more !== 'boolean'
    || ![data.folders, data.videos].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 100))
    throw Error('El conector no devolvió una vista previa válida.');
  return { name: data.name, folders: data.folders, videos: data.videos, more: data.more };
}
