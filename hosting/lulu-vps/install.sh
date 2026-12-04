#!/usr/bin/env bash
# Stage LuluStream playback on IONOS, without changing production URLs.
set -euo pipefail
umask 077
app=/opt/calamar-lulu
conf=/etc/calamar-lulu
unit=/etc/systemd/system/calamar-lulu.service
parent=/etc/calamar-acestream/nginx-location.conf
include="include $conf/nginx-location.conf;"
account=calamar-lulu
rev=287a9a3596849c76add33636fad5637942772c06
raw="https://raw.githubusercontent.com/djyuanyo/Calamar-TV/$rev/hosting"
[[ $(id -u) == 0 ]] || { echo 'Ejecuta como root.'; exit 1; }
[[ -f "$parent" ]] || { echo 'No se encontró la configuración esperada de Nginx. No se modificó nada.'; exit 1; }
[[ ! -e "$app" && ! -e "$conf" && ! -e "$unit" ]] || { echo 'Ya existe una instalación Lulu. No se sobrescribirá.'; exit 1; }
if nginx -T 2>/dev/null | grep -E 'location.*calamar-lulu\.php' >/dev/null; then
  echo 'Ya existe una ruta Lulu. No se modificará.'; exit 1
fi
fpm=/usr/sbin/php-fpm8.3
test -x "$fpm"
php -r 'exit(PHP_VERSION_ID>=80100 && extension_loaded("curl")?0:1);'
getent passwd www-data >/dev/null
nginx -t
tmp=$(mktemp -d)
added=no
success=no
cleanup() {
  rm -rf -- "$tmp"
  if [[ "$success" != yes ]]; then
    if [[ "$added" == yes ]]; then
      sed -i '\|^include /etc/calamar-lulu/nginx-location.conf;$|d' "$parent"
      nginx -t && systemctl reload nginx || true
    fi
    systemctl disable --now calamar-lulu.service >/dev/null 2>&1 || true
    rm -f -- "$unit"
    systemctl daemon-reload || true
    echo 'No se activó LuluStream. Los servicios existentes permanecen intactos; se conservan los nuevos archivos para diagnóstico.' >&2
  fi
}
trap cleanup EXIT
for file in calamar-lulu.php calamar-cast-audio.php; do
  curl -fsSL --retry 2 --max-time 60 "$raw/$file" -o "$tmp/$file"
  php -l "$tmp/$file"
done
id "$account" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$account"
install -d -o root -g "$account" -m 0750 "$app" "$app/public"
install -d -m 0755 "$conf"
install -m 0640 -o root -g "$account" "$tmp/"*.php "$app/public/"
# New manifests are signed here. Existing manifests stay on the hosting.
php -r 'echo "<?php return ".var_export(bin2hex(random_bytes(32)),true).";\n";' > "$tmp/secret"
install -o "$account" -g "$account" -m 0600 "$tmp/secret" "$app/calamar-lulu-secret.php"
cat > "$conf/php-fpm.conf" <<'FPM'
[global]
error_log = syslog
daemonize = no
[lulu]
user = calamar-lulu
group = calamar-lulu
listen = /run/calamar-lulu/php.sock
listen.owner = www-data
listen.group = www-data
listen.mode = 0600
pm = ondemand
pm.max_children = 12
pm.process_idle_timeout = 15s
pm.max_requests = 300
request_terminate_timeout = 330s
clear_env = yes
security.limit_extensions = .php
php_admin_flag[display_errors] = off
php_admin_value[memory_limit] = 128M
FPM
cat > "$unit" <<UNIT
[Unit]
Description=Calamar TV - LuluStream playback
After=network.target
[Service]
Type=simple
ExecStart=$fpm --nodaemonize --fpm-config $conf/php-fpm.conf
RuntimeDirectory=calamar-lulu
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
location = /calamar-lulu.php {
    access_log off;
    if ($request_method !~ ^(GET|OPTIONS)$) { return 405; }
    if ($arg_iptv_watch != "") { return 403; }
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /opt/calamar-lulu/public/calamar-lulu.php;
    fastcgi_param CALAMAR_LULU_ORIGIN vps;
    fastcgi_pass unix:/run/calamar-lulu/php.sock;
    fastcgi_buffering off;
    fastcgi_read_timeout 330s;
}
NGINX
"$fpm" --test --fpm-config "$conf/php-fpm.conf"
systemctl daemon-reload
systemctl enable --now calamar-lulu.service
for attempt in {1..15}; do
  [[ -S /run/calamar-lulu/php.sock ]] && break
  sleep 1
done
test -S /run/calamar-lulu/php.sock
printf '\n%s\n' "$include" >> "$parent"
added=yes
nginx -t
systemctl reload nginx
url=https://video.calamarmenciano.com/calamar-lulu.php
code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$url?code=invalid")
[[ "$code" == 400 ]] || { echo "Prueba de ruta: HTTP $code (esperado 400)."; exit 1; }
code=$(curl -sS --max-time 15 -o /dev/null -w '%{http_code}' "$url?seg=invalid&sig=invalid")
[[ "$code" == 403 ]] || { echo "Prueba de firma: HTTP $code (esperado 403)."; exit 1; }
success=yes
echo 'LuluStream VPS preparado para prueba. No se ha redirigido tráfico de producción.'
echo 'Prueba un vídeo propio con code=...&hls=1 en el nuevo dominio antes de activar la redirección.'
