El respaldo del hosting calamarmenciano.es es opcional, solo para directos MPEG-TS
con un origen autorizado e independiente del VPS. Un proxy que vuelve a pedir
el vídeo al VPS no cuenta como respaldo. No redirigir una fuente que solo
permite una conexión simultánea si el VPS sigue consumiéndola. Las sesiones
abiertas conservan la ruta original. El catálogo no guarda nuevas credenciales.

Para activarlo, subir una copia de calamar-tv-relay.php con el nombre
calamar-video-backup.php al hosting con sus dependencias existentes,
sin sobrescribir el puente principal,
guardar overflow.json fuera del directorio público en el almacén privado IPTV,
y definir maxViewers (recomendado empezar por 2) y sources (hash de 32 caracteres
a fuente MPEG-TS independiente). Nunca guardar enlaces privados en Git, adjuntos
de chat ni un directorio web. Si falta el archivo, no hay plazas, la fuente no es
compatible o el VPS no confirma CPU alta sostenida, no se activa el respaldo.
El detector existente entra con ≥75 % de CPU sostenida y sale con ≤60 % sostenido.

Antes de publicar: probar un canal de prueba autorizado y comprobar que el
hosting envía los bytes sin pasar por el VPS. Validar la decisión de carga en
pruebas locales. No saturar producción para hacer la prueba. No se aplica por
defecto a VOD ni a fuentes que requieran otra infraestructura.
