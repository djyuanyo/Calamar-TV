<?php
/** Included only by the VPS Drive bridge, not a standalone HTTP entry point. */
function drivePrivatePreview($origin) {
    $allowed = ['https://djyuanyo.github.io', 'https://calamarmenciano.es', 'https://www.calamarmenciano.es'];
    if (!in_array($origin, $allowed, true)) driveAnswer(['error' => 'Origen no permitido.'], 403);
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type');
    header('Vary: Origin');
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if ($method === 'OPTIONS') { http_response_code(204); exit; }
    if ($method !== 'POST') driveAnswer(['error' => 'Método no permitido.'], 405);
    if (!preg_match('/^Bearer ([A-Za-z0-9._-]{1,8192})$/D', $_SERVER['HTTP_AUTHORIZATION'] ?? '', $m))
        driveAnswer(['error' => 'Inicia sesión como administrador.'], 401);
    try {
        require_once __DIR__ . '/calamar-images.php';
        if (!imageAdministrator($m[1])) driveAnswer(['error' => 'No tienes permiso para consultar esta carpeta.'], 403);
        $id = $_POST['id'] ?? '';
        if (!driveId($id)) driveAnswer(['error' => 'Enlace de carpeta no válido.'], 400);
        $config = driveServiceConfig();
        $roots = $config['calamar_private_import_roots'] ?? [];
        // Access to a folder in Google Drive is not approval to preview it in Calamar TV.
        if (!is_array($roots) || !in_array($id, $roots, true))
            driveAnswer(['error' => 'La carpeta aún no está habilitada para importación privada.'], 403);
        $token = driveServiceAccessToken($config);
        if (!$token) driveAnswer(['error' => 'El conector de Google Drive no está disponible.'], 503);
        $folder = driveJson('files/' . $id, ['fields' => 'name,mimeType,trashed', 'supportsAllDrives' => 'true'], '', $id, '', $token);
        if (($folder['mimeType'] ?? '') !== 'application/vnd.google-apps.folder' || !empty($folder['trashed']))
            driveAnswer(['error' => 'La carpeta ya no está disponible.'], 403);
        // Preview the immediate children only. Never return file IDs, signatures or playback URLs.
        $result = driveJson('files', ['q' => "'" . $id . "' in parents and trashed = false", 'pageSize' => 100,
            'fields' => 'nextPageToken,incompleteSearch,files(mimeType,capabilities(canDownload))',
            'supportsAllDrives' => 'true', 'includeItemsFromAllDrives' => 'true'], '', $id, '', $token);
        if (!is_array($result['files'] ?? null) || !empty($result['incompleteSearch']))
            driveAnswer(['error' => 'Google Drive no devolvió una vista previa completa.'], 502);
        $folders = 0; $videos = 0;
        foreach ($result['files'] as $file) {
            $mime = $file['mimeType'] ?? '';
            if ($mime === 'application/vnd.google-apps.folder') $folders++;
            elseif (strpos($mime, 'video/') === 0 && !empty($file['capabilities']['canDownload'])) $videos++;
        }
        driveAnswer(['name' => (string)($folder['name'] ?? ''), 'folders' => $folders,
            'videos' => $videos, 'more' => !empty($result['nextPageToken'])]);
    } catch (Throwable $e) {
        driveAnswer(['error' => 'No se pudo comprobar la carpeta privada.'], 502);
    }
}
