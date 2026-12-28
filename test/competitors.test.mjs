import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestCompetitors} from '../server/competitors.mjs';
import {ModelError} from '../server/models.mjs';

const settings = {provider:'ollama',model:'local:small'};
const offer = {
  id:'private-id',name:'Beacon',market:'Retail',roles:'Marketing managers',
  event:'Private conference',exclusions:'Private exclusions',
  profile:{
    website:'https://www.beacon.com/product?token=private',
    description:'Automate welcome emails after checkout.',
    alternatives:'Inbox Pro, https://archive.com/offer?id=private, https://user:pass@private.company'
  }
};
const item = {name:'Daylight',domain:'daylight.com',reason:'Also automates customer email sequences.'};

// Keep even accidental calls offline. Assert the exact set of model requests below.
test.beforeEach(t => {
  for (const [k,v] of Object.entries({
    AG_OLLAMA_URL:'http://127.0.0.1:11434',OPENAI_API_KEY:'fake',ANTHROPIC_API_KEY:'fake'
  })) {
    const original = process.env[k];
    t.after(() => { if (original === undefined) delete process.env[k]; else process.env[k] = original; });
    process.env[k] = v;
  }
  t.mock.method(globalThis,'fetch',()=>{throw new Error('Unmocked request');});
});

function local(result) {
  fetch.mock.mockImplementation(url=>{
    if (url.endsWith('/api/tags')) return Response.json({models:[{name:settings.model}]});
    if (url.endsWith('/api/show')) return Response.json({model_info:{size:1},capabilities:['completion']});
    if (url.endsWith('/api/chat')) return Response.json({done:true,message:{content:JSON.stringify(result)}});
    throw new Error('Unexpected request');
  });
}

test('only product details go to the selected model, with no network lookups for candidate domains',async()=>{
  local({items:[{...item,domain:'https://www.Daylight.com/'}]});
  const result = await suggestCompetitors(settings,offer);
  assert.deepEqual(result,{items:[{...item,url:'https://daylight.com/',verified:false}]});
  assert.deepEqual(fetch.mock.calls.map(call=>call.arguments[0]),['tags','show','chat'].map(p=>'http://127.0.0.1:11434/api/'+p));
  const chat = JSON.parse(fetch.mock.calls[2].arguments[1].body);
  assert.deepEqual(JSON.parse(chat.messages[1].content),{
    name:offer.name,market:offer.market,roles:offer.roles,website:'beacon.com',
    description:offer.profile.description,alternatives:'Inbox Pro, archive.com'
  });
  assert.ok(!JSON.stringify(chat).toLowerCase().includes('private'));
});

test('filters own products, known alternatives, and repeats by domain and name',async()=>{
  local({items:[
    {...item,name:'BEACON'}, {...item,domain:'tools.beacon.com'},
    {...item,name:'InboxPro'}, {...item,domain:'archive.com'},
    item, {...item,name:'Daylight Prime',domain:'app.daylight.com'},
    {...item,name:'Day Light',domain:'daylight.net'}
  ]});
  const {items} = await suggestCompetitors(settings,offer);
  assert.deepEqual(items.map(i=>i.name),['Daylight']);
});

test('excludes branded editions and bundled alternatives without rejecting distinct brands or audiences',async()=>{
  const profile={...offer.profile,alternatives:'Microsoft Copilot, Gemini, ChatGPT, Reader for Enterprise'};
  local({items:[
    {...item,name:'Microsoft 365 Copilot',domain:'microsoft.com'},
    {...item,name:'Google Workspace with Gemini',domain:'google.com'},
    {...item,name:'ChatGPT for Teams',domain:'openai.com'},
    {...item,name:'Gemini Labs',domain:'geminilabs.com'},
    {...item,name:'Daylight for Enterprise'},
    {...item,name:'Daylight',domain:'daylight.net'},
    {...item,name:'Air 2',domain:'air2.com'}
  ]});
  const {items}=await suggestCompetitors(settings,{...offer,profile});
  assert.deepEqual(items.map(i=>i.name),['Gemini Labs','Daylight for Enterprise','Air 2']);
});

test('drops untrusted links, markup, fake verification, malformed items and private or reserved hosts',async()=>{
  local({items:[
    ...['127.0.0.1','0177.0.0.1','localhost','corp.internal','foo.test','x.local','foo.onion',
      'example.com','https://user:pass@daylight.com','daylight.com:443','xn--80ak6aa92e.com',
      'daylight.com/path','daylight.com?token=secret','daylight.com#title','javascript:alert(1)',
      'bad.parts/.com','bit.ly','www.linkedin.com'].map(domain=>({...item,domain})),
    null, {}, {...item,verified:true}, {...item,url:'https://other.com/'}, {...item,reason:'<img onerror=alert(1)>'},
    {...item,name:'Day\u202elight'}, {...item,reason:42}, {...item,name:' '.repeat(5)}, {...item,reason:'x'.repeat(361)}
  ]});
  assert.deepEqual(await suggestCompetitors(settings,offer),{items:[]});
});

test('empty result is valid, invalid envelopes fail, and the shortlist is capped',async()=>{
  local({items:[]});
  assert.deepEqual(await suggestCompetitors(settings,offer),{items:[]});
  local({items:'bad output'});
  await assert.rejects(suggestCompetitors(settings,offer),ModelError);
  local({items:[1,2,3,4].map(i=>({...item,name:'Product '+i,domain:'company'+i+'.com'}))});
  assert.equal((await suggestCompetitors(settings,offer)).items.length,3);
});

test('no product context, disabled analysis or an aborted job never contacts a model',async()=>{
  assert.deepEqual(await suggestCompetitors(settings,{name:'Service'}),{items:[]});
  assert.deepEqual(await suggestCompetitors({provider:'none'},offer),{items:[]});
  await assert.rejects(suggestCompetitors(settings,offer,{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(fetch.mock.callCount(),0);
});

test('hosted transports use the selected service only and do not call the proposed URLs',async()=>{
  const text = JSON.stringify({items:[item]});
  fetch.mock.mockImplementation(url=>url.includes('openai.com') ?
    Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]}) :
    Response.json({stop_reason:'end_turn',content:[{type:'text',text}]}));
  for (const provider of ['openai','anthropic']) {
    const {items} = await suggestCompetitors({provider,model:'fake-model'},offer);
    assert.deepEqual(items,[{...item,url:'https://daylight.com/',verified:false}]);
  }
  assert.deepEqual(fetch.mock.calls.map(c=>c.arguments[0]),['https://api.openai.com/v1/responses','https://api.anthropic.com/v1/messages']);
});

test('enterprise search leads use public references, even when the offer also drafts proposals',async()=>{
  local({ranking:[2,2,-1,50,0],items:[{...item,verified:true}]});
  const {items}=await suggestCompetitors(settings,{...offer,profile:{
    ...offer.profile,description:'Search across internal documents. Cite approved sources in RFP responses.'
  }});
  assert.deepEqual(items.map(i=>i.domain),['glean.com','onyx.app','gosearch.ai']);
  assert.ok(items.every(i=>i.basis==='reference'&&!i.verified&&i.url==='https://'+i.domain+'/'));
  const input=JSON.parse(JSON.parse(fetch.mock.calls[2].arguments[1].body).messages[1].content);
  assert.equal(input.workflow,'Enterprise search');
  assert.ok(!JSON.stringify(input).toLowerCase().includes('private'));
  assert.equal(fetch.mock.callCount(),3);
});

test('the seller, linked domains and named alternatives never reappear in the editorial shortlist',async()=>{
  local({ranking:[]});
  const {items}=await suggestCompetitors(settings,{name:'Buffer',
    profile:{website:'buffer.com',description:'Schedule social media posts',alternatives:'later.com, Sprout Social'}});
  assert.deepEqual(items.map(i=>i.domain),['agorapulse.com','metricool.com']);
  assert.equal((await suggestCompetitors({provider:'none'},{name:'Enterprise search'})).items.length,0);
});

test('workflow ranking has a strict scope, free text in roles or alternatives cannot trigger a category',async()=>{
  local({ranking:[0,1,2,3],items:[item]});
  for(const [description,lead] of [
    ['Draft RFP responses using documents','loopio.com'],
    ['Email and SMS marketing automation','brevo.com'],
    ['Track keyword rankings and run SEO audits','ahrefs.com'],
    ['Explore product analytics','mixpanel.com'],
    ['Sales CRM for B2B teams','pipedrive.com']
  ]) {
    const {items}=await suggestCompetitors(settings,{name:'Beacon',profile:{description}});
    assert.equal(items.length,3);
    assert.equal(items[0].domain,lead);
  }
  local({items:[item]});
  const {items}=await suggestCompetitors(settings,{...offer,roles:'Social media management',profile:{description:'Fleet logistics',alternatives:'sales CRM'}});
  assert.equal(items[0].domain,item.domain);
  assert.equal(items[0].basis,undefined);
});

test('a cancelled reference ranking never falls back to saved suggestions',async()=>{
  const controller=new AbortController();
  fetch.mock.mockImplementation(()=>{controller.abort();throw new Error('cancel');});
  await assert.rejects(suggestCompetitors(settings,{...offer,name:'Enterprise search'},{signal:controller.signal}),{name:'AbortError'});
});

test('editorial aliases and disabled providers do not create a second model or website request',async()=>{
  const profile={description:'Enterprise search',alternatives:'Onyx AI, Glean'};
  const {items}=await suggestCompetitors(settings,{...offer,profile});
  assert.deepEqual(items.map(i=>i.domain),['gosearch.ai']);
  assert.equal(fetch.mock.callCount(),0);
  fetch.mock.mockImplementation(()=>new Response('',{status:429}));
  const failed=await suggestCompetitors(settings,{...offer,profile:{description:'Enterprise search'}});
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(failed.items.length,3);
  assert.ok(failed.items.every(i=>i.basis==='reference'&&!i.verified));
});

test('short website descriptions can use an exact known name plus domain, never the name alone',async()=>{
 local({ranking:[0,1,2]});
 const product={name:'MailerLite',profile:{website:'mailerlite.com',description:'Grow your audience.'}};
 const shortlist=await suggestCompetitors(settings,product);
 assert.equal(shortlist.items.length,3);
 assert.ok(shortlist.items.every(i=>i.basis==='reference'&&i.domain!=='mailerlite.com'));
 local({items:[item]});
 const unknown=await suggestCompetitors(settings,{...product,profile:{...product.profile,website:'unrelated.com'}});
 assert.ok(unknown.items.every(i=>i.basis!=='reference'));
});

test('recognize scheduling and French sales descriptions without repeating a known competitor',async()=>{
 local({ranking:[0,1,2]});
 const scheduling=await suggestCompetitors(settings,{name:'Calendly.com',profile:{website:'calendly.com',description:'Meetings, from scheduling to payments.',alternatives:'Cal.com'}});
 assert.equal(scheduling.items.length,3);
 assert.ok(!scheduling.items.some(i=>['cal.com','calendly.com'].includes(i.domain)));
 const crm=await suggestCompetitors(settings,{name:'Product',profile:{description:'Découvrez notre CRM commercial.'}});
 assert.equal(crm.items[0].domain,'pipedrive.com');
});

test('an exhausted category is explained and never backfilled with synthetic alternatives',async()=>{
 const result=await suggestCompetitors(settings,{name:'Buffer',profile:{website:'buffer.com',description:'Manage your social media',alternatives:'Sprout Social, Later, Agorapulse, Metricool'}});
 assert.deepEqual(result,{items:[],covered:true});
 assert.equal(fetch.mock.callCount(),0);
});
