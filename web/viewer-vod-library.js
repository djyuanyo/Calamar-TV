import { connectPrivateVod } from './protected-vod-client.js';
import { fetchSessionLibrary } from './session-library.js';

export function createViewerVodLibrary({ owner, token, legacy, legacyCached, connect = connectPrivateVod, read = fetchSessionLibrary }) {
  let slot;
  function reset() {
    slot?.transport?.dispose();
    slot = null;
  }
  function select() {
    const current = owner();
    const uid = current?.uid || '';
    if (!current?.enabled || !uid || (slot && slot.uid !== uid)) reset();
    return current;
  }
  return {
    cached() {
      const current = select();
      return current?.enabled ? slot?.data || null : legacyCached();
    },
    async load() {
      const current = select();
      if (!current?.enabled) return legacy();
      if (!current.uid) throw Error('Inicia sesión para ver el catálogo.');
      const entry = slot ||= { uid: current.uid };
      const active = () => {
        const scope = owner();
        return slot === entry && scope?.enabled && scope.uid === entry.uid;
      };
      if (entry.data && entry.expires > Date.now()) return entry.data;
      if (entry.request) return entry.request;
      const getToken = async () => {
        if (!active()) return null;
        const value = await token(entry.uid);
        return active() ? value : null;
      };
      entry.request = (async () => {
        if (!entry.transport) {
          const transport = await connect(getToken);
          if (!active()) { transport.dispose(); throw Error('La sesión ha cambiado.'); }
          entry.transport = transport;
        }
        const data = await read({ getToken, mediaUrl: entry.transport.url });
        if (!active()) throw Error('La sesión ha cambiado.');
        entry.data = data;
        entry.expires = Date.now() + 120000;
        return data;
      })().finally(() => { entry.request = null; });
      return entry.request;
    }
  };
}
