import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as tick} from 'node:timers/promises';
import {createResearch,shortlist} from '../server/research.mjs';
import {createMonitor} from '../server/monitor.mjs';

const company = id=>({id,name:'Company '+id,domain:id+'.test',region:'Europe',sources:[],plans:['PRIVATE plan']});
const story = (id,extra={})=>({
  id,url:'https://news.test/PRIVATE/'+id,origin:'site',category:'press',
  title:'New location '+id,date:'2026-03-10',excerpt:'The company is opening a new distribution center near the port of '+id+'.',...extra
});
const brief = input=>({summary:input.items[0].excerpt,citations:[input.items[0].id]});
const rivals = {items:[{name:'Peach',domain:'peach.com',verified:false}]};

function setup(t,{ids=['a'],analyze=brief,monitoring,verifyCompetitors,now}={}) {
  const db=new DatabaseSync(':memory:');
  const offer={id:'one',name:'Freight service',market:'',roles:'',event:'PRIVATE event',exclusions:'PRIVATE exclusion'};
  const w={revision:1,activeOffer:'one',offers:[offer],companies:ids.map(company),model:{provider:'ollama',model:'test'}};
  const store={workspace:()=>w,db};
  const feeds=Object.fromEntries(ids.map(id=>[id,{state:'watching',people:[{name:'PRIVATE executive'}],items:[story(id)]}]));
  const calls=[];
  let r;
  const monitor=monitoring ? createMonitor(store,{
    site:monitoring, external:async()=>({items:[],channels:[]}), configured:()=>false, onScan:cid=>r.reconcile(w,cid)
  }) : {get:cid=>feeds[cid]};
  const adapters={
    verifyCompetitors,now,
    analyzeSignals(settings,input,{signal}){
      calls.push({type:'brief',settings,input,signal});
      return analyze(input,signal);
    },
    suggestCompetitors(settings,input,{signal}){
      calls.push({type:'competitors',settings,input,signal});
      return rivals;
    }
  };
  function restart(){r?.stop();r=createResearch(store,monitor,adapters);}
  restart();
  t.after(()=>{r.stop();monitor.stop?.();db.close();});
  return {
    calls,w,offer,feeds,restart,monitor,
    recheck:(id,stamp)=>r.recheck(id,stamp),
    reconcile:cid=>r.reconcile(w,cid), report:(id='a',full=true)=>r.report(id,full),
    cache:()=>db.prepare('SELECT * FROM research').all()
  };
}

test('outside listings and homepage copy alone do not trigger a model call',async t=>{
  const ctx=setup(t);
  ctx.feeds.a.items=[story('headline',{origin:'free'}),story('interview',{origin:'free',category:'interview'}),story('home',{category:'company'})];
  ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'sparse');
  assert.equal(ctx.calls.length,0);
  assert.equal(ctx.report().ids.length,3);
});

test('a business change outranks an unrelated outside listing with a common word',()=>{
  const offer={id:'one',name:'Tools',profile:{description:'Research with distribution teams in the field.'}};
  const items=[story('a',{origin:'free',title:'With friends in the desert',date:''}),
    story('b',{origin:'free',title:'Company enters storage business',date:''})];
  assert.equal(shortlist({items},company('test'),offer)[0].id,'b');
});

test('ranks relevant recent updates, suppresses duplicate passages, limits the prompt and keeps older context',()=>{
  const c=company('a'),offer={id:'one',name:'Platform',profile:{description:'warehouse automation'}};
  const items=[
    story('ordinary',{category:'blog'}),story('undated',{date:''}),story('old',{date:'2023-08-03'}),
    story('board',{category:'job',origin:'board'}),
    story('related',{category:'blog',excerpt:'Investing in warehouse automation this year.'}),
    story('repeat',{category:'blog',excerpt:'INVESTING IN  WAREHOUSE AUTOMATION THIS YEAR. '})
  ];
  const rank=()=>shortlist({items},c,offer,Date.parse('2026-03-12'));
  const list=rank();
  assert.deepEqual(list.map(i=>i.id),['related','ordinary','board','old','undated']);
  assert.deepEqual(list.map(i=>i.recent),[true,true,true,false,false]);
  assert.doesNotMatch(JSON.stringify(list),/PRIVATE/);
  for(let i=0;i<10;i++)items.push(story('other'+i));
  assert.equal(rank().length,8);
});

test('excluded, restricted, dismissed, other-offer, social and temporary search results never reach analysis',async t=>{
  const ctx=setup(t);
  const c=ctx.w.companies[0];
  c.sources=[
    {id:'x',excluded:true}, {id:'block',kind:'block'}, {id:'other',offerId:'two'},
    {id:'editor',quote:'PRIVATE manual note',offerId:'one'}
  ];
  ctx.feeds.a.items=[
    ...c.sources.map(s=>story(s.id,{source:s.id})),
    story('ignored',{dismissed:true}),story('temp',{origin:'search'}),story('social',{category:'linkedin'}),
    story('contact',{origin:'private'}),story('empty',{excerpt:'',title:'Hi'})
  ];
  ctx.reconcile();await tick();
  assert.deepEqual(ctx.report().ids,['editor']);
  assert.equal(ctx.report().status,'ready');
  assert.doesNotMatch(JSON.stringify([ctx.calls,ctx.cache()]),/PRIVATE/);
  c.sources.at(-1).excluded=true;
  ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'sparse');
  assert.equal(ctx.report().summary,undefined);
  assert.equal(ctx.calls.length,1);
  assert.deepEqual(ctx.cache(),[]);
});

test('a completed monitor pass starts the brief without a workspace edit or review click',async t=>{
  const read=Promise.withResolvers();
  const ctx=setup(t,{monitoring:()=>read.promise});
  const before=structuredClone(ctx.w);
  ctx.monitor.start();ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'sparse');
  read.resolve({items:[story('first',{excerpt:'First short update'}),story('second',{excerpt:'Second short update'})],channels:[]});
  await tick();await tick();
  assert.equal(ctx.report().status,'ready');
  assert.equal(ctx.report().count,2);
  assert.equal(ctx.calls.length,1);
  assert.deepEqual(ctx.w,before);
});

test('a later saved copy of the same URL cannot bypass an exclusion',async t=>{
  const article=story('shared');
  const ctx=setup(t,{monitoring:async()=>({items:[article],channels:[]})});
  const c=ctx.w.companies[0];
  c.sources=[
    {id:'hidden',url:article.url+'/?utm_source=email#top',excluded:true},
    {id:'saved',url:article.url,quote:'PRIVATE notes'}
  ];
  ctx.monitor.start();ctx.reconcile();await tick();await tick();
  assert.equal(ctx.report().status,'sparse');
  assert.equal(ctx.calls.length,0);
  c.sources[0].excluded=false;
  ctx.monitor.reconcile();ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'ready');
  assert.equal(ctx.calls.length,1);
});

test('the queue is serial, skips unchanged inputs, and uses cached results across restarts',async t=>{
  const first=Promise.withResolvers();
  const ctx=setup(t,{ids:['a','b'],analyze:input=>input.company.domain==='a.test'?first.promise:brief(input)});
  ctx.offer.profile={description:'Automated warehouse scheduling',website:'',alternatives:''};
  ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'writing');
  assert.equal(ctx.report('b').status,'queued');
  assert.equal(ctx.report('').status,'queued');
  ctx.w.revision++;ctx.reconcile();ctx.reconcile('a');await tick();
  assert.equal(ctx.calls.length,1);
  first.resolve(brief(ctx.calls[0].input));await tick();await tick();await tick();
  assert.deepEqual(ctx.calls.map(call=>call.type),['brief','brief','competitors']);
  assert.doesNotMatch(JSON.stringify(ctx.calls),/PRIVATE/);
  assert.deepEqual(ctx.report('').items,rivals.items);
  assert.deepEqual(ctx.report('a',false),{status:'ready',offerId:'one',count:1});
  assert.equal(ctx.cache().length,3);
  ctx.restart();
  ctx.feeds.a.items[0].lastSeen=Date.now();
  ctx.w.companies[0].sources=[{id:'archived',offerId:ctx.offer.id,quote:'PRIVATE saved passage'}];
  ctx.feeds.a.items[0].source='archived';
  ctx.offer.event='A private follow-up';
  ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'ready');
  assert.equal(ctx.report('b').status,'ready');
  assert.equal(ctx.report('').status,'ready');
  assert.equal(ctx.calls.length,3);
  ctx.offer.profile={...ctx.offer.profile,description:'Scheduling and freight payments'};
  ctx.reconcile();await tick();await tick();
  assert.equal(ctx.calls.length,6);
  assert.equal(ctx.calls.at(-1).input.profile.description,ctx.offer.profile.description);
});

test('switches offers without crossing summaries and expires stale input on a later scan',async t=>{
  const ctx=setup(t,{analyze:input=>({...brief(input),summary:input.offer.name})});
  ctx.w.offers.push({...ctx.offer,id:'two',name:'Customs support'});
  ctx.reconcile();await tick();
  const original=ctx.report();
  ctx.w.activeOffer='two';ctx.reconcile();await tick();
  assert.equal(ctx.report().summary,'Customs support');
  assert.equal(ctx.cache().length,2);
  ctx.w.activeOffer='one';ctx.reconcile();await tick();
  assert.deepEqual(ctx.report(),original);
  assert.equal(ctx.calls.length,2);
  ctx.feeds.a.items.push(story('new'));
  ctx.reconcile('a');
  assert.equal(ctx.report().summary,undefined);
  await tick();
  assert.notEqual(ctx.report().stamp,original.stamp);
  assert.equal(ctx.calls.length,3);
  ctx.w.offers.pop();ctx.reconcile();
  assert.deepEqual(ctx.cache().map(row=>row.offer),['one']);
});

test('pause aborts an active job and removes queued work, ignoring a late result on resume',async t=>{
  const first=Promise.withResolvers();
  let calls=0;
  const ctx=setup(t,{ids:['a','b'],analyze:input=>++calls===1?first.promise:brief(input)});
  ctx.reconcile();await tick();
  ctx.feeds.a.state=ctx.feeds.b.state='paused';
  ctx.reconcile();
  assert.ok(ctx.calls[0].signal.aborted);
  first.resolve({summary:'Stale result',citations:['a']});await tick();await tick();
  assert.equal(ctx.report().status,'paused');
  assert.equal(ctx.report('b').status,'paused');
  assert.deepEqual(ctx.cache(),[]);
  assert.equal(ctx.calls.length,1);
  ctx.feeds.a.state='watching';ctx.reconcile('a');await tick();
  assert.equal(ctx.report().status,'ready');
  assert.equal(ctx.report().summary,ctx.feeds.a.items[0].excerpt);
  assert.equal(ctx.calls.length,2);
  ctx.w.companies.shift();ctx.reconcile();
  assert.deepEqual(ctx.cache(),[]);
  assert.equal(ctx.report().summary,undefined);
});

test('hosted analysis and competitor suggestions need explicit opt-in, revocation removes results',async t=>{
  const ctx=setup(t);
  ctx.offer.profile={description:'Order processing'};
  for (const provider of ['openai','anthropic','none']){
    ctx.w.model={provider,model:'fake'};
    ctx.reconcile();await tick();
    assert.equal(ctx.report().status,'off');
    assert.equal(ctx.report('').status,'off');
  }
  assert.equal(ctx.calls.length,0);
  ctx.w.model={provider:'anthropic',model:'fake',automatic:true};
  ctx.reconcile();await tick();await tick();
  assert.equal(ctx.calls.length,2);
  assert.equal(ctx.cache().length,2);
  assert.doesNotMatch(JSON.stringify(ctx.calls),/PRIVATE/);
  ctx.w.model={provider:'anthropic',model:'fake',automatic:false};
  ctx.reconcile();await tick();
  assert.deepEqual(ctx.cache(),[]);
  assert.equal(ctx.report().status,'off');
  assert.equal(ctx.report('').items,undefined);
  assert.equal(ctx.calls.length,2);
});

test('a failure is private, not cached and retried on a new monitor check rather than a workspace revision',async t=>{
  let attempts=0;
  const ctx=setup(t,{analyze:input=>{
    if (++attempts===1) throw new Error('PRIVATE provider failure');
    if (attempts===2) return {summary:'No citation',citations:[]};
    return brief(input);
  }});
  ctx.reconcile();await tick();
  assert.equal(ctx.report().status,'failed');
  assert.doesNotMatch(JSON.stringify(ctx.report()),/PRIVATE/);
  ctx.w.revision++;ctx.reconcile();await tick();
  assert.equal(attempts,1);
  ctx.reconcile('a');await tick();
  assert.equal(ctx.report().status,'failed');
  assert.deepEqual(ctx.cache(),[]);
  ctx.reconcile('a');await tick();
  assert.equal(ctx.report().status,'ready');
  assert.equal(attempts,3);
});

test('verification can start from saved suggestions without another prompt and respects cancellation',async t=>{
  const first=Promise.withResolvers(),checks=[];
  const h=setup(t,{ids:[],verifyCompetitors:(product,items,{signal})=>{
    checks.push(signal);
    return checks.length===1?first.promise:{items:[{...items[0],verified:true}]};
  }});
  h.offer.profile={website:'https://widgets.com',description:'Warehouse logistics'};
  h.reconcile();await tick();assert.equal(h.calls.length,1);assert.equal(checks.length,0);
  h.offer.checkSites=true;h.reconcile();await tick();assert.equal(h.report('').checking,true);
  h.offer.checkSites=false;h.reconcile();first.resolve({items:[]});await tick();assert.ok(checks[0].aborted);
  assert.deepEqual(h.report('').items,rivals.items);
  h.offer.checkSites=true;h.reconcile();await tick();
  assert.equal(h.report('').items[0].verified,true);
  h.restart();h.reconcile();await tick();
  assert.equal(h.report('').items[0].verified,true);
  assert.equal(checks.length,2);assert.equal(h.calls.length,1);
});

test('unavailable suggestions can be retried from cache and refresh when due without another model call',async t=>{
  let time=Date.now(),attempts=0;
  const h=setup(t,{ids:[],now:()=>time,verifyCompetitors:async(_,items)=>{
    attempts++;
    if(attempts===2)throw new Error('Temporary error');
    return {items:items.map(x=>({...x,verification:{status:attempts===1?'unavailable':'identity'}}))};
  }});
  h.offer.profile={website:'acme.com',description:'Warehouse logistics'};
  h.offer.checkSites=true;h.reconcile();await tick();await tick();
  const {stamp}=h.report('');
  assert.equal(attempts,1);
  assert.throws(()=>h.recheck('one','stale'),e=>e.status===409);
  assert.throws(()=>h.recheck('other',stamp),e=>e.status===409);
  assert.equal(h.recheck('one',stamp).checking,true);
  h.recheck('one',stamp);await tick();
  assert.equal(h.report('').checkFailed,true);
  assert.equal(h.report('').items[0].verification.status,'unavailable');
  assert.throws(()=>h.recheck('one',stamp),e=>e.status===429);
  time+=86400001;
  h.restart();h.reconcile();await tick();
  assert.equal(h.report('').items[0].verification.status,'identity');
  assert.equal(attempts,3);assert.equal(h.calls.length,1);
  h.offer.checkSites=false;h.reconcile();
  assert.throws(()=>h.recheck('one',stamp),e=>e.status===409);
});

test('retain prior in-house work and a separate partnership without reviving dismissed signals',()=>{
  const now=Date.parse('2026-03-14'), offer={name:'Knowledge base',profile:{description:'Find answers in internal documents'}};
  const items=Array.from({length:12},(_,i)=>story('recent-'+i));
  items.push(story('internal',{date:'2024-01-03',category:'blog',excerpt:'Employees use our internal knowledge assistant to review proposals.'}),
    story('partner',{date:'2024-02-14',excerpt:'We partnered with an AI assistant vendor to improve support.'}),
    story('hidden',{dismissed:true,excerpt:'Employees use our internal search engine to look up release notes.'}));
  const chosen=shortlist({items},company('test'),offer,now);
  assert.equal(chosen.length,8);
  assert.equal(chosen.filter(x=>x.recent).length,6);
  assert.deepEqual(chosen.filter(x=>!x.recent).map(x=>x.id).sort(),['internal','partner']);
});

test('reserving space for an interview never erases a workflow already in the eighth slot',()=>{
  const now=Date.parse('2026-03-14'),offer={name:'Knowledge base'};
  const items=Array.from({length:7},(_,i)=>story('recent-'+i));
  items.push(story('covered',{category:'blog',date:'2025-11-12',excerpt:'Employees use our internal search engine to look up documentation.'}),
    story('other',{origin:'free',category:'news',date:'2025-10-23',title:'New partnerships in other markets'}));
  const results=shortlist({items},company('test'),offer,now);
  assert.equal(results.length,8);
  assert.ok(results.some(x=>x.id==='other'));
  assert.ok(results.some(x=>x.id==='covered'));
});
