import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eventSport, eventSportTabs } from '../web/event-sports.js';
const definitions = JSON.parse(readFileSync(new URL('../data/sports.json', import.meta.url)));
const custom = { leagues: [{id:'football',name:'LaLiga EA Sports',espn:'esp.1'}, {id:'basket',name:'NBA'},
  {id:'unknown',name:'Mi competición'}, {id:'misleading',name:'NBA',sport:'Tennis'}] };
test('selected competitions take precedence and legacy events keep known classifications', () => {
  assert.equal(eventSport({leagueId:'basket'},custom,definitions),'basketball');
  assert.equal(eventSport({leagueId:'football'},custom,definitions),'soccer');
  assert.equal(eventSport({leagueId:'misleading'},custom,definitions),'tennis');
  assert.equal(eventSport({sport:'American Football',leagueId:'basket'},custom,definitions),'basketball');
  assert.equal(eventSport({sport:'FÚTBOL'},custom,definitions),'soccer');
  assert.equal(eventSport({leagueId:'unknown'},custom,definitions),'other');
  assert.equal(eventSport({sport:'Other',leagueId:'football'},custom,definitions),'soccer');
});
test('tabs count the supplied events and include only represented sports, with an All total', () => {
  const events = [{leagueId:'football'}, {sport:'Soccer'}, {leagueId:'basket'}, {leagueId:'unknown'}];
  const tabs = eventSportTabs(events,custom,definitions);
  assert.deepEqual(tabs.map(tab=>[tab.id,tab.count]),[['all',4],['soccer',2],['basketball',1],['other',1]]);
  assert.equal(tabs.slice(1).reduce((sum,tab)=>sum+tab.count,0),events.length);
  assert.deepEqual(eventSportTabs([],custom,definitions).map(tab=>[tab.id,tab.count]),[['all',0]]);
});

test('renamed Primera Federación and ACB leagues keep their original sport', () => {
  const leagues = [
    {id:'zico-liga-spanish-primera-federacion-group-1',name:'Mi grupo uno'},
    {id:'zico-liga-spanish-primera-federacion-group-2',name:'Mi grupo dos'},
    {id:'zico-liga-spanish-liga-acb',name:'Mis partidos ACB'},
    {id:'manual-1',name:'Primera Federación Grupo 1'},
    {id:'manual-2',name:'Primera Federación (Grupo 2)'},
    {id:'manual-acb',name:'Baloncesto Liga ACB'},
  ];
  assert.deepEqual(leagues.map(league=>eventSport({leagueId:league.id},{leagues},definitions)),
    ['soccer','soccer','basketball','soccer','soccer','basketball']);
});

test('3ª División Futsal adds its events to the Fútbol sala count', () => {
  const leagues = [{ id: 'third-division', name: '3ª División Futsal' }];
  const events = [{ leagueId: 'third-division' }, { sport: 'Futsal' }, { sport: 'Soccer' }];
  assert.equal(eventSport(events[0], { leagues }, definitions), 'futsal');
  assert.deepEqual(eventSportTabs(events, { leagues }, definitions).map(({ id, count }) => [id, count]),
    [['all', 3], ['soccer', 1], ['futsal', 2]]);
});

test('manual Liga Prime Futsal always overrides the imported DAZN sport', () => {
  const leagues = [{id:'prime',name:'Liga Prime Futsal'}, {id:'zico-liga-dazn',name:'DAZN'}];
  assert.equal(eventSport({ leagueId:'prime', sport:'Other' }, { leagues }, definitions), 'futsal');
  assert.equal(eventSport({ leagueId:'prime', sport:'Soccer' }, { leagues }, definitions), 'futsal');
  assert.equal(eventSport({ leagueId:'zico-liga-dazn', sport:'Other' }, { leagues }, definitions), 'other');
});
