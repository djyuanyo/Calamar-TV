#!/usr/bin/env python3
"""Move the returned public Calamar IPTV registration URL to .es; no registry data changes."""
import argparse, os, re, stat, subprocess, tempfile, time
from pathlib import Path

SERVICE = "calamar-iptv-vps.service"
APP = Path("/opt/calamar-iptv-vps")
FILE = APP / "register.mjs"
HOST = "video.calamarmenciano.es"
OLD = "const hlsOrigin = 'https://video.calamarmenciano.com';"
NEW = "const hlsOrigin = 'https://video.calamarmenciano.es';"
EXPRESSION = '`${hlsOrigin}/iptv-hls/${key}/index.m3u8`'

def run(*args, input=None, timeout=20):
    return subprocess.run(args, input=input, text=True, capture_output=True, check=True, timeout=timeout).stdout

def plan(source):
    if source.count(EXPRESSION)!=1 or source.count("hlsOrigin")!=2:
        raise ValueError("Unexpected registry origin consumers.")
    if source.count(NEW)==1 and OLD not in source:
        return source
    if source.count(OLD)!=1 or NEW in source:
        raise ValueError("Existing registry origin does not exactly match.")
    return source.replace(OLD, NEW, 1)

def verify_unit():
    active = run("systemctl", "show", "--property=ExecStart", "--value", SERVICE)
    if active.count("/opt/calamar-iptv-vps/hls.mjs") != 1 or not re.search(r"argv\[\]=/usr/bin/node\s+/opt/calamar-iptv-vps/hls\.mjs(?:\s|;)", active):
        raise ValueError("Service is not running the expected HLS entry point.")
    if not re.search(r"""(?m)^import\s+\{\s*createRegistry\s*\}\s+from\s+['"]\./register\.mjs['"];""",
                     (APP/"hls.mjs").read_text(encoding="utf-8")):
        raise ValueError("HLS entry point does not import the expected registry.")
    run("systemctl", "is-active", "--quiet", SERVICE)

def probe(route, method, https=False):
    base = "https://"+HOST if https else "http://127.0.0.1:6883"
    args = ["curl", "--silent", "--show-error", "--noproxy", "*", "--max-time", "3",
       "--output", "/dev/null", "--dump-header", "-", "--write-out", "%{http_code}",
       "--request", method, base+"/iptv-hls/"+route]
    if https:
        args += ["--resolve", HOST+":443:127.0.0.1", "--header", "Origin: https://djyuanyo.github.io"]
    if method=="OPTIONS":
        args += ["--header","Access-Control-Request-Method: POST",
                 "--header","Access-Control-Request-Headers: authorization,content-type"]
    elif method=="POST":
        args += ["--header","Content-Type: application/json", "--data","{}"]
    output = run(*args, timeout=5)
    status = output.splitlines()[-1]
    if https and method=="OPTIONS" and status=="204":
        if not re.search(r"(?im)^access-control-allow-origin:\s*https://djyuanyo\.github\.io\s*$", output):
            raise ValueError("HTTPS preflight lacks Pages CORS.")
        if not re.search(r"(?im)^access-control-allow-headers:.*\bauthorization\b", output):
            raise ValueError("HTTPS preflight lacks Authorization CORS.")
    return status

def verify_routes():
    for path in ("register", "original"):
        for https in (False, True):
            for method, expected in (("OPTIONS","204"), ("POST","401")):
                status = probe(path, method, https)
                print(("HTTPS" if https else "loopback"), path, method, status, flush=True)
                if status != expected:
                    raise ValueError("Unexpected registry authorization or CORS status.")

def place(data, original):
    fd, filename = tempfile.mkstemp(prefix=".calamar-register-", dir=APP)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            os.fchown(file.fileno(), original.st_uid, original.st_gid)
            os.fchmod(file.fileno(), stat.S_IMODE(original.st_mode))
            file.write(data)
            file.flush()
            os.fsync(file.fileno())
        os.replace(filename, FILE)
    finally:
        if os.path.exists(filename):
            os.unlink(filename)

def restart():
    run("systemctl", "restart", SERVICE, timeout=40)
    for delay in (.25, .5, 1, 2, 4):
        try:
            if probe("register", "OPTIONS") == "204":
                return
        except subprocess.SubprocessError:
            pass
        time.sleep(delay)
    if probe("register", "OPTIONS") != "204":
        raise ValueError("Registry did not become ready after restart.")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="Inspect only; the default.")
    modes.add_argument("--apply", action="store_true", help="Change only public origin and restart IPTV.")
    args = parser.parse_args()
    original = FILE.lstat()
    if not stat.S_ISREG(original.st_mode):
        raise ValueError("Registry module is not a regular file.")
    existing = FILE.read_text(encoding="utf-8")
    updated = plan(existing)
    run("/usr/bin/node", "--input-type=module", "--check", input=updated)
    verify_unit()
    verify_routes()
    if updated == existing:
        print("Already configured; no service restart.")
        return
    if not args.apply:
        print("Check passed; no changes or restart. --apply restarts IPTV and may interrupt open streams.")
        return
    backup = Path(tempfile.mkdtemp(prefix="calamar-register-backup-", dir="/root")) / FILE.name
    fd = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        file.write(existing)
        file.flush()
        os.fsync(file.fileno())
    print("Private rollback copy:", backup, flush=True)
    if FILE.read_text(encoding="utf-8") != existing:
        raise ValueError("Registry changed during preflight.")
    place(updated, original)
    try:
        restart()
        verify_routes()
    except BaseException:
        place(existing, original)
        restart()
        verify_routes()
        print("Validation failed; previous module restored and service restarted.")
        raise
    print("Registry now returns the .es URL; existing channel keys and data were not migrated.")

if __name__=="__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit("Stopped: " + type(error).__name__ + (": " + str(error) if isinstance(error, ValueError) else ""))
