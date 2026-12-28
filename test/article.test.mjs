import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';
import { ArticleError, importArticle } from '../server/article.mjs';

const link = 'https://news.publisher.org/releases/opening';
const article = `<!doctype html><head>
  <title>News room</title>
  <meta content="New distribution &amp; training centre" property="og:title">
  <meta property='article:published_time' content='2026-03-21T17:15:00Z'>
  </head><body>
  <nav>Menu</nav><main><article>
  <p>We will <strong>open</strong> a new distribution centre.</p>
  <script>bad()</script><!-- hidden --><p>We are hiring&#32;local support staff.</p>
  </article></main><footer>Footer</footer></body>`;

function fixture(t, options = {}) {
  const { ips = ['93.184.216.34'], robots = 'User-agent: *\nAllow: /',
    body = article, status = 200, robotsStatus = 200, headers = {}, networkError = false } = options;
  const calls = [], lookups = [];
  t.mock.method(dns, 'lookup', async name => {
    lookups.push(name);
    return ips.map(address => ({ address, family: isIP(address) }));
  });
  t.mock.method(https, 'get', (config, accept) => {
    calls.push(config);
    const request = new EventEmitter();
    const policy = config.path === '/robots.txt';
    const res = Readable.from([Buffer.from(policy ? robots : body)]);
    res.statusCode = policy ? robotsStatus : status;
    res.headers = policy ? {'content-type':'text/plain'} : {'content-type':'text/html; charset=UTF-8', ...headers};
    queueMicrotask(() => networkError ? request.emit('error', new Error('test server private failure')) : accept(res));
    return request;
  });
  return {calls, lookups};
}

test('one public resolution pins the two HTTPS requests and produces an editable preview', async t => {
  const {calls, lookups} = fixture(t);
  const result = await importArticle(link + '?region=west#finance');
  assert.deepEqual(result, {
    title:'New distribution & training centre', date:'2026-03-21', url:link + '?region=west',
    text:'We will open a new distribution centre.\n\nWe are hiring local support staff.',
  });
  assert.deepEqual(lookups, ['news.publisher.org.']);
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt','/releases/opening?region=west']);
  for (const c of calls) {
    assert.equal(c.hostname, '93.184.216.34');
    assert.equal(c.servername, 'news.publisher.org');
    assert.equal(c.headers.Host, 'news.publisher.org');
    assert.equal(c.rejectUnauthorized, true);
    assert.equal(c.agent, false);
    assert.equal(c.port, 443);
    assert.ok(c.signal instanceof AbortSignal);
    assert.ok(!Object.keys(c.headers).some(key => /cookie|authorization/i.test(key)));
  }
});

test('malformed, non-public and social links fail before DNS', async t => {
  const {calls, lookups} = fixture(t);
  for (const url of [null, 3, 'http://publisher.org', 'https://localhost', 'https://internal.local',
    'https://127.0.0.1', 'https://0x7f000001', 'https://[::1]', 'https://publisher.org:8443',
    'https://alice:secret@publisher.org', 'https://@publisher.org', 'https://www.linkedin.com/company/acme',
    'https://x.com/user', link + '%0A', link + '\r', link + '?access_token=hidden', link + '?X-Amz-Signature=hidden']) {
    await assert.rejects(importArticle(url), ArticleError);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(lookups, []);
});

test('any nonpublic result in DNS is enough to prevent both requests', async t => {
  const ips = ['93.184.216.34'];
  const {calls} = fixture(t, {ips});
  for (const address of ['127.0.0.1','0.0.0.0','10.1.1.1','169.254.169.254','100.100.100.200',
    '172.16.0.1','192.168.0.1','239.1.1.1','198.51.100.12','::1','fe80::1','fd00::1',
    '::ffff:192.168.1.1','64:ff9b::1234','2002::5678','2001:db8::1','3fff::1234']) {
    ips[1] = address;
    await assert.rejects(importArticle(link), ArticleError);
  }
  assert.equal(calls.length, 0);
});

test('robots disallow, wildcard and percent-encoded paths stop before article', async t => {
  const {calls} = fixture(t, {robots:'User-agent: *\nAllow: /\nDisallow: /rel*/opening$'});
  await assert.rejects(importArticle(link.replace('releases','r%65leases')), /restricts/);
  assert.deepEqual(calls.map(c => c.path), ['/robots.txt']);
});

test('named bot groups combine, most specific rule wins', async t => {
  const robots = 'user-agent: *\nAllow: /\nuser-agent: AccountGraph\nDisallow: /releases\n' +
    'User-Agent: Another\nUSER-AGENT: accountgraph\nAllow: /releases/opening$ # public';
  const {calls} = fixture(t, {robots, ips:['2606:4700:4700::1111']});
  assert.equal((await importArticle(link)).date, '2026-03-21');
  await assert.rejects(importArticle(link + '/private'), /restricts/);
  assert.equal(calls.length,3);
});

for (const status of [302, 401, 403, 429, 500]) {
  test('robots response ' + status + ' never leads to a page fetch', async t => {
    const {calls} = fixture(t, {robotsStatus:status});
    await assert.rejects(importArticle(link), ArticleError);
    assert.equal(calls.length,1);
  });
}

for (const [label, opts] of [
  ['article redirect', {status:302, headers:{location:link + '/final'}}],
  ['private failure', {networkError:true}],
  ['oversized body', {body:'a'.repeat(2 * 1024 * 1024 + 1)}],
  ['server restriction', {headers:{'x-robots-tag':'nosnippet'}}],
  ['client restriction', {body:'<meta name="robots" content="noai">' + article}],
  ['non-text content', {headers:{'content-type':'application/zip'}}],
  ['no readable body', {body:'<html><script>hidden</script></html>'}],
]) {
  test(label + ' returns a safe error', async t => {
    const {calls} = fixture(t, opts);
    await assert.rejects(importArticle(link), e => e instanceof ArticleError && !/private failure|publisher|<html>/.test(e.message));
    assert.ok(calls.length <= 2);
  });
}

test('absent robots file, missing title and date, text limit', async t => {
  fixture(t, {robotsStatus:404, headers:{'content-type':'text/plain'}, body:'z'.repeat(7800)});
  assert.deepEqual(await importArticle(link), {title:'',date:'',url:link,text:'z'.repeat(6500)});
});

test('invalid publication dates stay blank and incomplete comments never become evidence', async t => {
  const body = `<head><meta property="article:published_time" content="2026-02-31"></head>
    <main><h1>Hiring &amp; expansion</h1><p>We opened an office and are now hiring in Paris.</p>
    <!-- private markup <!-- trailing fragment`;
  fixture(t, {body});
  const preview = await importArticle(link);
  assert.equal(preview.date, '');
  assert.equal(preview.title, 'Hiring & expansion');
  assert.equal(preview.text, 'Hiring & expansion\n\nWe opened an office and are now hiring in Paris.');
});
