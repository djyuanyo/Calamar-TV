<?php
/** Build an internal, complete inventory of an explicitly allowed Drive root.
 * The callback returns Google Drive data from the authenticated existing bridge.
 * No signing, writes, or HTTP output from this helper.
 */
function drivePrivateInventory($root, $allowedRoots, callable $children) {
    if (!driveId($root) || !is_array($allowedRoots) || !in_array($root, $allowedRoots, true))
        throw new InvalidArgumentException('Carpeta no autorizada para importar.');
    $folderMime = 'application/vnd.google-apps.folder';
    $queue = [[$root, [], 0]];
    $seenIds = [$root => true]; $videos = [];
    $folders = 0; $unavailable = 0;
    for ($at = 0; $at < count($queue); $at++) {
        [$folder, $path, $depth] = $queue[$at];
        if (++$folders > 1000 || $depth > 8) throw new RuntimeException('Divide la importación en carpetas más pequeñas.');
        $page = ''; $seenPages = [];
        do {
            if (isset($seenPages[$page]) || count($seenPages) >= 100) throw new RuntimeException('Paginación incompleta de Drive.');
            $seenPages[$page] = true;
            $result = $children($folder, $page);
            if (!is_array($result) || !is_array($result['files'] ?? null) || !empty($result['incompleteSearch']))
                throw new RuntimeException('Drive no devolvió un listado completo.');
            foreach ($result['files'] as $item) {
                if (!is_array($item) || !driveId($item['id'] ?? null) || ($item['parents'] ?? null) !== [$folder])
                    throw new RuntimeException('Drive devolvió un archivo fuera de la carpeta solicitada.');
                if (!empty($item['trashed'])) continue;
                $mime = $item['mimeType'] ?? '';
                if ($mime !== $folderMime && (!is_string($mime) || strpos($mime, 'video/') !== 0)) continue;
                $id = $item['id']; $name = $item['name'] ?? '';
                if (!is_string($name) || $name === '' || strlen($name) > 1024 || isset($seenIds[$id]))
                    throw new RuntimeException('Drive devolvió un archivo duplicado o con nombre no válido.');
                $seenIds[$id] = true;
                if ($mime === $folderMime) { $queue[] = [$id, [...$path, $name], $depth + 1]; continue; }
                if (($item['capabilities']['canDownload'] ?? false) !== true) { $unavailable++; continue; }
                if (count($videos) >= 10000) throw new RuntimeException('Divide la importación en carpetas más pequeñas.');
                $videos[] = ['id' => $id, 'name' => $name, 'mimeType' => $mime, 'path' => $path,
                    'resourceKey' => driveId($item['resourceKey'] ?? null) ? $item['resourceKey'] : ''];
            }
            $page = $result['nextPageToken'] ?? '';
            if (!is_string($page) || strlen($page) > 2048) throw new RuntimeException('Paginación no válida de Drive.');
        } while ($page !== '');
    }
    return ['folders' => $folders, 'videos' => $videos, 'unavailable' => $unavailable, 'complete' => true];
}
