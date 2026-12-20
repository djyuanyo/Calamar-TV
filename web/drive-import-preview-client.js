const ENDPOINT = 'https://video.calamarmenciano.es/vod-admin/drive/preview';
const KEY = /^[A-Za-z0-9_-]{20,80}$/;
const checkTitle = value => typeof value === 'string' && value.length > 0 && value.length <= 240;
export async function fetchPrivateDriveImportPreview(getToken, request = globalThis.fetch) {
  const token = await getToken?.();
  if (typeof token !== 'string' || !token) throw Error('Inicia sesión con la cuenta de administración.');
  const response = await request(ENDPOINT, { method:'POST', headers:{Authorization:'Bearer '+token},
    credentials:'omit', cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(60000) });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw Error('La cuenta no puede consultar esta carpeta privada.');
    if (response.status === 409) throw Error('Ya se está preparando una importación.');
    throw Error('No se pudo preparar la importación privada de Drive.');
  }
  const plan = await response.json();
  if (!KEY.test(plan?.revision || '') || plan.complete !== true || !Array.isArray(plan.series) || plan.series.length > 1000)
    throw Error('La vista previa de Drive no es válida.');
  let count = 0;
  const seen = new Set();
  const series = plan.series.map(s=>{
    if (!KEY.test(s?.id || '') || seen.has(s.id) || !checkTitle(s.title) || !Array.isArray(s.episodes) || s.episodes.length > 2000)
      throw Error('Hay series no válidas en el lote.');
    seen.add(s.id);
    const episodes = s.episodes.map(e=>{
      if (++count > 10000 || !KEY.test(e?.mediaId || '') || !checkTitle(e.title) || !Number.isInteger(e.season)
        || e.season < 0 || e.season > 999 || !Number.isInteger(e.episode) || e.episode < 1 || e.episode > 9999)
        throw Error('Hay capítulos no válidos en el lote.');
      return { mediaId:e.mediaId,title:e.title,season:e.season,episode:e.episode };
    });
    return { id:s.id,title:s.title,tmdbId:Number.isSafeInteger(s.tmdbId) && s.tmdbId > 0 ? s.tmdbId : null,episodes };
  });
  const held = [plan.omitted?.unknown,plan.omitted?.duplicate,plan.omitted?.unsupported].map(n=>Number.isSafeInteger(n)&&n>=0?n:0);
  return { revision:plan.revision, complete:true, series, episodes:count, held:held.reduce((a,b)=>a+b,0) };
}
