import test from 'node:test';
import assert from 'node:assert/strict';
import { folderReference, driveFolder, scanFolders, DRIVE_ENDPOINT } from '../web/library-folders.js';
import { libraryFromScan, scanLulu, matchUnmatched, rememberFolderMatches } from '../web/library-lulu.js';
import { playable, LIBRARY_SECTIONS } from '../web/library.js';
import { webPlayback } from '../web/catalog.js';

const key = 'AIza' + 'x'.repeat(35);
const video = id => `https://calamarmenciano.com/calamar-drive.php?id=${id}&v=${'A'.repeat(80)}`;
const json = (data,status=200)=>({ok:status===200,status,json:async()=>data});

test('only actual Drive and LuluStream folder links are accepted, including resource keys',()=>{
  assert.deepEqual(folderReference('https://drive.google.com/drive/u/1/folders/abc_DEF?resourcekey=r_key'),{provider:'drive',id:'abc_DEF',resourceKey:'r_key'});
  assert.deepEqual(folderReference('https://luluvido.com/fld/abc123/Series'),{provider:'lulu',code:'abc123'});
  assert.deepEqual(folderReference('https://www.luplaylu.com/fld/abc123/Series'),{provider:'lulu',code:'abc123'});
  for(const url of ['https://evil.com/drive/folders/abc','http://drive.google.com/drive/folders/abc','https://x@drive.google.com/drive/folders/abc','https://drive.google.com/file/d/abc/view','https://luluvido.com/video123456']) assert.throws(()=>folderReference(url));
});

test('Drive pagination preserves every page and sends credentials only in the POST body',async()=>{
  const calls=[];
  const folder=await driveFolder({id:'root',resourceKey:'resource'},key,async(url,options)=>{
    calls.push([url,options]);
    return json(options.body.get('pageToken')?{name:'Películas',files:[{title:'Dos.mp4',link:video('dos')}]}:{name:'Películas',files:[{title:'Uno.mp4',link:video('uno')}],nextPageToken:'page2'});
  });
  assert.equal(folder.files.length,2);
  assert.deepEqual(calls.map(([url])=>url),[DRIVE_ENDPOINT,DRIVE_ENDPOINT]);
  assert.equal(calls[1][1].body.get('pageToken'),'page2');
  assert.equal(calls[0][1].body.get('key'),key);
  await assert.rejects(driveFolder({id:'root'},key,async()=>json({nextPageToken:'same'})),/incompleta/);
  await assert.rejects(driveFolder({id:'root'},key,async()=>json({error:'Carpeta no compartida'},403)),/no compartida/);
});

test('one scan combines Drive films, season folders and documentaries with a LuluStream folder URL',async()=>{
  const folders={
    movies:{name:'Películas',files:[{title:'Avatar (2009).mp4',link:video('avatar')}]},
    series:{name:'Series',folders:[{id:'paco',name:'Los Hombres de Paco'}]},
    paco:{name:'Los Hombres de Paco',folders:[{id:'s2',name:'Temporada 2'}]},
    s2:{name:'Temporada 2',files:[{title:'03.mp4',link:video('paco203')}]},
    docs:{name:'Documentales',files:[{title:'Planeta (2020).mp4',link:video('planeta')}]},
  };
  const fetcher=async(url,options)=>{
    if(url===DRIVE_ENDPOINT) return json(folders[options.body.get('id')]);
    const id=new URL(url).searchParams.get('fld_id');
    return json({status:200,result:id==='0'?{folders:[{fld_id:7,name:'Más películas',code:'sharecode'}]}:{files:[{file_code:'lulufilm1234',title:'Otra (2025).mp4'}]}});
  };
  const scan=await scanFolders([{section:'movies',url:'https://drive.google.com/drive/folders/movies'},
    {section:'series',url:'https://drive.google.com/drive/folders/series'},
    {section:'documentaries',url:'https://drive.google.com/drive/folders/docs'},
    {section:'movies',url:'https://luluvido.com/fld/sharecode'}],{drive:key,lulu:'clave123456'}, {fetcher});
  assert.deepEqual(scan.films.map(f=>[f.section,f.title,f.link]),[['movies','Avatar',video('avatar')],['documentaries','Planeta',video('planeta')],['movies','Otra','https://luplaylu.com/d/lulufilm1234']]);
  assert.deepEqual(scan.series[0].episodes.map(e=>[e.season,e.episode,e.link]),[[2,3,video('paco203')]]);
  const address = video('avatar').replace('https://calamarmenciano.com/', 'https://video.calamarmenciano.es/');
  const compatible = `${address}&hls=1`;
  assert.deepEqual(webPlayback(video('avatar')),{ok:true,kind:'video',address,compatibility:compatible});
  assert.deepEqual(webPlayback(compatible),{ok:true,kind:'hls',address:compatible});
  assert.equal(webPlayback(video('avatar').replace('calamarmenciano.com','evil.com')).ok,false);
});

test('duplicates across providers keep the current film and existing episodes while adding missing episodes',async()=>{
  const current={movies:[{id:'m1',kind:'movie',title:'Avatar',year:2009,url:'https://luluvido.com/first123456',featured:true,tmdb:{id:1,title:'Avatar',year:2009}}],
    series:[{id:'s2',kind:'tv',title:'Mi serie',folder:'Mi serie',tmdb:{id:2,title:'Mi serie'},skip:{intro:[10,30]},episodes:[{id:'e2x1x1',season:1,episode:1,url:video('old'),addedAt:'2026-01-01'}]}],documentaries:[]};
  const scan={films:[{section:'movies',title:'Avatar',year:2009,file:'Avatar.mp4',link:video('avatar')},{section:'documentaries',title:'Avatar',year:2009,file:'Avatar.mp4',link:video('another')}],series:[{section:'series',title:'Mi serie',folder:'Mi serie',episodes:[{season:1,episode:1,link:'https://luluvido.com/repeated1234'},{season:1,episode:2,link:'https://luluvido.com/new12345678'}]}],unknown:[]};
  const result=await libraryFromScan(scan,current,'tmdb',{skipDuplicates:true,fetcher:async url=>{
    assert.match(url,/\/tv\/2\/season\/1/);return json({episodes:[{episode_number:1,name:'Uno'},{episode_number:2,name:'Dos'}]});
  }});
  assert.deepEqual(result.sections.movies,current.movies);
  assert.equal(result.sections.documentaries.length,0);
  assert.deepEqual(result.sections.series[0].episodes.map(e=>[e.episode,e.url]),[[1,video('old')],[2,'https://luluvido.com/new12345678']]);
  assert.deepEqual(result.sections.series[0].skip,current.series[0].skip);
  assert.deepEqual(result.skipped,{films:2,episodes:1});
  assert.equal(result.added.episodes,1);
});

test('TMDB identity catches alternate titles, remakes remain distinct and unmatched Drive IDs do not collide',async()=>{
  const scan={films:[{section:'movies',title:'Otro título',year:2009,link:video('known'),file:'known.mp4'},
    {section:'movies',title:'Avatar',year:2026,link:video('remake'),file:'remake.mp4'},
    ...['unknown1','unknown2'].map(id=>({section:'movies',title:id,file:id+'.mp4',link:video(id)}))],series:[],unknown:[]};
  const old={id:'m1',kind:'movie',title:'Avatar',year:2009,url:'https://luluvido.com/old12345678',tmdb:{id:1,title:'Avatar',year:2009}};
  const result=await libraryFromScan(scan,{movies:[old]},'tmdb',{skipDuplicates:true,fetcher:async address=>{
    const u=new URL(address),q=u.searchParams.get('query');
    if(u.pathname.includes('/search/')) return json({results:q==='Otro título'?[{id:1,title:'Otro título',release_date:'2009-01-01'}]:q==='Avatar'?[{id:9,title:'Avatar',release_date:'2026-01-01'}]:[]});
    return json({id:9,title:'Avatar',release_date:'2026-01-01'});
  }});
  assert.equal(result.sections.movies.find(x=>x.id==='m1').url,old.url);
  assert.ok(result.sections.movies.some(x=>x.id==='m9'));
  assert.deepEqual(result.sections.movies.filter(x=>x.status==='unmatched').map(x=>x.id).sort(),['udrive_unknown1','udrive_unknown2']);
  assert.equal(result.skipped.films,1);
});

test('an identified film repeated in the other folder is not offered again; a deleted copy hands over to the other',async()=>{
  const film={id:'m5',kind:'movie',title:'El viaje',year:2020,url:video('drivecopy'),tmdb:{id:5,title:'El viaje',year:2020}};
  const pending={id:'ulul0000pend',kind:'movie',title:'The Trip',year:2020,file:'The.Trip.2020.1080p.mkv',url:'https://luluvido.com/lul0000pend',status:'unmatched'};
  const tmdb=async()=>{throw Error('TMDB must not be asked');};
  const both={films:[{section:'movies',title:'The Trip',year:2020,file:'The.Trip.2020.1080p.mkv',link:video('drivecopy')},
    {section:'movies',title:'The Trip',year:2020,file:'The.Trip.2020.1080p.mkv',link:'https://luluvido.com/lul0000pend'}],series:[],unknown:[]};
  const first=await libraryFromScan(both,{movies:[film,pending]},'tmdb',{skipDuplicates:true,fetcher:tmdb});
  assert.deepEqual(first.sections.movies,[{...film,files:['thetrip2020'],mirrors:['https://luluvido.com/lul0000pend'],fromFolder:true}]);
  assert.equal(first.added.pending,0);
  // Deleted from Drive: the LuluStream copy takes over.
  const onlyLulu={films:[both.films[1]],series:[],unknown:[],providers:['drive','lulu']};
  const second=await libraryFromScan(onlyLulu,first.sections,'tmdb',{skipDuplicates:true,fetcher:tmdb});
  assert.equal(second.sections.movies.length,1);
  assert.equal(second.sections.movies[0].url,'https://luluvido.com/lul0000pend');
  assert.equal(second.sections.movies[0].mirrors,undefined);
});

test('a documentaries folder of films stays films even when one name starts with a number',async()=>{
  const names=['11M (2022) [BluRay Rip][AC3 2.0 Castellano].avi','Afganistan (2025) [HDTV 1080p][Esp].mkv','Topuria Matador (2024).mp4'];
  const fetcher=async(url,options)=>json({name:'Documentales',files:names.map((title,i)=>({title,link:video('doc'+i)})),folders:[]});
  const scan=await scanFolders([{section:'documentaries',url:'https://drive.google.com/drive/folders/docs'}],{drive:'AIza'+'x'.repeat(35)},{fetcher});
  assert.deepEqual(scan.films.map(f=>[f.section,f.title,f.year]),[['documentaries','11M',2022],['documentaries','Afganistan',2025],['documentaries','Topuria Matador',2024]]);
  assert.equal(scan.series.length,0);
  // A documentary series in the same folder layout is still read as one series.
  const episodes=async()=>json({name:'Planeta',files:['Planeta 1x01.mp4','Planeta 1x02.mp4'].map((title,i)=>({title,link:video('ep'+i)})),folders:[]});
  const show=await scanFolders([{section:'documentaries',url:'https://drive.google.com/drive/folders/docs'}],{drive:'AIza'+'x'.repeat(35)},{fetcher:episodes});
  assert.deepEqual(show.series.map(s=>[s.title,s.episodes.length]),[['Planeta',2]]);
});

const complete = (films = [], series = [], sources = [{ id: 'drive:movies', provider: 'drive', section: 'movies' }, { id: 'lulu:movies', provider: 'lulu', section: 'movies' }]) => ({
  films, series, unknown: [], complete: true,
  inventory: sources.map(source => ({ ...source, links: [...films.filter(f => f.section === source.section).map(f => f.link),
    ...series.filter(s => s.section === source.section).flatMap(s => s.episodes.map(e => e.link))].filter(link => source.provider === (link.includes('calamar-drive.php') ? 'drive' : 'lulu')) })),
});
const noTmdb = async () => { throw Error('Existing titles should not need TMDB'); };

test('refresh removes the deleted movie and documentary, including an empty result, but keeps another copy', async () => {
  const movie = { id: 'm5', kind: 'movie', title: 'El viaje', year: 2020, url: video('trip'), tmdb: { id: 5, title: 'El viaje' }, featured: true, trailerUrl: '' };
  const f = link => ({ section: 'movies', title: 'El viaje', file: 'El viaje (2020).mp4', year: 2020, link });
  const first = await libraryFromScan(complete([f(movie.url), f('https://luluvido.com/lulutrip1234')]), { movies: [movie], documentaries: [] }, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.deepEqual(first.sections.movies[0].mirrors, ['https://luluvido.com/lulutrip1234']);
  // No new titles: the mirror switch alone must still be published by the admin.
  const second = await libraryFromScan(complete([f('https://luluvido.com/lulutrip1234')]), first.sections, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.equal(second.changed, true);
  assert.equal(second.added.films, 0);
  assert.equal(second.sections.movies[0].url, 'https://luluvido.com/lulutrip1234');
  assert.equal(second.sections.movies[0].featured, true);
  assert.equal(second.sections.movies[0].trailerUrl, '');
  const third = await libraryFromScan(complete(), second.sections, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.deepEqual(third.sections.movies, []);
  assert.deepEqual(third.removed, { films: 1, shows: 0, episodes: 0 });
  assert.equal(third.changed, true);
  const oldDocumentary = { ...movie, id: 'm6', url: video('doc'), fromFolder: true };
  const docs = await libraryFromScan(complete([], [], [{ id: 'drive:docs', provider: 'drive', section: 'documentaries' }]), { documentaries: [oldDocumentary] }, 'tmdb');
  assert.deepEqual(docs.sections.documentaries, []);
  assert.equal(docs.removed.films, 1);
});

test('series keep episode copies and metadata, remove deleted episodes, then disappear after the last deletion', async () => {
  const show = { id: 's2', kind: 'tv', title: 'Mi serie', folder: 'Mi serie', tmdb: { id: 2, title: 'Mi serie' }, featured: true, skip: { intro: [5, 30] },
    episodes: [{ id: 'e2x1x1', season: 1, episode: 1, name: 'Uno', url: video('ep1'), addedAt: '2026-01-01' },
      { id: 'e2x1x2', season: 1, episode: 2, name: 'Dos', url: video('ep2') }] };
  const sources = [{ id: 'drive:series', provider: 'drive', section: 'series' }, { id: 'lulu:series', provider: 'lulu', section: 'series' }];
  const series = links => links.map(episodes => ({ section: 'series', title: show.title, folder: show.folder, episodes }));
  const e = (episode, link) => ({ season: 1, episode, link, file: `Mi serie 1x0${episode}.mp4` });
  const scan = complete([], series([[e(1, video('ep1')), e(2, video('ep2'))], [e(1, 'https://luluvido.com/episode10001')]]), sources);
  const original = JSON.stringify(show);
  const first = await libraryFromScan(scan, { series: [show] }, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.equal(JSON.stringify(show), original, 'the current catalog remains unchanged until publication succeeds');
  assert.deepEqual(first.sections.series[0].episodes[0].mirrors, ['https://luluvido.com/episode10001']);
  const second = await libraryFromScan(complete([], series([[e(1, 'https://luluvido.com/episode10001')]]), sources), first.sections, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.equal(second.sections.series[0].episodes.length, 1);
  assert.equal(second.sections.series[0].episodes[0].url, 'https://luluvido.com/episode10001');
  assert.equal(second.sections.series[0].episodes[0].name, 'Uno');
  assert.equal(second.sections.series[0].episodes[0].addedAt, '2026-01-01');
  assert.deepEqual(second.sections.series[0].skip, show.skip);
  assert.equal(second.removed.episodes, 1);
  const third = await libraryFromScan(complete([], [], sources), second.sections, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.deepEqual(third.sections.series, []);
  assert.deepEqual(third.removed, { films: 0, shows: 1, episodes: 1 });
});

test('an update of one root never removes tracked copies in another root of the same provider', async () => {
  const movie = { id: 'm1', kind: 'movie', title: 'Fuera', url: video('outside'), fromFolder: true, folderSources: { drive_outside: ['drive:other'] } };
  const input = { movies: [movie, { id: 'manual', kind: 'movie', title: 'Manual', file: 'Manual.mp4', url: 'https://luluvido.com/manual123456' }] };
  const output = await libraryFromScan(complete(), input, 'tmdb', { skipDuplicates: true, fetcher: noTmdb });
  assert.deepEqual(output.sections.movies, input.movies);
  assert.equal(output.changed, false);
});

test('adding an imported episode does not adopt or delete manual episodes elsewhere in the same season', async () => {
  const series = { id: 's2', kind: 'tv', title: 'Serie', folder: 'Serie', tmdb: { id: 2, title: 'Serie' }, episodes: [
    { id: 'e2x1x1', season: 1, episode: 1, name: 'Manual', file: '', url: 'https://luluvido.com/manual123456' }] };
  const scan = complete([], [{ section: 'series', title: 'Serie', folder: 'Serie', episodes: [{ season: 1, episode: 2, link: 'https://luluvido.com/imported1234' }] }],
    [{ id: 'lulu:series', provider: 'lulu', section: 'series' }]);
  const result = await libraryFromScan(scan, { series: [series] }, 'tmdb', { skipDuplicates: true,
    fetcher: async () => json({ episodes: [{ episode_number: 1, name: 'Manual' }, { episode_number: 2, name: 'Importado' }] }) });
  assert.deepEqual(result.sections.series[0].episodes.map(e => [e.episode, e.url, e.fromFolder]),
    [[1, 'https://luluvido.com/manual123456', undefined], [2, 'https://luluvido.com/imported1234', true]]);
  assert.equal(result.removed.episodes, 0);
});

test('empty LuluStream root is authoritative, while errors, malformed lists and partial pagination abort the update', async () => {
  const empty = await scanLulu('lulu', { fetcher: async () => json({ status: 200, result: { folders: [], files: [] } }) });
  const result = await libraryFromScan(empty, { movies: [{ id: 'm1', kind: 'movie', title: 'Borrada', fromFolder: true, url: 'https://luluvido.com/deleted12345' }] }, 'tmdb');
  assert.deepEqual(result.sections.movies, []);
  for (const result of [{}, { files: {}, folders: [] }, { files: [], folders: [], has_more: true }])
    await assert.rejects(scanLulu('lulu', { fetcher: async () => json({ status: 200, result }) }), /incompleta|válida/);
  for (const data of [{}, { files: {}, folders: [] }, { files: [], folders: [], incompleteSearch: true }])
    await assert.rejects(driveFolder({ id: 'movies' }, key, async () => json(data)), /incompleta|válida/);
  let calls = 0;
  await assert.rejects(scanFolders([{ section: 'movies', url: 'https://drive.google.com/drive/folders/movies' }], { drive: key }, { fetcher: async () => {
    if (++calls === 1) return json({ files: [{ title: 'Uno.mp4', link: video('one') }], folders: [], nextPageToken: 'page2' });
    return json({ error: 'Falló la segunda página' }, 502);
  } }), /segunda página/);
});

test('identifying a pending film or series retains folder ownership and spare copies for later deletion', async () => {
  const movie = { id: 'u1', kind: 'movie', title: 'Pendiente', url: video('film'), fromFolder: true, mirrors: ['https://luluvido.com/film12345678'], folderSources: { drive_film: ['drive:movies'], film12345678: ['lulu:movies'] } };
  const series = { id: 'userie', kind: 'tv', title: 'Serie', folder: 'Serie', status: 'unmatched', episodes: [{ id: 'e1', season: 1, episode: 1, url: video('episode'), fromFolder: true, mirrors: ['https://luluvido.com/episode12345'], folderSources: { drive_episode: ['drive:series'] } }] };
  const tmdb = async address => new URL(address).pathname.includes('/season/') ? json({ episodes: [{ episode_number: 1, name: 'Uno' }] })
    : json({ id: 8, title: 'Identificada', name: 'Identificada', seasons: [{ season_number: 1 }] });
  const identified = await matchUnmatched(movie, 8, null, 'tmdb', tmdb);
  assert.deepEqual(identified.folderSources, movie.folderSources);
  assert.deepEqual(identified.mirrors, movie.mirrors);
  const matched = await matchUnmatched(series, 8, null, 'tmdb', tmdb);
  assert.deepEqual(matched.episodes[0].folderSources, series.episodes[0].folderSources);
  assert.deepEqual(matched.episodes[0].mirrors, series.episodes[0].mirrors);
});


test('new imports require a manual choice even when TMDB could suggest a match', async () => {
  const films = [{ section: 'movies', title: 'El viaje', file: 'El viaje (2020).mp4', link: video('new') }];
  const series = [{ section: 'series', title: 'Casi igual', folder: 'Casi igual',
    episodes: [{ season: 1, episode: 1, file: '1x01.mp4', link: video('episode-new') }] }];
  const scan = complete(films, series, [{ id: 'drive:movies', provider: 'drive', section: 'movies' }, { id: 'drive:series', provider: 'drive', section: 'series' }]);
  const first = await libraryFromScan(scan, { movies: [], series: [] }, 'tmdb', { remembered: {}, skipDuplicates: true, fetcher: noTmdb });
  assert.equal(first.added.pending, 2);
  assert.ok(first.sections.movies[0].pendingIdentification);
  assert.ok(first.sections.series[0].pendingIdentification);
  const again = await libraryFromScan(scan, first.sections, 'tmdb', { remembered: {}, skipDuplicates: true, fetcher: noTmdb });
  assert.equal(again.added.pending, 0);
  assert.deepEqual(again.sections, first.sections);
});

test('a reviewed folder restores its TMDB record and progress ID after changing provider', async () => {
  const driveMovie = { id: 'm-old', kind: 'movie', title: 'Título oficial', url: video('old-film'), fromFolder: true,
    file: 'El viaje (2020).mp4', folder: 'El viaje (2020)', tmdb: { id: 51, title: 'Título oficial', year: 2020 } };
  const driveShow = { id: 's-old', kind: 'tv', title: 'Serie oficial', folder: 'Serie original', tmdb: { id: 72, title: 'Serie oficial' },
    episodeTitles: { '1x1': 'Mi título' }, episodes: [{ id: 'episodio-antiguo', season: 1, episode: 1, name: 'Mi título', url: video('old-episode'), fromFolder: true }] };
  const before = { movies: [driveMovie], series: [driveShow] };
  const sources = [{ id: 'drive:movies', provider: 'drive', section: 'movies' },
    { id: 'drive:series', provider: 'drive', section: 'series' }, { id: 'lulu:movies', provider: 'lulu', section: 'movies' },
    { id: 'lulu:series', provider: 'lulu', section: 'series' }];
  const gone = await libraryFromScan(complete([], [], sources), before, 'tmdb', { remembered: {}, skipDuplicates: true, fetcher: noTmdb });
  assert.deepEqual(gone.sections, { movies: [], series: [] });
  const remembered = JSON.parse(JSON.stringify(rememberFolderMatches({}, before, gone.sections)));
  const luluMovie = 'https://luluvido.com/lulufilm1234';
  const luluEpisode = 'https://luluvido.com/luluepis1234';
  const incoming = complete([
    { section: 'movies', title: 'Otra codificación', file: 'Otra codificación.mkv', folder: 'El viaje (2020)', link: luluMovie },
    { section: 'movies', title: 'El viaje', file: 'El viaje (2024).mp4', year: 2024, link: 'https://luluvido.com/remake000000' },
  ], [{ section: 'series', title: 'Serie original', folder: 'Serie original',
    episodes: [{ season: 1, episode: 1, file: '1x01.mp4', link: luluEpisode }] }], sources);
  const paths = [];
  const restored = await libraryFromScan(incoming, gone.sections, 'tmdb', { remembered, skipDuplicates: true, fetcher: async url => {
    const path = new URL(url).pathname;
    paths.push(path);
    if (path.endsWith('/movie/51')) return json({ title: 'Título oficial', release_date: '2020-01-10' });
    if (path.endsWith('/tv/72')) return json({ name: 'Serie oficial' });
    if (path.endsWith('/tv/72/season/1')) return json({ episodes: [{ episode_number: 1, name: 'Nombre oficial' }] });
    throw Error('Only confirmed TMDB IDs may be queried');
  } });
  const film = restored.sections.movies.find(item => item.id === driveMovie.id);
  const show = restored.sections.series[0];
  assert.equal(film.url, luluMovie);
  assert.equal(film.tmdb.id, 51);
  assert.equal(show.episodes[0].url, luluEpisode);
  assert.equal(show.tmdb.id, 72);
  assert.deepEqual(show.episodeTitles, driveShow.episodeTitles);
  assert.equal(playable(LIBRARY_SECTIONS[0], film).progress.key, playable(LIBRARY_SECTIONS[0], driveMovie).progress.key);
  assert.equal(playable(LIBRARY_SECTIONS[1], show, show.episodes[0]).progress.key,
    playable(LIBRARY_SECTIONS[1], driveShow, driveShow.episodes[0]).progress.key);
  assert.equal(restored.added.pending, 1, 'a remake with a different year still needs review');
  assert.equal(paths.length, 3);

  const inOneScan = await libraryFromScan(incoming, before, 'tmdb', { remembered, skipDuplicates: true, fetcher: noTmdb });
  assert.equal(inOneScan.sections.movies.find(item => item.id === driveMovie.id).url, luluMovie);
  assert.equal(inOneScan.sections.series[0].episodes[0].id, 'episodio-antiguo');
  assert.equal(inOneScan.sections.series[0].episodes[0].url, luluEpisode);
});

test('Drive publication migrates signed film, episode and mirror URLs to .es without changing tokens or other media', async () => {
  const { driveCatalogLinks } = await import('../web/lulu-links.js');
  const old = video('avatar'), expected = old.replace('https://calamarmenciano.com/', 'https://video.calamarmenciano.es/');
  const other = 'https://example.org/film.mp4';
  const sections = { movies: [{ id: 'a', url: old, mirrors: [other, old] }], series: [{ id: 'b', episodes: [{ id: 'e', url: old + '&hls=1' }] }] };
  const migrated = driveCatalogLinks(sections);
  assert.equal(migrated.movies[0].url, expected);
  assert.deepEqual(migrated.movies[0].mirrors, [other, expected]);
  assert.equal(migrated.series[0].episodes[0].url, expected + '&hls=1');
  assert.equal(sections.movies[0].url, old);
  assert.equal(DRIVE_ENDPOINT, 'https://calamarmenciano.es/calamar-drive.php');
});

import { catalogFindings, collectSchedule, episodeGaps, folderLosses, privateImportState, ranges, linkSignature } from '../web/library-health.js';

const testDay = '2026-12-21';
const show = {id:'s42',kind:'tv',tmdb:{id:42,title:'La serie'},episodes:[1,3].map(episode=>({season:1,episode,url:'https://example.com/'+episode}))};
const aired = (season,episode,date=testDay)=>({season,episode,aired:date});

test('missing episode numbers, entire seasons, Madrid premiere day and future dates',()=>{
  const gap = episodeGaps(show,[aired(1,1),aired(1,2),aired(1,2),aired(1,3),aired(2,1),aired(2,2),aired(2,3,'2026-12-22'),
    aired(0,1),aired(4,1,''),aired(5,1,'2026-02-31'),null],testDay);
  assert.deepEqual(gap,[{season:1,numbers:[2],type:'episode'},{season:2,numbers:[1,2],type:'season'}]);
  assert.equal(ranges([1,2,3,7,9,10]),'1–3, 7, 9–10');
  assert.deepEqual(episodeGaps({...show,episodes:[...show.episodes,{season:1,episode:2,url:' ',mirrors:['copy']}]},[aired(1,2)],testDay),[]);
});

test('private losses survive later syncs, skip pending titles and clear after restoring copies',()=>{
  const film={id:'m20',kind:'movie',title:'Film',tmdb:{id:20},url:'https://example.org/secret'};
  const before = {movies:[film,{...film,id:'pending',pendingIdentification:true}],series:[show]};
  const losses = folderLosses(before,{},[],testDay);
  assert.equal(losses.length,2);
  assert.equal(losses[0].removed,true);
  assert.deepEqual(losses[1].numbers,[1,3]);
  const privateData=privateImportState({}, {},losses);
  assert.ok(!privateData.includes('secret'));
  assert.deepEqual(folderLosses({}, {},JSON.parse(privateData).losses),losses);
  assert.deepEqual(folderLosses(before,{movies:[{...film,url:'new'}],documentaries:[{...show,id:'newId'}]},losses),[]);
  const partial={...show,episodes:show.episodes.slice(1)};
  const rows=catalogFindings({series:[partial]},losses,new Map([[42,[aired(1,1),aired(1,2),aired(1,3)]]]),testDay);
  assert.deepEqual(rows.map(row=>[row.type,row.numbers]),[['loss',undefined],['loss',[1]],['episode',[2]]]);
  assert.equal(rows[1].removed,false);
  assert.ok(JSON.parse(privateImportState({}, {},Array(1500).fill(losses[1]))).lossesTruncated);
});

test('TMDB scans incomplete seasons only and never guesses the date of an episode',async()=>{
  const paths=[];
  const request = async address=>{
    const path=new URL(address).pathname;
    paths.push(path);
    if (path.endsWith('/42')) return json({seasons:[{season_number:0},{season_number:1,episode_count:3},{season_number:2,episode_count:1},
      {season_number:3,air_date:'2027-01-01'}]});
    return json({episodes:[{episode_number:1,air_date:'2026-12-10'},{episode_number:2,air_date:testDay},{episode_number:3}]});
  };
  const existing={...show,episodes:[...show.episodes,{season:2,episode:1,url:'copy'}]};
  const calendar=await collectSchedule(42,'example',testDay,request,()=>true,existing);
  assert.deepEqual(paths,['/3/tv/42','/3/tv/42/season/1']);
  assert.deepEqual(episodeGaps(existing,calendar,testDay),[{season:1,numbers:[2],type:'episode'}]);
  assert.notEqual(linkSignature(existing),linkSignature(show));
  await assert.rejects(collectSchedule(42,'example',testDay,async()=>json({},404)));
  await assert.rejects(collectSchedule(42,'example',testDay,request,()=>false));
});

test('folder inventory errors and surviving mirrors do not generate loss alerts',async()=>{
  const film={id:'m',kind:'movie',title:'Film',fromFolder:true,url:'https://luplaylu.com/d/123456789abc',mirrors:['https://example.com/copy']};
  const before={movies:[film]};
  const scan={complete:true,inventory:[{provider:'lulu',section:'movies',id:'lulu:1',links:[]}]};
  const {reconcileScan}=await import('../web/library-sync.js');
  assert.deepEqual(folderLosses(before,reconcileScan(before,scan).sections),[]);
  const last={movies:[{...film,mirrors:[]}]};
  assert.deepEqual(folderLosses(last,reconcileScan(last,{...scan,complete:false}).sections),[]);
  assert.equal(folderLosses(last,reconcileScan(last,scan).sections).length,1);
});

test('folder refresh cannot undo a VPS renewal for a movie, an episode or a mirror',async()=>{
  const url = (id, letter='A') => 'https://video.calamarmenciano.es/calamar-drive.php?id='+id+'&v='+letter.repeat(80);
  const film = {id:'m1',kind:'movie',title:'Película',url:url('film'),mirrors:[url('mirror')],fromFolder:true};
  const episode = {id:'e1',season:4,episode:1,url:url('episode')+'&hls=1',fromFolder:true};
  const show = {id:'s1',kind:'tv',title:'Serie',tmdb:{id:42,title:'Serie'},episodes:[episode]};
  const input = {movies:[film],series:[show]};
  const scan = {complete:true,films:[],series:[],unknown:[],inventory:[
    {provider:'drive',id:'drive:films',section:'movies',links:[url('film','B'),url('mirror','B')]},
    {provider:'drive',id:'drive:series',section:'series',links:[url('episode','B')]}
  ]};
  const result = await libraryFromScan(scan,input,'tmdb',{skipDuplicates:true,fetcher:noTmdb});
  assert.equal(result.sections.movies[0].url,film.url);
  assert.deepEqual(result.sections.movies[0].mirrors,film.mirrors);
  assert.equal(result.sections.series[0].episodes[0].url,episode.url);
  assert.deepEqual(result.sections.series[0].episodes[0].folderSources.drive_episode,['drive:series']);
  scan.inventory[0].links.shift();
  const next = await libraryFromScan(scan,result.sections,'tmdb',{skipDuplicates:true,fetcher:noTmdb});
  assert.equal(next.sections.movies[0].url,film.mirrors[0]);
});
