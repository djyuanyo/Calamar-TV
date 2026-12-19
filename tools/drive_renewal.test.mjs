import test from 'node:test';
import assert from 'node:assert/strict';
import { driveRenewalPublication, parseDriveRenewalPlan, previewDriveRenewal } from '../web/drive-renewal.js';

const base = 'https://video.calamarmenciano.es/calamar-drive.php';
const old = 'https://video.calamarmenciano.com/calamar-drive.php';
const url = (prefix, id, byte) => `${prefix}?id=${id}&v=${byte.repeat(42)}`;
const plan = [
  { id: 'one', url: url(base, 'one', 'B') },
  { id: 'two', url: url(base, 'two', 'C') },
];
const item = {
  id: 'catalog-id', url: url(old, 'one', 'a'), title: 'Título', fromFolder: true, related: { url: url(old, 'two', 'a') },
  luluUrl: 'https://luplaylu.com/abc',
  mirrors: ['https://vidara.to/v/any', url(old, 'two', 'a') + '&hls=1', 'https://luplaylu.com/abc'],
  episodes: [{ id: 'episode', url: 'https://vidara.to/v/unchanged', mirrors: [url(old, 'one', 'a')], skip: { start: 5 } }],
};
const parts = {
  'movies-0': { items: [item], importNote: 'Do not normalize' },
  'series-0': { items: [{ url: 'https://provider.example.com/a.mp4', id: 'other' }] },
};
const snapshot = { index: { sections: { movies: 1, series: 1 }, updatedAt: '2026-12-19T13:00:00.000Z', attribution: 'unchanged', future: { tag: 1 } }, parts };

test('only signed Drive URL, mirrors and episodes change; old parts and all other fields are preserved', () => {
  const prior = structuredClone(snapshot);
  const review = previewDriveRenewal(snapshot, parseDriveRenewalPlan({ version: 1, replacements: plan }));
  assert.deepEqual(snapshot, prior);
  assert.deepEqual(review.ids, ['one', 'two']);
  assert.deepEqual([review.total, review.changed, review.missing, review.unsupported, review.unused], [3, 3, 0, 0, 0]);
  assert.deepEqual(Object.keys(review.patched), ['movies-0']);
  assert.deepEqual(review.patched['movies-0'], {
    ...parts['movies-0'],
    items: [{ ...item, url: plan[0].url, mirrors: [item.mirrors[0], plan[1].url + '&hls=1', item.mirrors[2]],
      episodes: [{ ...item.episodes[0], mirrors: [plan[0].url] }] }],
  });
  assert.deepEqual(review.originals, { 'movies-0': parts['movies-0'] });
  const pub = driveRenewalPublication(snapshot, review, Date.parse(snapshot.index.updatedAt));
  assert.deepEqual(pub.index, { ...snapshot.index, updatedAt: '2026-12-19T13:00:00.001Z' });
  assert.deepEqual(pub.beforeParts, review.originals);
  assert.equal(pub.beforeUpdatedAt, snapshot.index.updatedAt);
  assert.equal(pub.patchOnly, true);
  assert.ok(!Object.hasOwn(pub, 'importState'));
});

test('rejects duplicate IDs, wrong hosts, embedded credentials/options, wrong ids and mismatched plans', () => {
  for (const bad of [url(old, 'one', 'B'), url(base, 'two', 'B'),
    url(base.replace('.es/', '.es.other.example/'), 'one', 'B'),
    url(base.replace('https://', 'https://admin@'), 'one', 'B'),
    url(base, 'one', 'B') + '&hls=1', url(base, 'one', 'B') + '&id=two']) {
    assert.throws(() => parseDriveRenewalPlan({ version: 1, replacements: [{ id: 'one', url: bad }] }), /no válido/);
  }
  assert.throws(() => parseDriveRenewalPlan({ version: 1, replacements: [plan[0], plan[0]] }), /duplicada/);
  const incomplete = previewDriveRenewal(snapshot, parseDriveRenewalPlan({ version: 1, replacements: plan.slice(0, 1) }));
  assert.equal(incomplete.missing, 1);
  assert.throws(() => driveRenewalPublication(snapshot, incomplete), /incompleto/);
  assert.throws(() => driveRenewalPublication(snapshot, incomplete, Date.now(), 2), /incompleto/);
  const partial = driveRenewalPublication(snapshot, incomplete, Date.now(), 1);
  assert.equal(partial.parts['movies-0'].items[0].mirrors[1], item.mirrors[1]);
  assert.equal(partial.parts['movies-0'].items[0].url, plan[0].url);
  const extra = previewDriveRenewal(snapshot, parseDriveRenewalPlan({ version: 1, replacements: [...plan, { id: 'extra', url: url(base, 'extra', 'Z') }] }));
  assert.equal(extra.unused, 1);
  assert.throws(() => driveRenewalPublication(snapshot, extra), /incompleto/);
  const unknownOption = structuredClone(snapshot);
  unknownOption.parts['movies-0'].items[0].url += '&unexpected=1';
  const review = previewDriveRenewal(unknownOption, parseDriveRenewalPlan({ version: 1, replacements: plan }));
  assert.equal(review.unsupported, 1);
  assert.throws(() => driveRenewalPublication(unknownOption, review), /incompleto/);
  assert.throws(() => previewDriveRenewal({ ...snapshot, parts: {} }, new Map()), /completo/);
});

test('administrator preview and backup are read-only; publication requires complete review and a separate confirmation', async t => {
  const { driveRenewalPanel } = await import('../web/admin-drive-renewal.js');
  const files = [];
  t.mock.method(URL, 'createObjectURL', blob => { files.push(blob); return 'blob:fixture'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const old = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: { body: { append() {} } }, configurable: true });
  t.after(() => old ? Object.defineProperty(globalThis, 'document', old) : delete globalThis.document);
  const el = (tag, attrs, ...children) => ({
    tag, attrs, children, listeners: {}, checked: false, value: '',
    append(...values) { this.children.push(...values); }, remove() {}, click() { return this.listeners.click?.(); },
    addEventListener(event, callback) { this.listeners[event] = callback; },
  });
  const look = (node, fn) => node && typeof node === 'object' && (fn(node) ? node :
    node.children.map(child => look(child, fn)).find(Boolean));
  let reads = 0, writes = [];
  const panel = driveRenewalPanel(el, {
    read: async () => { reads++; return snapshot; },
    publish: async value => { writes.push(value); },
    requestPlan: async () => ({ version: 1, replacements: plan.slice(0, 1) }),
  });
  const input = look(panel, node => node.attrs.type === 'file');
  const confirm = look(panel, node => node.attrs.type === 'checkbox');
  const button = text => look(panel, node => node.tag === 'button' && node.children.includes(text));
  const preview = button('Preparar vista previa'), backup = button('Guardar copia privada'), apply = button('Publicar renovación de Drive');
  const setPlan = replacements => {
    input.files = [{ size: 900, text: async () => JSON.stringify({ version: 1, replacements }) }];
    input.listeners.change();
  };
  assert.equal(reads, 0);
  assert.equal(apply.disabled, true);
  setPlan(plan.slice(0, 1));
  await preview.click();
  assert.equal(backup.disabled, true);
  assert.equal(apply.disabled, true);
  setPlan(plan);
  await preview.click();
  assert.equal(backup.disabled, false);
  assert.equal(apply.disabled, true);
  assert.equal(writes.length, 0);
  await backup.click();
  assert.equal(writes.length, 0);
  const exported = JSON.parse(await files[0].text());
  assert.deepEqual(exported.parts, { 'movies-0': parts['movies-0'] });
  assert.equal(apply.disabled, true);
  confirm.checked = true;
  confirm.listeners.change();
  assert.equal(apply.disabled, false);
  await apply.click();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].beforeUpdatedAt, snapshot.index.updatedAt);
  assert.equal(writes[0].patchOnly, true);
  assert.deepEqual(Object.keys(writes[0].parts), ['movies-0']);
  await button('Solicitar plan seguro de Drive').click();
  assert.equal(backup.disabled, false);
  await backup.click();
  const partialCount = look(panel, node => node.attrs.type === 'number');
  for (const [value, disabled] of [['', true], ['2', true], ['1', false]]) {
    partialCount.value = value;
    partialCount.listeners.input();
    assert.equal(confirm.disabled, disabled);
    assert.equal(apply.disabled, true);
  }
  confirm.checked = true;
  confirm.listeners.change();
  await apply.click();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].parts['movies-0'].items[0].mirrors[1], item.mirrors[1]);

});

test('requesting the private plan uses only the approved .es endpoint and never redirects or starts without a session', async () => {
  const { fetchDriveRenewalPlan } = await import('../web/drive-renewal.js');
  const fromServer = { version: 1, replacements: plan };
  const fetched = await fetchDriveRenewalPlan(async () => 'admin-fixture', async (url, opts) => {
    assert.equal(url, 'https://video.calamarmenciano.es/calamar-drive-admin-plan.php');
    assert.equal(opts.headers.Authorization, 'Bearer admin-fixture');
    for (const [k, v] of Object.entries({ method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
      redirect: 'error', referrerPolicy: 'no-referrer' })) assert.equal(opts[k], v);
    return Response.json(fromServer);
  });
  assert.deepEqual(fetched, fromServer);
  await assert.rejects(fetchDriveRenewalPlan(async () => '', () => assert.fail('requested without admin session')), /administrador/);
  await assert.rejects(fetchDriveRenewalPlan(async () => 'admin-fixture', async () => new Response(null, { status: 401 })), /autorizada/);
  await assert.rejects(fetchDriveRenewalPlan(async () => 'admin-fixture', async () => new Response('{broken')), /JSON válido/);
});
