import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzeSignals} from '../server/analyst.mjs';
import {ModelError} from '../server/models.mjs';

const settings = {provider:'ollama',model:'local:small'};
const company = {name:'Northwood',domain:'northwood.example',region:'Europe',notes:'private-notes'};
const offer = {name:'Crew Training',market:'Retail',roles:'Training managers',
  exclusions:'private-exclusions',event:'private-event',
  profile:{description:'Schedule team training',website:'training.example',alternatives:'https://test.example/?private-query'}};
const today = new Date().toISOString().slice(0,10);
const first = {id:'opaque-a',title:'New Northwood training centre',category:'press',origin:'site',date:today,
  excerpt:'Northwood is opening a training centre. The Training Director will lead the work.',url:'https://northwood.example/private-link'};
const second = {...first,id:'opaque-b',title:'Retail trainer',excerpt:'A trainer position in our new team.',category:'job',origin:'board'};
const row = (kind,role='')=>({kind,role});
const data = {company,offer,items:[first,second],people:[{name:'private-name',resume:'private-resume'}]};
const answer = {
  review:{S1:row('priority'),S2:row('need')},primary:'S1',secondary:'S1',topic:'New Northwood training centre',
  summary:'Northwood is opening a training centre.',implication:'Crew Training might help schedule sessions.',
  question:'Who will be responsible for training?'
};

test.beforeEach(t=>{
  const previous = process.env.AG_OLLAMA_URL;
  delete process.env.AG_OLLAMA_URL;
  t.after(()=>{if(previous===undefined) delete process.env.AG_OLLAMA_URL; else process.env.AG_OLLAMA_URL=previous;});
  t.mock.method(globalThis,'fetch',()=>{throw new Error('Unmocked network request');});
});
function respond(body) {
  fetch.mock.mockImplementation(url=>{
    if(url.endsWith('/tags')) return Response.json({models:[{name:settings.model}]});
    if(url.endsWith('/show')) return Response.json({capabilities:['completion'],model_info:{family:'test'}});
    return Response.json({done:true,message:{content:JSON.stringify(body)}});
  });
}

test('model sees only the product and eligible public signals, cited by temporary references',async()=>{
  respond(answer);
  const ignored = [{excluded:true},{dismissed:true},{origin:'search'}].map(overrides=>({...first,title:'private-result',...overrides}));
  const report = await analyzeSignals(settings,{...data,items:[...ignored,...data.items]});
  assert.deepEqual(report.citations,['opaque-a']);
  assert.deepEqual(report.assessments.map(a=>a.kind),['priority','hiring']);
  assert.equal(report.assessments[0].quote,first.excerpt);
  assert.match(report.assessments[1].reason,/does not confirm a hire/);
  assert.equal(report.summary,answer.summary);
  assert.equal(report.implication,answer.implication);
  assert.equal(report.question,answer.question);
  const body = fetch.mock.calls[2].arguments[1].body;
  assert.doesNotMatch(body,/private-|opaque-/);
  const prompt = JSON.parse(JSON.parse(body).messages[1].content);
  assert.equal(prompt.ourOffer.description,offer.profile.description);
  assert.deepEqual(Object.keys(prompt.sources),['S1','S2']);
});

test('a topic post and an older post contribute context without implying purchase intent',async()=>{
  const posts = [
    {...first,category:'blog',date:'2020-03-15',title:'Fresh food training: new recipes'},
    {...second,category:'blog',date:'2020-03-01',title:'Training across branches'}
  ];
  respond({...answer,secondary:'S2',topic:'Invented phrase',summary:'Northwood wants to buy.',
    implication:'They have a huge budget.',question:'Email person@example.com?'});
  const result = await analyzeSignals(settings,{...data,items:posts});
  assert.deepEqual(result.assessments.map(a=>a.kind),['context','context']);
  assert.match(result.summary,/March 2020.*Fresh food training.*Training across branches/);
  assert.doesNotMatch(JSON.stringify(result),/buy|huge budget|Invented|person@/);
  assert.match(result.implication,/do not establish/);
  const recent = await analyzeSignals(settings,{...data,items:[{...posts[0],date:today},{...first,date:''}]});
  assert.deepEqual(recent.assessments.map(a=>a.kind),['context','context']);
});

test('roles must be quoted in the named source, invented numbers are discarded and repeated citations collapse',async()=>{
  respond({...answer,secondary:'S1',review:{S1:row('role','training director'),S2:row('role','Chief Buyer')},
    summary:'The training centre has 60 employees.'});
  const result = await analyzeSignals(settings,{...data,items:[first,{...second,category:'press'}]});
  assert.deepEqual(result.citations,['opaque-a']);
  assert.equal(result.assessments[0].role,'Training Director');
  assert.equal(result.assessments[1].kind,'context');
  assert.equal(result.assessments[1].role,'');
  assert.doesNotMatch(result.summary,/60/);
});

test('no provider request for an empty batch or pre-cancelled run',async()=>{
  await assert.rejects(analyzeSignals(settings,{...data,items:[]}),ModelError);
  await assert.rejects(analyzeSignals(settings,data,{signal:AbortSignal.abort()}),/cancelled/);
  assert.equal(fetch.mock.callCount(),0);
});

test('a product detail cannot be copied into an announcement about the target',async()=>{
  respond({...answer,summary:'Northwood will schedule team training.'});
  const report = await analyzeSignals(settings,data);
  assert.equal(report.summary,first.title);
});

test('aborting a run prevents further model requests and discards late answers',async()=>{
  const controller = new AbortController();
  fetch.mock.mockImplementation(()=>{
    controller.abort();
    return Response.json({models:[{name:settings.model}]});
  });
  await assert.rejects(analyzeSignals(settings,data,{signal:controller.signal}),/cancelled/);
  assert.equal(fetch.mock.callCount(),1);
});

test('an invalid citation, classification or incomplete review cannot enter a report',async()=>{
  for (const invalid of [{primary:'unknown'}, {secondary:'S3'}, {review:{S1:row('priority')}},
    {review:{S1:row('other'),S2:row('role')}},{summary:''}]) {
    respond({...answer,...invalid});
    await assert.rejects(analyzeSignals(settings,data),ModelError);
  }
});

test('a grounded hypothesis can explain a decision without repeating the source headline',async()=>{
  const thesis='A training centre could help the Training Director standardize lessons across locations.';
  respond({...answer,thesis});
  const r=await analyzeSignals(settings,data);
  assert.equal(r.thesis,thesis);
  assert.equal(r.method,'model');
  assert.equal(r.basis,'current');
  assert.deepEqual(r.developments.map(d=>d.id),[r.primaryId]);
  assert.equal(r.secondaryId,'');
  assert.equal(r.developments[0].text,first.excerpt);
});

test('external headlines can raise a question but cannot establish a need, budget or contact',async()=>{
  respond({...answer,thesis:'This team has a confirmed corporate training budget.'});
  const items=[first,second].map(s=>({...s,category:'interview',origin:'free',publisher:'Morning Show',excerpt:'private-indexed-preview'}));
  const report=await analyzeSignals(settings,{...data,items});
  assert.equal(report.basis,'external');
  assert.deepEqual(report.assessments.map(a=>a.kind),['context','context']);
  assert.match(report.developments[0].text,/Morning Show/);
  assert.doesNotMatch(fetch.mock.calls[2].arguments[1].body,/private-indexed-preview/);
  assert.doesNotMatch(JSON.stringify(report),/confirmed corporate training budget|private-indexed-preview/);
});

test('a named rollout in a novel industry identifies a specific test and discards unrelated model claims',async()=>{
  const launch={...first,title:'Studio announces Canvas Pro',excerpt:'Canvas Pro is available in private clouds and on-premises environments.'};
  respond({...answer,thesis:'Buyers love Canvas Pro.',pressure:'Canvas Pro private clouds have funding approved for the World Cup.'});
  const r=await analyzeSignals(settings,{...data,items:[launch,second]});
  assert.equal(r.method,'pattern');
  assert.match(r.thesis,/Canvas Pro/);
  assert.match(r.question,/upgrades/);
  assert.match(r.watch,/weaken/);
  assert.doesNotMatch(JSON.stringify(r),/World Cup|Buyers love/);
  assert.equal(r.secondaryId,'');
});

test('related announcements support an operating hypothesis but duplicate or old material cannot corroborate it',async()=>{
  const a={...first,title:'New factory automation for security operations',excerpt:'We released tools for security operations teams.'};
  const b={...second,category:'press',title:'New response tools',excerpt:'The new agents inspect service alerts for operators.'};
  respond({...answer,summary:'The factory is buying another service.'});
  const r=await analyzeSignals(settings,{...data,items:[a,b]});
  assert.equal(r.method,'pattern');
  assert.match(r.question,/delegate/);
  assert.deepEqual(r.citations,[a.id,b.id]);
  for(const other of [{...b,excerpt:a.excerpt},{...b,date:'2021-01-01'}]){
    const single=await analyzeSignals(settings,{...data,items:[a,other]});
    assert.notEqual(single.method,'pattern');
  }
});

test('earnings, vendor claims and customer problems are not evidence of an internal need',async()=>{
  for(const [title,excerpt,expected] of [
    ['Northwood reports financial results','Northwood reported quarterly earnings and higher revenue.','context'],
    ['A new platform','Our customers struggle with their paperwork.','context'],
    ['Training operations','Our teams struggle to verify training records before inspections.','need'],
    ['Customer enablement','Northwood faces a shortage of trainers.','need']
  ]){
    respond({...answer,review:{S1:row('need'),S2:row('context')}});
    const result=await analyzeSignals(settings,{...data,items:[{...first,title,excerpt},second]});
    assert.equal(result.assessments[0].kind,expected,title);
  }
});
test('a preview with a planned release supports a question about approved claims for a documentation offer',async()=>{
  const sentence='Canvas Pro enters beta preview on Dec. 4, with general availability planned for next year.';
  const announcement={...first,title:'Studio announces Canvas Pro',excerpt:sentence+' Details about integration and testing.'.repeat(7)};
  const product={...offer,name:'Archives',roles:'Proposal teams, product marketing',profile:{description:'Find answers in approved documents with citations.'}};
  respond({...answer,question:'Do your analysts need incident detection?'});
  const result=await analyzeSignals(settings,{...data,offer:product,items:[announcement,second]});
  assert.equal(result.developments[0].text,sentence);
  assert.match(result.implication,/Archives.*Canvas Pro/);
  assert.match(result.question,/release notes/);
  assert.match(result.thesis,/preview to production/);
  assert.doesNotMatch(result.thesis,/is generally available/);
});

test('existing employee workflows have their own citation and cannot establish a need',async()=>{
  const items=[{...first,title:'Product enters preview',excerpt:'Beacon enters beta preview, with general availability planned for next year.'},
    {...first,id:'internal',category:'blog',date:'2024-01-04',title:'How we built our own search',excerpt:'Our employees use our internal knowledge assistant to compare documents.'}];
  respond({...answer,secondary:'S1'});
  const result=await analyzeSignals(settings,{...data,offer:{...offer,profile:{description:'Search internal documents and draft answers with citations.'}},items});
  assert.equal(result.alternative.sourceId,'internal');
  assert.match(result.alternative.example,/assistant/);
  assert.match(result.alternative.check,/release note/);
  assert.equal(result.assessments[1].kind,'context');
  assert.equal(result.method,'pattern');
  assert.match(result.thesis,/preview to production/);
});

test('quarterly sales figures alone cannot support a product launch pitch',async()=>{
  respond({...answer,secondary:'S1'});
  const results={...first,title:'Quarterly sales growth at constant exchange rates',excerpt:'Quarterly sales are up compared to the same period last year.'};
  const result=await analyzeSignals(settings,{...data,items:[results,second]});
  assert.equal(result.assessments[0].kind,'context');
  assert.equal(result.researchOnly,true);
  assert.match(result.watch,/volume and price/);
  assert.doesNotMatch(result.thesis,/product launch|new capability/);
});

test('agreements to sell assets and completed sales trigger a handover check',async()=>{
  respond(answer);
  const items=['Signs agreement to sell a division','Completes sale of service business'].map((title,i)=>({...first,id:String(i),title,date:'',excerpt:title+'.'}));
  const result=await analyzeSignals(settings,{...data,items});
  assert.equal(result.basis,'historical');
  assert.match(result.watch,/closing date/);
  assert.equal(result.citations.length,2);
});

test('a shared company name does not substantiate purchases or invented locations',async()=>{
  respond({...answer,summary:'Northwood approved a purchase of our training software.',
    thesis:'Northwood training could benefit the recruitment team at the Sydney campus.',
    question:'Will Northwood approve our purchase contract?',implication:'Crew Training could pay for the Sydney renovation.'});
  const report=await analyzeSignals(settings,data);
  assert.equal(report.method,'fallback');
  assert.doesNotMatch(JSON.stringify(report),/purchase|Sydney|renovation/);
});

test('an announced standalone feature is tested against adoption, not a future integration',async()=>{
  respond(answer);
  const item={...first,title:'Introducing Beacon Vault',excerpt:'Beacon Vault works with payment credentials processed here or elsewhere.'};
  const report=await analyzeSignals(settings,{...data,items:[item]});
  assert.match(report.watch,/customer using Beacon Vault/);
  assert.doesNotMatch(report.watch,/Look for an integration/);
});

test('research on AI at work and a separate safety update justify a review question, never a team purchase',async()=>{
  const customerOffer={...offer,profile:{description:'Help verify answers with citations from internal documents.'}};
  const items=[
    {...first,title:'A study of AI in the workplace',excerpt:'A survey of workers asks how much oversight is needed for AI at work.'},
    {...second,origin:'site',category:'blog',title:'AI safety for organisations',excerpt:'Keeping human control of AI requires ongoing safety checks.'}
  ];
  respond({...answer,review:{S1:row('context'),S2:row('context')},secondary:'S2',thesis:'An unsupported guess.'});
  const result=await analyzeSignals(settings,{...data,offer:customerOffer,items});
  assert.equal(result.method,'pattern');
  assert.equal(result.basis,'positioning');
  assert.deepEqual(result.citations,items.map(i=>i.id));
  assert.match(result.thesis,/time people spend checking/);
  assert.match(result.question,/checking the source/);
  const single=await analyzeSignals(settings,{...data,offer:customerOffer,items:[items[0],{...items[1],origin:'free'}]});
  assert.notEqual(single.method,'pattern');
  assert.deepEqual(single.citations,[first.id]);
});

test('a named appointment leads to a question about remit rather than a second hiring decision',async()=>{
  respond({...answer,review:{S1:row('hiring'),S2:row('context')}});
  const result=await analyzeSignals(settings,{...data,items:[{...first,title:'Company appoints a regional director',category:'hire'}, {...second,date:''}]});
  assert.equal(result.researchOnly,true);
  assert.match(result.question,/incoming leader/);
  assert.doesNotMatch(result.thesis,/build-or-partner/);
});
