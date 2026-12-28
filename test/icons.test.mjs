import {test} from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {fetchIcon} from '../server/icons.mjs';

const image=readFileSync(new URL('../public/scabera.png',import.meta.url));
const icon=href=>'<link rel="icon" href="'+href+'">';

function fixture(t,head,files,robots='') {
  const calls=[],lookups=[];
  t.mock.method(dns,'lookup',async host=>{
    lookups.push(host);
    return [{address:host.startsWith('blocked.')?'127.0.0.1':'93.184.216.34',family:4}];
  });
  const pages={
    '/robots.txt':{type:'text/plain',body:'User-agent: *\n'+robots},
    '/':{type:'text/html',body:'<html><head>'+head+'</head><body>Home</body></html>'},
    ...files,
  };
  t.mock.method(https,'get',(cfg,callback)=>{
    calls.push(cfg);
    const route=pages[cfg.path]||{status:404};
    const response=Readable.from([Buffer.from(route.body||'')]);
    response.statusCode=route.status||200;
    response.headers={'content-type':route.type||'image/png',...route.headers};
    queueMicrotask(()=>callback(response));
    return new EventEmitter();
  });
  return {calls,lookups};
}

test('prefers a declared site PNG with version, never contacts a third-party host',async t=>{
  const {calls,lookups}=fixture(t,icon('https://cdn.unrelated.org/favicon.png')+
    '<link rel="shortcut icon" href="/favicon.ico">'+
    '<link rel="apple-touch-icon" href="/touch.png?v=2">'+
    '<script>'+icon('/script.png')+'</script>',{'/touch.png?v=2':{body:image}});
  const result=await fetchIcon('publisher.org');
  assert.equal(result.type,'image/png');
  assert.deepEqual(result.bytes,image);
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/','/touch.png?v=2']);
  assert.deepEqual(lookups,['publisher.org.']);
  assert.ok(calls.every(c=>!c.headers.Cookie && !c.headers.Referer && c.servername==='publisher.org'));
});

test('rejects active content, private addresses and extra-site redirects, respects robots', async t=>{
  const {calls}=fixture(t,icon('/blocked.png')+icon('https://blocked.publisher.org/icon.png')+
    icon('/vector.svg')+icon('/v.png?token=secrets'),{
    '/favicon.ico':{status:302,headers:{location:'https://third-party.org/collect'}},
  },'Disallow: /blocked.png');
  assert.equal(await fetchIcon('publisher.org'),null);
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/','/favicon.ico']);
});

test('rejects mislabeled SVG and oversized icons and identifies PNG inside an ICO response', async t=>{
  fixture(t,icon('/html.png')+icon('/big.png'),{
    '/html.png':{body:'<svg onload="alert(1)"/>'},
    '/big.png':{body:Buffer.concat([image,Buffer.alloc(262144)])},
    '/favicon.ico':{type:'image/vnd.microsoft.icon',body:image}
  });
  const result=await fetchIcon('publisher.org');
  assert.equal(result.type,'image/png');
  assert.deepEqual(result.bytes,image);
});

test('accepts a bounded Windows bitmap icon and rejects out-of-range icon frames', async t=>{
  const ico=Buffer.alloc(22+40+16*16*4+16*4);
  ico.set([0,0,1,0,1,0,16,16,0,0,1,0,32,0]);
  ico.writeUInt32LE(ico.length-22,14);
  ico.writeUInt32LE(22,18);
  ico.writeUInt32LE(40,22);
  ico.writeUInt32LE(16,26);
  ico.writeUInt32LE(32,30);
  ico.writeUInt16LE(1,34);
  ico.writeUInt16LE(32,36);
  fixture(t,'',{'/favicon.ico':{type:'image/x-icon',body:ico}});
  assert.equal((await fetchIcon('publisher.org')).type,'image/x-icon');
  ico.writeUInt32LE(ico.length,18);
  assert.equal(await fetchIcon('publisher.org'),null);
});

test('aborted, disallowed and invalid requests never fetch an image', async t=>{
  const {calls}=fixture(t,'<meta name="robots" content="nofollow">'+icon('/no.png'),{});
  assert.equal(await fetchIcon('publisher.org',{signal:AbortSignal.abort()}),null);
  assert.equal(await fetchIcon('127.0.0.1'),null);
  assert.equal(await fetchIcon('linkedin.com'),null);
  assert.equal(await fetchIcon('publisher.org/payload'),null);
  assert.equal(calls.length,0);
  assert.equal(await fetchIcon('publisher.org'),null);
  assert.deepEqual(calls.map(c=>c.path),['/robots.txt','/']);
});
