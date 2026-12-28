import { createHash } from 'node:crypto';
import { RequestError, id, record, sourceURL } from './store.mjs';
import { discoverSite } from './discover.mjs';
import { discoverExternal, searchAvailable } from './external.mjs';
import { discoverFree } from './free-search.mjs';
import { discoverIndexed } from './indexed.mjs';

const hour = 3600000;
const day = 24 * hour;
const categories = new Set(['press','news','blog','hire','job','company','linkedin','interview']);
const clean = (s,n) => typeof s === 'string' ? s.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069\s]+/gu,' ').trim().slice(0,n) : '';
const key = s => createHash('sha256').update(s).digest('hex').slice(0,32);
function urlOf(raw) {
  try {
    const u = new URL(sourceURL(raw,true));
    if (u.protocol !== 'https:' || u.port) return '';
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_.+|fbclid|gclid|mc_cid|mc_eid|trk|trackingId)$/i.test(k)) u.searchParams.delete(k);
    }
    return u.href.length <= 2048 ? u.href : '';
  } catch { return ''; }
}
export const identity = raw => urlOf(raw).replace(/^https:\/\/www\./,'https://').replace(/\/$/,'');
export const isDirectory=s=>/^(?:(?:media(?: & analyst)?|press|investor) contacts?|people@\S+|videos|executive bios?|industry analyst relations|media kit|leadership team|investor relations|newsroom)$/i.test(s.title)||/\bfeed of .{0,80} results\b/i.test(s.excerpt);
const recent = (a,b) => b.changed - a.changed || b.date.localeCompare(a.date) || a.title.localeCompare(b.title);
function itemOf(x, time) {
  const url=urlOf(x.url), title=clean(x.title,200);
  if (!url || !title || !categories.has(x.category)) return;
  const valid = /^\d{4}-\d\d-\d\d$/.test(x.date) && Date.parse(x.date)<=time &&
    new Date(x.date).toISOString().slice(0,10) === x.date;
  return {id:key(identity(url)),url,title,excerpt:clean(x.excerpt,600),date:valid?x.date:'',
    category:x.category,origin:['search','board','free'].includes(x.origin)?x.origin:'site',
    ...(x.origin==='free'?{publisher:clean(x.publisher,90)}:{}),
    firstSeen:time,lastSeen:time,changed:time,dismissed:false};
}
function channelOf(x) {
  return {label:clean(x.label,70),status:['ok','limited'].includes(x.status)?x.status:'unavailable',
    detail:clean(x.detail,260),url:urlOf(x.url)};
}
function merge(previous, incoming, time) {
  const known = new Map(previous.map(s=>[s.id,s]));
  const seen = new Set();
  for (const raw of incoming) {
    const s=itemOf(raw,time);
    if (!s || seen.has(s.id)) continue;
    seen.add(s.id);
    const old=known.get(s.id);
    if (old) {
      s.firstSeen=old.firstSeen;
      s.date ||= old.date;
      s.excerpt ||= old.excerpt;
      const changed = old.title!==s.title || old.date!==s.date || old.excerpt!==s.excerpt;
      if (!changed) s.changed=old.changed;
      s.dismissed=old.dismissed && !changed;
    }
    known.set(s.id,s);
  }
  return [...known.values()].sort(recent).slice(0,80);
}
const empty = c => ({id:c.id,domain:c.domain,paused:false,search:false,last:0,next:0,
  channels:[],items:[],people:[],lastSuccess:0,added:0});
const failed = label => ({label,status:'unavailable',detail:'Could not finish this check. Earlier finds are kept.'});

// A scan never writes to the user-edited workspace. Owner actions and page checks
// have independent revisions, so a background refresh cannot undo an edit.
export function createMonitor(store, options={}) {
  const {site=discoverSite, external=discoverExternal, configured=searchAvailable, now=Date.now} = options;
  const db=store.db;
  db.exec('CREATE TABLE IF NOT EXISTS monitors (company TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT');
  const write=db.prepare('INSERT INTO monitors(company,data) VALUES(?,?) ON CONFLICT(company) DO UPDATE SET data=excluded.data');
  const remove=db.prepare('DELETE FROM monitors WHERE company=?');
  const records = new Map(db.prepare('SELECT company,data FROM monitors').all().map(row=>[row.company,JSON.parse(row.data)]));
  // Refresh first-party articles and profiles on upgrade without triggering an extra paid search.
  for (const m of records.values()) if (m.reader!==4 && !m.search && !m.paused) m.next=0;
  const active = new Map(), snippets = new Map(), saved = new Map(), outside = new Map();
  let stopped=false, timer;
  const persist = m => write.run(m.id,JSON.stringify(m));
  function abort(cid) {
    outside.get(cid)?.abort();
    outside.delete(cid);
    active.get(cid)?.abort();
    active.delete(cid);
    snippets.delete(cid);
  }
  function reconcile(w=store.workspace()) {
    const companies=new Map((w?.companies||[]).map(c=>[c.id,c]));
    for (const [cid,m] of records) {
      if (companies.get(cid)?.domain!==m.domain) {
        abort(cid); records.delete(cid); remove.run(cid);
      }
    }
    saved.clear();
    for (const c of companies.values()) {
      saved.set(c.id,new Map(c.sources.map(s=>[identity(s.url),s.id])));
      if (!records.has(c.id)) {
        const m=empty(c);
        records.set(c.id,m); persist(m);
      }
    }
    tick();
  }
  async function check(m, controller) {
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]);
    const valid=()=>!stopped && !controller.signal.aborted && records.get(m.id)===m;
    let home, extra;
    try {
      home=await site(m.domain,{signal});
    } catch { home={items:[],channels:[failed('Company website')]}; }
    if (!valid()) return;
    const search=m.search && configured();
    try {
      extra=await external({domain:m.domain,signal,boards:home.boards||[],linkedin:home.linkedin||'',search});
    } catch { extra={items:[],channels:[failed('Additional sources')]}; }
    if (!valid()) return;
    const time=now();
    const permanent=extra.items.filter(x=>x.origin==='board');
    const items=merge(m.items,[...home.items,...permanent],time);
    const channels=[...home.channels,...extra.channels.filter(x=>x.origin!=='search')].slice(0,24).map(channelOf);
    if (/^https:\/\/(?:[a-z]+\.)?linkedin\.com\/company\//i.test(home.linkedin||'')) {
      channels.push(channelOf({label:'LinkedIn page',status:'limited',url:home.linkedin,
        detail:'Company profile linked from the website. Only linked posts can be found directly.'}));
    }
    const success=items.some(i=>i.lastSeen===time)||channels.some(x=>x.status==='ok');
    m.reader=4;
    m.last=time;
    m.next=time+(success?day:6*hour);
    if (success) m.lastSuccess=time;
    m.channels=channels;
    if (Array.isArray(home.people)) m.people=home.people.slice(0,12);
    m.people ??= [];
    if (home.linkedin!==undefined) m.linkedin=channels.find(c=>c.label==='LinkedIn page')?.url||'';
    m.items=items;
    m.added=items.filter(i=>i.firstSeen===time).length;
    persist(m);
    // Brave metadata and matches are temporary. They never enter SQLite, a
    // model prompt, an evidence form or an exported plan through discovery.
    if (search) {
      const owned=new Set(items.map(x=>x.id));
      snippets.set(m.id,{expires:time+hour,
        items:merge([],extra.items.filter(x=>x.origin==='search'),time).filter(i=>!owned.has(i.id)).slice(0,20),
        channels:extra.channels.filter(x=>x.origin==='search').map(channelOf)});
    } else snippets.delete(m.id);
  }
  // Outside coverage has its own schedule. Slow or throttled providers
  // never delay the first-party brief or retrigger paid search.
  async function checkOutside(m,job){
    const signal=AbortSignal.any([job.signal,AbortSignal.timeout(20000)]);
    const {domain,linkedin,people=[]}=m;
    const tasks=[['News and interviews',options.free??discoverFree],['LinkedIn index',options.indexed??discoverIndexed]];
    const responses=await Promise.all(tasks.map(async ([name,read])=>{
      try{return await read({domain,linkedin,people,signal});}
      catch{return {items:[],channels:[failed(name)]};}
    }));
    if(stopped||job.signal.aborted||outside.get(m.id)!==job||!m.free)return;
    const time=now(),fromWeb=responses.flatMap(r=>r.items).filter(i=>i.origin==='free');
    const items=merge(m.free.items,fromWeb,time).slice(0,32);
    m.free={items,channels:responses.flatMap(r=>r.channels).slice(0,6).map(channelOf),last:time,next:time+day};
    m.freeAfter=time+day;
    persist(m);
  }
  function tick() {
    if (stopped) return;
    const time=now();
    for(const m of records.values()){
      if(outside.size>=2)break;
      if(!m.free||m.paused||outside.has(m.id)||m.free.next>time)continue;
      const job=new AbortController();
      outside.set(m.id,job);
      checkOutside(m,job).catch(()=>{
        if(!stopped&&!job.signal.aborted&&m.free){
          m.free.next=now()+day;
          m.free.channels=[failed('Outside coverage')];
        }
      }).finally(()=>{
        if(outside.get(m.id)===job)outside.delete(m.id);
        if(!stopped&&!job.signal.aborted){
          options.onScan?.(m.id);
          setImmediate(tick);
        }
      });
    }
    for (const [cid,v] of snippets) if (v.expires<=time) snippets.delete(cid);
    const due=[...records.values()].filter(m=>!m.paused&&m.next<=time&&!active.has(m.id)).sort((a,b)=>a.next-b.next);
    for (const m of due) {
      if (active.size>=2) break;
      const job=new AbortController();
      active.set(m.id,job);
      check(m,job).catch(()=>{
        if (stopped || job.signal.aborted) return;
        m.next=now()+6*hour;
        m.channels=[failed('Discovery')];
        console.error('Failed to store a monitoring check. Check the private data directory.');
      }).finally(()=>{
        if (active.get(m.id)===job) active.delete(m.id);
        if (!stopped) {
          options.onScan?.(m.id);
          setImmediate(tick);
        }
      });
    }
  }
  function find(cid) {
    const m=records.get(id(cid));
    if (!m) throw new RequestError('Company not found. Reload your watchlist.',404);
    return m;
  }
  function describe(m,full) {
    const matched=saved.get(m.id);
    const owned=new Set(m.items.map(s=>s.id));
    const web=(m.free?.items||[]).filter(s=>!owned.has(s.id));
    const visible=m.items.filter(s=>!isDirectory(s)||s.dismissed||matched.has(identity(s.url)));
    const combined=[...visible,...web].sort((a,b)=>b.date.localeCompare(a.date)||recent(a,b));
    // A sampled board can drop a listing without the employer closing the role.
    const observed=combined.filter(s=>s.category!=='job'||s.lastSeen===m.last);
    const pending=observed.filter(s=>!s.dismissed&&!matched.has(identity(s.url)));
    const cached=snippets.get(m.id);
    const temp=cached?.expires>now()?cached:null;
    const state=m.paused?'paused':active.has(m.id)?'checking':m.next<=now()?'queued':
      m.lastSuccess===m.last && m.last?'watching':'limited';
    const result={id:m.id,domain:m.domain,state,last:m.last,next:m.paused?0:m.next,added:m.added,
      pending:pending.length,total:combined.filter(s=>!s.dismissed).length,links:temp?.items.length||0,lastSuccess:m.lastSuccess,
      outsideBusy:outside.has(m.id)||Boolean(!m.paused&&m.free&&m.free.next<=now()),
      title:pending[0]?.title||observed.find(s=>!s.dismissed)?.title||temp?.items[0]?.title||''};
    if (!full) return result;
    return {...result,search:m.search,configured:configured(),expires:temp?.expires,
      people:m.people||[],linkedin:m.linkedin||m.channels.find(c=>c.label==='LinkedIn page')?.url||'',
      free:m.free?{last:m.free.last,next:m.free.next,count:web.filter(s=>!s.dismissed).length,channels:m.free.channels}:null,
      freeAfter:m.freeAfter||0,channels:[...m.channels,...(temp?.channels||[])],
      items:[...combined.map(s=>({...s,source:matched.get(identity(s.url))||''})),...(temp?.items||[])]};
  }
  function command(body) {
    const {companyId,domain,action,itemId}=record(body,['companyId','domain','action','itemId']);
    const m=find(companyId);
    if (m.domain!==domain) throw new RequestError('The company domain changed. Reload this page.',409);
    if (action==='dismiss'||action==='restore') {
      const item=m.items.find(x=>x.id===id(itemId))||m.free?.items.find(x=>x.id===id(itemId));
      if (!item) throw new RequestError('This result is no longer available.',404);
      item.dismissed=action==='dismiss';
    } else if (action==='pause') {
      abort(m.id);m.paused=true;
    } else if (action==='resume') {
      m.paused=false;
    } else if (action==='check') {
      if (m.paused) throw new RequestError('Resume monitoring first.');
      if (active.has(m.id)) return describe(m,true);
      if (m.last && now()-m.last<60000) throw new RequestError('Checked less than a minute ago. Try again shortly.',429);
      m.next=0;
    } else if (action==='free-on') {
      if(m.paused)throw new RequestError('Resume monitoring first.');
      if(!m.free)m.free={items:[],channels:[],last:0,next:m.freeAfter||0};
    } else if (action==='free-off') {
      outside.get(m.id)?.abort();
      outside.delete(m.id);
      delete m.free;
    } else if (action==='search-on'||action==='search-off') {
      const enable=action==='search-on';
      if (enable && !configured()) throw new RequestError('Configure the search API on your server first.');
      if (enable!==m.search) {
        abort(m.id);
        m.search=enable;
        if(enable) m.next=m.last?Math.min(m.next,m.last+60000):0;
      }
    } else throw new RequestError('Unknown monitoring action.');
    persist(m);
    tick();
    return describe(m,true);
  }
  return {
    target(cid,optional=false){
      const m=optional?records.get(cid):find(cid);
      return m && {domain:m.domain,paused:m.paused};
    },
    start(){reconcile(); timer=setInterval(tick,30000);timer.unref();},
    stop(){stopped=true; clearInterval(timer); for(const job of [...active.values(),...outside.values()])job.abort(); snippets.clear();},
    get:cid=>cid===null?{monitors:[...records.values()].map(m=>describe(m,false))}:describe(find(cid),true),
    reconcile,command,tick
  };
}
