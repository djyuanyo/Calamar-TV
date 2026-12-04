#!/usr/bin/env bash
# Stage the authorized Drive bridge on IONOS; does not activate redirects at cPanel.
set -euo pipefail
umask 077
app=/opt/calamar-drive
conf=/etc/calamar-drive
unit=/etc/systemd/system/calamar-drive.service
parent=/etc/calamar-acestream/nginx-location.conf
include="include $conf/nginx-location.conf;"
account=calamar-drive
source_dir=${1:-/root/calamar-drive-migration}
rev=a2cc4079ef70d1e0f7aa607529dca0751bdd4273
raw="https://raw.githubusercontent.com/djyuanyo/Calamar-TV/$rev/hosting"

[[ $(id -u) == 0 ]] || { echo 'Ejecuta como root en IONOS.' >&2; exit 1; }
[[ -f "$parent" ]] || { echo 'No se encontró la configuración Nginx de Calamar. No se modificó nada.' >&2; exit 1; }
[[ ! -e "$app" && ! -e "$conf" && ! -e "$unit" ]] || { echo 'Ya existe una instalación Drive VPS. No se sobrescribirá.' >&2; exit 1; }
[[ -f "$source_dir/calamar-drive-secret.php" ]] || { echo 'Falta la clave original de Drive (fuera de public_html). No se generará otra.' >&2; exit 1; }
# The original bridge generates exactly this PHP literal. Reject arbitrary PHP.
grep -Eq "^<\?php return '[a-f0-9]{64}';$" "$source_dir/calamar-drive-secret.php" &&
  [[ $(awk 'NF { n++ } END { print n+0 }' "$source_dir/calamar-drive-secret.php") == 1 ]] ||
  { echo 'El formato de la clave no coincide con el original. No se mostrará su contenido.' >&2; exit 1; }
nginx -t
test -x /usr/bin/ffmpeg
test -x /usr/bin/timeout
command -v curl >/dev/null
command -v runuser >/dev/null
getent passwd www-data >/dev/null || { echo 'No se encontró el usuario www-data.' >&2; exit 1; }

# The VPS runs Ubuntu. Only install missing PHP support; IPTV's Node service is untouched.
fpm=$(find /usr/sbin -maxdepth 1 -type f -name 'php-fpm[0-9]*' | sort -V | tail -1)
if [[ -z "$fpm" ]] || ! command -v php >/dev/null || ! php -r 'exit(extension_loaded("curl") && extension_loaded("openssl") ? 0 : 1);'; then
  apt-get update
  apt-get install -y --no-install-recommends php-cli php-fpm php-curl
  fpm=$(find /usr/sbin -maxdepth 1 -type f -name 'php-fpm[0-9]*' | sort -V | tail -1)
fi
test -x "$fpm"
php -r 'exit(PHP_VERSION_ID >= 80100 && extension_loaded("curl") && extension_loaded("openssl") ? 0 : 1);'
if [[ -f "$source_dir/calamar-drive-service.json" ]]; then
  php -r '$j=json_decode(file_get_contents($argv[1]),true);exit(is_array($j)&&isset($j["private_key"],$j["client_email"])?0:1);' "$source_dir/calamar-drive-service.json"
fi

tmp=$(mktemp -d)
added=no
success=no
cleanup() {
  rm -rf -- "$tmp"
  if [[ "$success" != yes ]]; then
    if [[ "$added" == yes ]]; then
      sed -i '\|^include /etc/calamar-drive/nginx-location.conf;$|d' "$parent"
      nginx -t && systemctl reload nginx || true
    fi
    systemctl disable --now calamar-drive.service >/dev/null 2>&1 || true
    rm -f -- "$unit"
    systemctl daemon-reload || true
    # Keep private files for troubleshooting, never display their contents.
    echo 'La instalación no se activó. Se ha retirado la ruta de Nginx si se llegó a añadir. Revisa el error.' >&2
  fi
}
trap cleanup EXIT
for file in calamar-drive.php calamar-http-source.php; do
  curl -fsSL --retry 2 --max-time 60 "$raw/$file" -o "$tmp/$file"
  php -l "$tmp/$file"
done
id "$account" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$account"
install -d -o root -g "$account" -m 0750 "$app" "$app/public"
install -d -o root -g root -m 0755 "$conf"
install -m 0640 -o root -g "$account" "$tmp/"*.php "$app/public/"
install -m 0600 -o "$account" -g "$account" "$source_dir/calamar-drive-secret.php" "$app/"
install -m 0600 -o "$account" -g "$account" /dev/null "$app/calamar-drive-secret.php.lock"
install -d -o "$account" -g "$account" -m 0700 "$app/calamar-drive-hls" "$app/calamar-drive-auth-cache"
if [[ -f "$source_dir/calamar-drive-service.json" ]]; then
  install -m 0600 -o "$account" -g "$account" "$source_dir/calamar-drive-service.json" "$app/"
fi

cat > "$conf/php-fpm.conf" <<'FPM'
[global]
error_log = syslog
daemonize = no
[drive]
user = calamar-drive
group = calamar-drive
listen = /run/calamar-drive/php.sock
listen.owner = www-data
listen.group = www-data
listen.mode = 0600
pm = ondemand
pm.max_children = 8
pm.process_idle_timeout = 15s
pm.max_requests = 300
request_terminate_timeout = 0
clear_env = yes
security.limit_extensions = .php
php_admin_flag[display_errors] = off
php_admin_value[memory_limit] = 128M
php_admin_value[max_execution_time] = 0
FPM

cat > "$unit" <<UNIT
[Unit]
Description=Calamar TV - Drive video bridge (isolated PHP-FPM)
After=network.target
[Service]
Type=simple
ExecStart=$fpm --nodaemonize --fpm-config $conf/php-fpm.conf
RuntimeDirectory=calamar-drive
RuntimeDirectoryMode=0755
UMask=0077
Nice=5
CPUWeight=50
PrivateTmp=true
NoNewPrivileges=true
Restart=on-failure
[Install]
WantedBy=multi-user.target
UNIT

cat > "$conf/nginx-location.conf" <<'NGINX'
location = /calamar-drive.php {
    access_log off;
    if ($request_method !~ ^(GET|HEAD|OPTIONS)$) { return 405; }
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /opt/calamar-drive/public/calamar-drive.php;
    fastcgi_param CALAMAR_DRIVE_ORIGIN vps;
    fastcgi_pass unix:/run/calamar-drive/php.sock;
    fastcgi_buffering off;
    fastcgi_read_timeout 90s;
}
NGINX

"$fpm" --test --fpm-config "$conf/php-fpm.conf"
systemctl daemon-reload
systemctl enable --now calamar-drive.service
for attempt in {1..15}; do
  [[ -S /run/calamar-drive/php.sock ]] && break
  sleep 1
done
test -S /run/calamar-drive/php.sock
runuser -u "$account" -- php -r 'require $argv[1];exit(strlen(driveSecret())===32 && driveCompatReady()?0:1);' "$app/public/calamar-drive.php"

if grep -Fxq "$include" "$parent"; then
  echo 'Ya existe la inclusión Nginx de Drive. Se cancela.' >&2; exit 1
fi
printf '\n%s\n' "$include" >> "$parent"
added=yes
nginx -t
systemctl reload nginx
url=https://video.calamarmenciano.com/calamar-drive.php
curl -fsS --max-time 15 "$url?status=1" | php -r '$j=json_decode(stream_get_contents(STDIN),true); if(($j["ready"]??false)!==true)exit(1); echo "Drive VPS preparado. Lectura autorizada: ".(($j["drive_authorized"]??false)?"sí":"no").PHP_EOL;'
code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$url?id=invalid&v=invalid")
[[ "$code" == 403 ]] || { echo "La comprobación del token inválido devolvió HTTP $code." >&2; exit 1; }
success=yes
echo 'Instalación de prueba terminada. NO se ha cambiado el tráfico de producción.'
echo 'Prueba primero un vídeo propio ya existente cambiando solamente el dominio de su enlace firmado.'
echo 'Tras probar reproducción directa, avance y HLS, instala el PHP actualizado en cPanel.'
echo 'La redirección se activa únicamente creando calamar-drive-vps.enabled fuera de public_html.'
echo 'Para revertir la redirección, elimina ese archivo de cPanel.'
