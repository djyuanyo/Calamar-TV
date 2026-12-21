#!/usr/bin/env bash
# Temporary, loopback-only administrator test. Does not publish the catalogue or touch Nginx.
set -euo pipefail
umask 077
if [[ $(id -u) != 0 || $# != 6 ]]; then
  echo 'Invocación incompleta: root, revisión, carpeta, archivo, ID de prueba, clave web y administrador.'
  exit 2
fi
revision=$1 folder=$2 file=$3 media=$4 webkey=$5 admin=$6
[[ $revision =~ ^[0-9a-f]{40}$ && $folder =~ ^[A-Za-z0-9_-]{1,200}$ && $file =~ ^[A-Za-z0-9_-]{1,200}$ &&
   $media =~ ^[A-Za-z0-9_-]{20,80}$ && $webkey =~ ^AIza[A-Za-z0-9_-]{35}$ && $admin =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]]
[[ -x /usr/bin/php && -r /opt/calamar-drive/calamar-drive.php ]]
systemctl is-active --quiet calamar-drive.service
if ss -Hlt 'sport = :9108' | grep -q .; then echo 'El puerto local de prueba ya está ocupado; no se ha cambiado nada.'; exit 3; fi
if getent passwd calamar-drive >/dev/null; then
  account=calamar-drive
else
  pid=$(systemctl show calamar-drive.service -p MainPID --value)
  mapfile -t accounts < <(ps -o euser= --ppid "$pid" | awk 'NF && $1 != "root" {print $1}' | sort -u)
  if (( ${#accounts[@]} != 1 )); then echo 'No se pudo identificar con seguridad el usuario de Drive.'; exit 4; fi
  account=${accounts[0]}
fi
[[ $(id -u "$account") -gt 0 ]]
group=$(id -gn "$account")
node_release=v24.24.0
case "$(uname -m)" in
  x86_64) arch=x64; hash=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
  aarch64) arch=arm64; hash=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
  *) echo 'Arquitectura no admitida.'; exit 5 ;;
esac
d=$(mktemp -d /tmp/calamar-drive-canary.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chgrp "$group" "$d"; chmod 0750 "$d"
install -d -o root -g "$group" -m 0750 "$d/runtime"
install -d -o "$account" -g "$group" -m 0700 "$d/home" "$d/app"
fetch() { curl --fail --silent --show-error --proto '=https' --max-time 100 "$1" -o "$2"; }
archive="node-$node_release-linux-$arch.tar.xz"
fetch "https://nodejs.org/dist/$node_release/$archive" "$d/$archive"
printf '%s  %s\n' "$hash" "$d/$archive" | sha256sum --status -c
tar --no-same-owner -xJf "$d/$archive" --strip-components=1 -C "$d/runtime"
chmod -R g+rX,o-rwx "$d/runtime"; chgrp -R "$group" "$d/runtime"
origin="https://raw.githubusercontent.com/djyuanyo/Calamar-TV/$revision/hosting/vod-session"
for name in package.json package-lock.json service.mjs gate.mjs registry.mjs drive-relay.mjs drive-manifest.mjs \
  firebase-member.mjs firebase-member-rest.mjs drive-direct.mjs drive-fixture.mjs drive-fixture-token.php \
  drive-canary-ui.mjs fixture-browser.mjs preview-transcode.mjs; do
  fetch "$origin/$name" "$d/app/$name"
  chown "$account:$group" "$d/app/$name"
done
if ! runuser -u "$account" -- /usr/bin/php -l "$d/app/drive-fixture-token.php" >/dev/null; then
  echo 'El auxiliar de PHP no superó la validación.'; exit 6
fi
# Check the actual file under the already-authorized Drive service account. No token is printed.
set +e
timeout 20s runuser -u "$account" -- /usr/bin/php "$d/app/drive-fixture-token.php" "$folder" "$file" >/dev/null 2>&1
probe=$?
set -e
case "$probe" in
  0) ;;
  5) echo 'El archivo no pertenece a la carpeta Series o a una subcarpeta accesible.'; exit 5 ;;
  8) echo 'Google Drive no permite descargar el archivo o lo marca en la papelera.'; exit 8 ;;
  9) echo 'Este archivo no fue identificado por Drive como MP4 o MKV.'; exit 9 ;;
  *) echo "El conector no pudo comprobar el archivo (fase $probe). No se cambió nada."; exit 7 ;;
esac
bin="$d/runtime/bin"
(
  cd "$d/app"
  runuser -u "$account" -- env -i HOME="$d/home" PATH="$bin:/usr/bin:/bin" npm_config_cache="$d/home/cache" \
    "$bin/node" "$d/runtime/lib/node_modules/npm/bin/npm-cli.js" ci --ignore-scripts --no-audit --fund=false
)
printf '%s\n' 'Archivo de Drive autorizado. Abre http://localhost:19108 y pulsa «Entrar con Google y probar».' \
  'Deja este Terminal abierto durante la prueba. Termina solo en 10 minutos o con Ctrl+C.'
cd "$d/app"
timeout --foreground 600s runuser -u "$account" -- env -i HOME="$d/home" PATH="$bin:/usr/bin:/bin" \
  CALAMAR_VOD_PORT=9108 CALAMAR_FIREBASE_PROJECT=menciamedia CALAMAR_FIREBASE_WEB_API_KEY="$webkey" \
  CALAMAR_DRIVE_FIXTURE_FILE="$file" CALAMAR_DRIVE_FIXTURE_FOLDER="$folder" CALAMAR_DRIVE_FIXTURE_MEDIA_ID="$media" \
  CALAMAR_DRIVE_FIXTURE_ADMIN="$admin" "$bin/node" "$d/app/service.mjs"
