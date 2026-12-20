import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSessionLibrary } from '../web/session-library.js';

const id = 'SyntheticTitle12345678';
const index = { revision:'rev1',sections:{series:1} };
const episode = { id:'e1', mediaId:id };
const value = data=>Response.json({fields:{json:{stringValue:JSON.stringify(data)}}});
const part = { revision:'rev1',items:[{id:'show',kind:'tv',episodes:[episode]}] };

test('signed-in catalogue loader reads only private Firestore and generates controlled player URLs', async () => {
  const calls = [];
  const library = await fetchSessionLibrary({getToken:async()=> 'verified.user.token', mediaUrl:x=>`/app/vod-media/${x}/manifest.m3u8`,
    fetcher:async(url, init)=>{
      calls.push(url); assert.match(url,/\/documents\/calamarPrivateLibrary\//);
      assert.equal(init.redirect,'error');
      assert.equal(init.headers.Authorization,'Bearer verified.user.token');
      return value(url.endsWith('/index')?index:part);
    }
  });
  assert.equal(calls.length,2);
  assert.equal(library.sections.series[0].episodes[0].url,`/app/vod-media/${id}/manifest.m3u8`);
});

test('direct sources, unauthenticated requests and revision changes do not fall back', async () => {
  const mediaUrl=()=>assert.fail('Generated an unexpected media URL');
  await assert.rejects(fetchSessionLibrary({mediaUrl,fetcher:()=>assert.fail('Read without session')}),/sesión/);
  const read = body=>fetchSessionLibrary({getToken:async()=> 'token',mediaUrl,fetcher:url=>value(url.endsWith('/index')?index:body)});
  await assert.rejects(read({...part,revision:'different'}),/cambió/);
  await assert.rejects(read({...part,items:[{id:'show',kind:'tv',episodes:[{...episode,url:'https://synthetic.example/raw'}]}]}),/fuente directa/);
});
