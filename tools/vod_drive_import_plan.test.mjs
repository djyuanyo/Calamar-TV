import test from 'node:test';
import assert from 'node:assert/strict';
import { stageDriveImport } from '../hosting/vod-session/drive-import-plan.mjs';
import { preparePrivateDriveImport } from '../web/private-drive-import-plan.js';
const root='RestrictedFixtureFolder';
const rev='PreviewRevision0123456789';
function f(id,name,path=['Serie propia','Temporada 1']) {
  return {id,name,path,mimeType:'video/x-matroska',resourceKey:'never-return-this-key'};
}
test('realistic folder plan attaches episodes by stable opaque handles; contains no Drive identifiers',()=>{
  const inventory={complete:true,videos:[f('fileAlpha','Serie propia S01E02 - Dos.mkv'),f('fileBravo','Serie propia 1x01.mkv')]};
  const first=stageDriveImport({root, inventory,revision:rev,resolve:()=>55});
  const val=JSON.stringify(first.plan);
  for(const secret of ['fileAlpha','fileBravo',root,'never-return-this-key']) assert.ok(!val.includes(secret));
  assert.deepEqual(first.plan.series[0].episodes.map(x=>x.episode),[1,2]);
  const again=stageDriveImport({root, inventory:{...inventory,videos:[...inventory.videos].reverse()},previous:first.registry,revision:rev,resolve:()=>55});
  assert.deepEqual(again.plan,first.plan);
  const merged=preparePrivateDriveImport({revision:'initial',series:[{id:'current',tmdb:{id:55},episodes:[
    {id:'kept',season:1,episode:1,mediaId:'AlreadyPrivateItem01234'}
  ]}]},first.plan);
  assert.equal(merged.addedEpisodes,1);
  assert.equal(merged.duplicates,1);
  assert.equal(merged.sections.series[0].episodes[0].id,'kept');
});
test('ambiguous slots and non-episodic names are never guessed or published',()=>{
  const inventory={complete:true,videos:[f('x1','1x03.mkv'),f('x2','s01e03.mkv'),f('x3','1080p.mkv'),f('x4','S01E04-E05.mkv'),f('x5','1x06.mkv')]};
  const out=stageDriveImport({root,inventory,revision:rev});
  assert.deepEqual(out.plan.omitted,{unknown:2,duplicate:2,unsupported:0});
  assert.deepEqual(out.plan.series[0].episodes.map(x=>x.episode),[6]);
  assert.equal(out.plan.series[0].tmdbId,null);
  assert.throws(()=>stageDriveImport({root,inventory:{...inventory,complete:false},revision:rev}));
});
