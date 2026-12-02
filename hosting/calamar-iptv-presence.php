<?php
/** Private map between an opaque playback session and the owner of the saved IPTV list. */
require_once __DIR__ . '/calamar-iptv-xtream.php';

const IPTV_PRESENCE_FILE = 'live-presence.json';
const IPTV_PRESENCE_IDLE = 45;
const IPTV_PRESENCE_LIFETIME = 43200;

function iptvPresenceId($id) {
    return is_string($id) && preg_match('/^[a-f0-9]{32}$/D', $id);
}

function iptvPresenceOpen($uid, $station, $now) {
    $target = $station['target'] ?? '';
    $url = $station['url'];
    if (!preg_match('~^[cel]:[^|/\x00-\x1f]{1,200}$~uD', $target)) return $url;
    $key = iptvRelayId($url);
    if ($key !== null) {
        $type = 'vps';
    } else {
        $parts = parse_url($url);
        if (($parts['scheme'] ?? '') !== 'https' || ($parts['host'] ?? '') !== 'calamarmenciano.com'
            || isset($parts['port']) || isset($parts['fragment'])) return $url;
        parse_str($parts['query'] ?? '', $query);
        $path = $parts['path'] ?? '';
        if ($path === '/calamar-drive.php' && is_string($query['v'] ?? null)) {
            $type = 'drive';
            $key = hash('sha256', $query['v']);
        } elseif ($path === '/calamar-lulu.php' && ($query['hls'] ?? '') === '1' && is_string($query['code'] ?? null)) {
            $type = 'lulu';
            $key = $query['code'];
        } else {
            return $url;
        }
    }

    $id = bin2hex(random_bytes(16));
    $saved = iptvStateLocked(IPTV_PRESENCE_FILE, static function () use ($id, $uid, $target, $station, $type, $key, $now) {
        $sessions = array_filter(iptvStateRead(IPTV_PRESENCE_FILE), static function ($session) use ($now) {
            return ($session['openedAt'] ?? 0) > $now - IPTV_PRESENCE_LIFETIME;
        });
        if (count($sessions) >= 4096) $sessions = array_slice($sessions, -4095, null, true);
        $sessions[$id] = ['uid' => $uid, 'target' => $target, 'title' => substr($station['full'] ?? 'IPTV', 0, 500),
            'type' => $type, 'key' => $key, 'openedAt' => $now, 'activeAt' => 0];
        return iptvStateWrite(IPTV_PRESENCE_FILE, $sessions);
    });
    return $saved ? $url . (strpos($url, '?') === false ? '?' : '&') . 'iptv_watch=' . $id : $url;
}

function iptvPresenceSession($id, $type, $key, $now) {
    if (!iptvPresenceId($id)) return null;
    $session = iptvStateRead(IPTV_PRESENCE_FILE)[$id] ?? null;
    return $session && $session['type'] === $type && ($key === null || $session['key'] === $key)
        && $session['openedAt'] > $now - IPTV_PRESENCE_LIFETIME ? $session : null;
}

/** Repeated media callbacks in one transfer only touch the shared record once per ten seconds. */
function iptvPresenceBeat($id, $type, $key) {
    $session = iptvPresenceSession($id, $type, $key, time());
    if (!$session) return null;
    $last = $session['activeAt'];
    return static function () use ($id, &$last) {
        $now = time();
        if ($now - $last < 10) return;
        $last = $now;
        try {
            iptvStateLocked(IPTV_PRESENCE_FILE, static function () use ($id, $now) {
                $sessions = iptvStateRead(IPTV_PRESENCE_FILE);
                if (!isset($sessions[$id]) || $sessions[$id]['activeAt'] > $now - 10
                    || $sessions[$id]['openedAt'] <= $now - IPTV_PRESENCE_LIFETIME) return;
                $sessions[$id]['activeAt'] = $now;
                iptvStateWrite(IPTV_PRESENCE_FILE, $sessions);
            });
        } catch (Throwable $error) { /* Keep serving the video if presence storage fails. */ }
    };
}

function iptvPresenceRows($now) {
    $rows = [];
    foreach (iptvStateRead(IPTV_PRESENCE_FILE) as $id => $session) {
        if ($session['openedAt'] <= $now - IPTV_PRESENCE_LIFETIME) continue;
        $vps = $session['type'] === 'vps';
        if (!$vps && $session['activeAt'] <= $now - IPTV_PRESENCE_IDLE) continue;
        $rows[] = ['id' => $id, 'uid' => $session['uid'], 'target' => $session['target'],
            'title' => $session['title'], 'vpsKey' => $vps ? $session['key'] : null];
    }
    return $rows;
}
