import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as wait} from 'node:timers/promises';
import {createMonitor} from '../server/monitor.mjs';

const hour=3600000;
const one={id:'one',domain:'widgets.test',sources:[]};
const story={url:'https://widgets.test/news/tool',category:'press',title:'New tool',excerpt:'Shipped to customers.',date:'2025-01-03'};
const home=(items=[story])=>({channels:[{label:'Site',status:'ok',detail:'Read'}],items});
function setup(t,custom={}) {
  const db=new DatabaseSync(':memory:');
  const w={companies:[one]};
  let time=Date.parse('2026-01-01');
  const cfg={now:()=>time,site:async()=>home(), external:async()=>({channels:[],items:[]}),configured:()=>false,...custom};
  let m;
  const start=()=>{m?.stop();m=createMonitor({db,workspace:()=>w},cfg);m.start();};
  start();
  t.after(()=>{m.stop();db.close();});
  return {db,w,start,read:()=>m.get(one.id),refresh:()=>m.reconcile(),ticks:ms=>{time+=ms;m.tick();},
    act:(action,itemId)=>m.command({companyId:one.id,domain:one.domain,action,itemId})};
}

test('daily discovery persists across restarts, deduplicates URLs and never adds evidence',async t=>{
  let runs=0;
  const ctx=setup(t,{site:async domain=>{
    assert.equal(domain,one.domain);runs++;
    return home([story,{...story,url:story.url+'/?utm_source=email#top'},...(runs>1?[{...story,url:story.url+'2',title:'Another story'}]:[])]);
  }});
  await wait();assert.equal(ctx.read().pending,1);
  const old=ctx.read().items[0];
  ctx.act('dismiss',old.id);ctx.start();await wait();
  assert.equal(ctx.read().pending,0);assert.equal(runs,1);
  ctx.ticks(24*hour-1);await wait();assert.equal(runs,1);
  ctx.ticks(1);await wait();assert.equal(runs,2);
  assert.equal(ctx.read().added,1);
  assert.equal(ctx.read().items.length,2);
  assert.equal(ctx.read().pending,1);
  assert.equal(ctx.read().items[0].title,'Another story');
  ctx.act('restore',old.id);assert.equal(ctx.read().pending,2);
  ctx.w.companies=[{...one,sources:[{url:story.url,id:'editor'}]}];ctx.refresh();
  assert.equal(ctx.read().pending,1);
  assert.equal(ctx.read().items[1].source,'editor');
  assert.equal(ctx.w.companies[0].sources.length,1);
});
test('pause aborts in-flight discovery and a domain change cannot inherit another company’s data',async t=>{
  const calls=[];
  const ctx=setup(t,{site:(domain,{signal})=>new Promise(resolve=>calls.push({domain,signal,resolve}))});
  assert.equal(ctx.read().state,'checking');
  ctx.act('pause');assert.ok(calls[0].signal.aborted);
  calls[0].resolve(home());await wait();
  ctx.ticks(48*hour);await wait();assert.equal(calls.length,1);
  ctx.start();assert.equal(ctx.read().state,'paused');
  ctx.act('resume');assert.equal(calls.length,2);
  ctx.w.companies=[{...one,domain:'other.test'}];ctx.refresh();
  assert.ok(calls[1].signal.aborted);
  calls[1].resolve(home());calls[2].resolve(home([]));await wait();
  assert.equal(ctx.read().domain,'other.test');assert.equal(ctx.read().pending,0);
  assert.throws(()=>ctx.act('check'),/domain changed/);
});
test('temporary search requires opt-in, expires, and is omitted from database even on a later save',async t=>{
  const calls=[];
  const ctx=setup(t,{configured:()=>true,external:async({search})=>{
    calls.push(search);
    return search?{channels:[{label:'search-private',origin:'search',detail:'not persisted',status:'ok'}],
      items:[{...story,origin:'search',category:'linkedin',url:'https://linkedin.com/posts/temporary',title:'transient'}]}:
      {items:[],channels:[]};
  }});
  await wait();assert.deepEqual(calls,[false]);
  ctx.act('search-on');ctx.ticks(60000);await wait();assert.deepEqual(calls,[false,true]);
  assert.equal(ctx.read().links,1);
  ctx.act('dismiss',ctx.read().items[0].id);
  assert.doesNotMatch(ctx.db.prepare('select data from monitors').get().data,/transient|search-private|temporary/);
  ctx.ticks(hour);assert.equal(ctx.read().links,0);
  ctx.act('check');await wait();assert.equal(ctx.read().links,1);
  ctx.act('search-off');assert.equal(ctx.read().links,0);
});
test('site failures preserve previous findings and retry in six hours without revealing error messages',async t=>{
  let run=0;
  const ctx=setup(t,{site:async()=>{if(++run===2)throw new Error('confidential');return home();}});
  await wait();assert.throws(()=>ctx.act('check'),/minute/);
  assert.throws(()=>ctx.act('search-on'),/server/);
  ctx.ticks(61000);ctx.act('check');await wait();
  assert.equal(ctx.read().state,'limited');
  assert.equal(ctx.read().pending,1);
  assert.doesNotMatch(JSON.stringify(ctx.read()),/confidential/);
  assert.equal(ctx.read().next-ctx.read().last,6*hour);
  ctx.ticks(6*hour);await wait();assert.equal(ctx.read().state,'watching');
});
test('changes reopen a dismissed signal. A future date stays unknown. Unsafe URLs are dropped.', async t=>{
  let runs=0;
  const ctx=setup(t,{site:async()=>home([{...story,title:'Revised '+(++runs),date:'2030-01-01'},
    {...story,url:'javascript:alert(1)'},{...story,url:story.url+'?token=redacted'}])});
  await wait();assert.equal(ctx.read().items.length,1);
  const item=ctx.read().items[0];assert.equal(item.date,'');
  ctx.act('dismiss',item.id);ctx.ticks(24*hour);await wait();
  assert.equal(ctx.read().pending,1);assert.equal(ctx.read().added,0);
  assert.equal(ctx.read().items[0].firstSeen,item.firstSeen);
});


test('outside coverage requires its own opt-in and persists and pauses independently of paid discovery',async t=>{
  let lookups=0,paid=0;
  const h=setup(t,{configured:()=>true,external:async({search})=>{if(search)paid++;return home([]);},
    indexed:async()=>home([]),free:async()=>{lookups++;return home([{...story,url:'https://press.test/a',publisher:'Press',origin:'free'},{...story,origin:'free'}]);}});
  await wait();assert.equal(h.read().free,null);assert.equal(lookups,0);
  h.act('free-on');await wait();assert.equal(h.read().free.count,1);assert.equal(h.read().total,2);
  h.start();await wait();assert.equal(lookups,1);assert.equal(h.read().free.count,1);
  h.act('pause');h.ticks(25*hour);await wait();assert.equal(lookups,1);
  h.act('resume');await wait();assert.equal(lookups,2);assert.equal(paid,0);
  h.act('free-off');h.start();await wait();assert.equal(h.read().free,null);assert.equal(h.read().total,1);
  assert.doesNotMatch(h.db.prepare('select data from monitors').get().data,/press\.test/);
  h.act('free-on');await wait();assert.equal(lookups,2);
});
test('late results cannot restore removed matches',async t=>{
  const task=Promise.withResolvers();
  let signal;
  const h=setup(t,{free:async input=>{signal=input.signal;return task.promise;},indexed:async()=>home([])});
  await wait();h.act('free-on');h.act('free-off');assert.ok(signal.aborted);
  task.resolve(home([{...story,url:'https://press.test/late',origin:'free'}]));await wait();
  assert.equal(h.read().free,null);assert.equal(h.read().total,1);
});

test('a vacancy missing from the latest check stays visible without entering a current brief',async t=>{
  const {signalList}=await import('../public/signals.mjs');
  const {shortlist}=await import('../server/research.mjs');
  const vacancy={...story,title:'Sales trainer',category:'job',url:'https://widgets.test/jobs/trainer'};
  let listed=true;
  const ctx=setup(t,{site:async()=>home(listed?[vacancy]:[])});
  await wait();
  const ids=()=>shortlist(ctx.read(),one,{name:'Training'}).map(s=>s.title);
  const render=()=>signalList(ctx.read(),{bucket:'review',category:'job'});
  assert.deepEqual(ids(),['Sales trainer']);
  listed=false;
  ctx.ticks(24*hour);await wait();
  assert.equal(ctx.read().items.length,1);
  assert.deepEqual(ids(),[]);
  assert.equal(ctx.read().title,'');
  assert.match(render(),/Not seen at last check/);
  listed=true;
  ctx.ticks(24*hour);await wait();
  assert.deepEqual(ids(),['Sales trainer']);
  assert.doesNotMatch(render(),/Not seen at last check/);
});
