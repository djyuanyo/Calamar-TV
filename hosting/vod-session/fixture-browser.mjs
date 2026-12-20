import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-app.js';
import { getAuth, setPersistence, inMemoryPersistence, GoogleAuthProvider, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js';
const { projectId, apiKey, mediaId } = JSON.parse(document.getElementById('settings').textContent);
const auth = getAuth(initializeApp({ projectId, apiKey, authDomain: projectId+'.firebaseapp.com' }));
const ready = setPersistence(auth,inMemoryPersistence);
const button = document.getElementById('test');
const status = document.getElementById('result');
const resource = '/vod-media/'+mediaId+'/media';
button.addEventListener('click',async () => {
  button.disabled = true;
  status.textContent = 'Comprobando…';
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
    await signOut(auth);
    const anonymous = await fetch(resource,{headers:{Range:'bytes=0-63'},cache:'no-store',credentials:'omit'});
    const denied = anonymous.status === 401;
    await anonymous.body?.cancel();
    status.textContent = denied && bytes.length === 64 && (mkv || mp4)
      ? 'OK: Drive entregó el inicio del '+(mkv?'MKV':'MP4')+' con sesión y lo bloqueó sin sesión.'
      : 'La comprobación no ha pasado.';
  } catch {
    status.textContent = code ? 'La comprobación del vídeo no ha pasado (HTTP '+code+').' : 'No se pudo completar el inicio de sesión de prueba.';
  } finally { await signOut(auth).catch(()=>{}); button.disabled = false; }
});
