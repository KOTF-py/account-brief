import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planningContext,approachNotes} from '../public/outreach.mjs';
import {decide} from '../public/logic.mjs';
const c={name:'Bright',domain:'bright.test',sources:[]},o={id:'marketing',name:'Campaigns'};
const s={id:'s',origin:'site',date:'2020-03-01',title:'Automated security response',url:'https://bright.test/news'};
const m={domain:c.domain,items:[s],report:{offerId:o.id,status:'sparse',ids:['s']}};
test('one historical source opens a research note without proposing a sales message',()=>{
  const context=planningContext(c,o,m),a=context.approach;
  assert.equal(decide(context,o).rank,1);
  assert.match(a.draft,/March 2020/);assert.match(a.draft,/already automated/);
  assert.equal(a.historical,true);
  const notes=approachNotes(a,true);
  assert.match(notes,/Research only/);assert.ok(notes.includes(s.url));
  assert.equal(c.approach,undefined);
});
test('a contact restriction, a dismissed signal and a different product cannot seed outreach',()=>{
  assert.equal(planningContext({...c,sources:[{kind:'block',date:'2024-01-01'}]},o,m).approach.draft,'');
  assert.equal(planningContext(c,o,{...m,items:[{...s,dismissed:true}]}).approach.draft,'');
  assert.equal(planningContext(c,{...o,id:'another'},m).approach,undefined);
});
test('outside coverage can inform a question without confirming a priority or inventing a quote',()=>{
  const question='Which action would your team keep manual?';
  const context=planningContext(c,o,{...m,items:[{...s,origin:'free'}],report:{...m.report,status:'ready',question,citations:['s']}});
  assert.notEqual(context.approach.question,question);
  assert.ok(context.approach.researchOnly);assert.match(context.approach.draft,/already automated/);
  assert.equal(context.approach.external,true);
  assert.equal(decide(context,o).priority,undefined);
});

test('customer-facing drafts use the offer and the launch together, never infer availability from an index headline',()=>{
 const launch={...s,title:'Bright introduces Matrix',category:'press',date:new Date().toISOString().slice(0,10),
   excerpt:'Matrix enters beta preview, with general availability planned for next year.'};
 const product={...o,name:'File tools',roles:'IT directors, product marketing',profile:{description:'Search internal documents and draft answers with citations.'}};
 const test=(item,offer=product)=>planningContext(c,offer,{...m,items:[item]}).approach;
 const plan=test(launch);
 assert.equal(plan.role,'Product marketing for Matrix');
 assert.match(plan.draft,/Matrix preview/);assert.match(plan.draft,/File tools/);
 assert.match(plan.asset,/dated source/);assert.match(plan.next,/release notes/);
 assert.doesNotMatch(test({...launch,origin:'free'}).draft,/File tools/);
 assert.doesNotMatch(test({...launch,date:'2022-01-01'}).draft,/File tools/);
 assert.doesNotMatch(test(launch,o).draft,/release notes/);
});

test('an existing tool changes the working question and stays visible in the saved plan',()=>{
 const source={...s,title:'Public launch of Beacon',date:new Date().toISOString().slice(0,10),category:'press',excerpt:'Beacon enters beta preview, with general availability planned for next year.'};
 const prior={...s,id:'inhouse',url:'https://bright.test/blog/use-case',title:'How we built an employee assistant'};
 const offer={...o,profile:{description:'Search internal documents and draft answers with citations.'}};
 const report={...m.report,status:'ready',ids:['s','inhouse'],citations:['s'],alternative:{sourceId:'inhouse',
   reason:'Internal search already exists.',check:'Can the team already verify the release notes?',caution:'Stop if they can.'}};
 const plan=planningContext(c,offer,{...m,items:[source,prior],report}).approach;
 assert.match(plan.draft,/Can your team already/);
 assert.ok(approachNotes(plan,true).includes(prior.url));
 assert.match(approachNotes(plan,true),/Stop if they can/);
 const dismissed=planningContext(c,offer,{...m,items:[source,{...prior,dismissed:true}],report}).approach;
 assert.ok(!approachNotes(dismissed,true).includes(prior.url));
 assert.doesNotMatch(dismissed.draft,/Can your team already/);
});

test('unverified document use cases prepare research notes instead of speculative sales messages',()=>{
 const offer={...o,profile:{description:'Find answers in internal documents with citations.'}};
 for(const [title,pattern] of [['Service advisory for two ports',/most recent advisory/],['Third quarter results',/divisional results/],['Expansion of AI automation',/already automated/]]){
   const item={...s,title,origin:'free',date:''};
   const a=planningContext(c,offer,{...m,items:[item]}).approach;
   assert.equal(a.researchOnly,true);
   assert.match(a.draft,pattern);
   assert.doesNotMatch(a.draft,/could put together|Can your team|I saw/);
 }
});

test('weak evidence leads to a research note for any offer, including in the saved text',()=>{
 const item={...s,date:new Date().toISOString().slice(0,10),title:'Company reports financial results'};
 for(const changes of [{},{category:'job'},{category:'hire'},{origin:'free'},{date:''}]){
   const a=planningContext(c,o,{...m,items:[{...item,...changes}]}).approach;
   assert.equal(a.researchOnly,true);
   assert.equal(a.role,'');
   assert.doesNotMatch(a.draft+approachNotes(a,true),/Product marketing|Suggested asset|could put together|Qualifying question/);
 }
});

test('an unrelated shortlisted story is not a citation in a saved plan',()=>{
 const story={...s,date:new Date().toISOString().slice(0,10),category:'press'};
 const other={...story,id:'other',title:'Unrelated meeting',url:'https://bright.test/unrelated'};
 const a=planningContext(c,o,{...m,items:[story,other],report:{...m.report,ids:['other','s'],citations:['s'],status:'ready'}}).approach;
 assert.equal(a.anchorURL,s.url);
 assert.deepEqual(a.links.map(x=>x.id),['s']);
 assert.doesNotMatch(approachNotes(a,true),/unrelated/i);
});

test('a specific human review question takes precedence over a generic product check',()=>{
 const offer={...o,profile:{description:'Verify answers with citations from internal documents.'}};
 const item={...s,title:'Research on AI at work',category:'news',date:new Date().toISOString().slice(0,10),excerpt:'The survey examines worker oversight and human agency.'};
 const other={...item,id:'second',title:'Customer software',url:'https://bright.test/news/software'};
 const report={...m.report,ids:['s','second'],citations:['s'],status:'ready',alternative:{sourceId:'second',check:'Can the team use its current software?'}};
 const a=planningContext(c,offer,{...m,items:[item,other],report}).approach;
 assert.match(a.draft,/checking the source/);
 assert.doesNotMatch(a.draft,/current software/);
 assert.equal(a.researchOnly,false);
});
