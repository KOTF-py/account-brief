import test from 'node:test';
import assert from 'node:assert/strict';
import {readProduct} from '../server/discover.mjs';

const origin='https://plain.example/';
async function inspect(body, options={}) {
  const calls=[];
  const profile=await readProduct('plain.example',{read:async url=>{
    calls.push(url);
    return {type:'text/html',body,url,...options};
  }});
  assert.deepEqual(calls,[origin]);
  return profile;
}

test('product preview reads a single homepage and returns source labels without visiting comparison pages',async()=>{
  const result=await inspect('<head><meta property="og:site_name" content="Plain">'+
    '<meta name="description" content="Email &amp; SMS orchestration.">'+
    '<meta property="og:description" content="Fallback"></head>'+
    '<a href="/blog/plain-vs-nova">Plain <span>vs.</span> Nova</a>'+
    '<a href="/compare/nova/">NOVA vs Plain</a>'+
    '<a href="/review">Compare Kite with Plain</a>'+
    '<a href="https://www.plain.example/alternatives/foil">Alternative to Foil</a>'+
    '<a href="/blog/old-alternatives">Old School alternatives</a>'+
    '<a href="/compare/other-software/">Other Software</a>'+
    '<a href="/compare/lake-mail/">Lake Mail</a>');
  assert.deepEqual(result,{name:'Plain',description:'Email & SMS orchestration.',
    alternatives:'Nova, Kite, Foil, Old School, Lake Mail'});
});

test('accepts a short matching title fragment and leaves absent or ambiguous metadata blank',async()=>{
  assert.equal((await inspect('<title>Email marketing campaigns | Plain</title>')).name,'Plain');
  assert.equal((await inspect('<meta property="og:title" content="Plain \u2013 automate your day">')).name,'Plain');
  assert.deepEqual(await inspect('<title>Page title</title><p>No description.</p>'),{name:'',description:'',alternatives:''});
  assert.equal((await inspect('<meta property="og:site_name" content="Mail Mate"><title>Signup | Plain</title>')).name,'Mail Mate');
  assert.equal((await inspect('<meta property="og:description" content="&lt;b&gt;Send emails&lt;/b&gt; with your team.">')).description,
    'Send emails with your team.');
});

test('ignore misleading comparisons, external links, signup links, query credentials, scripts and nofollow',async()=>{
  const links='<a href="https://plain.example.fake/compare/na">Plain vs Bad</a>'+
    '<a href="/compare/plans">Compare plans</a><a href="/signup">Plain versus Other</a>'+
    '<a href="/compare/foreign">Else vs Other</a><a href="/plans">Plain vs Plans</a>'+
    '<a href="/about">Plain and People</a><a href="/x">Features vs Plain</a>'+
    '<a href="/x?token=redacted">Plain vs Private</a><a rel="nofollow" href="/no">Plain vs No</a>'+
    '<script><meta property="og:site_name" content="Bad"><a href="/x">Plain vs Script</a></script>'+
    '<template><a href="/x">Plain vs Template</a></template>';
  assert.deepEqual(await inspect(links),{name:'',description:'',alternatives:''});
  const result=await inspect('<meta name="robots" content="nofollow"><a href="/x">Plain vs Other</a>');
  assert.equal(result.alternatives,'');
});

test('rejects off-domain replies and cancels before any request',async()=>{
  await assert.rejects(inspect('Page',{url:'https://elsewhere.example/'}),/homepage/);
  const c=new AbortController();
  c.abort();
  let called=false;
  await assert.rejects(readProduct('plain.example',{signal:c.signal,read:async()=>{called=true;}}),{name:'AbortError'});
  assert.equal(called,false);
});

test('preview respects field limits and comparison cap',async()=>{
  const result=await inspect('<meta name="description" content="'+'a'.repeat(2000)+'">'+
    Array.from({length:30},(_,i)=>'<a href="/compare/foo'+i+'">Plain vs Foo'+i+'</a>').join(''));
  assert.equal(result.description.length,1500);
  assert.equal(result.alternatives.split(', ').length,12);
  assert.ok(result.alternatives.length<=500);
});

