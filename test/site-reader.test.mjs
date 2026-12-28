import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';
import { ArticleError, createSiteReader } from '../server/article.mjs';

const domain = 'publisher.org';
const site = 'https://' + domain;
const address = '93.184.216.34';
const html = {body:'<main><h1>Company news</h1><p>We opened an office.</p></main>'};
const rules = body => ({type:'text/plain', body:'User-agent: *\n' + body});
const redirect = location => ({status:301, headers:{location}});

function fixture(t, routes, answers = () => [address]) {
  const calls = [], lookups = [];
  t.mock.method(dns, 'lookup', async host => {
    lookups.push(host);
    return answers(host).map(address => ({address, family:isIP(address)}));
  });
  t.mock.method(https, 'get', (config, accept) => {
    calls.push(config);
    const request = new EventEmitter();
    const route = routes[config.servername + config.path] ?? routes[config.path] ?? {status:404};
    const res = Readable.from([Buffer.from(route.body ?? '')]);
    res.statusCode = route.status ?? 200;
    res.headers = {'content-type':route.type ?? 'text/html', ...route.headers};
    queueMicrotask(() => accept(res));
    return request;
  });
  return {calls, lookups};
}

test('one scan pins the public IPv4 when DNS64 also returns its exact twin, filters sitemaps and reads feeds', async t => {
  const {calls, lookups} = fixture(t, {
    '/robots.txt':rules('Disallow: /internal\nSitemap: /map.xml\nSitemap: https://unrelated.org/map.xml'),
    '/':html, '/feed':{type:'application/rss+xml',body:'<rss><channel/></rss>'},
  }, () => ['64:ff9b::5db8:d822',address]);
  const read = createSiteReader(domain);
  const [page, feed] = await Promise.all([read(site + '/#ignored'), read(site + '/feed')]);
  assert.equal(page.url, site + '/');
  assert.equal(page.title, 'Company news');
  assert.equal(page.text, 'Company news\n\nWe opened an office.');
  assert.deepEqual(page.sitemaps, [site + '/map.xml']);
  assert.equal(feed.body, '<rss><channel/></rss>');
  assert.equal(feed.type,'application/rss+xml');
  assert.equal(feed.text,'');
  await assert.rejects(read(site + '/internal'), /restricts/);
  assert.deepEqual(lookups, [domain + '.']);
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt','/','/feed']);
  assert.ok(calls.every(c => c.hostname === address && c.servername === domain && c.headers.Host === domain &&
    c.rejectUnauthorized && !c.agent && !Object.keys(c.headers).some(key => /cookie|authorization/i.test(key))));
});

test('unpaired DNS64, a private pair or a public/private mix all fail before HTTPS', async t => {
  let answers;
  const {calls} = fixture(t,{}, () => answers);
  for (answers of [['64:ff9b::5db8:d822'],[address,'64:ff9b::5db8:d823'],
    ['10.0.0.1','64:ff9b::a00:1'],[address,'64:ff9b::5db8:d822','127.0.0.1']]) {
    await assert.rejects(createSiteReader(domain)(site),ArticleError);
  }
  assert.deepEqual(calls, []);
});

test('only same-domain HTTPS URLs without secrets are eligible, including after redirects', async t => {
  const {calls, lookups} = fixture(t, {'/':redirect('//www.linkedin.com/company/something')});
  const read = createSiteReader(domain);
  assert.throws(() => createSiteReader('linkedin.com'), ArticleError);
  for (const raw of ['http://publisher.org/',site + '.unrelated.net/', 'https://otherpublisher.org/',
    site + '/?token=hidden', 'https://user:password@publisher.org', site + ':444/']) {
    await assert.rejects(read(raw), ArticleError);
  }
  assert.equal(calls.length, 0);
  await assert.rejects(read(site), ArticleError);
  assert.deepEqual(lookups, [domain + '.']);
  assert.deepEqual(calls.map(c=>c.path), ['/robots.txt','/']);
});

test('canonical www redirects still check the policy for the new host before reading a page', async t => {
  const {calls, lookups} = fixture(t, {
    'publisher.org/robots.txt':redirect('https://www.publisher.org/robots.txt'),
    'www.publisher.org/robots.txt':rules('Disallow: /private'),
    '/':redirect('https://www.publisher.org/news'), '/news':html,
  });
  const read = createSiteReader(domain);
  const result = await read(site);
  assert.equal(result.url,'https://www.publisher.org/news');
  await assert.rejects(read('https://www.publisher.org/private'),/restricts/);
  assert.deepEqual(lookups,[domain + '.','www.' + domain + '.']);
  assert.ok(calls.some(c=>c.servername === 'www.publisher.org' && c.path === '/robots.txt'));
  assert.ok(!calls.some(c=>c.path === '/private'));
});

test('pages redirected to a subdomain respect its own DNS and robots policy', async t => {
  const {calls} = fixture(t, {
    '/':redirect('https://news.publisher.org/archive'),
    'news.publisher.org/robots.txt':rules('Disallow: /archive'),
  });
  await assert.rejects(createSiteReader(domain)(site), /restricts/);
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/','/robots.txt']);
});

test('never follow robots redirects to a page, cache policy failures and respect scan budgets', async t => {
  const {calls} = fixture(t, {'/robots.txt':redirect('/login')});
  const read = createSiteReader(domain);
  for (let i=0; i<20; i++) await assert.rejects(read(site + '/story/' + i), ArticleError);
  await assert.rejects(read(site), /page limit/);
  assert.equal(calls.length,1);
});

test('rate limiting stops queued attempts and does not retry the host', async t => {
  const {calls} = fixture(t, {'/':{status:429}, '/news':html});
  const read = createSiteReader(domain);
  const results = await Promise.allSettled([read(site),read(site + '/news')]);
  assert.ok(results.every(r=>r.status==='rejected' && r.reason instanceof ArticleError));
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/']);
});

test('excessive crawl delays and aborted scans both stop before page requests', async t => {
  const {calls} = fixture(t, {'/robots.txt':rules('Crawl-delay: 15'), '/':html});
  await assert.rejects(createSiteReader(domain)(site),/restricts/);
  await assert.rejects(createSiteReader(domain,{signal:AbortSignal.abort()})(site),ArticleError);
  assert.equal(calls.length,1);
});

test('site discovery enforces page metadata restrictions, per-response byte caps and redirect limits', async t => {
  const {calls} = fixture(t, {
    '/':{body:'<meta name="robots" content="nosnippet"><p>No excerpt</p>'},
    '/feed':{type:'application/atom+xml',headers:{'content-length':'3145728'}},
    '/loop':redirect('/loop'),
  });
  const read = createSiteReader(domain);
  await assert.rejects(read(site),/restricts/);
  await assert.rejects(read(site + '/feed'),/exceeds/);
  await assert.rejects(read(site + '/loop'),/redirect limit/);
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/','/feed','/loop']);
});

test('DNS64 pools may differ only after an independent public A-only lookup confirms the pinned address',async t=>{
  const {calls}=fixture(t,{'/':html});
  let pool=[address,'64:ff9b::5db8:d823'],second=[address];
  dns.lookup.mock.mockImplementation(async (host,opts)=>(opts.family===4?second:pool).map(address=>({address,family:isIP(address)})));
  await createSiteReader(domain)(site);
  assert.ok(calls.length>0&&calls.every(req=>req.hostname===address));
  const before=calls.length;
  for(second of [['127.0.0.1'],['93.184.216.36'],[address,'169.254.169.254']])await assert.rejects(createSiteReader(domain)(site),ArticleError);
  second=[address];
  for(pool of [[address,'64:ff9b::a00:1'],[address,'64:ff9b::7f00:1'],[address,'64:ff9b::a9fe:a9fe'],[address,'64:ff9b::5db8:d823','10.0.0.1']])await assert.rejects(createSiteReader(domain)(site),ArticleError);
  assert.equal(calls.length,before);
});
