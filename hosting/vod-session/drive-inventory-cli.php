<?php
// Restricted inventory responder for the staging Node process, never an HTTP entry point.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
ini_set('display_errors', '0');
$root = getenv('CALAMAR_PRIVATE_IMPORT_ROOT');
if (!is_string($root) || !preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $root)) exit(2);
try {
    putenv('CALAMAR_DRIVE_VPS=1');
    $driver = '/opt/calamar-drive/calamar-drive.php';
    if (!is_file($driver) || !is_readable($driver)) exit(3);
    ob_start();
    require_once $driver;
    ob_end_clean();
    require_once dirname(__DIR__) . '/calamar-drive-private-inventory.php';
    $config = driveServiceConfig();
    if (!$config) exit(4);
    $token = driveServiceAccessToken($config);
    if (!is_string($token) || $token === '') exit(4);
    $folder = driveJson('files/' . $root, ['fields' => 'mimeType,trashed', 'supportsAllDrives' => 'true'], '', $root, '', $token);
    if (($folder['mimeType'] ?? '') !== 'application/vnd.google-apps.folder' || !empty($folder['trashed'])) exit(5);
    $result = drivePrivateInventory($root, [$root], static function ($folder, $page) use ($token) {
        $params = ['q' => "'" . $folder . "' in parents and trashed = false", 'pageSize' => 100,
            'fields' => 'nextPageToken,incompleteSearch,files(id,name,mimeType,parents,resourceKey,trashed,capabilities(canDownload))',
            'supportsAllDrives' => 'true', 'includeItemsFromAllDrives' => 'true'];
        if ($page !== '') $params['pageToken'] = $page;
        return driveJson('files', $params, '', $folder, '', $token);
    });
    // The full inventory is server-only. Never log child stdout.
    echo json_encode($result, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
} catch (Throwable $e) { exit(6); }
