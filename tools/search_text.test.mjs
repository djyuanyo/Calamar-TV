import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSearchText, matchChannelText } from '../web/search-text.js';
import { filterLibrary, librarySearch } from '../web/library.js';

test('channel and event searches match accents, ñ and decomposed unicode in either direction', () => {
  const channel = { name: 'Acción España', group: 'Ñandú', region: 'Málaga', id: 'Ácción' };
  const event = { name: 'Accion Espan\u0303a', group: 'Cine' };
  for (const q of ['accion espana', 'ACCIO\u0301N ESPAÑA', 'acción espan\u0303a']) {
    assert.deepEqual([channel, event].filter(matchChannelText(q)), [channel, event]);
  }
  assert.ok(matchChannelText('nandu')(channel));
  assert.ok(matchChannelText('malaga')(channel));
  assert.ok(!matchChannelText('malaga', { includeRegion: false })(channel));
  assert.equal(channel.id, 'Ácción');
  assert.equal(foldSearchText('Ülti\u0301ma'), 'ultima');
});

test('local and global movie and series searches use the same fold but keep category exact', () => {
  const movie = { id: 'Ácción', title: 'Acción', tmdb: { id: 1, title: 'Acción', genres: ['Acción'] } };
  const series = { id: 'serie', kind: 'tv', title: 'Man\u0303ana', tmdb: { id: 2, title: 'Man\u0303ana' } };
  const library = { sections: { movies: [movie], series: [series] } };
  assert.deepEqual(filterLibrary([movie], { q: 'accion' }), [movie]);
  assert.deepEqual(filterLibrary([movie], { q: 'accion', genre: 'Accion' }), []);
  assert.deepEqual(filterLibrary([movie], { q: 'accio\u0301n', genre: 'Acción' }), [movie]);
  assert.deepEqual(filterLibrary([series], { q: 'mañana' }), [series]);
  assert.deepEqual(librarySearch(library, 'ACCION').map(hit => hit.item), [movie]);
  assert.deepEqual(librarySearch(library, 'manana').map(hit => hit.item), [series]);
});
