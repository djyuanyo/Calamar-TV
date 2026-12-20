import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { stageDriveImport } from './drive-import-plan.mjs';

const exec = promisify(execFile);
const allowed = new Set(['https://djyuanyo.github.io','https://calamarmenciano.es','https://www.calamarmenciano.es']);
const ROOT = /^[A-Za-z0-9_-]{1,200}$/;
const path = '/vod-admin/drive/preview';
const bearer = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/;
const helper = fileURLToPath(new URL('./drive-inventory-cli.php',import.meta.url));
function json(res, code, data) {
  res.statusCode = code;
  res.setHeader('content-type','application/json; charset=utf-8');
  return res.end(JSON.stringify(data));
}

export function previewDriveImportRoute({ authorize, root, previous, registerPreview, resolve, run = exec, next }) {
  if (!ROOT.test(root || '') || typeof authorize !== 'function' || typeof registerPreview !== 'function'
      || typeof previous !== 'function' || typeof next !== 'function') throw Error('Invalid private import configuration');
  let task; // One pending server-side listing at a time; no partial result.
  return async (req,res) => {
    if (req.url !== path) return next(req,res);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Vary','Origin, Authorization');
    const origin = req.headers.origin;
    if (origin && !allowed.has(origin)) return json(res,403,{error:'Origen no permitido.'});
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin',origin);
      res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Authorization');
    }
    if (req.method === 'OPTIONS') { res.statusCode=204; return res.end(); }
    if (req.method !== 'POST' || req.headers['transfer-encoding'] || +(req.headers['content-length'] || 0) > 0)
      return json(res,405,{error:'Solicitud no válida.'});
    const token = (req.headers.authorization || '').length <= 8200 ? bearer.exec(req.headers.authorization || '')?.[1] : null;
    if (!token) return json(res,401,{error:'Inicia sesión como administrador.'});
    let admin;
    try { admin = await authorize(token); }
    catch { return json(res,503,{error:'No se pudo comprobar la sesión.'}); }
    if (!admin || admin.verified !== true || admin.blocked !== false || admin.deleted !== false ||
      admin.anonymous !== false || admin.administrator !== true || !admin.uid)
      return json(res,403,{error:'No tienes permiso para consultar la carpeta.'});
    if (task) return json(res,409,{error:'Ya se está comprobando la carpeta. Inténtalo cuando termine.'});
    try {
      task = run('/usr/bin/php',[helper],{timeout:55000,maxBuffer:8 * 1024 * 1024,encoding:'utf8',
        env:{PATH:'/usr/bin:/bin',CALAMAR_DRIVE_VPS:'1',CALAMAR_PRIVATE_IMPORT_ROOT:root}});
      const {stdout} = await task;
      const result = stageDriveImport({ root, inventory:JSON.parse(stdout), previous:await previous(), resolve });
      // Callback must store the transaction candidate privately for this administrator.
      // Neither registry records nor Drive IDs are serialized to the HTTP response.
      await registerPreview({uid:admin.uid,revision:result.plan.revision,plan:result.plan,registry:result.registry});
      return json(res,200,result.plan);
    } catch { return json(res,502,{error:'No se pudo preparar una vista previa completa de Drive.'}); }
    finally { task = null; }
  };
}
