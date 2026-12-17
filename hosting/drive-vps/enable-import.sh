#!/usr/bin/env bash
# Add a folder-import route without changing the existing Drive media location or its private key.
set -euo pipefail
umask 077
conf=/etc/calamar-drive/nginx-location.conf
socket=/run/calamar-drive/php.sock
[[ $(id -u) == 0 ]] || { echo 'Ejecuta como root en el VPS de Calamar.' >&2; exit 1; }
[[ -f $conf && -S $socket && -f /opt/calamar-drive/public/calamar-drive.php ]] ||
  { echo 'No se encontró el conector existente de Drive. No se modificó nada.' >&2; exit 1; }

url=https://video.calamarmenciano.com/calamar-drive-import.php
check() {
  local result
  result=$(curl -sS --max-time 12 -o /dev/null -w '%{http_code}' -X OPTIONS -H 'Origin: https://djyuanyo.github.io' -H 'Access-Control-Request-Method: POST' "$url")
  [[ $result == 204 ]] || return 1
  result=$(curl -sS --max-time 12 -o /dev/null -w '%{http_code}' -H 'Origin: https://djyuanyo.github.io' --data 'id=verify' "$url")
  [[ $result == 400 ]]
}
if grep -Fq 'location = /calamar-drive-import.php {' "$conf"; then
  check || { echo 'La ruta ya existe, pero no pasó la comprobación. No se sobrescribió.' >&2; exit 1; }
  echo 'El importador ya está activo.'
  exit 0
fi
saved=$(mktemp /etc/calamar-drive/nginx-location.pre-import.XXXXXX)
cp -p "$conf" "$saved"
rollback() {
  cp -p "$saved" "$conf"
  nginx -t && systemctl reload nginx || true
  echo 'Se ha revertido el cambio del importador.' >&2
}
trap rollback ERR
cat >> "$conf" <<'NGINX'

# Only the admin website submits a Google Drive API key to this endpoint.
location = /calamar-drive-import.php {
    access_log off;
    client_max_body_size 16k;
    if ($request_method !~ ^(POST|OPTIONS)$) { return 405; }
    if ($http_origin != 'https://djyuanyo.github.io') { return 403; }
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /opt/calamar-drive/public/calamar-drive.php;
    fastcgi_param CALAMAR_DRIVE_ORIGIN vps;
    fastcgi_pass unix:/run/calamar-drive/php.sock;
    fastcgi_read_timeout 45s;
}
NGINX
nginx -t
systemctl reload nginx
check
trap - ERR
echo "Importador Drive activo. Copia de configuración: $saved"
