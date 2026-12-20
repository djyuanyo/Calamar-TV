#!/usr/bin/env bash
# Disposable runtime smoke test, no production requests, writes or services.
set -euo pipefail
umask 077
revision=62b60f6937405aaaee96ee21d098c8f5e8607d9f
node_release=v24.24.0
test "$(uname -s)" = Linux || { echo "Ejecuta esta prueba en el VPS Linux."; exit 1; }
case "$(uname -m)" in
  x86_64) arch=x64; hash=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17 ;;
  aarch64) arch=arm64; hash=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31 ;;
  *) echo "Arquitectura no admitida."; exit 1 ;;
esac
d=$(mktemp -d /tmp/calamar-vod-smoke.XXXXXXXX)
cleanup() {
  if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf -- "$d"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir "$d/app" "$d/runtime" "$d/home"
archive="node-$node_release-linux-$arch.tar.xz"
fetch() { curl --fail --silent --show-error --proto '=https' --max-time 100 "$1" -o "$2"; }
echo "Preparando Node temporal en el VPS, sin cambiar el Node del sistema..."
fetch "https://nodejs.org/dist/$node_release/$archive" "$d/$archive"
printf '%s  %s\n' "$hash" "$d/$archive" | sha256sum --status -c
tar --no-same-owner -xJf "$d/$archive" --strip-components=1 -C "$d/runtime"
origin="https://raw.githubusercontent.com/djyuanyo/Calamar-TV/$revision/hosting/vod-session"
for name in package.json package-lock.json service.mjs gate.mjs registry.mjs drive-relay.mjs drive-manifest.mjs firebase-member.mjs; do
  fetch "$origin/$name" "$d/app/$name"
done
printf '{}\n' >"$d/registry.json"
bin="$d/runtime/bin"
(
  export HOME="$d/home"
  export PATH="$bin:/usr/bin:/bin"
  export npm_config_cache="$d/cache"
  cd "$d/app"
  npm ci --ignore-scripts --no-audit --fund=false >"$d/npm.log" 2>&1 || { echo "No se pudieron instalar las dependencias de prueba."; exit 1; }
)
# Ask the OS for a free local port; fail closed if the port is taken before the process starts.
port=$("$bin/node" -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
env -i HOME="$d/home" PATH="$bin:/usr/bin:/bin" CALAMAR_VOD_PORT="$port" CALAMAR_FIREBASE_PROJECT=calamar-fixture \
  CALAMAR_PRIVATE_VOD_REGISTRY="$d/registry.json" CALAMAR_INTERNAL_DRIVE_SOCKET="$d/stage.sock" \
  "$bin/node" "$d/app/service.mjs" >"$d/runtime.log" 2>&1 &
pid=$!
route="http://127.0.0.1:$port/vod-media/abcdefghijklmnopqrst"
code=000
for _ in {1..20}; do
  kill -0 "$pid" 2>/dev/null || { echo "No arrancó el servicio aislado."; exit 1; }
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$route/media" || true)
  [[ "$code" != 000 ]] && break
  sleep 0.25
done
get_status() { curl -sS -o /dev/null -w '%{http_code}' --max-time 3 "$@"; }
[[ "$code" == 401 ]]
[[ $(get_status -I "$route/manifest.m3u8") == 401 ]]
[[ $(get_status -H 'Range: bytes=0-15' "$route/segment/0.ts") == 401 ]]
[[ $(get_status "$route/media?token=fake") == 404 ]]
echo "OK: servicio aislado activo; vídeo, manifiesto y fragmento rechazados sin sesión."
echo "IPTV, Drive existente y catálogo no modificados."
