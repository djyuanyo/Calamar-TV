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

## Avisos de APK al publicar «Para todos» (desactivados por defecto)

- La nueva app comprueba en tiempo real `calamarCatalog/custom.appUpdates`. El modo «Solo para mí» limita el aviso y la actualización obligatoria **dentro de la app**, no hace privados la APK, el manifiesto ni su enlace de GitHub.
- Las APK anteriores no pueden aplicar esta política ni recibir este aviso; necesitan primero una versión compatible. El móvil debe dar permiso y activar **Mi Cuenta → Activar avisos de actualizaciones**. Android puede retrasar avisos o impedirlos tras forzar la detención de la app.
- Instalar las reglas y el servicio actualizado, comprobar con cuentas de prueba y autorizar explícitamente el envío masivo antes de activar las variables `ENABLE_APK_ROLLOUT_PUSH=1` y `APK_ROLLOUT_ACTIVATION=<identificador nuevo>` en un override del servicio. No usar canales públicos ni copiar credenciales al repositorio. Una activación nueva toma el estado actual como punto de partida y no avisa por publicaciones anteriores. Usar un identificador nuevo al reactivar tras una pausa; conservarlo en los reinicios normales para permitir reintentos.
- El botón «Para todos» crea un identificador de publicación, no una nueva release. El servicio valida el manifiesto más reciente de GitHub, excluye cuentas bloqueadas y versiones ya actualizadas y envía al registro privado de cada dispositivo. No se envía un enlace de descarga; abrir la notificación usa el actualizador y la comprobación de integridad existentes. Se conserva la ID de último envío en el directorio de estado de systemd.
