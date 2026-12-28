import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverSite} from '../server/discover.mjs';

const home='https://acme.example/';
const news='https://news.acme.example/';
const story=news+'shipping-advances-in-five-countries';
const headline='Acme begins shipping in five countries';
const excerpt='Our launch in five countries will give more local retailers access to the full range of products.';
const html=(title,body='',text='')=>({type:'text/html',title,body,text,sitemaps:[]});
async function scan(overrides={}){
  const calls=[];
  const pages={
    [home]:html('Acme','<a href="/products">Browse products</a>'),
    [news]:html('Acme Newsroom','<a href="/en-gb">Locales</a><a href="/contact">Contact</a>'+
      '<a href="https://other.example/industry-announcements">Elsewhere</a>'+
      '<a href="https://acme.example/help/articles/terms-and-conditions">Terms</a><a href="'+story+'">Launch</a>'),
    [story]:html(headline,'',headline+'\n\nBy Acme · March 17, 2025\n\n'+excerpt),
    ...overrides
  };
  const result=await discoverSite('acme.example',{read:async url=>{
    calls.push(url);
    if(!pages[url])throw Error('Unavailable');
    return {...pages[url],url};
  }});
  return {...result,calls};
}

test('a readable homepage with no discovery links can lead to the official news subdomain after a failed sitemap',async()=>{
  const {items,calls}=await scan();
  assert.deepEqual(calls,[home,home+'sitemap.xml',news,story]);
  assert.deepEqual(items,[{url:story,title:headline,category:'news',date:'2025-03-17',excerpt}]);
});

test('a regional newsroom index retains its language, drops tracking and links to the company blog',async()=>{
  const region=news+'updates/eu/region/paris-fr/?lang=fr';
  const blog='https://blogs.acme.example/';
  const feed=href=>'<link rel="alternate" type="application/rss+xml" href="'+href+'">';
  const {items,calls}=await scan({
    [home]:html('Acme','<a href="'+region+'&amp;icid=footer">Actualités</a>'),
    [region]:html('Local stories',feed('/comments/feed/')+'<a href="'+blog+'">Blog</a>',excerpt),
    [blog]:html('Our blog',feed('/feed/')),
    [blog+'feed/']:{type:'application/rss+xml',body:'<rss><item><title>'+headline+'</title><link>'+blog+'2025/story/</link>'+
      '<description>'+excerpt+'</description><pubDate>Mon, 17 Mar 2025 09:00:00 GMT</pubDate></item></rss>'}
  });
  assert.ok(calls.includes(region));
  assert.ok(!calls.includes(news+'comments/feed/'));
  assert.deepEqual(items,[{url:blog+'2025/story/',title:headline,category:'blog',date:'2025-03-17',excerpt}]);
});

test('feed attribution is never treated as evidence, and article paragraphs can supply a missing summary',async()=>{
  const credit='<p>The post <a href="'+story+'">Launch</a> appeared first on Acme.</p>';
  const item=(slug,body)=>'<item><link>'+home+'news/'+slug+'</link><title>Regional launch</title>'+
    '<description><![CDATA['+credit+']]></description>'+body+'</item>';
  const {items}=await scan({
    [home]:html('Acme','<link rel="alternate" type="application/rss+xml" href="/feed/">'),
    [home+'feed/']:{type:'application/rss+xml',body:'<rss>'+
      item('today','<content:encoded><![CDATA[<script><p>'+excerpt+' Hidden</p></script><p>'+excerpt+'</p>'+credit+']]></content:encoded>')+
      item('blank','')+item('another','<description>Nonpublic</description>')+
      '<item><title>Expansion</title><link>'+home+'news/more</link><description><![CDATA[<p>A public excerpt.</p>'+credit+']]></description></item></rss>'}
  });
  assert.deepEqual(items.map(i=>i.excerpt),[excerpt,'A public excerpt.']);
});

test('the newsroom fallback respects homepage restrictions and leaves existing discovery paths alone',async()=>{
  for(const first of [null,{...html('Acme'),nofollow:true},html('Acme','<a href="/press">Press</a>')]){
    assert.ok(!(await scan({[home]:first})).calls.includes(news));
  }
  const sitemap={type:'application/xml',body:'<urlset><url><loc>'+home+'news/business</loc></url></urlset>'};
  assert.ok(!(await scan({[home+'sitemap.xml']:sitemap})).calls.includes(news));
  for(const page of [html('Domain for sale','<a href="'+story+'">Ads</a>'),
    {type:'application/xml',body:'<urlset><url><loc>'+story+'</loc></url></urlset>'},
    {...html('Acme Newsroom','<a href="'+story+'">Launch</a>'),nofollow:true}]){
    assert.ok(!(await scan({[news]:page})).calls.includes(story));
  }
});

test('bylines can supply a historical publication date but an update, event or future date cannot',async()=>{
  const first=html('Acme','<a href="'+story+'">Launch</a>');
  for(const [stamp,expected] of [['By Ann Lee · 12 May 2024','2024-05-12'],['Updated · 12 May 2024',''],
    ['Conference on May 12, 2024',''],['By Ann Lee · February 30, 2025',''],['By Ann Lee · December 31, 2099','']]){
    const {items}=await scan({[home]:first,[story]:html(headline,'',headline+'\n'+stamp+'\n'+excerpt)});
    assert.equal(items[0].date,expected);
  }
});
