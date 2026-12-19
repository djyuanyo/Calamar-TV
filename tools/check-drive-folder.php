<?php
// Scoped operator check. No video, credentials, or signed link is read into the output.
// Usage: php check-drive-folder.php FOLDER_ID FILE_ID (on the existing Drive VPS).
if (PHP_SAPI !== 'cli' || $argc !== 3) exit(2);
[, $folder, $file] = $argv;
foreach ([$folder, $file] as $id)
    if (!preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $id)) exit(2);
putenv('CALAMAR_DRIVE_VPS=1');
require '/opt/calamar-drive/calamar-drive.php';
$step = 'configured_service';
try {
    $config = driveServiceConfig();
    if (!$config) throw new RuntimeException();
    $step = 'google_authorization';
    $token = driveServiceAccessToken($config);
    if (!$token) throw new RuntimeException();
    $step = 'folder_metadata';
    $read = static function ($id, $fields) use ($token) {
        return driveJson('files/' . $id, ['fields' => $fields, 'supportsAllDrives' => 'true'], '', $id, '', $token);
    };
    $dir = $read($folder, 'mimeType,trashed');
    if (($dir['mimeType'] ?? '') !== 'application/vnd.google-apps.folder' || !empty($dir['trashed'])) throw new RuntimeException();
    $step = 'file_metadata';
    $info = $read($file, 'parents,trashed,mimeType,resourceKey,capabilities(canDownload)');
    if (!in_array($folder, $info['parents'] ?? [], true) || !empty($info['trashed'])) throw new RuntimeException();
    $step = 'existing_allowlist';
    $allowed = driveServiceAllows($file, $config, static fn($id) => $read($id, 'parents,trashed'));
    $report = ['folder_readable'=>true, 'file_in_folder'=>true, 'server_allows_file'=>$allowed, 'google_allows_download'=>$info['capabilities']['canDownload'] ?? null];
    // Use the existing issuer and validator only. Do not create a new key, share media,
    // persist the test link, expose a route, or continue if either access check fails.
    if ($allowed && $report['google_allows_download'] === true && strpos($info['mimeType'] ?? '', 'video/') === 0) {
        $step = 'fresh_playback_link';
        if (!is_file('/var/lib/calamar-drive/calamar-drive-secret.php')) throw new RuntimeException();
        $proof = driveToken(['id'=>$file, 'mimeType'=>$info['mimeType'], 'resourceKey'=>$info['resourceKey'] ?? ''], '', driveSecret());
        $url = 'https://video.calamarmenciano.es/calamar-drive.php?' . http_build_query(['id'=>$file, 'v'=>$proof], '', '&', PHP_QUERY_RFC3986);
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_NOBODY=>true, CURLOPT_RETURNTRANSFER=>true, CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_CONNECTTIMEOUT=>5, CURLOPT_TIMEOUT=>20, CURLOPT_RANGE=>'0-63']);
        curl_exec($ch);
        $report['fresh_link_http_status'] = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $report['fresh_link_video_type'] = str_starts_with((string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE), 'video/');
        curl_close($ch);
    }
    echo json_encode($report), PHP_EOL;
} catch (Throwable $e) {
    $status = preg_match('/HTTP ([45][0-9]{2})\b/', $e->getMessage(), $m) ? (int)$m[1] : null;
    echo json_encode(['stopped_at'=>$step, 'upstream_status'=>$status]), PHP_EOL;
    exit(1);
}
