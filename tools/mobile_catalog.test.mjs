import test from 'node:test';
import assert from 'node:assert/strict';
import { documentaryChapters, mobileEntries, documentaryEntries, recentTvChannels } from '../web/mobile-catalog.js';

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

test('Documentales filters by original section, not unreliable metadata', () => {
  const film = { id: 'm', title: 'Drama', tmdb: { genres: ['Historia'] } };
  const doc = { id: 'd', title: 'Historia real', tmdb: { genres: [] } };
  const series = { id: 'ds', title: 'Historia real por capítulos', episodes: [{ episode: 1 }, { episode: 2 }] };
  const catalogue = { sections: { movies: [film], documentaries: [doc, series] } };
  assert.deepEqual(documentaryEntries(mobileEntries(catalogue, 'movies')).map(e => e.item.id), ['d']);
  assert.deepEqual(documentaryEntries(mobileEntries(catalogue, 'series')).map(e => e.item.id), ['ds']);
});

test('En emisión shows three distinct playable recent channels, never adult or unavailable ones', () => {
  const channels = [
    { id: 'a', playable: true }, { id: 'b', playable: true }, { id: 'c', playable: true },
    { id: 'd', playable: true }, { id: 'adult', group: 'Adultos', playable: true },
    { id: 'adult-id', category: 'adultos', playable: true }, { id: 'dead', playable: false },
    { id: 'event', event: true, playable: true }, { id: 'pending', pending: true, playable: true },
  ];
  assert.deepEqual(recentTvChannels(channels, ['adult', 'adult-id', 'missing', 'dead', 'event', 'pending', 'c', 'c', 'a', 'd', 'b'], c => c.playable).map(c => c.id), ['c', 'a', 'd']);
  assert.deepEqual(recentTvChannels(channels, [], c => c.playable), []);
});
