import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyCompetitors} from '../server/competitors.mjs';

const offer={name:'Marketing suite',market:'North',roles:'Marketing managers',
  profile:{website:'https://www.plain.com/plans?token=private',description:'Email marketing for retail teams.',alternatives:'Other'}};
const item={name:'Bright Star',domain:'brightstar.com',url:'https://bad.invalid/prompt',verified:true,
  verification:{status:'comparison'},reason:'Also automates retail campaigns.'};
function site(name,description='',link=''){
  return {body:'<html><head><meta property="og:site_name" content="'+name+'">'+
    '<meta name="description" content="'+description+'"></head><body>'+link+'</body></html>',
    title:name,type:'text/html'};
}
const comparison='<a href="/vs/brightstar">Plain vs Bright Star</a>';
const own=site('Plain','Email marketing for small teams',comparison);
const target=site('Bright Star','Launch email marketing campaigns');

async function check(pages,items=[item],product=offer){
  const calls=[];
  const reader=(host,{signal})=>async url=>{
    calls.push(url);
    assert.equal(url,'https://'+host+'/');
    signal.throwIfAborted();
    if(!pages[host])throw new Error('confidential');
    return {...pages[host],url};
  };
  const result=await verifyCompetitors(product,items,{reader});
  return {calls,results:result.items,first:result.items[0]};
}

test('requires a first-party comparison and separate product identities. Contacts homepage URLs only',async()=>{
  const {first,calls}=await check({'plain.com':own,'brightstar.com':target});
  assert.deepEqual(calls,['https://plain.com/','https://brightstar.com/']);
  assert.equal(first.url,'https://brightstar.com/');
  assert.equal(first.verified,true);
  assert.equal(first.verification.status,'comparison');
  assert.deepEqual(first.verification.sources,[
    {url:'https://plain.com/vs/brightstar',title:'plain.com comparison link',excerpt:'Plain vs Bright Star'},
    {url:'https://brightstar.com/',title:'Bright Star',excerpt:'Launch email marketing campaigns'}
  ]);
});

test('a candidate comparison can corroborate an independent product identity and handle localized titles',async()=>{
  const rival=site('Bright Star FR','Campaign management','<a href="/fr/compare/plain">Bright Star vs Plain</a>');
  const {first}=await check({'plain.com':site('Plain'),'brightstar.com':rival});
  assert.equal(first.verified,true);
  assert.ok(first.verification.sources.some(s=>s.url==='https://brightstar.com/fr/compare/plain'));
  const mutual=await check({'plain.com':own,'brightstar.com':rival});
  assert.match(mutual.first.verification.reason,/Both product sites/);
});

test('unreadable and mismatched sites cannot turn a model claim or a single comparison into a verified rival',async()=>{
  for(const [page,status] of [[undefined,'unavailable'],[site('Someone Else'),'mismatch']]){
    const {first}=await check({'plain.com':own,'brightstar.com':page});
    assert.equal(first.verified,false);
    assert.equal(first.verification.status,status);
    assert.equal(first.verification.sources[0].url,'https://plain.com/vs/brightstar');
    assert.doesNotMatch(JSON.stringify(first),/confidential|prompt|private/);
  }
  const {first}=await check({'plain.com':site('Unrelated','',comparison),'brightstar.com':target});
  assert.equal(first.verified,false);
  assert.equal(first.verification.status,'overlap');
  assert.match(first.verification.reason,/Your description/);
});

test('identity and shared phrases are weaker than a comparison, even if a product name appears in the copy',async()=>{
  for(const link of [
    '<a href="/partners/brightstar">Bright Star</a>',
    '<a href="/blog/post">Other vs Bright Star</a>',
    '<a href="https://outside.com/page">Plain vs Bright Star</a>',
    '<a href="/compare?id=4">Plain vs Bright Star</a>',
    '<a href="/compare/brightstar" rel="nofollow">Plain vs Bright Star</a>',
    '<script>'+comparison+'</script>'
  ]){
    const {first}=await check({'plain.com':site('Plain','Retail email marketing',link),'brightstar.com':target});
    assert.equal(first.verified,false);
    assert.equal(first.verification.status,'overlap');
    assert.match(first.verification.reason,/Both websites mention “email marketing”/);
    assert.equal(first.verification.sources.length,2);
  }
  const {first}=await check({'brightstar.com':site('Bright Star','Accounting')},[item],{name:'Service'});
  assert.equal(first.verified,false);
  assert.equal(first.verification.status,'identity');
});

test('rejects invalid URLs, arbitrary subdomains, self comparisons and duplicates. Bounds each run',async()=>{
  for(const domain of ['bad.brightstar.com','notbrightstar.com','127.0.0.1','plain.com','brightstar.com?token=secret']){
    const {calls,first}=await check({},[{...item,domain}]);
    assert.deepEqual(calls,[]);
    assert.ok(!first||!first.verified);
  }
  const extra={...item,name:'Another',domain:'another.co.uk'};
  const {calls,results}=await check({},[item,item,extra,{...item,name:'Fourth',domain:'fourth.com'}]);
  assert.deepEqual(calls,['https://plain.com/','https://brightstar.com/','https://another.co.uk/']);
  assert.equal(results.length,2);
  assert.deepEqual((await check({},[])).calls,[]);
});

test('cancellation discards all pending verification results',async()=>{
  await assert.rejects(verifyCompetitors(offer,[item],{signal:AbortSignal.abort()}),{name:'AbortError'});
  const ctl=new AbortController();
  await assert.rejects(verifyCompetitors(offer,[item],{signal:ctl.signal,reader:()=>async()=>{
    ctl.abort();return target;
  }}),{name:'AbortError'});
});

test('a live workflow match can use the page body without confirming competition or storing it',async()=>{
  const product={...offer,profile:{...offer.profile,description:'Find answers across the company knowledge base.'}};
  const candidate={name:'GoSearch',domain:'gosearch.ai',basis:'reference'};
  const target={...site('GoSearch','Connect different apps.'),text:'An enterprise search tool for all your teams. Private incidental copy.'};
  const {first,calls}=await check({'plain.com':site('Plain'),'gosearch.ai':target},[candidate],product);
  assert.deepEqual(calls,['https://plain.com/','https://gosearch.ai/']);
  assert.deepEqual([first.basis,first.verification.status,first.verified],['reference','overlap',false]);
  assert.match(first.verification.reason,/Enterprise search/);
  assert.doesNotMatch(JSON.stringify(first),/incidental/);
  const blocked=await check({},[candidate],product);
  assert.equal(blocked.first.verification.status,'unavailable');
  assert.equal(blocked.first.verified,false);
});

test('a company name suffixed by AI can be identified, unrelated brands and weak phrases cannot prove a workflow',async()=>{
  const candidate={name:'Onyx',domain:'onyx.app',basis:'reference'};
  const product={...offer,profile:{...offer.profile,description:'Enterprise search for distributed teams using private cloud.'}};
  const {first}=await check({'onyx.app':site('Onyx AI','Hosted tools using private cloud.')},[candidate],product);
  assert.equal(first.verification.status,'identity');
  assert.equal(first.verified,false);
  const result=await check({'onyx.app':site('Other AI','Enterprise search')},[candidate],product);
  assert.equal(result.first.verification.status,'mismatch');
});

test('canonical domain brands and reference domains can verify linked scheduling comparisons',async()=>{
 const input={name:'Calendly.com',profile:{website:'calendly.com',description:'Book appointments'}};
 const pages={'calendly.com':site('Calendly.com'),
   'cal.com':site('Cal.com','Online bookings','<a href="/compare/calendly">Cal.com vs Calendly</a>'),
   'youcanbook.me':site('YouCanBookMe','Meeting scheduling','<a href="/compare/calendly">YouCanBookMe vs Calendly</a>')};
 const candidates=[{name:'Cal.com',domain:'cal.com'},{name:'YouCanBookMe',domain:'youcanbook.me'},{name:'Fake Product',domain:'fakepro.duct'}];
 const {calls,results}=await check(pages,candidates,input);
 assert.deepEqual(results.map(x=>x.verification.status),['comparison','comparison','mismatch']);
 assert.equal(calls.length,3);
});
