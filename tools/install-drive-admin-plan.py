#!/usr/bin/env python3
"""Stage a single temporary read-only .es API; no storage or access-policy changes."""
import argparse, os, re, shutil, subprocess, tempfile, time
from pathlib import Path
from urllib.request import build_opener, HTTPRedirectHandler, Request
from urllib.error import HTTPError

CONF = Path('/etc/nginx/conf.d/calamar-video-es.conf')
DEST = Path('/etc/calamar-drive/nginx-drive-admin-plan.conf')
LINK = '    include /etc/calamar-drive/nginx-drive-admin-plan.conf;\n'
ANCHOR = '    include /etc/calamar-drive/nginx-drive-location.conf;\n'
APP = Path('/opt/calamar-drive')
NAMES = ('calamar-drive-admin-plan.php', 'calamar-images.php')
LOCATION = '''location = /calamar-drive-admin-plan.php {
    access_log off;
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /opt/calamar-drive/calamar-drive-admin-plan.php;
    fastcgi_param HTTP_AUTHORIZATION $http_authorization;
    fastcgi_pass unix:/run/calamar-drive/play.sock;
    fastcgi_read_timeout 30s;
}
'''
URL = 'https://video.calamarmenciano.es/calamar-drive-admin-plan.php'
ORIGIN = 'https://djyuanyo.github.io'

def atomic(path, content, mode):
    fd, name = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name + '.')
    try:
        with os.fdopen(fd, 'wb') as out:
            os.fchmod(out.fileno(), mode)
            out.write(content); out.flush(); os.fsync(out.fileno())
        os.replace(name, path)
    finally:
        if os.path.exists(name): os.unlink(name)

class Exact(HTTPRedirectHandler):
    def redirect_request(self, *args): return None

def request(method, origin, bearer=None):
    heads = {'Origin': origin}
    if bearer is not None: heads['Authorization'] = 'Bearer ' + bearer
    if method == 'OPTIONS':
        heads['Access-Control-Request-Method'] = 'GET'
        heads['Access-Control-Request-Headers'] = 'authorization'
    try: resp = build_opener(Exact).open(Request(URL, method=method, headers=heads), timeout=5)
    except HTTPError as exc: resp = exc
    with resp:
        return resp.status, resp.headers.get('Access-Control-Allow-Origin'), resp.headers.get('Access-Control-Allow-Headers','')

def probe():
    return (request('GET', ORIGIN)[:2] == (401,ORIGIN)
        and request('GET',ORIGIN,'invalid.token.value')[:2] == (401,ORIGIN)
        and request('GET','https://invalid.example')[:2] == (403,None)
        and request('OPTIONS',ORIGIN)[:2] == (204,ORIGIN)
        and 'authorization' in request('OPTIONS',ORIGIN)[2].lower())

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', type=Path)
    opt = parser.add_mutually_exclusive_group(required=True)
    opt.add_argument('--check', action='store_true')
    opt.add_argument('--apply', action='store_true')
    args=parser.parse_args()
    if os.geteuid() != 0: raise ValueError('Run as operator root.')
    previous=CONF.read_bytes()
    s=previous.decode()
    if s.count(ANCHOR) != 1 or LINK in s or 'server_name video.calamarmenciano.es;' not in s or DEST.exists():
        raise ValueError('Unexpected or already changed configuration.')
    if any((APP / n).exists() for n in NAMES): raise ValueError('Refusing to overwrite an existing PHP file.')
    for n in NAMES:
        p=args.stage/n
        if not p.is_file() or p.is_symlink(): raise ValueError('Invalid staging file.')
        subprocess.run(['php','-l',str(p)],check=True)
    if args.check:
        print('Checks passed. No changes were made.'); return
    mode=CONF.stat().st_mode & 0o777
    backup=Path(tempfile.mkdtemp(prefix='/root/calamar-drive-plan-backup-'))
    (backup/CONF.name).write_bytes(previous)
    os.chmod(backup/CONF.name,0o600)
    changed=[]
    try:
        for n in NAMES:
            p=APP/n; atomic(p,(args.stage/n).read_bytes(),0o644); changed.append(p)
        atomic(DEST,LOCATION.encode(),0o644); changed.append(DEST)
        atomic(CONF,s.replace(ANCHOR,ANCHOR+LINK).encode(),mode)
        subprocess.run(['nginx','-t'],check=True)
        subprocess.run(['systemctl','reload','nginx'],check=True)
        for _ in range(8):
            try:
                if probe(): break
            except OSError: pass
            time.sleep(2)
        else: raise RuntimeError('No valid external auth/CORS result.')
        print('Verified: 401 absent/invalid admin token, 403 foreign origin, 204 Pages preflight.')
        print('Rollback configuration:',backup/CONF.name)
    except BaseException:
        atomic(CONF,previous,mode)
        for p in reversed(changed): p.unlink(missing_ok=True)
        subprocess.run(['nginx','-t'],check=True)
        subprocess.run(['systemctl','reload','nginx'],check=True)
        raise

if __name__ == '__main__': main()
