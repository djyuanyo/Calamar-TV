# Avisos de reproducción en el móvil del administrador

Calamar TV 2.21.40 registra un solo móvil en `calamarPrivate/reportPhone`. Cada nuevo documento de `calamarChannelReports` activa un mensaje de datos FCM dirigido a ese dispositivo. El proceso de IONOS usa una suscripción a Firestore mientras espera. Al instalarlo descarta el historial anterior. Tras un reinicio recupera los avisos pendientes desde el cursor local. Los avisos ya corregidos se omiten.

## Activación en menciamedia e IONOS

1. Activa Firebase Cloud Messaging API (HTTP v1) en el proyecto `menciamedia`. Para el servicio del VPS, usa una cuenta de servicio dedicada con los roles `roles/datastore.viewer` y `roles/firebasecloudmessaging.admin`. Instala su JSON directamente en el VPS en `/etc/calamar-report-push/firebase.json`, propietario root y modo 600. Mantén esta credencial fuera del repositorio y de la APK.
2. En Firebase Console → Firestore Database → Reglas, añade el bloque `match /calamarPrivate/reportPhone` de `firebase/firestore.rules` dentro del bloque de documentos, junto a las reglas de avisos existentes. Publica el cambio conservando las demás reglas activas del proyecto.
3. En el VPS con systemd y Node.js 20 o posterior, ejecuta desde una copia de esta versión del repo:
   ```sh
   sudo bash hosting/report-push/install.sh
   sudo journalctl -u calamar-report-push -n 20 --no-pager
   ```
   El registro debe mostrar «Servicio de avisos conectado a Firestore». El cursor se conserva en `/var/lib/calamar-report-push`. El servicio solo necesita conexiones salientes.
4. En la APK firmada entra con la cuenta Google administradora y abre **Administración → Notificaciones → Recibir avisos en este móvil**. Acepta el permiso de Android. Activar otro teléfono reemplaza al anterior.
5. Con el móvil bloqueado, envía un aviso desde otra cuenta para un canal y otro para una película. Comprueba los títulos y que cada notificación abre la incidencia correspondiente. Al marcarla como corregida comprueba que llega la confirmación habitual al usuario que avisó. Tras desactivar los avisos en el móvil, los nuevos reportes siguen llegando a la bandeja de administración.

Pruebas del servicio: `npm test` en esta carpeta. Pruebas de permisos: `npm test` en `firebase/` tras instalar sus dependencias.
