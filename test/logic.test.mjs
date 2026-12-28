import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCompanies, domainOf, decide, notes, today, fingerprint} from '../public/logic.mjs';
import {briefing} from '../public/briefing.mjs';
import {badge} from '../public/views.mjs';

const offer={id:'training',name:'Partner workshops',market:'North',roles:'Enablement',event:'Partner day'};
function example() {
  const sources=['priority','role','need'].map(kind=>({
    kind,id:kind,date:today(),title:kind,quote:kind+' primary statement',url:'https://example.com/'+kind,
    role:kind==='role'?'Regional manager':'',offerId:kind==='need'?offer.id:'',excluded:false,type:'Company blog'
  }));
  return {id:'one',name:'A Sample',region:'North',domain:'example.com',sources,briefs:{},plans:[]};
}

function summary(state, company, details={}) {
  const w={model:{provider:'none'}};
  const monitor={id:company.id,domain:company.domain,items:[],state,
    report:{status:'sparse',offerId:offer.id},...details};
  return briefing(w,company,offer,monitor,'stamp',badge);
}

test('an incomplete first check is not a negative result about company priorities or leaders',()=>{
  const c={...example(),sources:[]};
  const failed=summary('limited',c);
  assert.match(failed,/could not finish checking/i);
  assert.match(failed,/href="#company\/one\/signals">[^<]*retry/i);
  assert.match(failed,/data-act="new-source"/);
  assert.doesNotMatch(failed,/Open outreach plan/);
  assert.doesNotMatch(failed,/No published priority|No named leaders|A brief starts/);
  const complete=summary('watching',c);
  assert.match(complete,/No published priority/);
  assert.doesNotMatch(complete,/could not finish checking/i);
  assert.match(complete,/choose a model/i);
});

test('an incomplete refresh keeps saved findings and restrictions visible',()=>{
  const c=example();
  c.sources.push({...c.sources[0],id:'restriction',kind:'block',quote:'All new purchases are on hold.'});
  const failed=summary('limited',c);
  assert.match(failed,/priority primary statement/);
  assert.match(failed,/Outreach is on hold/);
  assert.match(failed,/All new purchases are on hold/);
  assert.doesNotMatch(failed,/data-act="new-source"/);
  assert.match(failed,/last check was incomplete/i);
  const paused=summary('paused',c,{last:20,lastSuccess:10});
  assert.match(paused,/resume checks/i);
  assert.doesNotMatch(paused,/retry/i);
});

test('a failed refresh with earlier articles still links to the outreach plan',()=>{
  const c={...example(),sources:[]};
  const item={id:'one',title:'New offices',url:'https://example.com/news',date:today()};
  const html=summary('limited',c,{items:[item],report:{status:'off',ids:[item.id]}});
  assert.match(html,/last check was incomplete/i);
  assert.match(html,/New offices/);
  assert.match(html,/Open outreach plan/);
  assert.doesNotMatch(html,/data-act="new-source"/);
});

test('pasting or loading companies canonicalizes hosts, removes duplicates and keeps subsidiaries',()=>{
  const {companies,skipped,errors}=parseCompanies('domain,name,market\r\nwww.Example.com,"Example, Inc.",North\r\nhttps://EXAMPLE.com/careers\r\nwest.example.com\r\n');
  assert.deepEqual(errors,[]);
  assert.equal(companies.length,2);
  assert.equal(companies[0].name,'Example, Inc.');
  assert.equal(companies[1].domain,'west.example.com');
  assert.equal(skipped,1);
  assert.equal(parseCompanies('example.com',companies).skipped,1);
  assert.equal(parseCompanies('acme.example\tAcme\tEast').companies[0].region,'East');
});

test('rejects invalid company rows and identifies the failing line',()=>{
  for (const value of ['alice@example.com','localhost','127.0.0.1','company.local','https://foo:a@foo.com','https://[::1]/']) {
    assert.throws(()=>domainOf(value));
  }
  assert.match(parseCompanies('valid.example\nbad input').errors[0],/Line 2/);
});

test('a different offer changes the decision. Evidence exclusion invalidates the plan snapshot',async()=>{
  const c=example(),stamp=await fingerprint(c,offer);
  assert.equal(decide(c,offer).rank,0);
  assert.equal(decide(c,{...offer,id:'other'}).status,'Other offer');
  c.sources[1].excluded=true;
  assert.equal(decide(c,offer).status,'Needs research');
  assert.notEqual(await fingerprint(c,offer),stamp);
  c.sources[1].excluded=false;
  assert.equal(await fingerprint(c,offer),stamp);
  assert.notEqual(await fingerprint(c,{...offer,event:'Different event'}),stamp);
});

test('old, unlinked or repeated evidence and hiring alone cannot establish readiness',()=>{
  for(const delta of [{date:'2000-01-01'},{url:''},{quote:'priority primary statement'},{kind:'hiring'}]){
    const c=example();
    Object.assign(c.sources[2],delta);
    assert.equal(decide(c,offer).status,'Needs research');
  }
  const c=example();
  c.sources[1].role='';
  assert.equal(decide(c,offer).status,'Needs research');
});

test('an active restriction takes precedence and is scoped to an offer',()=>{
  const c=example();
  c.sources.push({...c.sources[0],kind:'block',date:'2001-01-01',offerId:offer.id});
  assert.equal(decide(c,offer).status,'On hold');
  assert.equal(decide(c,{...offer,id:'other'}).status,'Other offer');
  c.sources.at(-1).excluded=true;
  assert.equal(decide(c,offer).status,'Ready for review');
});

test('event is opt-in in the saved plan. Excluded and unrelated evidence stays out',()=>{
  const c=example();
  c.sources.push({...c.sources[0],quote:'not included',excluded:true},{...c.sources[0],quote:'irrelevant',offerId:'other'});
  const d=decide(c,offer);
  assert.doesNotMatch(notes(c,offer,d,'message',false),/not included|irrelevant|Partner day/);
  const plan=notes(c,offer,d,'message',true);
  assert.match(plan,/Partner day/);
  assert.match(plan,/Attendance has not been confirmed/);
  assert.match(plan,/https:\/\/example.com\/need/);
});


test('Sources and outreach plan labels match across the watchlist, company and notes',async()=>{
  const {watchRows,companyView,shell,settings}=await import('../public/views.mjs');
  const c=example(), w={name:'My workspace',companies:[c],offers:[offer],activeOffer:offer.id,
    model:{provider:'ollama',model:'local'}};
  const page=shell(w,offer,'watchlist',watchRows(w,offer,{q:'',status:''}).html);
  assert.match(page,/>Brief</);
  assert.match(page,/href="#company\/one\/brief"/);
  assert.match(page,/>Product</);
  assert.doesNotMatch(page,/My workspace|Ollama|>Evidence</);
  assert.match(settings(w,'user@example.test'),/Ollama/);
  const detail=companyView(w,c,offer,'sources','priority','stamp');
  assert.match(detail,/Outreach plan/);
  assert.match(detail,/sources\/priority/);
  assert.match(detail,/Add source/);
  assert.match(notes(c,offer,decide(c,offer),'draft',false),/\nSources\n/);
});

test('provisional sources can support a reviewed draft without mutating saved sources',async()=>{
  const {withSignals}=await import('../public/logic.mjs');
  const c=example(), raw=c.sources;
  c.sources=[];
  const items=raw.map(s=>({...s,excerpt:'Distributor certification. '+s.quote+' '+s.role,origin:'site',category:'press'}));
  const assessments=items.map(s=>({id:s.id,kind:s.kind,quote:s.excerpt,role:s.role}));
  const feed={items,domain:c.domain,report:{assessments,offerId:offer.id,status:'ready'}};
  const proposed=withSignals(c,offer,feed);
  assert.equal(decide(proposed,offer).rank,0);
  assert.equal(c.sources.length,0);
  assert.notEqual(await fingerprint(c,offer),await fingerprint(proposed,offer));
  assert.match(notes(c,offer,decide(proposed,offer),'Review draft'),/Model interpretation/);
  assert.equal(withSignals(c,{...offer,id:'different'},feed),c);
  assert.equal(withSignals(c,offer,{...feed,domain:'other.test'}),c);
  for(const changes of [{source:'user-edited'},{dismissed:true},{category:'blog'},{date:'2019-01-01'},{origin:'search'},{excerpt:'changed'}]){
    const filtered={...feed,items:[{...items[0],...changes},...items.slice(1)]};
    assert.equal(decide(withSignals(c,offer,filtered),offer).rank,1);
  }
  c.sources.push({...raw[0],kind:'block'});
  assert.equal(decide(withSignals(c,offer,feed),offer).rank,3);
});

test('unrelated automatic roles and needs never qualify a project for outreach',async()=>{
  const {withSignals}=await import('../public/logic.mjs');
  const c={...example(),sources:[]};
  const items=['Opening a distributor training centre','Our staff struggle to file tax returns.','General Counsel leads judicial appointments.']
    .map((excerpt,id)=>({id:String(id),title:'Company update',excerpt,origin:'site',category:'press',date:today(),url:c.domain+'/'+id}));
  const assessments=items.map(({id,excerpt},i)=>({id,quote:excerpt,kind:['priority','need','role'][i],role:i===2?'General Counsel':''}));
  const proposed=withSignals(c,offer,{domain:c.domain,items,report:{assessments,offerId:offer.id,status:'ready'}});
  assert.equal(decide(proposed,offer).rank,1);
  assert.equal(decide(proposed,offer).role,undefined);
});

test('product edits invalidate an earlier brief and plan',async()=>{
  const c=example();
  const base=await fingerprint(c,offer);
  assert.notEqual(base,await fingerprint(c,{...offer,profile:{description:'Shared workspace for a different audience'}}));
});

