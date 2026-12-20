import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createVodGate } from '../hosting/vod-session/gate.mjs';
import { privateDriveDirect } from '../hosting/vod-session/drive-direct.mjs';

const validMember = {uid:'fixture', verified:true, anonymous:false, blocked:false, deleted:false};
const id='OpaqueFixtureTest001234';
const token='onlyAProviderFixtureToken0001';
const headers={Authorization:'Bearer fixture.member.only', Range:'bytes=0-3'};
async function fixture(t, status=206, range='bytes 0-3/500', expected='video/mp4', supplied='video/mp4') {
  const events=[];
  const gate=createServer(createVodGate({
    authorize: async token=>token==='fixture.member.only'?validMember:null,
    serve:privateDriveDirect({
      lookup:async media=>media.id===id?{file:'googleFixtureSecret',mime:expected}:null,
      getDriveToken:async()=>token,
      request:async (url,options)=>{
        events.push([url,options]);
        return new Response('test',{status,headers:{
          'Content-Type':supplied,'Content-Range':range,'Content-Length':'4',
          'X-Provider-Private':'must-not-reach-browser',
        }});
      },
    }),
  }));
  gate.listen(0,'127.0.0.1');
  await once(gate,'listening');
  t.after(()=>gate.close());
  const open=(h,res='media',media=id)=>fetch(`http://127.0.0.1:${gate.address().port}/vod-media/${media}/${res}`,{headers:h});
  return {events,open};
}
test('direct MP4 bytes and credentials stay separate on the private route',async t=>{
  const {events,open}=await fixture(t);
  assert.equal((await open({})).status,401);
  assert.equal((await open(headers,'manifest.m3u8')).status,404);
  assert.equal((await open(headers,'media','OtherOpaqueFixtureTest')).status,404);
  assert.equal(events.length,0);
  const bytes=await open(headers);
  assert.equal(bytes.status,206);
  assert.equal(await bytes.text(),'test');
  assert.equal(bytes.headers.get('x-provider-private'),null);
  assert.equal(events[0][1].headers.Authorization,'Bearer '+token);
  assert.ok(events[0][0].startsWith('https://www.googleapis.com/drive/v3/files/'));
  assert.equal(events[0][1].redirect,'error');
  assert.equal(events.length,1);
});
test('refuses incorrect byte ranges and provider quota responses, without fallback',async t=>{
  for (const [status, range] of [[206,'bytes 4-7/500'],[429,'bytes 0-3/500'],[200,'bytes 0-3/500']]) {
    const {events,open}=await fixture(t,status,range);
    assert.equal((await open(headers)).status,502);
    assert.equal(events.length,1);
  }
});

test('a Matroska canary exposes bounded bytes, not a mislabelled MP4',async t=>{
  const {events,open}=await fixture(t,206,'bytes 0-3/500','application/octet-stream','video/x-matroska');
  assert.equal((await open({})).status,401);
  const bytes=await open(headers);
  assert.equal(bytes.status,206);
  assert.equal(bytes.headers.get('content-type'),'application/octet-stream');
  assert.equal(await bytes.text(),'test');
  assert.equal(events.length,1);
});
