import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importRegistryJournal } from '../hosting/vod-session/import-registry-journal.mjs';

test('unconfirmed staged registry never resolves and activation is atomic',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'fixture-private-journal-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const journal=await importRegistryJournal(dir);
  const a='StageRevision123456789';
  const id='RegisteredMedia12345678';
  const row={id,root:'test-root',file:'test-file',format:'mkv'};
  await journal.lock(()=>journal.stage({revision:a,rows:[row]}));
  assert.equal((await stat(join(dir,a+'.json'))).mode&0o077,0);
  assert.equal(await journal.lookup({id}),null);
  await assert.rejects(journal.activate({revision:a,verifyPublished:()=>false}));
  assert.equal(await journal.lookup({id}),null);
  await journal.lock(()=>journal.activate({revision:a,verifyPublished:rev=>rev===a}));
  const b='LaterRevision123456789';
  await journal.lock(()=>journal.stage({revision:b,rows:[{...row,file:'new-file'}]}));
  assert.equal((await journal.lookup({id})).file,'test-file');
  await journal.lock(()=>journal.activate({revision:b,verifyPublished:()=>true}));
  assert.equal((await journal.lookup({id})).file,'new-file');
  await chmod(dir,0o755);
  await assert.rejects(importRegistryJournal(dir));
});
