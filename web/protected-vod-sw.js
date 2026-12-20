import { forwardProtectedVod, protectedVodPath } from './protected-vod-proxy.js';

const scope = self.registration.scope;
const TOKEN_REQUEST = 'calamar-protected-vod-token';

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

async function tokenFor(clientId) {
  if (!clientId) return null;
  const client = await self.clients.get(clientId);
  if (!client || client.type !== 'window' || !client.url.startsWith(scope)) return null;
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const done = token => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(typeof token === 'string' ? token : null);
    };
    const timer = setTimeout(() => done(null), 3000);
    channel.port1.onmessage = event => done(event.data?.token);
    try { client.postMessage({ type: TOKEN_REQUEST }, [channel.port2]); }
    catch { done(null); }
  });
}

self.addEventListener('fetch', event => {
  if (protectedVodPath(event.request.url, scope))
    event.respondWith(forwardProtectedVod(event.request, { scope, getToken: () => tokenFor(event.clientId) }));
});
