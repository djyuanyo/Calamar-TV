import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparePrivateLibraryWrite, publishPreparedPrivateLibrary } from '../web/private-library-publish.js';
const revision = 'new-test-revision-012345';
const baseRevision = 'prior-test-revision-123';
const good = { movies:[], documentaries:[], series:[{ id:'series-1', episodes:[{ id:'s1e1', mediaId:'opaque-private-movie-12' }] }] };
test('a single revision covers the private index and all its parts', async () => {
  const plan = preparePrivateLibraryWrite({ sections:good, revision, baseRevision });
  const saved = new Map();
  await publishPreparedPrivateLibrary(plan, { transact: fn=>fn({ readRevision: async()=>baseRevision,
    set: (key, json)=>saved.set(key, JSON.parse(json)) }) });
  assert.equal(saved.size, 4);
  assert.deepEqual(saved.get('index').sections, {movies:1,series:1,documentaries:1});
  assert.ok([...saved.values()].every(row=>row.revision===revision));
  assert.deepEqual(saved.get('series-0').items, good.series);
});
test('stale preview never writes and raw video URLs in nested records are rejected', async () => {
  const plan = preparePrivateLibraryWrite({ sections:good, revision, baseRevision });
  await assert.rejects(publishPreparedPrivateLibrary(plan, { transact: fn=>fn({ readRevision: async()=>'newer',
    set: ()=>assert.fail('stale preview wrote') }) }), /cambió/);
  const unsafe=structuredClone(good);
  unsafe.series[0].episodes[0].url='https://example.test/secret';
  assert.throws(()=>preparePrivateLibraryWrite({sections:unsafe,revision,baseRevision}), /credenciales/);
});
