import test from 'node:test';
import assert from 'node:assert/strict';
import { vodFirebaseMemberRest } from '../hosting/vod-session/firebase-member-rest.mjs';
const projectId='demo-calamar-tv';
const uid='synthetic';
const claim={sub:uid,aud:projectId,iss:'https://securetoken.google.com/'+projectId,exp:1200,auth_time:900,iat:950,email_verified:true,firebase:{sign_in_provider:'password'}};
const identity={users:[{localId:uid,emailVerified:true,validSince:'899'}]};
const token=record=>'fixture.'+Buffer.from(JSON.stringify(record)).toString('base64url')+'.dummy';
const reply=(value,status=200)=>Response.json(value,{status});
function make(first=identity, second={fields:{blocked:{booleanValue:false}}}, status=200) {
  const calls=[];
  const authorize=vodFirebaseMemberRest({projectId,apiKey:'AIza'+'X'.repeat(35),seconds:()=>1000,
    request:async (url,args)=>{
      calls.push([new URL(url),args]);
      return calls.length===1 ? reply(first) : reply(second,status);
    }});
  return {authorize,calls};
}
test('uses Google to validate the exact caller token; uses no broader Firestore service credential', async()=>{
  const {authorize,calls}=make();
  assert.equal((await authorize(token(claim))).blocked,false);
  assert.equal(calls[0][0].hostname,'identitytoolkit.googleapis.com');
  assert.equal(calls[0][0].pathname,'/v1/accounts:lookup');
  assert.equal(JSON.parse(calls[0][1].body).idToken, token(claim));
  assert.equal(calls[1][0].hostname,'firestore.googleapis.com');
  assert.ok(calls[1][0].pathname.endsWith('/calamarUserAccess/synthetic'));
  assert.equal(calls[1][1].headers.Authorization,'Bearer '+token(claim));
  assert.ok(calls.every(([,args])=>args.redirect==='error' && !args.credentials?.includes('include')));
});
test('refuses revoked, disabled, anonymous and mismatched identity before Firestore access',async()=>{
  for(const first of [
    {users:[{...identity.users[0],localId:'other'}]},
    {users:[{...identity.users[0],disabled:true}]},
    {users:[{...identity.users[0],validSince:'901'}]},
  ]) {
    const {authorize,calls}=make(first);
    assert.equal(await authorize(token(claim)),null);
    assert.equal(calls.length,1);
  }
  const {authorize,calls}=make();
  assert.equal(await authorize(token({...claim,firebase:{sign_in_provider:'anonymous'}})),null);
  assert.equal(calls.length,0);
});
test('missing membership with confirmed NOT_FOUND is allowed; bad status or missing revocation fail closed',async()=>{
  const missing=make(identity,{error:{status:'NOT_FOUND'}},404);
  assert.equal((await missing.authorize(token(claim))).blocked,false);
  const blocked=make(identity,{fields:{blocked:{booleanValue:true}}});
  assert.equal((await blocked.authorize(token(claim))).blocked,true);
  await assert.rejects(make(identity,{},403).authorize(token(claim)));
  await assert.rejects(make({users:[{localId:uid,emailVerified:true}]}).authorize(token(claim)),/revocation/);
});
