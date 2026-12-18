import assert from 'node:assert/strict';
import test from 'node:test';
import { vpsPanel } from '../web/vps-panel.js';

test('the VPS panel sends its admin token only to the .es metrics route', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  const restore = [];
  for (const [name, value] of Object.entries({
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: callback => queueMicrotask(callback),
    document: { hidden: false },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
    restore.push(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  t.after(() => restore.forEach(cleanup => cleanup()));
  const el = (tag, attrs, ...children) => ({
    tag, attrs, children, isConnected: true, addEventListener() {},
    textContent: children.filter(x => typeof x === 'string').join(''),
  });
  const panel = vpsPanel(el, async () => 'admin-token-fixture');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://video.calamarmenciano.es/ace-metrics');
  assert.equal(options.headers.Authorization, 'Bearer admin-token-fixture');
  assert.equal(options.cache, 'no-store');
  assert.match(panel.children.at(-1).textContent, /Vuelve a iniciar sesión/);
});
