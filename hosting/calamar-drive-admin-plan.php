<?php
/** Temporary read-only delivery of the VPS operator's approved renewal plan to the existing Firebase admin. */
declare(strict_types=1);

function drivePlanReply(int $code, array $body): void {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
}
function drivePlanContent(string $path, int $now): ?array {
    if (!is_file($path) || is_link($path)) return null;
    $stat = @stat($path);
    if (!$stat || ($stat['mode'] & 0077) !== 0 || $stat['mtime'] > $now + 5 || $now - $stat['mtime'] > 7200
        || $stat['size'] < 2 || $stat['size'] > 5000000) return null;
    $raw = @file_get_contents($path, false, null, 0, 5000001);
    if (!is_string($raw) || strlen($raw) !== $stat['size']) return null;
    $plan = json_decode($raw, true, 12);
    if (!is_array($plan) || ($plan['version'] ?? null) !== 1 || !is_array($plan['replacements'] ?? null)
        || !$plan['replacements'] || count($plan['replacements']) > 10000) return null;
    $seen = [];
    $clean = [];
    foreach ($plan['replacements'] as $entry) {
        $id = $entry['id'] ?? null; $url = $entry['url'] ?? null;
        if (!is_string($id) || !preg_match('/^[A-Za-z0-9_-]{1,200}$/D', $id) || isset($seen[$id]) || !is_string($url)
            || !preg_match('~^https://video\.calamarmenciano\.es/calamar-drive\.php\?id=' . preg_quote($id, '~') . '&v=[A-Za-z0-9_-]{40,2048}$~D', $url)) return null;
        $seen[$id] = true;
        $clean[] = ['id'=>$id, 'url'=>$url];
    }
    return ['version'=>1, 'replacements'=>$clean];
}
function drivePlanMain(): void {
    ini_set('display_errors', '0');
    header('Cache-Control: no-store, private'); header('Vary: Origin'); header('X-Content-Type-Options: nosniff');
    header('X-Robots-Tag: noindex, nofollow'); header('Referrer-Policy: no-referrer');
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin !== '' && !in_array($origin, ['https://djyuanyo.github.io','https://calamarmenciano.es','https://www.calamarmenciano.es'], true)) {
        drivePlanReply(403, ['error'=>'Origen no autorizado.']); return;
    }
    if ($origin !== '') header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Methods: GET, OPTIONS'); header('Access-Control-Allow-Headers: Authorization');
    $method = $_SERVER['REQUEST_METHOD'] ?? '';
    if ($method === 'OPTIONS') { http_response_code(204); return; }
    if ($method !== 'GET') { drivePlanReply(405, ['error'=>'Método no permitido.']); return; }
    try {
        $header = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
        if (!is_string($header) || strlen($header) > 8199 || !preg_match('/^Bearer ([A-Za-z0-9_.-]+)$/D', $header, $auth)) {
            drivePlanReply(401, ['error'=>'Entra como administrador.']); return;
        }
        // Reuse the application's existing verified Google administrator check.
        require_once __DIR__ . '/calamar-images.php';
        if (!imageAdministrator($auth[1])) { drivePlanReply(401, ['error'=>'Entra como administrador.']); return; }
        $plan = drivePlanContent('/var/lib/calamar-drive/drive-renew-pending.json', time());
        if ($plan === null) { drivePlanReply(404, ['error'=>'No hay un plan vigente.']); return; }
        drivePlanReply(200, $plan);
    } catch (Throwable $e) { drivePlanReply(503, ['error'=>'No se pudo verificar el acceso o cargar el plan.']); }
}
if (PHP_SAPI !== 'cli') drivePlanMain();
