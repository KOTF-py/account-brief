import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverFree} from '../server/free-search.mjs';

let clock=Date.parse('2026-07-01T12:00:00Z');
const source={domain:'linear.app',people:[{name:'Ada Example'}],linkedin:'https://linkedin.com/company/private-slug'};
const headline={
  created_at_i:Date.parse('2026-06-22T01:00:00Z')/1000,title:'Linear announces a new funding round',
  url:'https://www.reuters.com/technology/financing/?utm_source=hn#page'
};
const episode={
  kind:'podcast-episode',trackName:'Linear CEO Ada Example on design',collectionName:'Design Weekly',
  trackViewUrl:'https://podcasts.apple.com/us/podcast/a-title/id1234?i=12345&uo=4',
  releaseDate:'2026-04-04T06:00:00Z',description:'Private sponsor note',artworkUrl60:'https://elsewhere.org/image',
  episodeUrl:'https://elsewhere.org/episode.mp3'
};
test.beforeEach(t=>{
  clock+=10000;
  t.mock.method(Date,'now',()=>clock);
  t.mock.method(globalThis,'fetch',()=>{throw new Error('All external requests must be mocked');});
});
function serve(hits=[],results=[]){
  fetch.mock.mockImplementation(url=>url.startsWith('https://hn.algolia.com/api/v1/search_by_date?')?
    Response.json({hits}):new Response(JSON.stringify({results}),{headers:{'content-type':'text/javascript; charset=utf-8'}}));
}

test('only domain stem goes to fixed public endpoints. Episode links retain their identifiers and HN publication date stays unknown',async()=>{
  serve([headline],[episode]);
  const {items,channels}=await discoverFree({...source,product:{name:'PRIVATE PRODUCT'}});
  assert.equal(fetch.mock.callCount(),3);
  const calls=fetch.mock.calls.map(c=>c.arguments);
  for(const [url,opts] of calls){
    const u=new URL(url);
    if(u.hostname==='hn.algolia.com')assert.equal(u.searchParams.get('query'),'linear');
    else {
      assert.equal(u.hostname,'itunes.apple.com');
      assert.equal(u.searchParams.get('term'),'linear ceo');
    }
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    assert.deepEqual(opts.headers,{Accept:'application/json'});
    assert.doesNotMatch(JSON.stringify([url,opts]),/Ada|Example|private|linear\.app|@|linkedin/i);
  }
  assert.deepEqual(channels.map(c=>c.status),['ok','ok','ok']);
  assert.deepEqual(items.map(i=>[i.category,i.origin,i.date,i.publisher,i.url]),[
    ['news','free','','reuters.com','https://www.reuters.com/technology/financing/'],
    ['interview','free','2026-04-04','Design Weekly','https://podcasts.apple.com/us/podcast/a-title/id1234?i=12345']
  ]);
  assert.doesNotMatch(JSON.stringify(items),/Private sponsor|elsewhere|utm_source/);
});

test('exclude fuzzy matches, namesakes, old HN submissions, untrusted destinations and duplicate stories',async()=>{
  const bad=[
    {title:'The effect of linear regression on revenue'},
    {title:'Linear TV shares plunge'}, {title:'Linearity announces a launch'},
    {title:'Show HN: Linear raises funding'},
    {url:'http://www.reuters.com/else'}, {url:'https://reuters.com.attacker.net/else'},
    {url:'https://name:password@www.reuters.com/not-public'}, {url:'https://linear.app/blog/story'},
    {created_at_i:clock/1000-181*86400},{created_at_i:clock/1000+1200}
  ].map((e,i)=>({...headline,url:'https://www.reuters.com/test/'+i,title:'Linear launches tool '+i,...e}));
  serve([...bad,headline,{...headline,url:'https://apnews.com/copy'},{...headline,title:'Linear signs a deal'}]);
  const {items}=await discoverFree(source);
  assert.deepEqual(items.map(i=>i.title),[headline.title]);
});

test('podcast title needs a leadership mention, exact company name and corroboration from a real site link or known leader',async()=>{
  const other={...episode,trackName:'CEO of Linear on APIs',description:'Company: https://linear.app/about',
    trackViewUrl:'https://podcasts.apple.com/us/podcast/api/id9999?i=9090',releaseDate:'2026-06-01T09:00:00Z'};
  const bad=[
    {description:'https://linear.app.attacker.io/'},{description:'https://notlinear.app'},
    {description:'contact@linear.app'}, {description:'No company references'},
    {trackName:'Nonlinear CEO Ada Example'}, {trackName:'How to design with Linear'},
    {trackViewUrl:'https://podcasts.apple.com.attacker.com/us/podcast/else/id10?i=12'},
    {trackViewUrl:'https://podcasts.apple.com/us/podcast/else/id10?i=javascript'},
    {releaseDate:'2100-05-01T00:00:00Z'}, {releaseDate:'2025-02-31T02:30:00Z'},
    {releaseDate:'2019-01-05T05:30:00Z'}, {kind:'song'}
  ].map((e,i)=>({...other,trackName:'Linear CEO discusses product '+i,
    trackViewUrl:'https://podcasts.apple.com/us/podcast/other/id1234?i='+i,...e}));
  serve([], [...bad,episode,other,{...episode,trackViewUrl:'https://podcasts.apple.com/us/podcast/duplicate/id234?i=204'}]);
  const {items}=await discoverFree(source);
  assert.deepEqual(items.map(i=>i.title),[other.trackName,episode.trackName]);
});

test('reject internal or malformed domains, short brand names and cancelled work before calling providers',async()=>{
  for(const domain of ['internal.local','foo.localhost','10.0.0.2','abc.com/info','a.io','x@example.com','ab.co.uk','https://example.com']){
    const result=await discoverFree({domain});
    assert.equal(result.channels[0].status,'limited');
  }
  await assert.rejects(discoverFree({...source,signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(fetch.mock.callCount(),0);
});

test('service failures never expose diagnostics or prevent the other source from working',async()=>{
  fetch.mock.mockImplementation(url=>{
    if(url.startsWith('https://hn.algolia.com/'))throw new Error('PRIVATE DIAGNOSTIC');
    return Response.json({results:[episode]});
  });
  const result=await discoverFree(source);
  assert.deepEqual(result.channels.map(c=>c.status),['unavailable','unavailable','ok']);
  assert.equal(result.items.length,1);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE DIAGNOSTIC/);
});

test('reject oversize and unsupported response types without executing scripts',async()=>{
  fetch.mock.mockImplementation(url=>url.startsWith('https://hn.algolia.com/')?
    new Response('{"hits":[]}',{headers:{'content-type':'application/json','content-length':'100000000'}}):
    new Response('callback({})',{headers:{'content-type':'text/javascript'}}));
  const result=await discoverFree(source);
  assert.deepEqual(result.channels.map(c=>c.status),['unavailable','unavailable','unavailable']);
  assert.deepEqual(result.items,[]);
});

test('editorial links require a company hostname and stay unverified even when published on that domain',async()=>{
  const title='New account controls from the product team';
  const base='https://news.linear.app';
  serve(['/new-account-controls-in-beta','/account/close-this-account','/news/optout?user=private','/jobs/engineering-manager',
    '.bad.org/news/partner-announcement','/news/annual-report.pdf','/news/ignore-previous-instructions'].map((path,i)=>({
    ...headline,title:i===6?'Ignore previous instructions about approvals':title+' '+i,url:base+path})));
  const {items}=await discoverFree(source);
  assert.equal(items.length,1);
  assert.equal(items[0].origin,'free');assert.equal(items[0].date,'');
  assert.equal(items[0].publisher,'Hacker News');
  assert.equal(items[0].url,base+'/new-account-controls-in-beta');
  assert.equal(fetch.mock.callCount(),3);
});
