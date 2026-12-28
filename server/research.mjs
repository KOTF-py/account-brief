import {createHash} from 'node:crypto';
import {analyzeSignals} from './analyst.mjs';
import {suggestCompetitors,verifyCompetitors} from './competitors.mjs';
import {identity,isDirectory} from './monitor.mjs';
import {RequestError} from './store.mjs';
import {overlap} from './challenge.mjs';

const day=86400000;
const stamp=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const enabled=m=>m.provider!=='none' && (m.automatic??m.provider==='ollama');
const noise=new Set('that this their from they your with into over each teams across using about what when more other than through company product'.split(' '));
const lexicon=value=>new Set((value.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)||[]).filter(w=>!noise.has(w)));

function productForModel({name,market,roles,profile}){
  return {name,market,roles,profile};
}

// Rank only public monitoring results. Search snippets, personal profiles,
// restrictions, event notes and manually entered passages never leave the workspace.
export function shortlist(feed,c,offer,now=Date.now()){
  const topics=lexicon([offer.name,offer.market,offer.roles,offer.profile?.description].join(' '));
  const excluded=c.sources.filter(s=>s.excluded||s.kind==='block'||s.offerId&&s.offerId!==offer.id);
  const excludedIds=new Set(excluded.map(s=>s.id));
  const excludedUrls=new Set(excluded.map(s=>identity(s.url)).filter(Boolean));
  const scored=[];
  for(const s of feed.items){
    if(s.dismissed||!['site','board','free'].includes(s.origin)||(s.category==='linkedin'&&s.origin!=='free'))continue;
    if(isDirectory(s)||s.category==='job'&&s.lastSeen!==feed.last)continue;
    if(excludedIds.has(s.source)||excludedUrls.size&&excludedUrls.has(identity(s.url)))continue;
    const {id,title,category,date}=s;
    const excerpt=s.origin==='free'?'':s.excerpt;
    if(!excerpt && title.length<20)continue;
    const terms=lexicon(title+' '+excerpt);
    const relevance=[...topics].filter(word=>terms.has(word)).length;
    const age=date?(now-Date.parse(date))/day:Infinity;
    const recent=age<=180;
    // Break ties between outside listings on the event they name. Incidental
    // matches on common prepositions should not outrank a business decision.
    const change=s.origin==='free'&&/\b(?:acquir\w+|appoint\w+|enters|partnership|launch\w*|merger|expan\w+|opens|agreement|invest\w+)\b/i.test(title);
    const weight=(recent?10:0)+(age<=30?3:0)+Math.min(relevance,5)+(s.origin==='site'?3:change?3:0)+
      (category==='interview'?4:category==='hire'||category==='press'?4:category==='job'?-2:0);
    scored.push({weight,item:{id,title,category,date,excerpt,origin:s.origin,recent,
      ...(s.origin==='free'?{publisher:s.publisher}:{} )}});
  }
  scored.sort((a,b)=>b.weight-a.weight||b.item.date.localeCompare(a.item.date)||a.item.id.localeCompare(b.item.id));
  const seen=new Set(), items=[];
  for(const {item} of scored){
    const key=(item.excerpt||item.title).toLowerCase().replace(/\s+/gu,' ').trim();
    if(seen.has(key))continue;
    seen.add(key);
    items.push(item);
    if(items.length===8)break;
  }
  // Include a recent external perspective without letting a large social feed
  // crowd out announcements published by the company itself.
  const outside=scored.find(x=>x.item.origin==='free'&&x.item.recent);
  if(outside&&items.length===8&&!items.some(x=>x.origin==='free'))items[7]=outside.item;
  const owned=scored.filter(x=>x.item.origin==='site'&&x.item.recent);
  for(const {item} of owned.slice(0,3)){
    if(items.length<8||items.some(x=>x.id===item.id))continue;
    const last=items.findLastIndex(x=>x.origin==='free');
    if(last>=0&&items.filter(x=>x.origin==='free').length>4)items[last]=item;
  }
  // Keep the strongest lead about work already underway even when it predates
  // the latest press cycle. It cannot satisfy a current business need.
  const alternatives=scored.map(({item})=>({item,score:overlap(item,offer)})).filter(x=>x.score)
    .sort((a,b)=>b.score-a.score);
  const kept=new Set();
  for(const {item,score} of alternatives){
    if(kept.size===2||kept.size&&score<3)break;
    const key=(item.excerpt||item.title).toLowerCase().replace(/\s+/gu,' ').trim();
    if(items.some(x=>x.id===item.id)){kept.add(item.id);continue;}
    if(items.some(x=>(x.excerpt||x.title).toLowerCase().replace(/\s+/gu,' ').trim()===key))continue;
    const index=items.length<8?items.length:items.findLastIndex(x=>!kept.has(x.id)&&x!==outside?.item);
    if(index>=0){items.splice(index,1,item);kept.add(item.id);}
  }
  return items;
}

export function createResearch(store,monitor,adapters={}){
  const analyze=adapters.analyzeSignals??analyzeSignals;
  const suggest=adapters.suggestCompetitors??suggestCompetitors;
  const verify=adapters.verifyCompetitors??verifyCompetitors;
  const db=store.db;
  db.exec('CREATE TABLE IF NOT EXISTS research (company TEXT, offer TEXT, stamp TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(company,offer)) STRICT');
  const get=db.prepare('SELECT stamp,result FROM research WHERE company=? AND offer=?');
  const put=db.prepare('INSERT OR REPLACE INTO research VALUES(?,?,?,?)');
  const remove=db.prepare('DELETE FROM research WHERE company=? AND offer=?');
  const queue=new Map(), reports=new Map();
  let active,stopped=false,workspace,recheckTimer;
  const now=adapters.now??Date.now;
  const current=job=>!stopped && reports.get(job.cid)===job;
  function cancel(cid){
    if(cid==='')clearTimeout(recheckTimer);
    reports.get(cid)?.checking?.abort();
    queue.delete(cid);
    if(active?.cid===cid)active.controller.abort();
    reports.delete(cid);
  }
  // Check only the current server-generated shortlist, never URLs from a client.
  // Website checks are independent of model generation and never trigger another prompt.
  function verifyIfEnabled(job,manual=false){
    if(job?.cid!==''||job.status!=='ready'||!job.result?.items?.length)return;
    clearTimeout(recheckTimer);
    const offer=workspace.offers.find(o=>o.id===job.oid);
    if(!offer?.checkSites){
      job.checking?.abort();job.checking=null;
      return;
    }
    if(stopped||job.checking)return;
    if(!manual&&job.result.checkedAt){
      const unresolved=job.result.items.some(x=>x.verification?.status==='unavailable');
      if(!unresolved&&!job.result.checkFailed)return;
      const delay=Math.min(day,job.result.checkedAt+day-now());
      if(delay>0){
        recheckTimer=setTimeout(()=>{if(current(job))verifyIfEnabled(job);},delay);
        recheckTimer.unref();
        return;
      }
    }
    const controller=new AbortController();
    job.checking=controller;
    Promise.resolve().then(()=>verify(job.input,job.result.items,{signal:controller.signal})).then(({items})=>{
      if(!current(job)||controller.signal.aborted)return;
      job.result={items,checkedAt:now()};
    }).catch(()=>{
      if(current(job)&&!controller.signal.aborted)job.result={...job.result,checkedAt:now(),checkFailed:true};
    }).finally(()=>{
      if(!current(job)||controller.signal.aborted||job.checking!==controller)return;
      job.checking=null;
      try{put.run('',job.oid,job.key,JSON.stringify(job.result));}
      catch{job.result.checkFailed=true;}
      verifyIfEnabled(job);
    });
  }
  function recheck(offerId,stamp){
    const job=reports.get('');
    if(!job||job.oid!==offerId||job.key!==stamp||workspace.activeOffer!==offerId||
        !workspace.offers.find(o=>o.id===offerId)?.checkSites||!job.result?.items?.length)
      throw new RequestError('The product or verification setting changed. Refresh the product page.',409);
    if(!job.checking){
      if(job.lastManual&&now()-job.lastManual<30000)throw new RequestError('Wait 30 seconds before checking again.',429);
      job.lastManual=now();
      verifyIfEnabled(job,true);
    }
    return report('');
  }
  async function run(){
    if(active||stopped||!queue.size)return;
    const job=queue.values().next().value;
    queue.delete(job.cid);
    active=job;
    const {cid,oid,key,input,settings,controller}=job;
    const options={signal:controller.signal};
    job.status='writing';
    try{
      const data=await (cid?analyze(settings,input,options):suggest(settings,input,options));
      if(!current(job))return;
      if(cid&&(!data?.summary||!data?.citations?.length))throw new Error('No supported summary');
      put.run(cid,oid,key,JSON.stringify(data));
      job.result=data;
      job.status='ready';
      verifyIfEnabled(job);
    }catch{
      if(current(job))job.status='failed';
    }finally{
      active=null;
      setImmediate(run);
    }
  }

  function schedule(cid,offer,input,initial,paused=false,retry=false){
    const {model:settings}=workspace;
    const oid=offer.id;
    const key=stamp([cid?11:6,oid,settings,input]);
    const old=reports.get(cid);
    if(old?.key===key && old.paused===paused && !(retry&&old.status==='failed'))return;
    cancel(cid);
    const job={cid,oid,key,settings,input,paused,status:initial,controller:new AbortController()};
    reports.set(cid,job);
    const cached=get.get(cid,oid);
    if(cached && (cached.stamp!==key||!enabled(settings)))remove.run(cid,oid);
    if(initial!=='eligible')return;
    if(!enabled(settings)){job.status='off';return;}
    if(cached?.stamp===key){
      job.result=JSON.parse(cached.result);
      job.status='ready';return;
    }
    if(paused){job.status='paused';return;}
    job.status='queued';
    queue.set(cid,job);
    setImmediate(run);
  }
  function company(c,offer,retry){
    const feed=monitor.get(c.id);
    const items=shortlist(feed,c,offer);
    const original=items.filter(s=>s.origin!=='free'&&s.category!=='company'&&s.excerpt);
    const enough=original.length>=2||original.some(s=>s.excerpt.length>=60);
    const {name,domain,region}=c;
    const input={company:{name,domain,region},offer:productForModel(offer),items,people:[]};
    schedule(c.id,offer,input,enough?'eligible':'sparse',feed.state==='paused',retry);
  }
  function reconcile(w=store.workspace(),cid){
    if(stopped||!w)return;
    workspace=w;
    const offer=w.offers.find(o=>o.id===w.activeOffer);
    if(cid){
      const c=w.companies.find(v=>v.id===cid);
      if(c)company(c,offer,true);
      return;
    }
    const ids=new Set(w.companies.map(c=>c.id));
    const offers=new Set(w.offers.map(o=>o.id));
    for(const key of reports.keys())if(key&&!ids.has(key))cancel(key);
    for(const row of db.prepare('SELECT company,offer FROM research').all()){
      if(row.company&&!ids.has(row.company)||!offers.has(row.offer)||!enabled(w.model))remove.run(row.company,row.offer);
    }
    for(const c of w.companies)company(c,offer,false);
    schedule('',offer,productForModel(offer),offer.profile||offer.market&&offer.roles?'eligible':'sparse');
    verifyIfEnabled(reports.get(''));
  }
  function report(cid,full=true){
    const job=reports.get(cid);
    if(!job)return {status:'sparse'};
    const {status,input,result,key,oid}=job;
    const ids=input.items?.map(i=>i.id);
    const out={status,offerId:oid,count:ids?.length||0};
    if(result?.researchOnly)out.researchOnly=true;
    if(!full)return out;
    return {...out,stamp:key,ids,...result,...(cid?{}:{checking:!!job.checking,checkFailed:!!result?.checkFailed})};
  }
  return {reconcile,report,recheck,stop(){stopped=true;clearTimeout(recheckTimer);queue.clear();active?.controller.abort();reports.get('')?.checking?.abort();}};
}
