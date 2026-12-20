import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { createVodGate } from '../hosting/vod-session/gate.mjs';
import { driveCanaryUi } from '../hosting/vod-session/drive-canary-ui.mjs';

test('loopback UI never reveals a Drive reference and only the administrator can enter playback',async t=>{
  const id = 'FixturePrivateVideo01234';
  const base = `/vod-media/${id}/media`;
  const authorized = {uid:'test-account', verified:true, anonymous:false, blocked:false, deleted:false};
  const gate = createVodGate({
    authorize: async token=>({...authorized, administrator:token==='test.admin.only'}),
    serve:async (ref,res)=>{ res.end(ref.id); return true; },
    adminOnly:true, canaryOrigin:'http://localhost:19108',
  });
  const app = await driveCanaryUi({projectId:'demo-fixture',apiKey:'public-test-config',mediaId:id,browserOrigin:'http://localhost:19108',gate});
  const server = createServer(app);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  function get(path, headers={}) {
    return new Promise((resolve,reject) => {
      const http = request({hostname:'127.0.0.1',port:server.address().port,path,headers:{Host:'localhost:19108',...headers}},response=>{
        response.setEncoding('utf8');
        let body='';
        response.on('data',chunk=>{body+=chunk;});
        response.on('end',()=>resolve({status:response.statusCode,text:async()=>body}));
        response.on('error',reject);
      });
      http.on('error',reject);
      http.end();
    });
  }
  assert.equal((await get('/',{Host:'external.example'})).status,404);
  assert.match(await (await get('/')).text(), /Entrar con Google/);
  assert.equal((await get(base)).status,401);
  assert.equal((await get(base,{Authorization:'Bearer test.viewer.only'})).status,403);
  assert.equal((await get(base,{Authorization:'Bearer test.admin.only'})).status,200);
});
