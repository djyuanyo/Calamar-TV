import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js';
import { getAuth, setPersistence, inMemoryPersistence, GoogleAuthProvider, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js';
const { projectId, apiKey, mediaId } = JSON.parse(document.getElementById('settings').textContent);
const auth = getAuth(initializeApp({ projectId, apiKey, authDomain: projectId+'.firebaseapp.com' }));
const ready = setPersistence(auth,inMemoryPersistence);
const button = document.getElementById('test');
const leave = document.getElementById('leave');
const status = document.getElementById('result');
const video = document.getElementById('preview');
let objectUrl;
function stopPreview() {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.hidden = true;
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
}
leave.addEventListener('click',async ()=>{
  stopPreview();
  await signOut(auth).catch(()=>{});
  leave.hidden = true;
  status.textContent = 'Sesión de prueba cerrada.';
});
addEventListener('pagehide',stopPreview);
const resource = '/vod-media/'+mediaId+'/media';
button.addEventListener('click',async () => {
  button.disabled = true;
  status.textContent = 'Comprobando…';
  stopPreview();
  let code = '';
  try {
    await ready;
    const { user } = await signInWithPopup(auth, new GoogleAuthProvider());
    const token = await user.getIdToken();
    const response = await fetch(resource, {headers:{Authorization:'Bearer '+token, Range:'bytes=0-63'},
      cache:'no-store', credentials:'omit', redirect:'error'});
    code = response.status;
    if (code !== 206) { await response.body?.cancel(); throw Error('no media'); }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mkv = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
    const mp4 = String.fromCharCode(...bytes.slice(4,8)) === 'ftyp';
    status.textContent = 'Preparando cuatro segundos para el navegador…';
    const previewPath = '/vod-media/'+mediaId+'/preview.mp4';
    const preview = await fetch(previewPath, {headers:{Authorization:'Bearer '+token},
      cache:'no-store', credentials:'omit', redirect:'error'});
    let previewBlob;
    const size = Number(preview.headers.get('content-length'));
    if (preview.ok && size > 0 && size <= 4*1024*1024) previewBlob = await preview.blob();
    else await preview.body?.cancel();
    const anonymous = await fetch(resource,{headers:{Range:'bytes=0-63'},cache:'no-store',credentials:'omit'});
    const denied = anonymous.status === 401;
    await anonymous.body?.cancel();
    const copiedPreview = await fetch(previewPath,{cache:'no-store',credentials:'omit'});
    const previewDenied = copiedPreview.status === 401;
    await copiedPreview.body?.cancel();
    if (denied && previewDenied && bytes.length === 64 && (mkv || mp4)) {
      if (previewBlob && previewBlob.size <= 4*1024*1024) {
        objectUrl = URL.createObjectURL(previewBlob);
        video.src = objectUrl;
        video.hidden = false;
        leave.hidden = false;
        status.textContent = 'Acceso confirmado. Pulsa reproducir en el vídeo de prueba.';
      } else status.textContent = 'Acceso confirmado, pero no se pudo generar la vista de vídeo (HTTP '+preview.status+').';
    } else status.textContent = 'La comprobación no ha pasado.';
  } catch {
    status.textContent = code ? 'La comprobación del vídeo no ha pasado (HTTP '+code+').' : 'No se pudo completar el inicio de sesión de prueba.';
  } finally { if (!objectUrl) { await signOut(auth).catch(()=>{}); leave.hidden = true; } button.disabled = false; }
});
