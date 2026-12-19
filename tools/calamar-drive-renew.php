<?php
// Operator-only. Input JSON: {"urls":["existing signed URLs"]}, from the reviewed authoritative catalog only. No catalog writes.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
ini_set('display_errors', '0');
umask(0077);
const RENEW_PUBLIC_FIREBASE_KEY = 'AIzaSyB5lJLnPd79iEupekufK5x11SXSqYL4dsk';
function renewalParts($url) {
    if (!is_string($url) || strlen($url) > 4096) return null;
    $p = parse_url($url);
    if (!$p || ($p['scheme'] ?? '') !== 'https'
        || !in_array(strtolower($p['host'] ?? ''), [
            'calamarmenciano.com','www.calamarmenciano.com','video.calamarmenciano.com',
            'calamarmenciano.es','www.calamarmenciano.es','video.calamarmenciano.es'], true)
        || isset($p['user']) || isset($p['pass']) || isset($p['port']) || isset($p['fragment'])
        || ($p['path'] ?? '') !== '/calamar-drive.php') return null;
    if (!preg_match('/^(?:id=[A-Za-z0-9_-]{1,200}&v=[A-Za-z0-9_-]{1,2048}|v=[A-Za-z0-9_-]{1,2048}&id=[A-Za-z0-9_-]{1,200})(?:&hls=1)?$/D', $p['query'] ?? '')) return null;
    parse_str($p['query'], $q);
    return [$q['id'],$q['v']];
}

function renewalDocument($name, &$bytes) {
    if (!preg_match('/^(?:index|(?:movies|series|documentaries)-[0-9]{1,3})$/D',$name)) throw new RuntimeException();
    $path = 'projects/menciamedia/databases/(default)/documents/calamarLibrary/'.$name;
    $curl = curl_init('https://firestore.googleapis.com/v1/'.$path.'?key='.RENEW_PUBLIC_FIREBASE_KEY);
    $raw = '';
    curl_setopt_array($curl,[CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
        CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_CONNECTTIMEOUT=>8,CURLOPT_TIMEOUT=>20,
        CURLOPT_WRITEFUNCTION=>static function($ch,$chunk) use (&$raw,&$bytes) {
            $bytes += strlen($chunk);
            if ($bytes > 128000000 || strlen($raw)+strlen($chunk) > 2200000) return 0;
            $raw .= $chunk;
            return strlen($chunk);
        }]);
    $ok = curl_exec($curl);
    $status = curl_getinfo($curl,CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    if (!$ok || $status !== 200) throw new RuntimeException();
    $doc = json_decode($raw,true,32,JSON_THROW_ON_ERROR);
    $json = $doc['fields']['json']['stringValue'] ?? null;
    $revision = $doc['updateTime'] ?? null;
    if (($doc['name'] ?? null) !== $path || !is_string($json) || strlen($json)>950000
        || !is_string($revision) || $revision==='') throw new RuntimeException();
    return [json_decode($json,true,48,JSON_THROW_ON_ERROR),$revision,$json];
}
function renewalCollect($value, &$urls) {
    if (!is_array($value)) {
        if (is_string($value) && renewalParts($value)) {
            if (count($urls)>=160000) throw new RuntimeException();
            $urls[]=$value;
        }
        return;
    }
    foreach ($value as $v) renewalCollect($v,$urls);
}
function renewalCatalog() {
    $bytes=0; $parts=0; $urls=[];
    [$index,$revision,$raw]=renewalDocument('index',$bytes);
    if (!is_array($index['sections'] ?? null)) throw new RuntimeException();
    foreach (['movies','series','documentaries'] as $section) {
        $size=$index['sections'][$section] ?? 0;
        if (!is_int($size) || $size<0 || $size>1000 || ($parts+=$size)>300) throw new RuntimeException();
        for ($i=0;$i<$size;++$i) {
            [$part]=renewalDocument($section.'-'.$i,$bytes);
            $items=$part['items'] ?? null;
            if (!is_array($items) || !array_is_list($items)) throw new RuntimeException();
            foreach ($items as $item) {
                if (!is_array($item) || array_is_list($item)) throw new RuntimeException();
                renewalCollect($item,$urls);
            }
        }
    }
    [, $lastRevision,$lastRaw]=renewalDocument('index',$bytes);
    if ($revision!==$lastRevision || $raw!==$lastRaw) throw new RuntimeException();
    return $urls;
}

if (($argv[1] ?? '') === '--self-test') {
    $base = 'https://video.calamarmenciano.es/calamar-drive.php?';
    if (renewalParts($base.'v=abc&id=file_1&hls=1') !== ['file_1','abc']
        || renewalParts($base.'id=a&v=abc&id=b') !== null
        || renewalParts(str_replace('.es/', '.es.example.org/', $base).'id=a&v=b') !== null
        || renewalParts(str_replace('video.', 'unauthorized.', $base).'id=a&v=b') !== null
        || renewalParts(str_replace('.es/', '.com/', $base).'id=a&v=b') !== ['a','b']) exit(1);
    echo "fixture OK\n"; exit;
}
try {
    if (count($argv) < 4 || count($argv) > 5) throw new RuntimeException();
    $limit = null;
    if (isset($argv[4])) {
        if (!preg_match('/^--max=([1-9][0-9]{0,3})$/D',$argv[4],$m)) throw new RuntimeException();
        $limit=(int)$m[1];
    }
    [$script,$bridge,$input,$output] = $argv;
    if (!is_file($bridge) || basename($bridge) !== 'calamar-drive.php'
        || ($input !== '--firestore' && (!is_file($input) || (fileperms($input) & 0077) !== 0 || filesize($input) > 32000000))
        || ($output !== '--dry-run' && (!str_starts_with($output,'/root/') || dirname($output) !== '/root'))) throw new RuntimeException();
    putenv('CALAMAR_DRIVE_VPS=1');
    require $bridge;
    $configured = getenv('CALAMAR_DRIVE_SECRET');
    $state = function_exists('driveStateDir') ? driveStateDir() : dirname(realpath($bridge), 2);
    if (!preg_match('/^[a-f0-9]{64}$/D', $configured ?: '')
        && (!is_string($state) || !is_readable(rtrim($state, '/').'/calamar-drive-secret.php'))) throw new RuntimeException();
    $secret = driveSecret(); // Existing issuer only; old tokens are not an authorization source.
    $config = driveServiceConfig();
    if (!$config || !($bearer = driveServiceAccessToken($config))) throw new RuntimeException();
    $urls = $input === '--firestore' ? renewalCatalog() : (json_decode(file_get_contents($input),true,16,JSON_THROW_ON_ERROR)['urls'] ?? null);
    if (!is_array($urls) || !array_is_list($urls)) throw new RuntimeException();
    $ids = []; $ignored = 0; $invalid = 0;
    foreach ($urls as $url) {
        $p = renewalParts($url);
        if (!$p) { ++$ignored; continue; }
        [$id,$signed] = $p;
        $file = $input === '--firestore' ? null : driveOpen($signed,$secret);
        if ($file && $file['id'] !== $id) { ++$invalid; continue; }
        $ids[$id] ??= [];
        if ($file && !empty($file['resourceKey'])) $ids[$id][$file['resourceKey']] = true;
    }
    $replacements = []; $denied = 0; $network = 0;
    $parentCache = [];
    $checked=0;
    foreach ($ids as $id => $keys) {
        if ($limit !== null && $checked >= $limit) break;
        ++$checked;
        $id = (string)$id;
        if (count($keys) > 1) { ++$denied; continue; }
        $key = (string)array_key_first($keys);
        try {
            $lookup = static function($fileId, $resourceKey) use (&$bearer,$config) {
                usleep(300000);
                $bearer = driveServiceAccessToken($config);
                if (!$bearer) throw new RuntimeException();
                return driveJson('files/'.$fileId, ['fields'=>'id,mimeType,resourceKey,parents,trashed,capabilities(canDownload)',
                    'supportsAllDrives'=>'true'], '', $fileId, $resourceKey, $bearer);
            };
            $meta = $lookup($id,$key);
            if (($meta['id'] ?? null) !== $id || ($meta['trashed'] ?? true) !== false
                || ($meta['capabilities']['canDownload'] ?? false) !== true
                || !str_starts_with($meta['mimeType'] ?? '', 'video/')
                || !driveServiceAllows($id,$config,static function($ancestor) use ($id,$meta,$lookup,&$parentCache) {
                    return $ancestor === $id ? $meta : ($parentCache[$ancestor] ??= $lookup($ancestor,''));
                })) { ++$denied; continue; }
            if ($output === '--dry-run') { $replacements[] = []; continue; }
            $token = driveToken(['id'=>$id,'mimeType'=>$meta['mimeType'],'resourceKey'=>$meta['resourceKey'] ?? $key], '', $secret);
            $replacements[] = ['id'=>$id,'url'=>'https://video.calamarmenciano.es/calamar-drive.php?'.http_build_query(['id'=>$id,'v'=>$token])];
        } catch (Throwable $e) { ++$network; }
    }
    if ($output !== '--dry-run') {
        $json = json_encode(['version'=>1,'replacements'=>$replacements], JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
        $fp = @fopen($output,'xb');
        if (!$fp) throw new RuntimeException();
        $written = fwrite($fp,$json);
        $flushed = fflush($fp);
        fclose($fp);
        if ($written !== strlen($json) || !$flushed) { unlink($output); throw new RuntimeException(); }
    }
    echo json_encode(['input'=>count($urls),'ignored'=> $ignored,'invalid'=> $invalid,'unique'=>count($ids),
        'checked'=>$checked,'eligible'=>count($replacements),'denied'=>$denied,'lookup_failed'=>$network,'dry_run'=>$output==='--dry-run'])."\n";
} catch (Throwable $e) { fwrite(STDERR,"Cannot complete Drive renewal. No error details printed.\n"); exit(1); }
