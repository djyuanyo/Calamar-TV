#!/usr/bin/env python3
"""Add the authenticated Calamar metrics route to the known .es nginx TLS vhost."""
import argparse, os, re, stat, subprocess, tempfile, time
from pathlib import Path

HOST = "video.calamarmenciano.es"
CONF = Path("/etc/nginx/conf.d/calamar-video-es.conf")
SOURCE = Path("/etc/calamar-acestream/nginx-register.conf")
ANCHOR = "    include /etc/calamar-drive/nginx-drive-location.conf;\n"
ROUTE = """    location = /ace-metrics {
        access_log off;
        proxy_read_timeout 9s;
        proxy_pass http://127.0.0.1:6881;
    }
"""

def plan(config, source):
    routes = re.findall(r"(?m)^\s*location = /ace-metrics \{\n([^{}]+)\n\s*\}", source)
    expected = ["access_log off;", "proxy_read_timeout 9s;", "proxy_pass http://127.0.0.1:6881;"]
    if len(routes) != 1 or [x.strip() for x in routes[0].strip().splitlines()] != expected:
        raise ValueError("Existing metrics proxy does not match expected safety settings.")
    if config.count(ANCHOR) != 1:
        raise ValueError("Expected unique Drive include not found.")
    before = config.split(ANCHOR, 1)[0]
    server = re.split(r"(?m)^\s*server\s*\{\s*$", before)[-1]
    if server == before or "}" in server or "{" in server:
        raise ValueError("Drive include is not at the expected server level.")
    if not re.search(r"(?m)^\s*server_name\s+video\.calamarmenciano\.es;\s*$", server):
        raise ValueError("Unexpected server_name.")
    if not re.search(r"(?m)^\s*listen\s+(?:\S+:)?443 ssl(?:\s+[^;]+)?;\s*$", server):
        raise ValueError("Expected SSL listener not found.")
    if config.count(ROUTE) == 1 and config.count("/ace-metrics") == 1 and ANCHOR+ROUTE in config:
        return config
    if "/ace-metrics" in config:
        raise ValueError("An existing non-matching metrics route must be reviewed manually.")
    return config.replace(ANCHOR, ANCHOR+ROUTE, 1)

def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=25)

def probe(url, tls=False, options=False, invalid=False):
    args = ["curl", "--silent", "--show-error", "--noproxy", "*", "--max-time", "8",
            "--output", "/dev/null", "--dump-header", "-", "--write-out", "%{http_code}", url]
    if tls:
        args += ["--resolve", HOST+":443:127.0.0.1", "--header", "Origin: https://djyuanyo.github.io"]
    if options:
        args += ["--request", "OPTIONS", "--header", "Access-Control-Request-Method: GET",
                 "--header", "Access-Control-Request-Headers: Authorization"]
    if invalid:
        args += ["--header", "Authorization: Bearer e30.e30.invalid"]
    response = subprocess.run(args, check=True, capture_output=True, text=True, timeout=12).stdout
    status = response.splitlines()[-1]
    if options and (status != "204" or "access-control-allow-origin: https://djyuanyo.github.io" not in response.lower()
                    or not re.search(r"(?im)^access-control-allow-headers:.*\bauthorization\b", response)):
        raise ValueError("HTTPS preflight HTTP "+status+"; expected 204 and Pages Authorization CORS.")
    return status

def replace(text, original):
    fd, name = tempfile.mkstemp(prefix=".calamar-metrics-", dir=CONF.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            os.fchown(file.fileno(), original.st_uid, original.st_gid)
            os.fchmod(file.fileno(), stat.S_IMODE(original.st_mode))
            file.write(text)
            file.flush()
            os.fsync(file.fileno())
        os.replace(name, CONF)
    finally:
        if os.path.exists(name):
            os.unlink(name)

def verify_https():
    url = "https://"+HOST+"/ace-metrics"
    def checked_status(**kwargs):
        status = probe(url, tls=True, **kwargs)
        for delay in (.25, .5, 1, 2, 4):
            if status != "404":
                break
            time.sleep(delay)
            status = probe(url, tls=True, **kwargs)
        return status
    anonymous = checked_status()
    print("HTTPS anonymous HTTP", anonymous, flush=True)
    if anonymous != "401":
        raise ValueError("HTTPS anonymous metrics must return 401.")
    invalid = checked_status(invalid=True)
    print("HTTPS invalid bearer HTTP", invalid, flush=True)
    if invalid != "401":
        raise ValueError("HTTPS metrics must reject the invalid bearer.")
    print("HTTPS Pages preflight HTTP", probe(url, tls=True, options=True), flush=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="Inspect only; the default.")
    modes.add_argument("--apply", action="store_true", help="Apply the one-route patch.")
    args = parser.parse_args()
    original = CONF.lstat()
    if not stat.S_ISREG(original.st_mode):
        raise ValueError("The vhost must be a regular file, not a symlink.")
    existing = CONF.read_text(encoding="utf-8")
    updated = plan(existing, SOURCE.read_text(encoding="utf-8"))
    run("systemctl", "is-active", "--quiet", "calamar-ace-registry")
    run("nginx", "-t")
    if probe("http://127.0.0.1:6881/ace-metrics") != "401":
        raise ValueError("Loopback metrics is not protected (expected 401).")
    if updated == existing:
        verify_https()
        print("Already installed: authentication and Pages CORS verified.")
        return
    if probe("https://"+HOST+"/ace-metrics", tls=True) != "404":
        raise ValueError("Existing HTTPS metrics behavior differs from the expected 404.")
    if not args.apply:
        print("Check passed. No changes were made.")
        return
    backup = Path(tempfile.mkdtemp(prefix="calamar-metrics-backup-", dir="/root")) / CONF.name
    fd = os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as file:
        file.write(existing)
        file.flush()
        os.fsync(file.fileno())
    print("Private rollback copy:", backup, flush=True)
    if CONF.read_text(encoding="utf-8") != existing:
        raise ValueError("Vhost changed during preflight; refusing to overwrite it.")
    replace(updated, original)
    try:
        run("nginx", "-t")
        run("systemctl", "reload", "nginx")
        verify_https()
    except BaseException:
        replace(existing, original)
        run("nginx", "-t")
        run("systemctl", "reload", "nginx")
        print("Validation failed; previous vhost restored and reloaded.")
        raise
    print("Installed only /ace-metrics: 401 without valid auth, Pages CORS verified.")

if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        raise SystemExit("Stopped: " + type(error).__name__ + (": " + str(error) if isinstance(error, ValueError) else ""))
