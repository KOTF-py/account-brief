import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicPosts,discoverIndexed} from '../server/indexed.mjs';
const link='https://www.linkedin.com/posts/bright-team_new-markets-activity-7534035244291670016-cxpo';
const sample=(url=link)=>'Title: New service for local retailers | Bright Team\nURL: '+url+'\nPublished: 2026-03-19T13:00:00Z\nText: PRIVATE';
test('public LinkedIn index accepts only the organization, keeps no preview and deduplicates post IDs',()=>{
  const text=[link+'?trk=PRIVATE',link,link.replace('bright-team_','unrelated_'),link.replace('linkedin.com','linkedin.com.evil.com'),link.replace('posts/','in/')].map(sample).join('\n');
  const results=publicPosts(text,'bright-team',Date.parse('2026-03-22'));
  assert.equal(results.length,1);
  assert.equal(results[0].url,link);
  assert.equal(results[0].date,'2026-03-19');
  assert.doesNotMatch(JSON.stringify(results),/PRIVATE/);
  assert.deepEqual(publicPosts(text,'bright-team',Date.parse('2027-03-23')),[]);
  assert.deepEqual(publicPosts(text,'another',Date.parse('2026-03-22')),[]);
});
test('index uses only the publisher, handles SSE, refuses redirects and honors rate limits',async t=>{
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url,init});
    if(requests.length>1)return new Response('limit',{status:429});
    const result={content:[{type:'text',text:sample().replace(/Published:.+\n/,'')}]};
    return new Response('event: message\ndata: '+JSON.stringify({result})+'\n\n',{headers:{'Content-Type':'text/event-stream'}});
  });
  const input={domain:'business.com',linkedin:'https://www.linkedin.com/company/bright-team/?utm_source=PRIVATE',people:[{name:'PRIVATE'}]};
  const data=await discoverIndexed(input);
  assert.equal(data.items[0].url,link);
  assert.equal(requests[0].url,'https://mcp.exa.ai/mcp');
  const {init}=requests[0];
  assert.equal(init.redirect,'error');
  assert.equal(init.credentials,'omit');
  assert.match(init.body,/posts\/bright-team_/);
  assert.doesNotMatch(init.body,/PRIVATE|business\.com/);
  assert.equal((await discoverIndexed(input)).channels[0].status,'limited');
  assert.equal((await discoverIndexed(input)).items.length,0);
  assert.equal(requests.length,2);
});
