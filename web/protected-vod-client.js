import { protectedVodUrl } from './protected-vod-proxy.js';

const MSG = 'calamar-protected-vod-token';

/** Call only for the staged private catalogue; no token is persisted in the worker.
 * getToken must read the live account each time and return null after logout.
 */
export async function connectPrivateVod(getToken, serviceWorker = globalThis.navigator?.serviceWorker) {
  if (typeof getToken !== 'function' || !serviceWorker) throw Error('Este navegador no admite vídeo con sesión.');
  const script = new URL('./protected-vod-sw.js', import.meta.url).href;
  const scope = new URL('./', script).href;
  const same = worker => worker?.scriptURL === script;
  const current = await serviceWorker.getRegistration(scope);
  if ([current?.active, current?.waiting, current?.installing, serviceWorker.controller].some(worker => worker && !same(worker)))
    throw Error('Este navegador tiene otro reproductor sin conexión activo.');
  function receive(event) {
    if (event.source !== serviceWorker.controller || !same(event.source)
        || event.data?.type !== MSG || event.ports.length !== 1) return;
    const port = event.ports[0];
    Promise.resolve().then(getToken).then(token => port.postMessage({ token: token || null }),
      () => port.postMessage({ token: null })).finally(() => port.close()).catch(() => {});
  }
  serviceWorker.addEventListener('message', receive);
  try {
    await serviceWorker.register(script, { type: 'module', scope });
    if (!same(serviceWorker.controller)) await new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        serviceWorker.removeEventListener('controllerchange', changed);
        error ? reject(error) : resolve();
      };
      const changed = () => { if (same(serviceWorker.controller)) finish(); };
      const timer = setTimeout(() => finish(Error('No se pudo iniciar el reproductor con sesión.')), 8000);
      serviceWorker.addEventListener('controllerchange', changed);
      changed();
    });
  } catch (error) {
    serviceWorker.removeEventListener('message', receive);
    throw error;
  }
  return { url: id => protectedVodUrl(id, scope), dispose: () => serviceWorker.removeEventListener('message', receive) };
}
