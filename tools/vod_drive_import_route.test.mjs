import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { previewDriveImportRoute } from '../hosting/vod-session/drive-import-route.mjs';

test('folder plan is admin-only and registry data never reaches the browser',async t=>{
  const root='FixturePrivateRoot', file='FixturePrivateFile';
  let reads=0;
  let stored;
  const auth={uid:'admin',verified:true,anonymous:false,blocked:false,deleted:false};
  const server=createServer(previewDriveImportRoute({
    authorize:async token=>({...auth,administrator:token==='fake.admin.token'}),
    root, previous:async()=>({files:[],series:[]}), registerPreview:async candidate=>{stored=candidate;},
    run:async (php,args,opts)=>{
      reads++;
      assert.equal(php,'/usr/bin/php');
      assert.equal(opts.env.CALAMAR_PRIVATE_IMPORT_ROOT,root);
      assert.ok(!JSON.stringify(opts).includes('fake.admin.token'));
      return {stdout:JSON.stringify({complete:true,videos:[{id:file,name:'Fixture S01E01.mkv',path:['Serie propia'],mimeType:'video/x-matroska'}]})};
    },
    next(req,res){res.statusCode=404;res.end();},
  }));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  function get(path='/vod-admin/drive/preview',headers={},body) {
    return fetch(`http://127.0.0.1:${server.address().port}${path}`, {method:'POST',headers,body});
  }
  assert.equal((await get()).status,401);
  assert.equal((await get(undefined,{Authorization:'Bearer fake.member.token'})).status,403);
  assert.equal((await get('/vod-admin/drive/preview?root=another',{Authorization:'Bearer fake.admin.token'})).status,404);
  assert.equal((await get(undefined,{Authorization:'Bearer fake.admin.token'},'root=another')).status,405);
  assert.equal(reads,0);
  const response=await get(undefined,{Authorization:'Bearer fake.admin.token',Origin:'https://djyuanyo.github.io'});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const raw=await response.text();
  assert.ok(!raw.includes(file) && !raw.includes(root));
  assert.equal(JSON.parse(raw).series[0].episodes.length,1);
  assert.equal(stored.registry.files[0].file,file);
  assert.equal(stored.uid,'admin');
});
