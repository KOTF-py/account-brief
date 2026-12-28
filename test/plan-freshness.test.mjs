import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createResearch} from '../server/research.mjs';
import {fingerprint,planRevision,today} from '../public/logic.mjs';
import {planningContext} from '../public/outreach.mjs';
import {companyView} from '../public/views.mjs';

const draft='How will you prepare the first distributors for certification?';

async function setup(t,profile){
  const offer={id:'training',name:'Partner workshops',profile};
  const c={id:'north',name:'North',domain:'north.example',region:'',briefs:{},plans:[],sources:[
    {kind:'priority',id:'saved',title:'Partner rollout',quote:'We are expanding our distributor network.',
      date:today(),url:'https://north.example/rollout'}
  ]};
  c.briefs[offer.id]={stamp:await fingerprint(c,offer),draft};
  const item={id:'news',category:'press',origin:'site',date:today(),title:'Certification for new distributors',
    url:'https://north.example/news',excerpt:'New distributors can attend our training centre before their first installation.'};
  const feed={domain:c.domain,state:'watching',items:[item]};
  const w={model:{provider:'none'},companies:[c],offers:[offer],activeOffer:offer.id};
  const db=new DatabaseSync(':memory:');
  const research=createResearch({db,workspace:()=>w},{get:()=>feed});
  t.after(()=>{research.stop();db.close();});
  async function render(edits){
    research.reconcile();
    const report=research.report(c.id);
    const context=await planRevision(c,offer,planningContext(c,offer,{...feed,report}),report);
    const stamp=await fingerprint(context,offer);
    return {stamp,html:companyView(w,c,offer,'plan','',stamp,edits,context)};
  }
  return {c,offer,item,render};
}

test('a current manual draft survives monitored links but expires when its saved passage changes',async t=>{
  const {c,offer,render}=await setup(t);
  const first=await render();
  assert.notEqual(first.stamp,c.briefs[offer.id].stamp);
  assert.ok(first.html.includes(draft));
  assert.ok((await render({body:'Edited by the reviewer'})).html.includes('Edited by the reviewer'));
  c.sources[0].quote='We postponed the rollout.';
  assert.ok(!(await render()).html.includes(draft));
});

test('a revised excerpt under the same link changes the plan but leaves manual sources current',async t=>{
  const {item,render}=await setup(t);
  const first=await render();
  assert.equal(first.stamp,(await render()).stamp);
  item.excerpt='New distributors must now pass a written test before their first installation.';
  const revised=await render();
  assert.notEqual(revised.stamp,first.stamp);
  assert.ok(revised.html.includes(draft));
});

test('a manual draft cannot replace a research note or override a restriction',async t=>{
  const {c,offer,item,render}=await setup(t,{description:'Find answers in internal documents with citations.'});
  item.origin='free';
  item.category='interview';
  const note=await render();
  assert.match(note.html,/Research note/);
  assert.ok(!note.html.includes(draft));
  c.sources.push({...c.sources[0],id:'pause',kind:'block',quote:'Hold all outreach.'});
  c.briefs[offer.id].stamp=await fingerprint(c,offer);
  const held=await render();
  assert.match(held.html,/Outreach is on hold/);
  assert.ok(!held.html.includes(draft));
});
