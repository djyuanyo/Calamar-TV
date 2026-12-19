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
    $info = $read($file, 'parents,trashed,mimeType,capabilities(canDownload)');
    if (!in_array($folder, $info['parents'] ?? [], true) || !empty($info['trashed'])) throw new RuntimeException();
    $step = 'existing_allowlist';
    $allowed = driveServiceAllows($file, $config, static fn($id) => $read($id, 'parents,trashed'));
    echo json_encode(['folder_readable'=>true, 'file_in_folder'=>true, 'server_allows_file'=>$allowed, 'google_allows_download'=>$info['capabilities']['canDownload'] ?? null]), PHP_EOL;
} catch (Throwable $e) {
    $status = preg_match('/HTTP ([45][0-9]{2})\b/', $e->getMessage(), $m) ? (int)$m[1] : null;
    echo json_encode(['stopped_at'=>$step, 'upstream_status'=>$status]), PHP_EOL;
    exit(1);
}
