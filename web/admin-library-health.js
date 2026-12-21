import { madridDay } from './audience.js';
import { foldSearchText } from './search-text.js';
import { luluPublicLinks } from './lulu-links.js';
import { catalogFindings, collectSchedule, folderLosses, linkSignature, ranges } from './library-health.js';
import { reconcileScan } from './library-sync.js';
import { scanFolders, folderReference } from './library-folders.js';
import { scanLulu } from './library-lulu.js';

const types = {all:'Todo',loss:'Retirados',folder:'Fuera de carpeta',link:'Sin enlace',season:'Temporadas',episode:'Capítulos'};
const cacheKey = id => 'calamar-airdates-v1-' + id;
const getCache = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const saveCache = (key,data) => { try { localStorage.setItem(key,JSON.stringify(data)); } catch {} };
const dayLabel = day => day.split('-').reverse().join('/');
const latest = 'calamar-review-count-v1';
export function pendingLink(el, readSettings) {
  const count = el('span', {'data-library-losses':true});
  const summary = getCache(latest);
  if (summary?.total && summary.day===madridDay()) count.textContent = ' · ' + summary.total + ' avisos (' + dayLabel(summary.day) + ')';
  readSettings().then(({importState}) => {
    const n = JSON.parse(importState || '{}').losses?.length || 0;
    if (n) count.textContent = ' · ' + n + (n===1 ? ' retirada' : ' retiradas');
  }).catch(() => {});
  return el('a',{class:'btn secondary',href:'#/admin/pendientes'},'Pendientes del catálogo',count);
}

function detail(row) {
  const ep = row.numbers ? 'T' + row.season + ' · ' + (row.numbers.length===1 ? 'Capítulo ' : 'Capítulos ') + ranges(row.numbers) : '';
  if (row.type === 'season') return 'Falta la temporada ' + row.season + ' · Estrenados ' + ranges(row.numbers);
  if (row.type === 'episode') return ep;
  if (row.type === 'link') return 'Sin enlace de vídeo';
  const what = row.kind === 'tv' ? (row.removed ? 'Serie completa' : 'Capítulos') : 'Película';
  return [row.type === 'loss' ? what + ' · Se perdió la última copia el ' + dayLabel(row.lostAt)
    : what + ' · Sin copia en las carpetas revisadas',ep].filter(Boolean).join(' · ');
}

export function healthPanel(el, {read, settings, active}) {
  const status = el('p',{class:'note',role:'status'},'Leyendo el catálogo publicado…');
  const folderStatus = el('p',{class:'note',role:'status'});
  const notice = el('p',{class:'note'});
  const filters = el('div',{class:'health-filters'});
  const results = el('div', {class:'health-results'});
  const search = el('input',{type:'search',placeholder:'Buscar por título','aria-label':'Buscar en pendientes',oninput:()=>draw()});
  const schedules = new Map();
  let sections, config, history, shows, folderRows = [], filter='all', stopped=false, rows=[], limit=50;
  const refresh = el('button',{class:'btn small',type:'button',disabled:true,onclick:()=>review(true)},'Actualizar estrenos');
  const stop = el('button',{class:'ghost',type:'button',hidden:true,onclick:()=>{ stopped=true; stop.disabled=true; }},'Detener');
  const check = el('button',{class:'btn small secondary',type:'button',disabled:true,onclick:checkFolders},'Revisar carpetas');
  const panel = el('section',{class:'panel health'},
    el('a',{href:'#/admin'},'← Administración'), el('h1',{},'Pendientes del catálogo'),
    el('p',{class:'note'},'Comparamos tus enlaces con los capítulos ya estrenados según TMDB, sin especiales. Las retiradas se registran al sincronizar las carpetas.'),
    el('div',{class:'actions'},refresh,stop,check), status, notice, folderStatus,
    filters,search,results);
  function draw() {
    const query = foldSearchText(search.value).trim();
    const matches = rows.filter(r=>foldSearchText(r.title).includes(query));
    filters.replaceChildren(...Object.entries(types).map(([id,name])=>{
      const n = id==='all' ? matches.length : matches.filter(row=>row.type===id).length;
      return el('button',{type:'button',class:'btn small'+(filter===id?'':' secondary'),'aria-pressed':String(filter===id),
        onclick:()=>{filter=id;limit=50;draw();}},name+' · '+n);
    }));
    const found = matches.filter(row=>filter==='all'||filter===row.type);
    if (!found.length) {
      results.replaceChildren(el('p',{class:'note'},query || filter!=='all' ? 'Sin coincidencias.' : 'Sin avisos en los datos revisados.'));
      return;
    }
    results.replaceChildren(...found.slice(0,limit).map(row=>{
      const href = row.removed && row.type==='loss' ? '#/admin/biblioteca'
        : '#/admin/biblioteca/reparar/'+encodeURIComponent(row.id)+(row.season!=null ? '/'+row.season : '');
      return el('article',{},el('div',{},el('small',{},types[row.type]),el('h3',{},row.title+(row.year?' ('+row.year+')':'')),
        el('p',{},detail(row))), el('a',{href,class:'btn small secondary'},href==='#/admin/biblioteca'?'Volver a importar':'Editar enlaces'));
    }));
    if (found.length>limit) results.append(el('button',{type:'button',class:'ghost',onclick:()=>{limit+=50;draw();}},'Ver más'));
  }
  function update() {
    rows = [...folderRows,...catalogFindings(sections,history,schedules)];
    rows.sort((a,b)=>Object.keys(types).indexOf(a.type)-Object.keys(types).indexOf(b.type)
      || a.title.localeCompare(b.title,'es',{numeric:true}) || a.season-b.season);
    draw();
  }
  async function checkFolders() {
    check.disabled=true;
    folderStatus.textContent='Comprobando las carpetas guardadas…';
    const onFolder = name => {
      if (!active()) throw Error('Se cerró la revisión');
      folderStatus.textContent='Leyendo '+name+'…';
    };
    try {
      const sources = config.sourceFolders || [];
      const scan = sources.length ? await scanFolders(sources,config,{onFolder}) : {complete:true,inventory:[]};
      if (config.lulu && !sources.some(s=>s.url && folderReference(s.url).provider==='lulu')) {
        const lulu = await scanLulu(config.lulu,{onFolder});
        scan.inventory.push(...lulu.inventory);
      }
      if (!active()) return;
      if (!scan.inventory.length || scan.partialVidara || !scan.complete) throw Error('Lectura incompleta');
      const preview = reconcileScan(sections,scan);
      folderRows = folderLosses(sections,preview.sections).map(row=>({...row,type:'folder'}));
      folderStatus.textContent = 'Revisión sin cambios. '+folderRows.length+' avisos. Solo se comprueban las carpetas configuradas. Los enlaces manuales no se prueban.';
      update();
    } catch {
      folderStatus.textContent='Revisión incompleta. Comprueba el acceso a las carpetas. Se conserva el último resultado y no se marca ninguna retirada nueva.';
    } finally { check.disabled=false; }
  }
  async function review(force=false) {
    if (!config.tmdb || !shows.length) return;
    const day = madridDay();
    stopped=false;
    refresh.disabled=true;
    stop.hidden=false;
    stop.disabled=false;
    let checked=0;
    const failed = [];
    const running = ()=>active() && !stopped;
    const request = async (url,options)=>{
      if (!running()) throw Error('Revisión detenida');
      return fetch(url,options);
    };
    for (const item of shows) {
      if (!running()) break;
      const id = Number(item.tmdb.id);
      status.textContent='TMDB · '+(checked+1)+' de '+shows.length+' · '+(item.tmdb.title||item.title);
      const cached = getCache(cacheKey(id)), signature = linkSignature(item);
      try {
        if (!force && cached?.day===day && cached.signature===signature && Array.isArray(cached.dates)) schedules.set(id,cached.dates);
        else {
          const dates = await collectSchedule(id,config.tmdb,day,request,running,item);
          if (!running()) break;
          schedules.set(id,dates);
          saveCache(cacheKey(id),{day,signature,dates});
        }
      } catch {
        if (!running()) break;
        failed.push(item.tmdb.title||item.title);
      }
      checked++;
      if (checked%20===0) update();
      if (failed.length>=5 && checked===failed.length) break;
    }
    if (!active()) return;
    update();
    const complete = checked===shows.length && !failed.length;
    status.textContent=(complete?'Revisión terminada':'Revisión parcial')+' · '+dayLabel(day)+' · '+(checked-failed.length)+' de '+shows.length+' series contrastadas con TMDB.'
      +(failed.length?' Sin verificar '+failed.slice(0,5).join(', ')+(failed.length>5?'…':'.'):'');
    if (complete) saveCache(latest,{day,total:rows.filter(r=>r.type!=='folder').length});
    stop.hidden=true;
    refresh.disabled=false;
  }
  (async()=>{
    try {
      const [{index,parts}, privateData] = await Promise.all([read(),settings()]);
      if (!active()) return;
      config=privateData;
      const imported=JSON.parse(config.importState||'{}');
      history=imported.losses || [];
      sections=Object.fromEntries(Object.entries(index.sections).map(([name,n])=>[name,
        Array.from({length:n},(_,i)=>parts[name+'-'+i].items).flat()]));
      sections = luluPublicLinks(sections).sections;
      const series=Object.values(sections).flat().filter(item=>item.kind==='tv');
      shows=series.filter(item=>item.status!=='unmatched' && Number(item.tmdb?.id)>0);
      check.disabled=!(config.sourceFolders?.length || config.lulu);
      folderStatus.textContent=check.disabled?'Configura carpetas en Pelis y series para revisar las copias.'
        :'Revisar carpetas compara tus archivos sin publicar cambios. Los enlaces manuales quedan fuera de esta comprobación.';
      if (series.length>shows.length) notice.append(el('a',{href:'#/admin/biblioteca/no-identificadas'},(series.length-shows.length)+' series sin identificar en TMDB. '));
      if (imported.lossesTruncated) notice.append('El historial de retiradas alcanzó su límite. Se muestran los avisos más recientes.');
      update();
      status.textContent=shows.length?'Añade la clave de TMDB en Pelis y series para buscar estrenos.':'No hay series identificadas para contrastar con TMDB.';
      await review();
    } catch {
      status.textContent='No se ha podido completar la revisión. Vuelve a abrir Pendientes del catálogo para reintentar.';
    }
  })();
  return panel;
}
