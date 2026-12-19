#!/usr/bin/env python3
"""Download exact, reviewed Drive plan-reader sources and check or install them."""
import hashlib, os, subprocess, sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import build_opener, HTTPRedirectHandler
class Exact(HTTPRedirectHandler):
    def redirect_request(self,*args): return None
pins=[["hosting/calamar-drive-admin-plan.php","4c01162499c8cd3655751e3182bbdd666ceb212e","f7c533cea9b7ab3b88392bdda17e5c0197398bb056f76fadeaec6944659cd3ef"],["hosting/calamar-images.php","382f7df8712ce94e9f49098ab77a05dfd5aff286","7f7f5a34c6acfabd8a06c619645f99140cd2092d06569267d31e9a005b9e64e3"],["tools/install-drive-admin-plan.py","451ea7a39951f1b629d730ae24b5f6dd64318f0f","67d23e39fca5912cdd91e58eacdeb91b55439584f6d1ca995e02eb2216bd098a"]]
if len(sys.argv)!=2 or sys.argv[1] not in ('--check','--apply'):
    raise SystemExit('Specify --check or --apply.')
with TemporaryDirectory(prefix='calamar-plan-stage-',dir='/root') as tmp:
    for name, commit, sha in pins:
        url='https://raw.githubusercontent.com/djyuanyo/Calamar-TV/'+commit+'/'+name
        with build_opener(Exact).open(url,timeout=12) as res: data=res.read(1000001)
        if hashlib.sha256(data).hexdigest()!=sha: raise SystemExit('Invalid integrity of '+name)
        (Path(tmp)/Path(name).name).write_bytes(data)
    subprocess.run([sys.executable,str(Path(tmp)/'install-drive-admin-plan.py'),tmp,sys.argv[1]],check=True)
