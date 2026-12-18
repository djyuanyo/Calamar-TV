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


## Notificaciones personalizadas (APK 2.21.56 o posterior)

- La APK crea tres canales de Android: actualizaciones, capítulos y películas recomendadas. En Android 13 o posterior el usuario debe conceder el permiso; en Android 12 o anterior los avisos se gestionan en el apartado **Notificaciones** de los ajustes de la aplicación. La primera visita al inicio y Mi Cuenta ofrecen la activación explícita. Los registros antiguos no se suscriben a recomendaciones sin una nueva aceptación.
- Publica primero únicamente la ampliación del bloque existente `calamarUpdatePhones` de `firebase/firestore.rules`: permite el campo booleano opcional `catalogNotices` sin cambiar el propietario ni dar acceso de lectura a los tokens.
- Actualiza el servicio existente mediante `sudo bash hosting/report-push/install.sh` (con la credencial privada que ya esté instalada en IONOS, nunca en GitHub).
- Tras verificar las reglas y probar con una cuenta de prueba, habilita el envío en un override del servicio con `sudo systemctl edit calamar-report-push`:

  ```ini
  [Service]
  Environment=ENABLE_APK_ROLLOUT_PUSH=1
  Environment=APK_ROLLOUT_ACTIVATION=apk-release-public
  Environment=ENABLE_CATALOG_PUSH=1
  Environment=CATALOG_PUSH_ACTIVATION=catalog-v1
  ```

  Si ya existía una activación de APK, conserva su valor actual. Guarda los cambios, recarga systemd y reinicia el servicio. Una activación nueva crea una línea base silenciosa y no reenvía el catálogo anterior. Conserva el identificador de activación en los reinicios normales.
- Las nuevas releases firmadas se comprueban cada cinco minutos y se notifican cuando hay una publicación «Para todos» vigente, sin necesidad de alternar el botón en cada versión. «Solo para mí» no envía avisos masivos.
- Las publicaciones del catálogo se siguen desde su índice. Un episodio nuevo con vídeo disponible genera un aviso si cualquier perfil de esa cuenta lo sigue en Mi lista o le dio Me gusta. Los episodios añadidos en lote se agrupan por serie. Una película nueva obtiene la misma puntuación de géneros que Recomendado para ti (visto +1, Me gusta +2, No me gusta -2); se manda como máximo la mejor recomendación nueva por cuenta en cada publicación.
- No se envían avisos por corregir URL, cambiar proveedor, editar títulos o importar temporadas antiguas ya registradas. El estado se guarda en el directorio privado de systemd. Los mensajes se dirigen solo al registro propio de cada móvil, se excluyen cuentas bloqueadas/eliminadas y se verifican de nuevo en el móvil. Los datos no se envían a temas públicos.
- Prueba real: activar avisos en móvil y bloquear su pantalla; publicar un capítulo de una serie marcada, una película de género favorito y una no relacionada; verificar que llegan los dos primeros avisos, que abren su ficha y no se repiten al editar sus enlaces. Retirar el consentimiento desde Mi Cuenta y comprobar que el móvil deja de mostrar novedades. Verifica también un móvil con permiso denegado y otro con Android 12.
