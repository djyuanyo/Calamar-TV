<?php
// CLI only. Called by the loopback canary; no public PHP route.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
ini_set('display_errors', '0');
if (count($argv) !== 3 || !preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $argv[1])
    || !preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $argv[2])) exit(2);
[$script, $folder, $file] = $argv;
try {
    putenv('CALAMAR_DRIVE_VPS=1');
    $driver = '/opt/calamar-drive/calamar-drive.php';
    if (!is_file($driver) || !is_readable($driver)) exit(3);
    ob_start();
    require_once $driver;
    ob_end_clean();
    $config = driveServiceConfig();
    if (!$config) exit(4);
    $token = driveServiceAccessToken($config);
    if (!is_string($token) || $token === '') exit(4);
    $metadata = driveJson('files/' . $file, ['fields' => 'parents,name,mimeType,trashed,capabilities(canDownload)',
        'supportsAllDrives' => 'true'], '', $file, '', $token);
    if (!empty($metadata['trashed']) || ($metadata['capabilities']['canDownload'] ?? null) !== true) exit(8);
    $mime = $metadata['mimeType'] ?? '';
    $name = $metadata['name'] ?? '';
    $genericVideo = in_array($mime, ['application/octet-stream', 'application/x-matroska'], true)
        && is_string($name) && preg_match('/\.(?:mkv|mp4)$/iD', $name);
    if (!in_array($mime, ['video/mp4', 'video/x-matroska', 'video/matroska'], true) && !$genericVideo) exit(9);
    $seen = [$file => true];
    $inside = false;
    for ($depth = 0; $depth < 8; $depth++) {
        $parents = $metadata['parents'] ?? null;
        if (!is_array($parents) || count($parents) !== 1 || !driveId($parents[0]) || isset($seen[$parents[0]])) exit(5);
        $parent = $parents[0];
        if ($parent === $folder) { $inside = true; break; }
        $seen[$parent] = true;
        $metadata = driveJson('files/' . $parent, ['fields' => 'parents,mimeType,trashed',
            'supportsAllDrives' => 'true'], '', $parent, '', $token);
        if (($metadata['mimeType'] ?? '') !== 'application/vnd.google-apps.folder' || !empty($metadata['trashed'])) exit(5);
    }
    if (!$inside) exit(5);
    // STDOUT is captured by the Node parent only. Never invoke interactively.
    echo json_encode(['token' => $token], JSON_THROW_ON_ERROR);
} catch (Throwable $e) { exit(6); }
