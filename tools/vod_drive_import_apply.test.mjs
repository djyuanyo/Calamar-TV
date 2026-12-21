import test from 'node:test';
import assert from 'node:assert/strict';
import { driveImportApply } from '../hosting/vod-session/drive-import-apply.mjs';

const member={uid:'operator',administrator:true,verified:true,anonymous:false,blocked:false,deleted:false};
const revision='fixture-revision-012345';
const baseRevision='fixture-previous-012345';
const mediaId='registered-fixture-012345';
function arrange(overrides={}) {
  const calls=[];
  const row={uid:member.uid,revision,baseRevision,expires:Date.now()+10000,complete:true,
    sectionWrites:{series:[{id:'one',episodes:[{mediaId}]}]},registry:{files:[{id:mediaId}]}};
  const apply=driveImportApply({
    lock:fn=>fn(),
    takePreview:async ()=>row,
    prepareRegistry:async info=>{calls.push('prepare');return {revision:info.revision,protectedPlayback:true};},
    commitCatalog:async info=>{calls.push('commit');return {revision:info.revision};},
    activateRegistry:async info=>{calls.push('activate');return {revision:info.revision};},...overrides,
  });
  return {row,calls,apply};
}
test('publishes the accepted revision only after the registry confirms protected playback',async()=>{
  const {apply,calls}=arrange();
  assert.deepEqual(await apply({member,revision,baseRevision}),{revision,published:true});
  assert.deepEqual(calls,['prepare','commit','activate']);
  const bad=arrange({prepareRegistry:async()=>({revision,protectedPlayback:false})});
  await assert.rejects(bad.apply({member,revision,baseRevision}),/reproducirse con sesión/);
  assert.deepEqual(bad.calls,[]);
});
test('refuses another administrator’s plan, raw URLs, unknown media, stale revisions and unverified users',async()=>{
  for (const change of [
    row=>{row.uid='someone-else';},
    row=>{row.sectionWrites.series[0].episodes[0].url='https://invalid.example';},
    row=>{row.registry.files=[];},
    row=>{row.baseRevision='changed-fixture-base-321';},
  ]) {
    const {apply,row,calls}=arrange();
    change(row);
    await assert.rejects(apply({member,revision,baseRevision}));
    assert.deepEqual(calls,[]);
  }
  const {apply,calls}=arrange();
  await assert.rejects(apply({member:{...member,verified:false},revision,baseRevision}));
  assert.deepEqual(calls,[]);
});
