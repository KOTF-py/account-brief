import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverExternal, searchAvailable} from '../server/external.mjs';

const domain = 'acme.com';
const linkedin = 'https://www.linkedin.com/company/acme-labs/?tracking=omit-me';
const gh = 'https://job-boards.greenhouse.io/acme';
const ashby = 'https://jobs.ashbyhq.com/acme';
const lever = 'https://jobs.eu.lever.co/acme';
const json = body => Response.json(body);
const keyName = 'BRAVE_SEARCH_API_KEY';

// No live API access or dependence on the developer's environment.
test.beforeEach(t => {
  const saved = process.env[keyName];
  delete process.env[keyName];
  t.after(() => {
    if (saved === undefined) delete process.env[keyName];
    else process.env[keyName] = saved;
  });
  t.mock.method(globalThis,'fetch',() => { throw new Error('Unmocked request'); });
});

test('no external calls without a linked board or explicit search consent and configured key', async () => {
  assert.equal(searchAvailable(),false);
  const disabled = await discoverExternal({domain,linkedin,search:true});
  assert.equal(disabled.channels[0].status,'unavailable');
  process.env[keyName] = 'test-secret';
  assert.equal(searchAvailable(),true);
  const boards = [gh.replace('.io/', '.io.bad.com/'), 'https://jobs.ashbyhq.com@bad.com/acme',
    'https://jobs.ashbyhq.com:8888/acme', 'http://jobs.lever.co/acme', 'https://boards.greenhouse.io/embed/job_board?for=bad%2Fname'];
  for (const search of [false,null,1,'true']) {
    assert.deepEqual(await discoverExternal({domain,linkedin,search,boards}),{items:[],channels:[]});
  }
  await discoverExternal({domain:'private.local',search:true});
  assert.equal(fetch.mock.callCount(),0);
});

test('Greenhouse public openings are deduplicated and sorted by first publication, excluding expired and prospect listings', async () => {
  process.env[keyName] = 'test-secret';
  const role = {title:'Regional partner manager',location:{name:'Rabat'},first_published:'2024-01-01T10:00:00Z'};
  fetch.mock.mockImplementation(()=>json({jobs:[
    {...role,absolute_url:gh+'/jobs/1?gh_src=tracking',first_published:null,updated_at:'2025-01-01'},
    {...role,absolute_url:gh+'/jobs/1',first_published:'2023-02-01'},
    {...role,absolute_url:gh+'/jobs/7',first_published:null,updated_at:'2025-01-01'},
    {...role,absolute_url:'https://careers.acme.com/positions?gh_jid=2&tracking=remove'},
    {...role,absolute_url:gh+'/jobs/3',internal_job_id:null},
    {...role,absolute_url:gh+'/jobs/4',application_deadline:'2022-01-01T02:00:00Z'},
    {...role,absolute_url:'https://job-boards.greenhouse.io/different/jobs/5'},
    {...role,absolute_url:'https://unrelated.com/6'}
  ]}));
  const boards = ['https://boards.greenhouse.io/embed/job_board?for=acme&token=omit-me', gh+'/jobs/3',gh];
  const {items,channels} = await discoverExternal({domain, boards});
  assert.equal(fetch.mock.callCount(),1);
  const [url,opts] = fetch.mock.calls[0].arguments;
  assert.equal(url,'https://boards-api.greenhouse.io/v1/boards/acme/jobs');
  assert.equal(opts.redirect,'error');
  assert.equal(opts.credentials,'omit');
  assert.deepEqual(opts.headers,{Accept:'application/json'});
  assert.equal(items.length,3);
  assert.ok(items.every(item=>item.origin==='board' && item.category==='job'));
  assert.equal(channels[0].origin,'board');
  assert.equal(items.find(i=>i.url===gh+'/jobs/1').date,'2023-02-01');
  assert.equal(items.find(i=>i.url===gh+'/jobs/7').date,'');
  assert.equal(items[0].url,'https://careers.acme.com/positions?gh_jid=2');
  assert.equal(items[0].date,'2024-01-01');
  assert.match(items[0].excerpt,/Rabat/);
});

test('Ashby excludes unlisted postings and caps results, Lever uses EU API and never equates openings with hires', async () => {
  const jobs = Array.from({length:14},(_,i)=>({title:'Sales ' + i,
    jobUrl:ashby + '/job' + i, location:'Paris', publishedAt:'2024-03-' + (i+10), isListed:i!==13}));
  jobs.push({title:'Unlisted',jobUrl:ashby+'/missing'});
  fetch.mock.mockImplementation(url=>url.includes('ashbyhq') ? json({jobs}) : json([
    {text:'Content designer',categories:{location:'London'},hostedUrl:lever+'/job?lever-source=tracking',createdAt:1700000000000}
  ]));
  const {items,channels} = await discoverExternal({domain,boards:[ashby,lever,gh]});
  assert.deepEqual(fetch.mock.calls.map(c=>c.arguments[0]), [
    'https://api.ashbyhq.com/posting-api/job-board/acme',
    'https://api.eu.lever.co/v0/postings/acme?mode=json&limit=100'
  ]);
  assert.deepEqual(channels.map(c=>c.status),['limited','ok']);
  assert.equal(items.length,11);
  assert.equal(items[0].title,'Sales 12');
  assert.ok(!items.some(i=>i.title==='Sales 13' || i.title==='Unlisted'));
  assert.equal(items[10].url,lever+'/job');
  assert.equal(items[10].date,'');
  assert.ok(items.every(i=>i.category==='job'));
});

test('search opt-in sends public identifiers only to Brave and returns transient links with attribution', async () => {
  process.env[keyName] = 'test-secret';
  const post = {title:'Acme <strong>news</strong>',description:'Updates',page_age:'2025-01-01',
    url:'https://www.linkedin.com/posts/acme-labs_new-product-activity-123?tracking=remove'};
  const release = {title:'Acme appoints a new director',description:'Source: https://acme.com/about',
    url:'https://www.businesswire.com/news/acme?tracking=remove'};
  fetch.mock.mockImplementation(url=>{
    if (url.includes('api.ashbyhq')) return json({jobs:[]});
    const q = new URL(url).searchParams.get('q');
    return json({web:{results:q.includes('linkedin') ? [
      post,post,{...post,url:linkedin},{...post,url:'https://www.linkedin.com/posts/wrong_acme-labs'},
      {...post,url:'https://linkedin.com.attacker.com/posts/acme-labs_spoof'}
    ] : [
      release,{...release,description:'badacme.com',url:'https://news.com/mismatch'},
      {...release,url:'http://acme.com/announcement'},{...release,url:'https://127.0.0.1/admin'},
      {...release,title:'Acme announces open positions',url:'https://acme.com/announcement'},
      {...release,title:'Acme blog',url:'https://acme.com/unrelated'}
    ]}});
  });
  const {items,channels} = await discoverExternal({domain,linkedin,boards:[ashby],search:true,offer:'private'});
  assert.equal(fetch.mock.callCount(),3);
  for (const {arguments:[url,opts]} of fetch.mock.calls) {
    const parsed = new URL(url);
    assert.equal(opts.redirect,'error');
    assert.doesNotMatch(JSON.stringify([url,opts]),/private|omit-me/);
    if (parsed.hostname === 'api.ashbyhq.com') assert.equal(opts.headers['X-Subscription-Token'],undefined);
    else {
      assert.equal(parsed.origin+parsed.pathname,'https://api.search.brave.com/res/v1/web/search');
      assert.equal(opts.headers['X-Subscription-Token'],'test-secret');
      assert.match(parsed.searchParams.get('q'),/acme labs|acme\.com/);
    }
  }
  assert.deepEqual(channels.map(c=>c.origin),['board','search','search']);
  assert.deepEqual(items.map(i=>i.category),['linkedin','hire','news']);
  assert.ok(items.every(i=>i.origin==='search' && !i.date));
  assert.equal(items[0].title,'Acme news');
  assert.doesNotMatch(JSON.stringify({items,channels}),/tracking|test-secret|private/);
});

test('bad responses stay bounded and expose no credentials, error body or partial records', async () => {
  process.env[keyName] = 'test-secret';
  for (const value of [
    ()=>new Response('test-secret',{status:429}),()=>new Response('test-secret',{status:302}),
    ()=>new Response('test-secret',{status:200}),()=>json({web:{results:'test-secret'}}),
    ()=>new Response('bad json',{headers:{'content-type':'application/json'}}),
    ()=>new Response('[]',{headers:{'content-type':'application/json','content-length':'1000000000'}}),
    ()=>{throw new Error('test-secret');}
  ]) {
    fetch.mock.mockImplementation(value);
    const result = await discoverExternal({domain,boards:[ashby],search:true});
    assert.equal(result.items.length,0);
    assert.deepEqual(result.channels.map(c=>c.status),['unavailable','unavailable']);
    assert.doesNotMatch(JSON.stringify(result),/test-secret/);
  }
});
