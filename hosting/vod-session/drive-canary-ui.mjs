import { readFile } from 'node:fs/promises';

const escape = config => JSON.stringify(config).replaceAll('<','\\u003c');

export async function driveCanaryUi({ projectId, apiKey, mediaId, browserOrigin, gate }) {
  const script = await readFile(new URL('./fixture-browser.mjs',import.meta.url));
  const html = `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>Prueba privada de Drive</title><h1>Prueba privada de Drive</h1>
  <p>No altera archivos. Para verificar el navegador, prueba también una vista de cuatro segundos.</p>
  <button id="test">Entrar con Google y probar</button> <button id="leave" hidden>Cerrar sesión de prueba</button>
  <p id="result" role="status"></p><video id="preview" controls hidden width="640"></video><script type="application/json" id="settings">${escape({projectId, apiKey, mediaId})}</script>
  <script type="module" src="/fixture-browser.mjs"></script></html>`;
  return (req,res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    if (req.headers.host !== new URL(browserOrigin).host) { res.statusCode=404; return res.end(); }
    if (req.method === 'GET' && req.url === '/') {
      res.setHeader('Content-Security-Policy', `default-src 'none'; media-src blob:; script-src 'self' https://www.gstatic.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://${projectId}.firebaseapp.com; frame-src https://${projectId}.firebaseapp.com https://accounts.google.com; base-uri 'none'; frame-ancestors 'none'`);
      res.setHeader('Cross-Origin-Opener-Policy','same-origin-allow-popups');
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.end(html);
    }
    if (req.method === 'GET' && req.url === '/fixture-browser.mjs') {
      res.setHeader('Content-Type','text/javascript; charset=utf-8');
      return res.end(script);
    }
    return gate(req,res);
  };
}
