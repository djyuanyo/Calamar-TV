#!/usr/bin/env bash
# Run on the existing Calamar TV VPS. Adds only the new video virtual host.
set -Eeuo pipefail

domain=video.calamarmenciano.es
old=video.calamarmenciano.com
key=5bd86e0b4ce4f713518c01f7809af3d0
conf=/etc/nginx/conf.d/calamar-video-es.conf
webroot=/var/www/calamar-video-acme
route=/etc/calamar-iptv-vps/nginx-location.conf
cert="/etc/letsencrypt/live/$domain"

if (( EUID != 0 )); then echo 'Ejecuta este script como root en el VPS.' >&2; exit 1; fi
for bin in curl nginx certbot systemctl getent awk grep mktemp; do
    command -v "$bin" >/dev/null || { echo "Falta $bin. No se ha modificado Nginx." >&2; exit 1; }
done
[[ -d /etc/nginx/conf.d && -f "$route" ]] || { echo 'No se encontró la configuración IPTV esperada.' >&2; exit 1; }
systemctl is-active --quiet nginx
systemctl is-active --quiet calamar-iptv-vps.service
config=$(nginx -T 2>&1) || { echo 'La configuración actual de Nginx no pasa su prueba.' >&2; exit 1; }
for host in "$old" "$domain"; do
    mapfile -t ips < <(getent ahostsv4 "$host" | awk '!seen[$1]++ {print $1}')
    [[ ${#ips[@]} == 1 && ${ips[0]} == 31.70.171.144 ]] || {
        printf 'El DNS de %s aún no coincide con la IP del VPS. No se ha modificado Nginx.\n' "$host" >&2
        exit 1
    }
done
if [[ -e "$conf" || -L "$conf" ]] || grep -Eq '^[[:space:]]*server_name[[:space:]].*video\.calamarmenciano\.es([[:space:];]|$)' <<<"$config"; then
    echo 'El subdominio ya figura en Nginx. No se ha sobrescrito.' >&2
    exit 1
fi
default_origin='https://djyuanyo.github.io'
test_path="/iptv-hls/$key/index.m3u8"
local_ip=$(hostname -I | awk '{print $1}')
[[ -n "$local_ip" ]]
backend=$(curl --silent --show-error --noproxy '*' --max-time 4 -o /dev/null -w '%{http_code}' \
    -X OPTIONS -H "Origin: $default_origin" "http://127.0.0.1:6883$test_path")
[[ "$backend" == 204 ]] || { echo "El servicio de vídeo no confirmó el canal de prueba (HTTP $backend)." >&2; exit 1; }

install -d -m 0755 "$webroot/.well-known/acme-challenge"
tmp=$(mktemp /etc/nginx/conf.d/.calamar-video-es.XXXXXX)
challenge=''
changed=0
cleanup() {
    local rc=$?
    [[ -z "$challenge" ]] || rm -f -- "$challenge"
    rm -f -- "$tmp"
    if (( rc != 0 && changed == 1 )); then
        rm -f -- "$conf"
        if nginx -t; then systemctl reload nginx; fi
        printf 'No se activó el .es. Se retiró únicamente su configuración; el .com no se modificó.\n' >&2
    fi
}
trap cleanup EXIT

cat > "$tmp" <<EOF
server {
    listen 80;
    server_name $domain;
    location ^~ /.well-known/acme-challenge/ { root $webroot; }
    location / { return 404; }
}
EOF
chmod 0644 "$tmp"
cp -- "$tmp" "$conf"
changed=1
nginx -t
systemctl reload nginx
challenge=$(mktemp "$webroot/.well-known/acme-challenge/calamar-es-check.XXXXXX")
printf 'calamar-video-es' > "$challenge"
chmod 0644 "$challenge"
result=$(curl --fail --silent --show-error --noproxy '*' --max-time 7 \
    --resolve "$domain:80:$local_ip" "http://$domain/.well-known/acme-challenge/${challenge##*/}")
[[ "$result" == calamar-video-es ]]
rm -f -- "$challenge"
challenge=''
if [[ ! -r "$cert/fullchain.pem" || ! -r "$cert/privkey.pem" ]]; then
    certbot certonly --non-interactive --webroot -w "$webroot" --cert-name "$domain" -d "$domain"
fi

cat > "$tmp" <<EOF
server {
    listen 80;
    server_name $domain;
    location ^~ /.well-known/acme-challenge/ { root $webroot; }
    location / { return 301 https://$domain\$request_uri; }
}
server {
    listen 443 ssl;
    server_name $domain;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    include $route;
    location / { return 404; }
}
EOF
cp -- "$tmp" "$conf"
nginx -t
systemctl reload nginx
headers=$(curl --fail --silent --show-error --noproxy '*' --max-time 8 \
    --resolve "$domain:443:$local_ip" -X OPTIONS -H "Origin: $default_origin" -D - -o /dev/null "https://$domain$test_path")
grep -Fqi "Access-Control-Allow-Origin: $default_origin" <<<"$headers"
# A renewal must reload Nginx after the certificate is replaced.
install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
reload_hook=/etc/letsencrypt/renewal-hooks/deploy/calamar-video-es-reload
if [[ ! -e "$reload_hook" && ! -L "$reload_hook" ]]; then
    printf '#!/bin/sh\nnginx -t && systemctl reload nginx\n' > "$reload_hook"
    chmod 0755 "$reload_hook"
fi
changed=0
printf 'OK: https://%s responde con HTTPS y permite la reproducción desde Calamar TV.\n' "$domain"
printf 'El .com sigue activo. Falta probar una reproducción completa antes de publicar la web.\n'
