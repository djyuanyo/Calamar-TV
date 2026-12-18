#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
[[ $(id -u) == 0 ]] || { echo 'Ejecuta este instalador como root.' >&2; exit 1; }
/usr/bin/node -e 'if (Number(process.versions.node.split(".")[0]) < 20) process.exit(1)' || {
  echo 'Se necesita Node.js 20 o posterior en /usr/bin/node.' >&2; exit 1;
}
key=/etc/calamar-report-push/firebase.json
[[ -s $key ]] || { echo "Falta la credencial privada en $key." >&2; exit 1; }
chown root:root "$key"
chmod 600 "$key"
/usr/bin/node -e 'const k=require(process.argv[1]); if(k.type!=="service_account" || k.project_id!=="menciamedia") process.exit(1)' "$key"
app=/opt/calamar-report-push
install -d -m 755 "$app"
install -m 644 package*.json service.mjs worker.mjs rollout.mjs catalog.mjs "$app/"
(cd "$app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
install -m 644 calamar-report-push.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable calamar-report-push.service
systemctl restart calamar-report-push.service
systemctl --no-pager status calamar-report-push.service
