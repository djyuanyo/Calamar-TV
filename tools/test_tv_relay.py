"""The IPTV relay: one provider connection per channel shared by every viewer, joined seamlessly."""
import base64
import http.server
import json
import os
import pathlib
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
PHP = ROOT / 'hosting/calamar-tv-relay.php'


def packet(pcr=None, key=False, tag=0, pid=256, start=None):
    """A 188-byte TS packet; tag marks it so the test can tell packets apart. Keyframes start a unit."""
    start = key if start is None else start
    head = bytes([0x47, (0x40 if start else 0) | (pid >> 8), pid & 0xff, 0x30])
    flags = (0x10 if pcr is not None else 0) | (0x40 if key else 0)
    field = bytes([flags])
    if pcr is not None:
        base = int(pcr * 90000)
        field += bytes([(base >> 25) & 0xff, (base >> 17) & 0xff, (base >> 9) & 0xff, (base >> 1) & 0xff, ((base & 1) << 7) | 0x7e, 0])
    body = bytes([len(field)]) + field
    return head + body + bytes([tag]) * (184 - len(body))


def pcrs(data):
    out = []
    for i in range(0, len(data) - 187, 188):
        p = data[i:i + 188]
        if p[0] == 0x47 and p[3] & 0x20 and p[4] >= 7 and p[5] & 0x10:
            out.append(((p[6] << 25) | (p[7] << 17) | (p[8] << 9) | (p[9] << 1) | (p[10] >> 7)) / 90000)
    return out


@unittest.skipUnless(shutil.which('php'), 'Requires PHP CLI')
class SpliceTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which('php'), 'Requires PHP CLI')
    def test_cast_uses_es_for_output_input_and_tls_in_every_mode(self):
        php = ROOT / 'hosting/calamar-cast.php'
        code = ("define('CALAMAR_CAST_TEST_ONLY', true); require $argv[1]; "
                "echo json_encode([CAST_PUBLIC_URL, array_map("
                "fn($mode) => castArguments('ffmpeg', 'https://example.invalid/fixture.ts', "
                "'/fixture', 'synthetic-worker', $mode), ['encode', 'copy', 'probe'])]);")
        output, modes = json.loads(subprocess.check_output(['php', '-r', code, str(php)]))
        self.assertEqual(output, 'https://calamarmenciano.es/calamar-cast.php')
        for mode, args in zip(('encode', 'copy', 'probe'), modes):
            with self.subTest(mode=mode):
                self.assertEqual(args[args.index('-i') + 1],
                                 'https://calamarmenciano.es/calamar-tv-relay.php?stream=1')
                self.assertEqual(args[args.index('-tls_verify') + 1], '1')
                self.assertEqual(args[args.index('-verifyhost') + 1], 'calamarmenciano.es')
                headers = args[args.index('-headers') + 1]
                self.assertIn('X-Calamar-Source: ' + base64.b64encode(
                    b'https://example.invalid/fixture.ts').decode(), headers)
                self.assertEqual('X-Calamar-Worker: synthetic-worker' in headers, mode != 'probe')

    def test_overflow_requires_opt_in_and_bounds_concurrent_connections(self):
        key = 'a' * 32
        same_vps = 'b' * 32
        new_vps = 'd' * 32
        new_bare = 'e' * 32
        new_dns_fqdn = 'f' * 32
        legacy_bare_fqdn = '8' * 32
        cdn_fqdn = '9' * 32
        despite_suffix = '1' * 32
        despite_prefix = '2' * 32
        with tempfile.TemporaryDirectory() as folder:
            config = {'maxViewers': 1, 'sources': {
                key: 'https://media.example/live.ts',
                same_vps: 'https://video.calamarmenciano.com/live.ts',
                new_vps: 'https://video.calamarmenciano.es/live.ts',
                new_bare: 'https://calamarmenciano.es/live.ts',
                new_dns_fqdn: 'https://video.calamarmenciano.es./live.ts',
                legacy_bare_fqdn: 'https://calamarmenciano.com./live.ts',
                cdn_fqdn: 'https://calamartv.b-cdn.net./live.ts',
                despite_suffix: 'https://video.calamarmenciano.es.example.org/live.ts',
                despite_prefix: 'https://notcalamarmenciano.es/live.ts',
            }}
            (pathlib.Path(folder) / 'overflow.json').write_text(json.dumps(config))
            program = ('define("CALAMAR_RELAY_TEST_ONLY", true); require ' + json.dumps(str(PHP)) + ';'
                       '$ready=relayBackupConfig(str_repeat("a",32));'
                       '$sameVps=relayBackupConfig(str_repeat("b",32));'
                       '$missing=relayBackupConfig(str_repeat("c",32));'
                       '$vpsEs=relayBackupConfig(str_repeat("d",32));'
                       '$bareEs=relayBackupConfig(str_repeat("e",32));'
                       '$fqdnEs=relayBackupConfig(str_repeat("f",32));'
                       '$bareCom=relayBackupConfig(str_repeat("8",32));'
                       '$cdn=relayBackupConfig(str_repeat("9",32));'
                       '$suffix=relayBackupConfig(str_repeat("1",32));'
                       '$prefix=relayBackupConfig(str_repeat("2",32));'
                       '$slot=relayBackupSlot($ready[1],$ready[2]);'
                       '$full=relayBackupSlot($ready[1],$ready[2]);'
                       'fclose($slot); $free=relayBackupSlot($ready[1],$ready[2]);'
                       'echo json_encode([$ready[0]!==null,$sameVps[0],$missing[0],$vpsEs[0],$bareEs[0],$fqdnEs[0],$bareCom[0],$cdn[0],$suffix[0]!==null,$prefix[0]!==null,$full,is_resource($free),relayAdmissionEndpoint(str_repeat("a",32))]);')
            result = subprocess.check_output(['php', '-r', program], text=True,
                env={**os.environ, 'CALAMAR_IPTV_STATE': folder})
        self.assertEqual(json.loads(result), [True, None, None, None, None, None, None, None, True, True, None, True,
                                             f"https://video.calamarmenciano.es/iptv-hls/{key}/index.m3u8?admission=1"])

    def test_public_endpoint_accepts_iptv_without_missing_validator(self):
        # Exercise relayMain, not only the splice helpers: the version endpoint never called
        # tsSourceAllowed, so it could look healthy while every playback returned HTTP 500.
        program = ('$_SERVER["REQUEST_METHOD"]="GET"; $_GET["stream"]=1;'
                   '$_SERVER["HTTP_X_CALAMAR_SOURCE"]=base64_encode("http://127.0.0.1/user/pass/256");'
                   'require ' + json.dumps(str(PHP)) + ';')
        response = subprocess.run(['php', '-r', program], capture_output=True, text=True, check=True)
        self.assertEqual(response.stdout, 'Enlace IPTV HTTP no válido para el puente.')
        self.assertNotIn('undefined function', response.stderr)

    def test_shared_validator_accepts_public_ts_and_keeps_private_addresses_blocked(self):
        sources = ['http://31.43.191.125:8080/Test/Pass/256', 'https://media.example/live.ts',
                   'http://127.0.0.1/Test/Pass/256', 'https://192.168.1.1/live.ts',
                   'http://media.example/player', 'http://user:pass@media.example/live.ts']
        program = ('require ' + json.dumps(str(ROOT / 'hosting/calamar-http-source.php')) + ';'
                   'echo json_encode(array_map("tsSourceAllowed", ' + json.dumps(sources) + '));')
        result = subprocess.check_output(['php', '-r', program], text=True)
        self.assertEqual(json.loads(result), [True, True, False, False, False, False])

    def splice(self, connections, chunk=1000):
        """Tags kept for each connection, cut into chunks that split packets."""
        program = ('define("CALAMAR_RELAY_TEST_ONLY", true); require ' + json.dumps(str(PHP)) + ';'
                   '$s = null; $out = [];'
                   'foreach (json_decode(file_get_contents("php://stdin"), true) as $c) {'
                   '  $s = tsSpliceNext($s); $data = hex2bin($c); $got = "";'
                   '  foreach (str_split($data, ' + str(chunk) + ') as $piece) $got .= tsSplice($s, $piece);'
                   '  $tags = []; foreach (str_split($got, 188) as $p) $tags[] = ord($p[187]); $out[] = $tags; }'
                   'echo json_encode($out);')
        stdin = json.dumps([b''.join(c).hex() for c in connections])
        return json.loads(subprocess.run(['php', '-r', program], input=stdin, capture_output=True, text=True, check=True).stdout)

    def test_cuts_only_at_keyframes_and_resumes_after_the_last_one_kept(self):
        # Kept: 1-4 (up to the keyframe at 12 s, held until the next keyframe). 5-6 are dropped when the
        # connection ends: half a picture. The next one starts again at 10 s and resumes at a keyframe after 11.5 s.
        first = [packet(10, True, 1), packet(None, False, 2), packet(11, False, 3), packet(11.5, False, 4),
                 packet(None, True, 5), packet(12, False, 6)]
        second = [packet(10, True, 7), packet(11, False, 8), packet(None, True, 9), packet(12, False, 10),
                  packet(12.5, False, 11), packet(None, True, 12), packet(13, False, 13), packet(None, True, 14)]
        self.assertEqual(self.splice([first, second]), [[1, 2, 3, 4], [12, 13]])

    def test_it_starts_at_the_first_keyframe_and_other_streams_at_their_unit_start(self):
        audio = 257
        data = [packet(1, False, 1), packet(None, False, 2, pid=audio), packet(None, True, 3),
                packet(None, False, 4, pid=audio), packet(None, False, 5, pid=audio, start=True),
                packet(2, False, 6), packet(None, True, 7)]
        self.assertEqual(self.splice([data]), [[3, 5, 6]])

    def test_a_connection_with_nothing_new_keeps_nothing(self):
        first = [packet(10, True, 1), packet(20, True, 2), packet(None, True, 3)]
        second = [packet(10, True, 4), packet(15, True, 5)]
        third = [packet(18, True, 6), packet(21, True, 7), packet(22, True, 8)]
        self.assertEqual(self.splice([first, second, third]), [[1, 2], [], [7]])

    def test_a_restarted_channel_clock_resumes_at_once(self):
        first = [packet(5000, True, 1), packet(None, True, 2)]
        second = [packet(None, False, 3), packet(3, True, 4), packet(4, False, 5), packet(None, True, 6)]
        self.assertEqual(self.splice([first, second], chunk=188), [[1], [4, 5]])


class Provider(http.server.ThreadingHTTPServer):
    """Like the real IPTV servers: every connection first sends the last ~6 s it keeps at once, then plays
    in real time, and closes after 5 s. It counts connections open at the same time."""
    daemon_threads = True

    def __init__(self, video):
        self.video = video; self.rate = len(video) / 60; self.began = time.time()
        self.open = 0; self.most = 0; self.total = 0; self.lock = threading.Lock()
        super().__init__(('127.0.0.1', 0), Handler)


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        server = self.server
        with server.lock:
            server.open += 1; server.total += 1; server.most = max(server.most, server.open)
        try:
            self.send_response(200); self.send_header('Content-Type', 'video/mp2t'); self.end_headers()
            live = lambda: int((time.time() - server.began + 8) * server.rate) // 188 * 188
            at = max(0, live() - int(6 * server.rate) // 188 * 188)
            until = time.time() + 5
            while time.time() < until:
                end = min(live(), len(server.video))
                if end > at:
                    self.wfile.write(server.video[at:end]); self.wfile.flush(); at = end
                time.sleep(0.05)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            with server.lock:
                server.open -= 1


@unittest.skipUnless(shutil.which('php') and shutil.which('ffmpeg'), 'Requires PHP CLI and FFmpeg')
class SharedRelayTest(unittest.TestCase):
    def test_three_viewers_share_one_provider_connection_and_get_continuous_video(self):
        with tempfile.TemporaryDirectory() as folder:
            source = pathlib.Path(folder) / 'channel.ts'
            subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25',
                            '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast',
                            '-g', '25', '-c:a', 'aac', '-f', 'mpegts', str(source)], check=True, timeout=120)
            provider = Provider(source.read_bytes())
            threading.Thread(target=provider.serve_forever, daemon=True).start()
            with socket.socket() as probe:
                probe.bind(('127.0.0.1', 0)); port = probe.getsockname()[1]
            temp = pathlib.Path(folder) / 'tmp'; temp.mkdir()
            env = {**os.environ, 'CALAMAR_RELAY_TEST_LOCAL': '1', 'TMPDIR': str(temp), 'PHP_CLI_SERVER_WORKERS': '6'}
            # The hosting disables these: the relay must work without them.
            disabled = 'curl_multi_init,curl_multi_exec,curl_multi_select,curl_multi_info_read,getmypid'
            server = subprocess.Popen(['php', '-d', 'disable_functions=' + disabled, '-S', f'127.0.0.1:{port}', '-t', str(PHP.parent)], env=env,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                time.sleep(1)
                address = f'http://127.0.0.1:{provider.server_address[1]}/live/user/pass/1.ts'
                results = [None] * 3

                def watch(n):
                    time.sleep(n * 2)
                    request = urllib.request.Request(f'http://127.0.0.1:{port}/calamar-tv-relay.php?stream=1', headers={
                        'Origin': 'https://djyuanyo.github.io', 'X-Calamar-Source': base64.b64encode(address.encode()).decode()})
                    data = bytearray(); began = time.time()
                    with urllib.request.urlopen(request, timeout=30) as answer:
                        while time.time() - began < 20:
                            chunk = answer.read(65536)
                            if not chunk: break
                            data += chunk
                    results[n] = bytes(data)

                threads = [threading.Thread(target=watch, args=(n,)) for n in range(3)]
                for t in threads: t.start()
                for t in threads: t.join()
                # Nobody watching: the provider connection closes after RELAY_IDLE (15 s).
                deadline = time.time() + 25
                while provider.open and time.time() < deadline: time.sleep(0.5)
                total = provider.total; time.sleep(6)
                idle_closed = provider.open == 0 and provider.total == total
            finally:
                server.terminate(); server.wait(); provider.shutdown()
            self.assertTrue(idle_closed)
            # One provider connection at a time, although it closes every 5 s and three people watch.
            self.assertEqual(provider.most, 1)
            self.assertGreaterEqual(provider.total, 3)
            for n, data in enumerate(results):
                clock = pcrs(data)
                self.assertGreater(len(data), 100000, n)
                self.assertEqual([(a, b) for a, b in zip(clock, clock[1:]) if b < a], [], n)
                self.assertEqual([(a, b) for a, b in zip(clock, clock[1:]) if b - a > 1.2], [], n)
                self.assertGreater(clock[-1] - clock[0], 12, n)
                # The recording stops halfway through a picture: decode up to its last keyframe.
                keys = [i for i in range(0, len(data) - 187, 188) if data[i + 1] & 0x40 and data[i + 3] & 0x20 and data[i + 4] and data[i + 5] & 0x40]
                path = pathlib.Path(folder) / f'viewer{n}.ts'; path.write_bytes(data[:keys[-1]])
                errors = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-f', 'null', '-'],
                                        capture_output=True, text=True).stderr.strip()
                self.assertEqual(errors, '', n)


if __name__ == '__main__':
    unittest.main()
