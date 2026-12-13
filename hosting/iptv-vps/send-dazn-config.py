#!/usr/bin/env python3
"""Run only on the Calamar TV VPS to copy the approved channel's source data to its own host."""
import getpass
import ipaddress
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

KEYS = (
    '2d4cc9ba42d97859ceeb9fad6a8b1466',
    '91443272e64472b50e411aade059cb08',
    'b3701801c00dce53ba428da160a9838a',
    'cbc6744f0c6fd75e6943ee1edc294f80',
)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def available(u):
    if not isinstance(u, str) or len(u) > 2048 or any(c in u for c in '\r\n'):
        return False
    try:
        x = urllib.parse.urlsplit(u)
        host = x.hostname or ''
        if x.scheme.lower() not in ('http','https') or not host or x.username is not None or x.fragment:
            return False
        if host in ('localhost','calamartv.b-cdn.net','31.70.171.144') or re.search(r'(?:^|\.)calamarmenciano\.(com|es)$',host):
            return False
        try:
            if not ipaddress.ip_address(host).is_global:
                return False
        except ValueError:
            pass
        return bool(re.search(r'\.ts$',x.path,re.I) or re.fullmatch(r'/(?:live/)?[^/]+/[^/]+/\d+',x.path))
    except ValueError:
        return False

def main():
    if len(sys.argv)!=2 or not re.fullmatch(r'calamar-dazn-config-[a-f0-9]{12}\.php',sys.argv[1]):
        sys.exit('Nombre de instalador no válido.')
    out={}
    for path in ['/var/lib/calamar-iptv-vps/registered.json','/etc/calamar-iptv-vps/sources.json']:
        p=Path(path)
        if p.is_file():
            index=json.loads(p.read_bytes())
            out.update({k:index[k] for k in KEYS if k in index and available(index[k])})
    if not out:
        sys.exit('No se encontró una fuente MPEG-TS compatible en el VPS.')
    print(f'Encontradas {len(out)} fuentes compatibles, direcciones ocultas.',flush=True)
    secret=getpass.getpass('Clave temporal del instalador: ')
    if not re.fullmatch(r'[a-f0-9]{48}',secret):
        sys.exit('Clave no válida.')
    payload={'sources':out}
    drive_file=Path('/opt/calamar-drive/calamar-drive-secret.php')
    if drive_file.is_file():
        value=re.fullmatch(r"<\?php\s+return\s+'([a-f0-9]{64})';\s*",drive_file.read_text())
        if value:
            payload['driveKey']=value[1]
    req=urllib.request.Request('https://calamarmenciano.es/'+sys.argv[1],data=json.dumps(payload).encode(),headers={'Content-Type':'application/json','X-Calamar-Setup':secret},method='POST')
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=12) as res:
            result=json.load(res)
            if result.get('ok') is True and result.get('configured')==len(out):
                print(f'OK: {len(out)} fuentes configuradas en el hosting, límite inicial {result.get("maxViewers")}. Clave de enlaces Drive copiada: {result.get("driveKeyCopied") is True}.')
            else: sys.exit('El hosting devolvió una confirmación diferente de la esperada.')
    except urllib.error.HTTPError as ex:
        try: reason=json.loads(ex.read(1024)).get('reason','')
        except Exception: reason=''
        if reason not in ('formato','origen','complete','drive_symlink','drive_key_mismatch','configuration_written','drive_key_write'): reason=''
        sys.exit(f'El hosting no confirmó la configuración (HTTP {ex.code} {reason}). No se imprimieron las fuentes.')
    except (OSError,ValueError):
        sys.exit('No se pudo verificar la configuración. No se imprimieron las fuentes.')

if __name__=='__main__': main()
