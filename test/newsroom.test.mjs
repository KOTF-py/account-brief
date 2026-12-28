import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverSite} from '../server/discover.mjs';

const origin='https://newsroom.lime.example';
const base='/site/newsroom/en/ca/';
const html=(body,title='Newsroom',date='')=>({type:'text/html',body,title,date,text:'Read updates, news and interviews from the Lime team.'});
const rss=items=>({type:'text/xml',body:'<rss><channel>'+items.join('')+'</channel></rss>'});
const entry=(slug,title,excerpt='Company update',date='2025-11-02')=>
  '<item><title>'+title+'</title><link>'+origin+base+slug+'.html?source=rss</link><description>'+excerpt+'</description><pubDate>'+date+'</pubDate></item>';
const directory=base+'rss-feeds.html';
const feed='/public/newsroom/rssfeed.json';
const press=feed+'?feed=press-releases';

async function discover(pages,homeLinks=''){
  const calls=[];
  const read=async url=>{
    calls.push(url);
    if(url==='https://lime.example/')return {url,...html(homeLinks+'<a href="'+origin+base+'index.html">Newsroom</a>')};
    const page=url.startsWith(origin+'/') && pages[url.slice(origin.length)];
    if(!page)throw new Error('test page unavailable');
    return {...page,url};
  };
  const data=await discoverSite('lime.example',{read});
  assert.ok(calls.length<=16);
  assert.ok(calls.every(u=>u.startsWith('https://lime.example/')||u.startsWith(origin+'/')));
  return {...data,calls};
}

test('newsroom feed directory, dedicated press feed and executive listing yield separate dated sources and leaders',async()=>{
  const utility=['videos','press-room/contacts','people','investor-relations','industry-analyst-relations','media-kit'];
  const result=await discover({
    [base+'index.html']:html(utility.map(s=>'<a href="'+base+s+'.html">Navigation</a>').join('')+
      '<a href="'+directory+'">RSS feeds</a><a href="'+base+'executives.html">Executive bios</a>'+
      '<a href="https://www.linkedin.com/company/lime">LinkedIn</a>'),
    [directory]:html('<a href="'+feed+'">All</a><a href="'+feed+'?feed=other">Other</a>'+
      '<a href="'+press+'">Press releases</a><a href="https://other.example/rss">Syndication</a>'),
    [base+'executives.html']:html('<h1>Executive leadership team</h1><article><h2>Ana Nord</h2><p>Chief Operating Officer</p>'+
      '<a href="https://www.linkedin.com/in/ana-nord">LinkedIn</a></article>', 'Executive Bios'),
    [press]:rss([entry('network','Lime launches a new network',
      '&lt;img src="https://example.org/i.png"&gt;Our new network is live.&lt;br&gt;More RSS Feeds: https://newsroom.lime.example/rss'),
      entry('appointment','Lime names new CEO')]),
    [feed]:rss([entry('network','Lime launches a new network'),entry('interview','A conversation about distributed systems'),
      entry('executives','Executive Bios'),entry('videos','Videos')])
  },'<a href="https://www.linkedin.com/company/not-our-company">Partner</a>');
  assert.equal(result.linkedin,'https://www.linkedin.com/company/lime');
  assert.equal(result.people.length,1);
  assert.equal(result.people[0].linkedin,'https://www.linkedin.com/in/ana-nord');
  assert.ok(utility.every(s=>!result.calls.includes(origin+base+s+'.html')));
  assert.equal(result.calls.filter(s=>s.includes('rssfeed.json')).length,2);
  assert.ok(result.calls.indexOf(origin+press)<result.calls.indexOf(origin+feed));
  assert.deepEqual(result.items.map(x=>x.category).sort(),['hire','news','press']);
  const release=result.items.find(x=>x.category==='press');
  assert.equal(release.excerpt,'Our new network is live.');
  assert.equal(release.url,origin+base+'network.html');
  assert.equal(release.date,'2025-11-02');
});

test('meeting logistics yield to substantive press updates when the category cap is reached',async()=>{
  const result=await discover({
    [base+'index.html']:html('<a href="'+press+'">Releases</a>'),
    [press]:rss([entry('schedule','Lime schedules conference call','Meeting details','2025-11-03'),
      ...Array.from({length:8},(_,i)=>entry('release-'+i,'Plant expansion '+i))])
  });
  assert.equal(result.items.length,8);
  assert.ok(result.items.every(x=>x.category==='press'&&x.title.startsWith('Plant expansion')));
});

test('dated nested articles and appointments get sampled before generic news links',async()=>{
  const recent=base+'a/y2025/m11/new-project.html', hire=base+'new-person.html';
  const result=await discover({
    [base+'index.html']:html(Array.from({length:18},(_,i)=>'<a href="'+base+'misc-'+i+'.html">Read</a>').join('')+
      '<a href="'+recent+'">Read project</a><a href="'+hire+'">Company appoints new CEO</a>'),
    [recent]:html('','New project','2025-11-11'),[hire]:html('','Lime appoints new CEO','2025-11-02')
  });
  assert.ok(result.calls.indexOf(origin+hire)<result.calls.indexOf(origin+base+'misc-0.html'));
  assert.deepEqual(result.items.map(i=>i.category),['news','hire']);
});

test('one recent feed release gets its exact preview and availability dates before the RSS excerpt',async()=>{
  const date=new Date().toISOString().slice(0,10);
  const summary='The new product will support warehouse teams.';
  const sentence='Lime Cloud enters beta preview in Seattle (Nov. 30 to Dec. 4), with general availability planned for 2028.';
  const result=await discover({
    [base+'index.html']:html('<a href="'+press+'">Releases</a>'),
    [press]:rss([entry('old','Lime introduces Labs',summary,'2020-01-01'),
      entry('cloud','Lime launches Cloud',summary,date),entry('units','Lime unveils Units',summary,date)]),
    [base+'cloud.html']:{...html('','Lime launches Cloud',date),text:'An update. '+sentence+' Find out more.'}
  });
  assert.equal(result.items.find(x=>x.title==='Lime launches Cloud').excerpt,sentence+' '+summary);
  assert.equal(result.calls.filter(s=>s.endsWith('/cloud.html')).length,1);
  assert.ok(!result.calls.some(s=>/\/(?:old|units)\.html$/.test(s)));
});

test('an unavailable release leaves the original headline and excerpt intact',async()=>{
  const date=new Date().toISOString().slice(0,10);
  const result=await discover({
    [base+'index.html']:html('<a href="'+press+'">Releases</a>'),
    [press]:rss([entry('cloud','Lime launches Cloud','The new product will support warehouse teams.',date)])
  });
  assert.ok(result.calls.includes(origin+base+'cloud.html'));
  assert.equal(result.items[0].excerpt,'The new product will support warehouse teams.');
});
