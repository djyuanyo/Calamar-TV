import test from 'node:test';
import assert from 'node:assert/strict';
import { documentaryChapters, mobileEntries } from '../web/mobile-catalog.js';

test('mobile merges documentaries by catalogue episode count and retains the original section and entries', () => {
  const film = { id: 'm', title: 'Una película' };
  const doc = { id: 'd', title: 'Una película documental' };
  const one = { id: 'd1', title: 'Comienzo', episodes: [{ id: 'e1', season: 1, episode: 1 }, { id: 'alt', season: 1, episode: 1 }] };
  const series = { id: 's', title: 'Serie' };
  const many = { id: 'd2', title: 'Dos temporadas', episodes: [{ id: 'e1', season: 1, episode: 1 }, { id: 'e2', season: 2, episode: 1 }] };
  const library = { sections: { movies: [film], series: [series], documentaries: [doc, one, many] } };
  assert.deepEqual(mobileEntries(library, 'movies').map(({section, item, chapters}) => [section.key, item.id, chapters]),
    [['documentaries', 'd1', 1], ['movies', 'm', 0], ['documentaries', 'd', 1]]);
  assert.deepEqual(mobileEntries(library, 'series').map(({section, item, chapters}) => [section.key, item.id, chapters]),
    [['documentaries', 'd2', 2], ['series', 's', 0]]);
  assert.deepEqual(library.sections.documentaries, [doc, one, many]);
  assert.equal(documentaryChapters(doc), 1);
});
