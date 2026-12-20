import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePrivateDriveImport as plan } from '../web/private-drive-import-plan.js';

const current = { revision:'fixture', documentaries:[], movies:[],
  series:[{ id:'series-1', title:'Existing', featured:true, tmdb:{id:123}, episodes:[
    { id:'legacy-ep', season:1, episode:1, mediaId:'OpaqueExistingMediaA001', progressTitle:'Before'},
  ] }] };
const entry = { id:'OpaqueSeriesIdentity001', title:'Same title', tmdbId:123, episodes:[
  { season:1, episode:1, title:'Old episode', mediaId:'OpaqueIncomingMediaA001'},
  { season:1, episode:2, title:'New episode', mediaId:'OpaqueIncomingMediaA002', url:'https://synthetic.example/source'},
] };
const scan = { revision:'scanned', complete:true, series:[entry] };

test('only adds new protected episodes; existing episodes, order and visibility metadata survive', () => {
  const result = plan(current, scan);
  assert.equal(result.duplicates,1);
  assert.equal(result.addedEpisodes,1);
  assert.equal(result.sections.series[0].featured,true);
  assert.strictEqual(result.sections.series[0].episodes[0],current.series[0].episodes[0]);
  assert.equal(current.series[0].episodes.length,1);
  assert.equal(result.sections.series[0].episodes[1].mediaId,'OpaqueIncomingMediaA002');
  assert.equal(result.sections.series[0].episodes[1].url,undefined);
  assert.deepEqual(result.pending,[]);
});

test('titles without verified identification stay in review, never in the published structure', () => {
  const result = plan(current, {...scan, series:[{...entry, tmdbId:0}]});
  assert.equal(result.addedEpisodes,0);
  assert.equal(result.pending.length,1);
  assert.deepEqual(result.sections.series,current.series);
  assert.equal(result.pending[0].pendingIdentification,true);
  assert.equal(result.pending[0].episodes[1].url,undefined);
});

test('incomplete scan, duplicate slot and reused protected ID abort rather than overwrite', () => {
  assert.throws(() => plan(current, {...scan, complete:false}));
  assert.throws(() => plan(current, {...scan, series:[{...entry, episodes:[entry.episodes[0],entry.episodes[0]]}]}));
  assert.throws(() => plan(current, {...scan, series:[{...entry, episodes:[{...entry.episodes[1],mediaId:'OpaqueExistingMediaA001'}]}]}));
});
