import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

const MAX_BYTES = 8 * 1024 * 1024;
const OPAQUE = /^[A-Za-z0-9_-]{20,80}$/;

/** Fixed server configuration only. Refuses symlinks and unprotected registry files. */
export function privateRegistry(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('\0')) throw TypeError('Invalid registry path');
  let last, entries;
  return async ({ id }) => {
    if (!OPAQUE.test(id)) return null;
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const current = await file.stat({ bigint: true });
      if (!current.isFile() || (current.mode & 0o077n) !== 0n || current.size > BigInt(MAX_BYTES))
        throw Error('Unprotected or invalid private registry');
      const rev = [current.dev, current.ino, current.size, current.mtimeNs, current.ctimeNs].join(':');
      if (rev !== last) {
        const buffer = Buffer.alloc(Number(current.size) + 1);
        let at = 0;
        while (at < buffer.length) {
          const { bytesRead } = await file.read(buffer, at, buffer.length - at, at);
          if (!bytesRead) break;
          at += bytesRead;
        }
        if (at !== Number(current.size)) throw Error('Registry changed while it was read');
        const end = await file.stat({ bigint: true });
        if (current.mtimeNs !== end.mtimeNs || current.ctimeNs !== end.ctimeNs)
          throw Error('Registry changed while it was read');
        const registry = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, at)));
        const records = registry?.version === 1 && registry?.drive;
        if (!records || typeof records !== 'object' || Array.isArray(records))
          throw Error('Invalid private registry inventory');
        const next = new Map(Object.entries(records));
        if ([...next].some(([key,value]) => !OPAQUE.test(key) || typeof value !== 'string' || value.length > 5000))
          throw Error('Invalid private registry entry');
        entries = next; last = rev;
      }
      return entries.get(id) ?? null;
    } finally { await file.close(); }
  };
}
