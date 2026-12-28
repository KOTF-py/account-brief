import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverSite} from '../server/discover.mjs';

const origin='https://co.example';
const bodyText = 'Published by our team. Review the source article to confirm the announcement.';
function html(body='',title='Company page',date='') {
  return {body,type:'text/html',title,date,text:bodyText,sitemaps:[]};
}
const xml = body => ({body,type:'application/xml'});
async function run(pages) {
  const calls=[];
  const read=async url=>{
    calls.push(url);
    const page=pages[url.startsWith(origin+'/')?url.slice(origin.length):url];
    if (!page) throw new Error('test page unavailable');
    return {...page,url};
  };
  return {...await discoverSite('co.example',{read}),calls};
}

test('direct site links, news and posts retain provenance without scraping social pages',async()=>{
  const d=await run({
    '/':html('<a href="/press">Press</a><a href="/careers">Jobs</a><a href="/blog">Updates</a>'+
      '<a href="https://www.linkedin.com/company/firm/?trk=footer">LinkedIn</a>'+
      '<a href="https://www.linkedin.com/posts/firm_activity-450?utm_source=web">Project updates</a>'),
    '/press':html('<a href="/press/leadership">New CEO</a><a href="/press/press-kit">Logos</a>'),
    '/press/leadership':html('<meta name="description" content="The board has appointed a new CEO to lead the company and run the business.">','Company appoints new CEO','2025-03-05'),
    '/blog':html('<a href="/blog/example?utm_source=email#top">View article</a><a href="/blog/example">View article</a>'),
    '/blog/example':html('<time datetime="2024-12-30T12:06:00Z">30 December</time>','How to hire a CEO'),
    '/careers':html('<a href="/jobs/executive">Leadership role</a>'),
    '/jobs/executive':html('<script type="application/ld+json">{"@type":"JobPosting","datePosted":"2025-06-07"}</script>','Hiring Chief Technology Officer'),
  });
  assert.equal(d.linkedin,'https://www.linkedin.com/company/firm/');
  assert.ok(d.calls.every(u=>u.startsWith(origin+'/')));
  assert.ok(!d.calls.some(u=>u.includes('press-kit')));
  assert.equal(d.calls.filter(u=>u.endsWith('/blog/example')).length,1);
  assert.deepEqual(d.items.map(x=>[x.category,x.date]),[
    ['job','2025-06-07'],['hire','2025-03-05'],['blog','2024-12-30'],['linkedin',''],
  ]);
  assert.match(d.items[1].excerpt,/board has appointed/);
  assert.equal(d.items[3].excerpt,'Project updates');
});

test('a publication or award can name a company without appointing an executive',async()=>{
  const titles=[
    'Recruiting software named a top HR product of the year by HR Executive',
    'HR Executive names Atlas a top recruiting platform',
    'Atlas founder named CEO of the Year',
    'Atlas names Eva Lane as its new CEO',
    'Eva Lane named executive director by the board'
  ];
  const d=await run({
    '/':html(titles.map((_,i)=>'<a href="/news/item-'+i+'">News</a>').join('')),
    ...Object.fromEntries(titles.map((title,i)=>['/news/item-'+i,html('',title)]))
  });
  assert.deepEqual(titles.map(title=>d.items.find(i=>i.title===title)?.category),
    ['news','news','news','hire','hire']);
});

test('sitemap recency may order candidates but cannot manufacture dates or hires',async()=>{
  const d=await run({
    '/':{...html(),sitemaps:[origin+'/index.xml']},
    '/index.xml':xml('<?xml version="1.0"?><?xml-stylesheet type="text/css"?><!-- site map -->'+
      '<sitemapindex><sitemap><loc>https://co.example/news-map.xml</loc></sitemap></sitemapindex>'),
    '/news-map.xml':xml('<urlset><url><loc>https://co.example/news/restructure</loc><lastmod>2025-09-11</lastmod></url>'+
      '<url><loc>https://other.example/blog/story</loc></url><url><loc>https://co.example/signup</loc></url></urlset>'),
    '/news/restructure':html('','Company expected to appoint new president'),
  });
  assert.equal(d.items[0].category,'news');
  assert.equal(d.items[0].date,'');
  assert.deepEqual(d.calls.map(u=>new URL(u).pathname),['/','/index.xml','/news-map.xml','/news/restructure']);
});

test('authorized RSS and Atom links are scoped, bounded and do not crowd out appointments',async()=>{
  const d=await run({
    '/':html('<link rel="alternate" type="application/rss+xml" href="/rss.xml">'+
      '<link type="application/atom+xml" rel="alternate" href="/atom.xml">'),
    '/rss.xml':xml('<rss><channel>'+Array.from({length:60},(_,i)=>
      '<item><title>Feature '+i+'</title><link>https://co.example/blog/update-'+i+'</link>'+
      '<description><![CDATA[<p>A &amp; B</p>]]></description><pubDate>Tue, 07 Jan 2025 09:00:00 GMT</pubDate></item>').join('')+
      '<item><title>Unrelated</title><link>https://elsewhere.example/blog</link><description>unrelated</description></item></channel></rss>'),
    '/atom.xml':xml('<feed><entry><link rel="self" href="ignored"/><link rel="alternate" href="/news/chief"/>'+
      '<title>Company names executive director</title><summary>Leadership change</summary>'+
      '<published>2024-06-09T12:20:00Z</published></entry></feed>'),
  });
  assert.equal(d.items.length,9);
  assert.equal(d.items[0].excerpt,'A & B');
  assert.equal(d.items[0].date,'2025-01-07');
  assert.deepEqual(d.items.at(-1),{category:'hire',title:'Company names executive director',url:origin+'/news/chief',excerpt:'Leadership change',date:'2024-06-09'});
  assert.ok(d.items.every(i=>i.url.startsWith(origin+'/')));
});

test('linked ATS boards are handed off once without following off-domain application URLs',async()=>{
  const d=await run({
    '/':html('<a href="/careers">Jobs</a>'),
    '/careers':html('<script>{"jobUrl":"https://jobs.ashbyhq.com/firm/position-id"}</script>'+
      '<iframe src="https://boards.greenhouse.io/embed/job_board?for=firm"></iframe>'+
      '<a href="https://jobs.eu.lever.co/firm">Openings</a>'+
      '<a href="https://jobs.ashbyhq.com.evil.example/firm">Ignore</a><a href="/careers/posting">Apply</a>'),
  });
  assert.deepEqual(d.boards,['https://jobs.ashbyhq.com/firm','https://boards.greenhouse.io/embed/job_board?for=firm','https://jobs.eu.lever.co/firm']);
  assert.ok(d.calls.every(u=>u.startsWith(origin+'/')));
  assert.ok(!d.calls.some(u=>u.endsWith('/posting')));
});

test('no links from private paths, malformed markup, nofollow pages or other sites',async()=>{
  const d=await run({
    '/':html('<a href="https://evil.example/blog/page">wrong host</a>'+
      '<a href="https://co.example.evil.example/blog/path">not the same site</a>'+
      '<a href="https://co.example:9000/blog/leak">port</a><a href="/blog/link?token=redacted">secret</a>'+
      '<a href="/blog/login">login</a><a rel="nofollow" href="/posts/old">skip</a>'+
      '<script><a href="/news/bad">Bad</a></script><a href="/blog">Blog</a><a href="/press">Press</a>'),
    '/blog':html('<meta name="robots" content="nofollow"><a href="/posts/ignored">Post</a>'),
    '/press':{...html('<a href="/press/ignored">Press</a>'),nofollow:true},
  });
  assert.deepEqual(d.calls.sort(),['/','/blog','/press','/sitemap.xml'].map(s=>origin+s));
  assert.equal(d.items.length,1);
  assert.deepEqual(d.items[0],{title:'Company page',url:origin+'/',date:'',category:'company',excerpt:bodyText});
});

test('site work has a fixed budget and respects an aborted check',async()=>{
  const d=await run({'/':html(Array.from({length:3000},(_,i)=>'<a href="/blog/link-'+i+'">story</a>').join(''))});
  assert.ok(d.calls.length<=16);
  assert.ok(d.calls.length>3);
  assert.equal(d.channels.find(c=>c.label==='Blog').status,'unavailable');
  const controller = new AbortController();
  await assert.rejects(discoverSite('co.example',{signal:controller.signal,read:async()=>{
    controller.abort();throw new Error('private');
  }}),{name:'AbortError'});
  const none=await run({});
  assert.equal(none.items.length,0);
  assert.equal(none.channels[0].status,'unavailable');
});


test('company-linked public post embeds become review links without loading social content',async()=>{
  const d=await run({'/':html('<iframe src="https://www.linkedin.com/embed/feed/update/urn:li:share:555"></iframe>'+
    '<a href="https://linkedin.com/posts/linked_activity-111"><svg/></a>'+
    '<a href="https://linkedin.com/in/person/">Profile</a>')});
  const links=d.items.filter(x=>x.category==='linkedin');
  assert.equal(links.length,2);
  assert.ok(links.some(x=>x.url==='https://www.linkedin.com/feed/update/urn:li:share:555'));
  assert.ok(d.calls.every(u=>u.startsWith(origin+'/')));
});

test('company blog maps surface a dated internal workflow while retaining recent launch details',async()=>{
  const blog='https://blogs.co.example';
  const today=new Date().toISOString().slice(0,10);
  const before=new Date(Date.now()-260*86400000).toISOString().slice(0,10);
  const link=blog+'/news/how-we-operationalized-ai';
  const use='Across our group, employees use AI every day to search internal documents.';
  const build='We built Fern, our secure platform for the company.';
  const d=await run({
    '/':{...html('<a href="'+blog+'/news/updates">Story</a><a href="/press">Press</a>'+
      '<link type="application/rss+xml" rel="alternate" href="/rss.xml">'),
      sitemaps:Array.from({length:10},(_,i)=>origin+'/locale-'+i+'.xml')},
    '/press':html('<a href="/feed?feed=press-releases">Press releases</a>'),
    '/feed?feed=press-releases':xml('<rss><item><title>Team launches Store</title><link>'+origin+
      '/press/store</link><description>New offering</description><pubDate>'+today+'</pubDate></item></rss>'),
    '/press/store':{...html(),text:'The Store beta preview starts in March.'},
    '/rss.xml':xml('<rss>'+Array.from({length:42},(_,i)=>'<item><title>Updates '+i+'</title><link>'+blog+
      '/blog/update-'+i+'</link><description>Product update</description><pubDate>'+today+'</pubDate></item>').join('')+'</rss>'),
    [blog+'/news/updates']:{...html('','Updates',today),sitemaps:[blog+'/index.xml']},
    [blog+'/index.xml']:xml('<sitemapindex>'+['','3','4'].map(n=>'<sitemap><loc>'+blog+
      '/post-sitemap'+n+'.xml</loc><lastmod>'+(n==='3'?before:today)+'</lastmod></sitemap>').join('')+'</sitemapindex>'),
    [blog+'/post-sitemap4.xml']:xml('<urlset><url><loc>'+blog+'/news/welcome</loc></url><url><loc>'+link+
      '</loc><lastmod>'+today+'</lastmod></url></urlset>'),
    [link]:{...html('','How we operationalized AI',before),text:bodyText+'\n'+build+'\n'+bodyText.repeat(24)+'\n'+use},
  });
  assert.ok(d.calls.length<=16 && d.items.length<=24);
  assert.equal(d.calls.filter(u=>u.includes('post-sitemap')).length,1);
  assert.equal(d.items.filter(i=>i.category==='blog').length,8);
  assert.match(d.items.find(i=>i.category==='press').excerpt,/beta preview starts in March/);
  assert.deepEqual(d.items.find(i=>i.url===link),{url:link,category:'blog',title:'How we operationalized AI',
    date:before,excerpt:build+' … '+use});
});

test('dated-looking routes prioritize stories but only explicit publication metadata supplies a date',async()=>{
  const d=await run({
    '/':html('<a href="/newsroom">Newsroom</a>'),
    '/newsroom':html(Array.from({length:16},(_,i)=>'<a href="/newsroom/misc-'+i+'">Topics</a>').join('')+
      '<a href="/newsroom/retail/our-news-250713/">Story</a><a href="/newsroom/retail/more-news-250714/">More</a>'),
    '/newsroom/retail/our-news-250713/':html('<meta name="published-at" content="2025-07-12T10:01:05Z">','Real publication date'),
    '/newsroom/retail/more-news-250714/':html('<meta name="updated-at" content="2025-07-15">','Modified only')
  });
  assert.deepEqual(d.items.map(i=>i.date),['2025-07-12','']);
});

test('public newsroom JSON uses only linked same-page press lists, dated cards and scoped URLs',async()=>{
  const path='/newsroom/press-releases';
  const preload=url=>'<link rel="preload" as="fetch" type="application/json" href="'+url+'">';
  const card=(url,date='2025-07-17',organism='PressRelease')=>({organism,
    model:{title:'New office',text:'<p>New location</p>',links:[{value:url}],date}});
  const data={organism:'Page',children:[null,{children:[card(origin+path+'/new-office.html'),
    card('https://outside.example/news'),card(origin+'/other'),card(origin+path+'/future','2999-01-01'),
    card(origin+path+'/ad','2025-01-01','Advert'),card(origin+path+'/unknown','')]}]};
  const d=await run({
    '/':html('<a href="'+path+'.html">Press</a>'),
    [path+'.html']:html(preload('https://elsewhere.example'+path+'.model.json')+preload('/analytics.model.json')+
      preload(path+'.model.json?token=private')+preload(path+'.model.json')),
    [path+'.model.json']:{body:JSON.stringify(data),type:'application/json'}
  });
  assert.deepEqual(d.calls.filter(u=>u.includes('json')),[origin+path+'.model.json']);
  assert.deepEqual(d.items,[{url:origin+path+'/new-office.html',title:'New office',category:'press',
    excerpt:'New location',date:'2025-07-17'}]);
});

test('expired vacancies and closed applications are not advertised as open roles',async()=>{
  const listing=(expiry,text=bodyText)=>({...html('<script type="application/ld+json">'+
    JSON.stringify({'@type':'JobPosting',datePosted:'2025-01-03',validThrough:expiry})+'</script>','Regional sales trainer'),text});
  const d=await run({
    '/':html('<a href="/careers">Jobs</a>'),
    '/careers':html('<a href="/jobs/former">Previous trainer</a><a href="/jobs/closed">Closed trainer</a><a href="/jobs/current">Current trainer</a>'),
    '/jobs/former':listing('2025-02-01T10:00:00Z'),
    '/jobs/closed':listing('2099-12-31','Applications for this position are now closed.'),
    '/jobs/current':listing('2099-12-31')
  });
  assert.deepEqual(d.items.filter(s=>s.category==='job').map(s=>s.url),[origin+'/jobs/current']);
});
