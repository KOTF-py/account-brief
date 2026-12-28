import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverSite} from '../server/discover.mjs';

const root='https://co.example';
async function scan(pages) {
  const calls=[];
  const read=async url=>{
    calls.push(url);
    const path=new URL(url).pathname;
    if (!pages[path]) throw new Error('Missing fixture');
    return {url,type:'text/html',title:'People',text:'',body:pages[path]};
  };
  return {...await discoverSite('co.example',{read}),calls};
}

test('official directory yields separate, sourced leadership records and does not fetch files or social profiles',async()=>{
  const bio='Andrea has led brand operations and previously managed online acquisition for a retailer.';
  const d=await scan({
    '/':'<a href="/company/about">About</a><a href="https://linkedin.com/company/firm?trk=home">Visit</a>',
    '/company/about':'<a href="/en-us/about/leadership/">Meet the executives</a>',
    '/en-us/about/leadership/':'<section>'+
      '<article><h2>Andrea Adams</h2><p>Chief Marketing Officer</p><p>'+bio+'</p>'+
      '<a href="https://www.linkedin.com/in/andrea-test/?trk=contact">LinkedIn</a>'+
      '<a href="/docs/andrea-adams.pdf">Download CV</a></article>'+
      '<a href="https://linkedin.com/in/cto"><span>Samira Müller</span><span>Co-founder, CTO</span></a>'+
      '<article><h3>Zoë Beck</h3><span>VP of Product</span></article></section>',
  });
  assert.equal(d.linkedin,'https://linkedin.com/company/firm');
  assert.deepEqual(d.people,[
    {name:'Andrea Adams',role:'Chief Marketing Officer',url:root+'/en-us/about/leadership/',
      linkedin:'https://www.linkedin.com/in/andrea-test/',summary:bio,resume:root+'/docs/andrea-adams.pdf'},
    {name:'Samira Müller',role:'Co-founder, CTO',url:root+'/en-us/about/leadership/',
      linkedin:'https://linkedin.com/in/cto',summary:'',resume:''},
    {name:'Zoë Beck',role:'VP of Product',url:root+'/en-us/about/leadership/',linkedin:'',summary:'',resume:''}
  ]);
  assert.equal(d.items.length,0);
  assert.ok(d.calls.every(url=>url.startsWith(root+'/') && !url.endsWith('pdf')));
});

test('public company JSON-LD founders are recognized, bylines and unrelated organizations are ignored',async()=>{
  const founder={'@type':'Person',name:'Dylan Blake',sameAs:['https://linkedin.com/in/dylan']};
  const d=await scan({
    '/':'<script type="application/ld+json">'+JSON.stringify({'@graph':[
      {'@type':'Article',author:{'@type':'Person',jobTitle:'CEO',name:'Fake Author'}},
      {'@type':'Organization',url:root,founder},
      {'@type':'Organization',url:'https://another.example',founder:{...founder,name:'Another Owner'}},
      {'@type':'Person',name:'Unaffiliated Person',jobTitle:'Chief Product Officer'},
    ]})+'</script><script type="application/ld+json">{bad}</script>'
  });
  assert.deepEqual(d.people,[{name:founder.name,role:'Founder',url:root+'/',linkedin:founder.sameAs[0],resume:'',summary:''}]);
});

test('do not treat customers, investors, stale roles, profile links alone or location names as leaders',async()=>{
  const d=await scan({
    '/':'<div class="customerCards"><span>Test Person</span><span>Head of Engineering, Supply</span></div>'+
      '<a href="/team">Team</a><a href="https://linkedin.com/in/other">Profile</a>',
    '/team':'<div><span>Test Person</span><span>Former CEO</span></div>'+
      '<div><span>Senior Platform Engineer</span><span>Cairo, Egypt</span></div>'+
      '<div><span>Test Person</span><span>CEO, Another</span></div>'+
      '<div class="abc_investor"><span>Test Person</span><span>President</span></div>'+
      '<div><span>Amy Hayes</span><span>Head of Sales</span></div>'+
      '<h2>Investors</h2><div><span>Test Person</span><span>CEO</span></div>'
  });
  assert.deepEqual(d.people.map(p=>p.name),['Amy Hayes']);
  assert.equal(d.people[0].linkedin,'');
});

test('leaves untrusted or ambiguous profile links and personal text out of a biography',async()=>{
  const d=await scan({
    '/':'<a href="/leadership">Team</a><a href="/about">About</a>',
    '/about':'<meta name="robots" content="nofollow"><div class="team">Ariana Smith<span>CEO</span></div>',
    '/leadership':'<div><h2>Grace Li</h2><span>Chief People Officer</span>'+
      '<p>Grace leads the operational team and lives with her family nearby.</p>'+
      '<a href="https://linkedin.com.fake.example/in/test"></a><a href="https://linkedin.com/in/two"></a>'+
      '<a href="https://linkedin.com/in/three"></a><a href="https://elsewhere.example/cv.pdf">CV</a>'+
      '<a href="/download/cv.pdf?token=redacted">Private</a><a href="/private/cv.pdf">Private</a></div>'+
      '<script><a href="https://linkedin.com/in/test"><span>Bad Entry</span><span>CEO</span></a></script>'+
      '<div><h3>Kate Moore</h3><span>Head of Marketing</span><a rel="nofollow" href="https://linkedin.com/in/kate"/></div>'
  });
  assert.deepEqual(d.people.map(p=>p.name),['Grace Li','Kate Moore']);
  assert.ok(d.people.every(p=>!p.summary && !p.resume && !p.linkedin));
});

test('one team page, one overview, at most two biographies, no more than 12 names',async()=>{
  const cards=Array.from({length:24},(_,i)=>'<li><h3>Robin Test'+String.fromCharCode(65+i)+'</h3><span>Head of Support</span></li>');
  const d=await scan({
    '/':'<a href="/company/team">Team</a><a href="/fr/company/team">French</a><a href="/about">About us</a>',
    '/company/team':cards.join('')+Array.from({length:50},(_,i)=>'<a href="/team/robin-'+i+'">Bio</a>').join(''),
    '/about':'Profile'
  });
  assert.equal(d.people.length,12);
  assert.equal(d.calls.filter(u=>u.includes('/team/robin-')).length,2);
  assert.equal(d.calls.filter(u=>u.endsWith('/company/team')).length,1);
  assert.ok(d.calls.length<=16);
});


test('linked bios stay anchored to the employer, even with a former employer link and multiple people in one grid',async()=>{
  const d=await scan({
    '/':'<a href="/about">About</a>',
    '/about':'<a href="/leadership/amaya-nunes">Meet Amaya</a>',
    '/leadership/amaya-nunes':'<article itemscope itemtype="https://schema.org/Person">'+
      '<h1>Amaya Nunes</h1><p>President, Co</p><p>Amaya previously led the European customer success group.</p>'+
      '<a href="https://linkedin.com/company/another">Previous company</a></article>'+
      '<section><li>Joe Jackson, CEO</li><li>Mia Adams, CFO<a href="https://linkedin.com/in/mia">LinkedIn</a></li></section>'
  });
  assert.equal(d.linkedin,'');
  assert.equal(d.people[0].url,root+'/leadership/amaya-nunes');
  assert.equal(d.people[0].summary,'Amaya previously led the European customer success group.');
  assert.equal(d.people[1].linkedin,'');
  assert.equal(d.people[2].linkedin,'https://linkedin.com/in/mia');
});
