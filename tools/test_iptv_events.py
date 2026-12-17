"""Exercise both IPTV formats using a local catalog and the PHP renderer."""
import json
import pathlib
import shutil
import subprocess
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
PHP = r'''
define('CALAMAR_IPTV_LIBRARY', true);
require 'hosting/calamar-iptv.php';
$input = json_decode(stream_get_contents(STDIN), true);
$folders = array();
$channels = iptvChannels($folders, $input['catalog'], $input['tdt'], $input['originals']);
$events = iptvLiveEvents($input['catalog'], $channels, strtotime($input['now']), $input['originals']);
iptvAddLiveFolder($folders, $events, $input['covers']);
iptvLibrary($folders, function ($path) use ($input) { return $input['library'][$path] ?? null; });
if (!empty($input['guide'])) {
    $out = [];
    foreach (['calamarmenciano.es', 'www.calamarmenciano.es', 'calamarmenciano.com', 'other.invalid'] as $host) {
        $_SERVER['HTTP_HOST'] = $host;
        $out[] = iptvPublicRoot();
    }
    echo json_encode([iptvM3uHeader($folders), iptvM3u($folders), iptvXcRows(iptvXcCatalog($folders), 'live'), $out]);
} elseif (!empty($input['xtream'])) {
    $catalog = iptvXcCatalog($folders);
    $series = iptvXcRows($catalog, 'series');
    $first = $series ? iptvXcSeriesInfo($catalog, $series[0]['series_id']) : null;
    echo json_encode([iptvXcRows($catalog, 'live'), iptvXcRows($catalog, 'movie'), $series, $first]);
} else {
    echo json_encode(array(iptvWisePlay(iptvChannelsFolder($folders, ''), ''), iptvM3u($folders)));
}
'''


@unittest.skipUnless(shutil.which('php'), 'PHP CLI is required')
class IptvEventsTest(unittest.TestCase):
    def test_presence_preserves_routes_and_requires_recent_video(self):
        php = r'''
define('CALAMAR_IPTV_LIBRARY', true);
require 'hosting/calamar-iptv.php';
require 'hosting/calamar-iptv-presence.php';
putenv('CALAMAR_IPTV_STATE=' . trim(stream_get_contents(STDIN)));
$now = time();
$uid = 'account';
$source = 'https://video.calamarmenciano.com/iptv-hls/' . str_repeat('3', 32) . '/index.m3u8';
$live = iptvPresenceOpen($uid, ['target' => 'c:live', 'full' => 'Directo', 'url' => $source], $now);
$drive = 'https://calamarmenciano.com/calamar-drive.php?id=x&v=video';
$movie = iptvPresenceOpen($uid, ['target' => 'l:movie', 'full' => 'Película', 'url' => $drive], $now);
parse_str(parse_url($movie, PHP_URL_QUERY), $params);
$external = 'https://broadcast.example/live.m3u8';
$unchanged = iptvPresenceOpen($uid, ['target' => 'c:tdt', 'url' => $external], $now);
$pending = iptvPresenceRows($now);
$wrong = iptvPresenceBeat($params['iptv_watch'], 'drive', hash('sha256', 'other'));
$beat = iptvPresenceBeat($params['iptv_watch'], 'drive', hash('sha256', 'video'));
$beat();
echo json_encode([$live, $movie, $unchanged, $pending, $wrong, iptvPresenceRows($now), iptvPresenceRows($now + 46)]);
'''
        with tempfile.TemporaryDirectory() as state:
            result = subprocess.run(['php', '-r', php], cwd=ROOT, check=True, capture_output=True, text=True, input=state)
        self.assertEqual(result.stderr, '')
        live, movie, external, pending, wrong, active, expired = json.loads(result.stdout)
        self.assertRegex(live, r'/index\.m3u8\?iptv_watch=[a-f0-9]{32}$')
        self.assertRegex(movie, r'\?id=x&v=video&iptv_watch=[a-f0-9]{32}$')
        self.assertEqual(external, 'https://broadcast.example/live.m3u8')
        self.assertIsNone(wrong)
        self.assertEqual([row['target'] for row in pending], ['c:live'])
        self.assertEqual([row['target'] for row in active], ['c:live', 'l:movie'])
        self.assertEqual([row['target'] for row in expired], ['c:live'])

    def render(self, catalog, tdt=None, covers=None, library=None, xtream=False, originals=None, guide=False):
        result = subprocess.run(['php', '-r', PHP], cwd=ROOT, check=True, capture_output=True, text=True,
                                input=json.dumps({'catalog': catalog, 'tdt': tdt or {}, 'covers': covers or {},
                                                  'now': '2026-11-21T23:30:00Z', 'library': library or {},
                                                  'xtream': xtream, 'originals': originals or {}, 'guide': guide}))
        self.assertEqual(result.stderr, '')
        return json.loads(result.stdout)

    def test_epg_ids_sources_and_legacy_links(self):
        relay = 'https://broadcast.example/ch.m3u8'
        custom = {'tdtEpgEnabled': True, 'tdtEpgUrl': 'https://www.tdtchannels.com/epg/TV.xml.gz', 'channels': [
            {'id': 'akc', 'name': 'Acción', 'streams': [relay], 'epgId': 'Acción.por.M+.es'},
            {'id': 'otro', 'name': 'Otro', 'streams': [relay], 'epgId': 'LaLiga.TV.es'},
            {'id': 'bad', 'name': 'No importar', 'streams': [relay], 'epgId': 'id', 'epgUrl': 'https://router.local/guide.xml'},
        ]}
        tdt = {'channels': [{'id': 'tv1', 'name': 'La 1', 'streams': [relay], 'epgId': 'La1.TV'}]}
        header, m3u, xc, roots = self.render(custom, tdt, guide=True)
        self.assertIn('x-tvg-url="', header)
        # One URL per attribute, even when two channels share it.
        self.assertEqual(header.count('ripper-es.xml.gz'), 2)
        self.assertEqual(header.count('www.tdtchannels.com/epg/TV.xml.gz'), 2)
        self.assertNotIn('router.local', header)
        rows = [line for line in m3u if line.startswith('#EXTINF')]
        for tvg_id in ('Acción.por.M+.es', 'LaLiga.TV.es', 'La1.TV', 'bad'):
            self.assertTrue(any(f'tvg-id="{tvg_id}"' in row for row in rows), tvg_id)
        self.assertEqual(m3u[1::2], [relay] * 4)
        self.assertEqual({row['epg_channel_id'] for row in xc}, {'Acción.por.M+.es', 'LaLiga.TV.es', 'La1.TV', 'bad'})
        self.assertEqual(roots, ['https://calamarmenciano.es'] * 2 + ['https://calamarmenciano.com'] * 2)
        custom['tdtEpgEnabled'] = False
        header, m3u, *_ = self.render(custom, tdt, guide=True)
        self.assertNotIn('TV.xml.gz', header)
        self.assertTrue(any('tvg-id="tv1"' in line for line in m3u))

    def test_es_media_rewrites_only_verified_first_party_routes(self):
        php = r'''
define('CALAMAR_IPTV_LIBRARY', true);
require 'hosting/calamar-iptv.php';
$hls = 'https://video.calamarmenciano.com/iptv-hls/' . str_repeat('c', 32) . '/index.m3u8';
$drive = 'https://calamarmenciano.com/calamar-drive.php?id=x&v=signed%2B%2F&iptv_watch=proof';
$lulu = 'https://calamarmenciano.com/calamar-lulu.php?code=sample123&hls=1';
$vidara = 'https://www.calamarmenciano.com/calamar-vidara.php?code=sample123&hls=1';
$external = 'https://source.example/a.m3u8?domain=calamarmenciano.com';
$unproven = 'https://calamarmenciano.com/unmigrated.m3u8';
$other = 'https://other.invalid/calamar-drive.php?id=x&v=signed';
$station = ['id'=>'c1', 'full'=>'Canal 1', 'name'=>'Canal 1', 'image'=>'', 'url'=>$hls, 'target'=>'c:c1'];
$folders = ['Canales'=>['stations'=>[$station], 'groups'=>[], 'image'=>'']];
$inputs = [$hls, $drive, $lulu, $vidara, $external, $unproven, $other];
$_SERVER['HTTP_HOST'] = 'calamarmenciano.com';
$legacy = array_map('iptvMediaForHost', $inputs);
$legacyIds = array_column(iptvXcRows(iptvXcCatalog($folders), 'live'), 'stream_id');
$_SERVER['HTTP_HOST'] = 'calamarmenciano.es';
$modern = array_map('iptvMediaForHost', $inputs);
$modernIds = array_column(iptvXcRows(iptvXcCatalog($folders), 'live'), 'stream_id');
echo json_encode([$inputs, $legacy, $modern, $legacyIds, $modernIds,
    iptvM3u($folders)[1], iptvWisePlay($folders, '')['groups'][0]['stations'][0]['url'],
    iptvRelayId($modern[0]), iptvMediaForHost(iptvMediaForHost($drive))]);
'''
        proc = subprocess.run(['php', '-r', php], cwd=ROOT, check=True, capture_output=True, text=True)
        self.assertEqual(proc.stderr, '')
        original, legacy, modern, old_ids, new_ids, m3u, wise, relay, twice = json.loads(proc.stdout)
        self.assertEqual(original, legacy)
        self.assertEqual(modern[0], original[0].replace('calamarmenciano.com', 'calamarmenciano.es'))
        self.assertEqual(modern[1], 'https://video.calamarmenciano.es/calamar-drive.php?id=x&v=signed%2B%2F&iptv_watch=proof')
        self.assertEqual(modern[2], 'https://calamarmenciano.es/calamar-lulu.php?code=sample123&hls=1')
        self.assertEqual(modern[3], 'https://calamarmenciano.es/calamar-vidara.php?code=sample123&hls=1')
        self.assertEqual(modern[4:], original[4:])
        self.assertEqual(old_ids, new_ids)
        self.assertEqual(m3u, modern[0])
        self.assertEqual(wise, modern[0])
        self.assertEqual(relay, 'c' * 32)
        self.assertEqual(twice, modern[1])

    def test_direct_trial_only_signs_vetted_public_sources_and_keeps_vps_backup(self):
        php = r'''
define('CALAMAR_IPTV_LIBRARY', true);
require 'hosting/calamar-iptv.php';
putenv('CALAMAR_IPTV_STATE=' . trim(stream_get_contents(STDIN)));
$_SERVER['HTTP_HOST'] = 'calamarmenciano.es';
$public = 'https://rtvelivestream.rtve.es/rtvesec/la1/la1_main_dvr.m3u8';
$relay = 'https://video.calamarmenciano.es/iptv-hls/' . str_repeat('a', 32) . '/index.m3u8';
$station = ['target'=>'c:la-1','type'=>'live','full'=>'La 1','id'=>'la-1','name'=>'La 1','image'=>'','url'=>$relay];
$bad = ['target'=>'c:la-2','url'=>'https://rtvelivestream.rtve.es/rtvesec/la2/la2_main_dvr.m3u8?secret=bad'] + $station;
$unrelated = ['target'=>'c:other','url'=>$public] + $station;
$clan = ['target'=>'c:clan','url'=>'https://ztnr.rtve.es/ztnr/5466990.m3u8'] + $station;
$clanResult = iptvPilotFolders(['Clan'=>['stations'=>[$clan]]], []);
if (($clanResult['Prueba IPTV directa']['stations'][0]['url'] ?? '') !== 'https://rtvelivestream.rtve.es/rtvesec/clan/clan_main_dvr.m3u8') throw new RuntimeException('Clan must use its alternate official origin');
$old = ['Original'=>['stations'=>[$station,$bad,$unrelated],'groups'=>[],'image'=>'']];
$pilot = iptvPilotFolders($old, [str_repeat('a',32) => $public]);
iptvTrackedFolders($pilot, 'trial-token');
$address = $pilot['Prueba IPTV directa']['stations'][0]['url'];
parse_str(parse_url($address, PHP_URL_QUERY), $arg);
$play = iptvPlaybackPayload('trial-token', $arg['play']);
$denied = iptvPlaybackPayload('different-token', $arg['play']);
iptvRecordOpen('trial-account', $play['target'], $play['full'], time());
iptvRecordOpen('trial-account', $play['target'], $play['full'], time()+1);
$log = iptvStateRead(iptvHistoryFile('trial-account'))['entries'];
echo json_encode([array_keys($pilot), count($pilot['Prueba IPTV directa']['stations']), $play, $denied, count($log), $old['Original']['stations'][0]['url']]);
'''
        with tempfile.TemporaryDirectory() as state:
            proc = subprocess.run(['php','-r',php], cwd=ROOT, check=True, capture_output=True, text=True, input=state)
        self.assertEqual(proc.stderr, '')
        groups, count, played, denied, visits, base = json.loads(proc.stdout)
        self.assertEqual(groups, ['Prueba IPTV directa', 'Respaldo VPS'])
        self.assertEqual(count, 1)
        self.assertEqual(played['url'], 'https://rtvelivestream.rtve.es/rtvesec/la1/la1_main_dvr.m3u8')
        self.assertIsNone(denied)
        self.assertEqual(visits, 1)
        self.assertIn('video.calamarmenciano.es/iptv-hls/', base)

    def test_channels_sources_and_covers_in_both_formats(self):
        mplus = 'https://media.example/movistar.m3u8'
        tdt_url = 'https://media.example/tdt.m3u8'
        direct = 'https://media.example/manual.m3u8'
        cover = 'https://img.example/event.jpg'
        preview = 'https://img.example/preview.jpg'
        automatic = 'https://media.example/legacy.m3u8'
        iframe = 'https://zicotv.gcorecdn.com/events/52076'
        default = {'startAt': '2026-11-22T10:00:00Z', 'channelId': 'mplus'}
        catalog = {
            'channels': [{'id': 'mplus', 'name': 'M+ LaLiga', 'group': 'Eventos En Directo',
                          'streams': [iframe, mplus]},
                         {'id': 'tdt', 'tdt': True, 'streams': ['https://media.example/old.m3u8']}],
            'teams': [{'id': 'h', 'name': 'Local FC', 'logo': 'https://img.example/h.png'},
                      {'id': 'a', 'name': 'Visitante FC'}],
            'events': [
                {**default, 'id': 'local', 'name': 'Partido del día', 'cover': cover, 'streams': [direct]},
                {**default, 'id': 'finished', 'name': 'Finalizado', 'status': 'finished'},
                {**default, 'id': 'tomorrow', 'name': 'Mañana', 'startAt': '2026-11-23T10:00:00Z'},
                {**default, 'id': 'zico-event-1', 'name': 'Manual', 'channelId': '', 'streams': [automatic, iframe, direct],
                 'zicoStreams': [automatic]},
                {**default, 'id': 'zico-event-2', 'name': 'Sin emisión IPTV', 'channelId': '', 'streams': [iframe]},
                {**default, 'id': 'zico-event-3', 'name': 'Pendiente', 'channelId': ''},
                {**default, 'id': 'expired', 'name': 'Anterior', 'startAt': '2026-11-21T18:00:00Z'},
            ],
            'fixtures': [{'id': 'match', 'homeTeamId': 'h', 'awayTeamId': 'a', 'channelId': 'tdt',
                          'startAt': '2026-11-21T22:30:00Z'}],
        }
        tdt = {'channels': [{'id': 'tdt', 'name': 'La 1', 'group': 'Generalistas', 'streams': [tdt_url]}]}
        wiseplay, m3u = self.render(catalog, tdt, {'match': preview, 'local': 'https://img.example/previous.jpg'})
        channels, events = wiseplay['groups']
        self.assertEqual(channels['name'], 'Canales')
        self.assertEqual(channels['groups'][0]['name'], 'Eventos En Directo')
        self.assertEqual(events['name'], 'Eventos En Directo')
        self.assertEqual([(s['name'], s['url'], s.get('image')) for s in events['stations']], [
            ('Local FC vs Visitante FC', tdt_url, preview), ('Manual', direct, None), ('Partido del día', mplus, cover),
        ])
        rows = [(label, url) for label, url in zip(m3u[::2], m3u[1::2]) if 'group-title="Eventos En Directo"' in label]
        self.assertEqual([url for _, url in rows], [tdt_url, direct, mplus])
        self.assertIn(f'tvg-logo="{preview}"', rows[0][0])
        self.assertIn(f'tvg-logo="{cover}"', rows[2][0])
        self.assertNotIn(automatic, m3u)
        self.assertNotIn(iframe, m3u)

    def test_custom_channels_and_manual_events_share_the_registered_relay(self):
        key = 'a' * 32
        upstream = 'http://media.example:8080/account/password/42'
        relay = f'https://video.calamarmenciano.com/iptv-hls/{key}/index.m3u8'
        tdt_url = 'https://media.example/tdt.m3u8'
        custom = {
            'channels': [{'id': 'own', 'name': 'Propio', 'streams': [upstream]},
                         {'id': 'ready', 'name': 'Preparado', 'streams': [relay]}],
            'events': [{'id': 'manual', 'name': 'Evento', 'startAt': '2026-11-22T10:00:00Z',
                        'streams': [upstream]}],
        }
        tdt = {'channels': [{'id': 'tdt', 'name': 'La 1', 'streams': [tdt_url]}]}
        wiseplay, m3u = self.render(custom, tdt, originals={key: upstream})
        self.assertEqual(m3u[1::2], [relay, relay, tdt_url, relay])
        channels, events = wiseplay['groups']
        self.assertEqual([item['url'] for group in channels['groups'] for item in group['stations']],
                         [relay, relay, tdt_url])
        self.assertEqual(events['stations'][0]['url'], relay)

    def test_channel_numbers_sort_naturally_in_all_formats(self):
        names = ['Liga de Campeones 10', 'Liga de Campeones 02', 'Liga de Campeones 9', 'Ágora']
        channels = [{'id': f'channel-{i}', 'name': name, 'group': 'Deportes',
                     'streams': [f'https://media.example/{i}.m3u8']}
                    for i, name in enumerate(names)]
        catalog = {'channels': channels, 'events': [
            {'id': 'first', 'name': 'Zeta', 'channelId': 'channel-0', 'startAt': '2026-11-22T10:00:00Z'},
            {'id': 'second', 'name': 'Alfa', 'channelId': 'channel-0', 'startAt': '2026-11-22T11:00:00Z'},
        ]}
        expected = [names[i] for i in (3, 1, 2, 0)]
        wiseplay, m3u = self.render(catalog)
        self.assertEqual([item['name'] for item in wiseplay['groups'][0]['groups'][0]['stations']], expected)
        self.assertEqual([row.rsplit(',', 1)[-1] for row in m3u[::2]], expected + ['Zeta', 'Alfa'])
        live, *_ = self.render(catalog, xtream=True)
        self.assertEqual([item['name'] for item in live], expected + ['Zeta', 'Alfa'])
        self.assertEqual([item['num'] for item in live], list(range(1, 7)))

    def test_empty_wiseplay_folder_has_no_fake_m3u_entry(self):
        wiseplay, m3u = self.render({})
        self.assertEqual(wiseplay['groups'], [{'name': 'Eventos En Directo', 'stations': []}])
        self.assertEqual(m3u, [])


    def test_m3u_classifies_channels_movies_and_episodes(self):
        base = 'https://media.example/'
        channels = {'channels': [
            {'id': 'lineal', 'name': 'Canal Hollywood', 'group': 'Series', 'streams': [base + 'live.m3u8']},
        ]}
        library = {
            'calamarLibrary/index': {'sections': {'movies': 1, 'series': 1, 'documentaries': 1}},
            'calamarLibrary/movies-0': {'items': [{'title': 'Una película', 'url': base + 'movie.m3u8'}]},
            'calamarLibrary/series-0': {'items': [{'id': 'serie42', 'title': 'Una serie', 'episodes': [
                {'season': 2, 'episode': 1, 'url': base + 'episode2.m3u8'},
                {'season': 1, 'episode': 3, 'name': 'Piloto', 'url': base + 'episode1.m3u8'},
                {'season': 2, 'episode': 2, 'aired': '2099-01-01', 'url': base + 'future.m3u8'},
            ]}]},
            'calamarLibrary/documentaries-0': {'items': [
                {'title': 'Un documental', 'url': base + 'documentary.mp4'},
                {'title': 'Otra serie', 'episodes': [{'season': 1, 'episode': 1, 'url': base + 'doc-ep.mp4'}]},
            ]},
        }
        wiseplay, m3u = self.render(channels, library=library)
        rows = dict(zip(m3u[1::2], m3u[::2]))

        live = rows[base + 'live.m3u8']
        self.assertTrue(live.startswith('#EXTINF:-1 '))
        self.assertIn('tvg-type="live"', live)
        self.assertIn('group-title="Cine y ficción TV"', live)
        self.assertEqual(wiseplay['groups'][0]['groups'][0]['name'], 'Series')
        for url, group in [('movie.m3u8', 'Películas'), ('documentary.mp4', 'Documentales')]:
            row = rows[base + url]
            self.assertTrue(row.startswith('#EXTINF:0 '))
            self.assertIn('tvg-type="movie"', row)
            self.assertIn(f'group-title="{group}"', row)

        first, second = rows[base + 'episode1.m3u8'], rows[base + 'episode2.m3u8']
        self.assertIn('tvg-type="serie"', first)
        self.assertIn('serie-title="Una serie"', first)
        self.assertIn('tvg-season="1" tvg-episode="3"', first)
        self.assertTrue(first.endswith(',Una serie S01E03 - Piloto'))
        self.assertTrue(second.endswith(',Una serie S02E01'))
        self.assertEqual(first.split('tvg-serie="')[1].split('"')[0], second.split('tvg-serie="')[1].split('"')[0])
        self.assertIn('tvg-type="serie"', rows[base + 'doc-ep.mp4'])
        self.assertIn('group-title="Documentales"', rows[base + 'doc-ep.mp4'])
        self.assertNotIn(base + 'future.m3u8', rows)

    def test_wiseplay_keeps_linear_series_group_without_vod(self):
        channels = {'channels': [
            {'id': 'lineal', 'name': 'Canal Hollywood', 'group': 'Series',
             'streams': ['https://media.example/hollywood.m3u8']},
        ]}
        wiseplay, _ = self.render(channels)
        self.assertEqual(wiseplay['groups'][0]['groups'][0]['name'], 'Series')

    def test_xtream_exposes_live_movies_and_season_episode_data(self):
        media = 'https://media.example/'
        channels = {'channels': [{'id': 'lineal', 'name': 'Hollywood', 'group': 'Series',
                                  'streams': [media + 'live.m3u8']}]}
        library = {
            'calamarLibrary/index': {'sections': {'series': 1, 'documentaries': 1}},
            'calamarLibrary/series-0': {'items': [{'id': 's', 'title': 'Una serie', 'episodes': [
                {'season': 2, 'episode': 2, 'url': media + 's2e2.mp4'},
                {'season': 2, 'episode': 1, 'name': 'Inicio', 'url': media + 's2e1.m3u8'},
            ]}]},
            'calamarLibrary/documentaries-0': {'items': [{'id': 'd', 'title': 'Un documental',
                                                        'url': media + 'documentary.mp4'}]},
        }
        live, movies, series, info = self.render(channels, library=library, xtream=True)
        self.assertEqual([entry['name'] for entry in live], ['Hollywood'])
        self.assertEqual([entry['name'] for entry in movies], ['Un documental'])
        self.assertEqual([entry['name'] for entry in series], ['Una serie'])
        self.assertEqual(info['seasons'][0]['season_number'], 2)
        self.assertEqual([(ep['episode_num'], ep['container_extension']) for ep in info['episodes']['2']],
                         [(1, 'm3u8'), (2, 'mp4')])
        self.assertEqual(info['episodes']['2'][0]['direct_source'], '')

    def test_iptv_uses_registered_original_and_skips_uncached_relay(self):
        php = r"""
define('CALAMAR_IPTV_LIBRARY', true);
require 'hosting/calamar-iptv.php';
$id = str_repeat('a', 32);
$relay = 'https://video.calamarmenciano.com/iptv-hls/' . $id . '/index.m3u8';
$source = 'http://media.example:8080/user/pass/777';
echo json_encode([iptvDirectChannel($relay), iptvDirectChannel($relay, [$id => $source])]);
"""
        result = subprocess.run(['php', '-r', php], cwd=ROOT, check=True, capture_output=True, text=True)
        self.assertEqual(json.loads(result.stdout), [None, 'http://media.example:8080/user/pass/777'])
