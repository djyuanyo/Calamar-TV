import test from 'node:test';
import assert from 'node:assert/strict';
import {catalogEntries, catalogChanges, noticesForProfiles, deliverCatalog, readLibrary} from './catalog.mjs';

const day = '2026-12-18', url = 'https://example.test/video';
const ep = (season, episode, extra={}) => ({id:`episode-${season}-${episode}`, season, episode, url, ...extra});
const series = (episodes, extra={}) => ({id:'s42', kind:'tv', tmdb:{id:42,title:'La serie',genres:['Drama']},episodes,...extra});
const movie = (id,genres,extra={}) => ({id:'m'+id,url,tmdb:{id,title:'Película '+id,genres,rating:8},...extra});
const baseline = {series:[series([ep(1,1)])],movies:[movie(1,['Drama']),movie(2,['Comedia'])]};
const state = catalogChanges(catalogEntries(baseline,day), null, 'on').cursor;
const next = {series:[series([ep(1,1,{url:'https://example.test/different'}),ep(1,2),ep(2,1),ep(2,2,{aired:'2027-01-01'}),ep(2,3,{url:''})])],
  movies:[...baseline.movies,movie(3,['Drama']),movie(4,['Comedia']),movie(5,['Drama'],{url:''}),movie(6,['Documental'])]};
const current = catalogEntries(next,day);
const diff = catalogChanges(current,state,'on');
const follow = {list:{s:{page:'series',item:'s42'}},ratings:{a:{page:'peliculas',item:'m1',value:1},b:{page:'peliculas',item:'m2',value:-1}}};

test('first activation is silent; only new playable content and not URL edits or future chapters count',()=>{
  assert.equal(catalogChanges(current,null,'on').changes.length,0);
  assert.deepEqual(diff.changes.map(c=>c.key), ['movie:3','movie:4','tv:42:1:2','tv:42:2:1']);
  assert.equal(catalogChanges(current,diff.cursor,'on').changes.length,0);
  assert.equal(catalogChanges(current,diff.cursor,'new').changes.length,0);
  const later=catalogChanges(catalogEntries(next,'2027-01-01'),diff.cursor,'on');
  assert.deepEqual(later.changes.map(c=>c.key),['tv:42:2:2']);
});
test('list or likes qualify; duplicate profiles receive one series notice; recommendations use seen/likes/dislikes',()=>{
  const results=noticesForProfiles(current,diff.changes,[follow,follow]);
  assert.equal(results.length,2);
  assert.equal(results[0].episode,'episode-2-1');
  assert.match(results[0].body,/2 nuevos capítulos/);
  assert.equal(results[1].item,'m3');
  assert.equal(noticesForProfiles(current,diff.changes,[{}]).length,0);
  assert.equal(noticesForProfiles(current,diff.changes,[{ratings:{a:{page:'series',item:'s42',value:1}}}])[0].type,'catalog-episode');
  assert.equal(noticesForProfiles(current,diff.changes,[{ratings:{a:{page:'series',item:'s42',value:-1}}}]).length,0);
});
test('changing provider IDs and moving a documentary between catalog sections is not another premiere',()=>{
  const other = {documentaries:[series([ep(1,1,{id:'changed'})],{id:'migrated'})],movies:baseline.movies};
  assert.equal(catalogChanges(catalogEntries(other,day),state,'on').changes.length,0);
});
test('delivery is private, requires explicit consent, and excludes blocked/deleted accounts',async()=>{
  const installation='1c40a6b0-2a7f-4d33-98f2-4c12a058a7a3';
  const phone={uid:'good',installation,token:'fake-token',versionCode:211,catalogNotices:true};
  const devices=[phone,{...phone,uid:'no-consent',catalogNotices:false},{...phone,uid:'blocked'},{...phone,uid:'deleted'}];
  let page=0, sent=[];
  const snap=(data={},exists=true)=>({exists,get:key=>data[key]});
  const query={where:()=>query,limit:()=>query,startAfter:()=>query,get:async()=>({docs:page++?[]:devices.map(p=>({data:()=>p}))})};
  const db={doc:path=>({path,get:async()=>snap({json:'{"libraryVisible":true}'})}),
    collection:()=>query,getAll:async(...refs)=>refs.map(({path})=>{
      if(path.startsWith('calamarUserAccess/'))return snap({blocked:path.endsWith('/blocked'),deleted:path.endsWith('/deleted')});
      if(path.includes('/profiles/'))return snap({json:JSON.stringify(follow)});
      return snap({json:'{"profiles":[{"id":"main"}]}'});
    })};
  const messaging={sendEach:async payloads=>{sent.push(...payloads);return {responses:payloads.map(()=>({success:true}))}}};
  await deliverCatalog(db,messaging,current,diff.changes);
  assert.deepEqual(sent.map(p=>p.data.uid),['good','good']);
  assert.ok(sent.every(p=>p.data.installation===installation && !p.topic && !p.notification));
});
test('missing or changing parts never advance the catalog baseline',async()=>{
  const index={exists:true,get:()=>JSON.stringify({sections:{series:1}}),updateTime:{isEqual:()=>true}};
  const db={doc:()=>({get:async()=>index}),getAll:async()=>[{exists:false}]};
  await assert.rejects(readLibrary(db),/incompleto/);
});
