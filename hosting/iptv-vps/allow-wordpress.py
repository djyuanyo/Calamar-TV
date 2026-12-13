#!/usr/bin/env python3
"""Activa HLS para el WordPress de Calamar Menciano. Ejecutar en el VPS como root."""
import hashlib
import http.client
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

FILE = Path('/opt/calamar-iptv-vps/hls.mjs')
SERVICE = 'calamar-iptv-vps.service'
SITES = ('https://calamarmenciano.es', 'https://www.calamarmenciano.es')
BEFORE = '9dc1abb2cc45b40c758b31ba7187c409926b3773a7c488c57f42c9bc3a5b100a'
AFTER = 'fdcd237835b4523b987c0ea6cf7fd1e2a5a72e76739664a9dd56d701d1dca314'
OLD = '    if (origin && !origins.has(origin)) return reply(res, 403);'
NEW = """    // WordPress only needs the HLS playlists and segments, not the service APIs.
    if (origin && !origins.has(origin) && !(wordpressPlayback.has(origin)
        && ['GET', 'HEAD', 'OPTIONS'].includes(req.method) && route.test(req.url.split('?', 1)[0]))) {
      return reply(res, 403);
    }"""
DECL = "const wordpressPlayback = new Set(['https://calamarmenciano.es', 'https://www.calamarmenciano.es']);"
ROUTE = r"const route = /^\/iptv-hls\/([a-f0-9]{32})\/(index\.m3u8|seg[0-9]{1,16}\.ts)$/;"

def candidate(raw):
    source = raw.decode('utf-8')
    if source.count(DECL) == 1 and source.count(NEW) == 1:
        return raw
    if (source.count(OLD) != 1 or source.count(ROUTE) != 1 or
            'wordpressPlayback' in source or source.count('const sampleBytes =') != 1 or
            'const origin = req.headers.origin;' not in source):
        raise ValueError('Versión diferente. No se ha modificado el archivo.')
    new = source.replace('const sampleBytes =', DECL + '\nconst sampleBytes =', 1).replace(OLD, NEW, 1).encode()
    if hashlib.sha256(raw).hexdigest() == BEFORE and hashlib.sha256(new).hexdigest() != AFTER:
        raise ValueError('El cambio no coincide con la versión probada.')
    return new

def request(path, origin):
    conn = http.client.HTTPConnection('127.0.0.1', 6883, timeout=2)
    try:
        conn.request('OPTIONS', '/iptv-hls/' + path, headers={'Origin': origin, 'Access-Control-Request-Method': 'GET'})
        res = conn.getresponse()
        return res.status, res.getheader('Access-Control-Allow-Origin')
    finally:
        conn.close()

def check(key):
    for origin in SITES:
        for name in ('index.m3u8', 'seg1.ts'):
            status, allow = request(key + '/' + name, origin)
            if status not in (204, 404) or allow != origin:
                raise RuntimeError('No se pudo validar ' + origin + ' HTTP ' + str(status))
        if request('presence', origin)[0] != 403:
            raise RuntimeError('La regla de acceso no está limitada al vídeo.')
    if request(key + '/index.m3u8', 'https://ejemplo.invalid')[0] != 403:
        raise RuntimeError('Falló la prueba de origen no autorizado.')
    return request(key + '/index.m3u8', SITES[0])[0]

def restart():
    subprocess.run(['systemctl', 'restart', SERVICE], check=True)

def main(key):
    if os.geteuid() != 0:
        raise ValueError('Ejecuta el comando con sudo o como root.')
    if not re.fullmatch('[a-f0-9]{32}', key):
        raise ValueError('Identificador de prueba no válido.')
    if not FILE.is_file() or FILE.is_symlink():
        raise ValueError('No se reconoce la instalación del VPS.')
    subprocess.run(['systemctl', 'is-active', '--quiet', SERVICE], check=True)
    raw = FILE.read_bytes()
    new = candidate(raw)
    if new != raw:
        with tempfile.TemporaryDirectory(dir=FILE.parent) as tmp:
            stage = Path(tmp) / 'hls.mjs'
            stage.write_bytes(new)
            meta = FILE.stat()
            os.chown(stage, meta.st_uid, meta.st_gid)
            shutil.copymode(FILE, stage)
            subprocess.run(['node', '--check', str(stage)], check=True)
            backup = FILE.with_name('hls.mjs.bak-' + str(time.time_ns()))
            if FILE.read_bytes() != raw:
                raise ValueError('Se ha detectado otro cambio. Vuelve a intentarlo.')
            os.link(FILE, backup)
            print('Copia guardada en', backup, flush=True)
            os.replace(stage, FILE)
            try:
                restart()
                for attempt in range(25):
                    try:
                        status = check(key)
                        break
                    except OSError:
                        if attempt == 24:
                            raise
                        time.sleep(0.4)
                subprocess.run(['systemctl', 'is-active', '--quiet', SERVICE], check=True)
            except BaseException:
                os.link(backup, stage)
                os.replace(stage, FILE)
                print('Restaurado el archivo original. Reiniciando el servicio.', flush=True)
                restart()
                raise
    else:
        status = check(key)
        print('El cambio ya estaba instalado.')
    print('OK: HLS autorizado para el .es con y sin www.')
    if status == 404:
        print('Aviso: el canal de prueba no está registrado en este VPS (404).')
    else:
        print('Canal registrado. Comprueba el vídeo en la ficha de un partido.')

if __name__ == '__main__':
    try:
        main(sys.argv[1] if len(sys.argv) == 2 else '0' * 32)
    except Exception as exc:
        sys.exit('Error: ' + str(exc))
