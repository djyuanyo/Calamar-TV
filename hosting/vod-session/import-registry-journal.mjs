import { constants } from 'node:fs';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const KEY=/^[A-Za-z0-9_-]{20,80}$/;
const GOOGLE_ID=/^[A-Za-z0-9_-]{1,200}$/;
const MAX=8*1024*1024;

async function jsonRead(path) {
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const s=await fd.stat();
    if (!s.isFile() || (s.mode&0o077)!==0 || s.size>MAX) throw Error('Invalid private import journal.');
    const buffer=Buffer.alloc(s.size+1);
    let at=0;
    while(at<buffer.length) {
      const {bytesRead}=await fd.read(buffer,at,buffer.length-at,at);
      if(!bytesRead) break;
      at+=bytesRead;
    }
    if(at!==s.size) throw Error('The import journal changed while reading.');
    return JSON.parse(buffer.toString('utf8',0,at));
  } finally { await fd.close(); }
}

async function writeAtomic(dir,target,data) {
  const raw=JSON.stringify(data);
  if(Buffer.byteLength(raw)>MAX) throw Error('Private import journal exceeds size limit.');
  const temp=join(dir,randomUUID()+'.tmp');
  try {
    const fd=await open(temp,'wx',0o600);
    try { await fd.writeFile(raw,'utf8'); await fd.sync(); } finally { await fd.close(); }
    await rename(temp,join(dir,target));
  } finally { await unlink(temp).catch(error=>{ if(error.code!=='ENOENT') throw error; }); }
}

/** Server-only journal; filesystem is caller-owned, mode 0700, single writer process.
 * An inactive generation cannot resolve media until the confirmed revision is active.
 */
export async function importRegistryJournal(dir) {
  const s=await lstat(dir);
  if (typeof dir!=='string' || !dir.startsWith('/') || !s.isDirectory() || (s.mode&0o077)!==0
    || (typeof process.getuid==='function' && s.uid!==process.getuid())) throw Error('Private journal directory is not restricted.');
  let busy=false;
  async function lock(fn) {
    if(busy) throw Error('Another private import is in progress.');
    busy=true;
    try{return await fn();}finally{busy=false;}
  }
  async function stage({revision,rows}) {
    if(!KEY.test(revision||'') || !Array.isArray(rows) || rows.length>30000) throw Error('Invalid import generation.');
    const files=Object.create(null);
    for(const row of rows) {
      if(!row || !KEY.test(row.id||'') || !GOOGLE_ID.test(row.file||'') || !GOOGLE_ID.test(row.root||'')
        || !['mkv','mp4'].includes(row.format) || Object.hasOwn(files,row.id))
        throw Error('Invalid private media record.');
      files[row.id]={file:row.file,root:row.root,format:row.format};
    }
    await writeAtomic(dir,revision+'.json',{revision,files});
    return {revision};
  }
  async function activate({revision, verifyPublished}) {
    if(!KEY.test(revision||'') || typeof verifyPublished!=='function') throw Error('Invalid import activation.');
    const generation=await jsonRead(join(dir,revision+'.json'));
    if(generation.revision!==revision || !await verifyPublished(revision)) throw Error('Private catalogue revision is not confirmed.');
    await writeAtomic(dir,'active.json',{revision});
    return {revision};
  }
  async function lookup({id}) {
    if(!KEY.test(id||'')) return null;
    let pointer;
    try { pointer=await jsonRead(join(dir,'active.json')); }
    catch(error) { if(error.code==='ENOENT') return null; throw error; }
    if(!KEY.test(pointer.revision||'')) throw Error('Invalid active import journal.');
    const data=await jsonRead(join(dir,pointer.revision+'.json'));
    if(data.revision!==pointer.revision) throw Error('Invalid active generation.');
    return Object.hasOwn(data.files,id)?data.files[id]:null;
  }
  return {lock,stage,activate,lookup};
}
