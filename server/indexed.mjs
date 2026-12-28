// Read public post *references* from a fixed, keyless index. No LinkedIn
// account, social-site requests, tools supplied by a page or API keys.
import {domain as normalize} from './store.mjs';
const endpoint='https://mcp.exa.ai/mcp';
const linkedin=/^(?:(?:www|[a-z]{2})\.)?linkedin\.com$/;
const limit=512*1024;
let resumeAt=0;

function publisher(domain,link){
  const u=URL.parse(link);
  const match=u&&u.protocol==='https:'&&linkedin.test(u.hostname)&&/^\/company\/([a-z0-9-]{2,100})\/?$/i.exec(u.pathname);
  return match?match[1].toLowerCase():domain.split('.')[0];
}
function clean(s){
  return s.replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').replace(/https?:\/\/\S+|\S+@\S+/gi,'').trim().slice(0,200);
}
export function publicPosts(text,slug,now=Date.now()){
  const items=new Map();
  for(const block of text.split(/(?:^|\n)Title: /).slice(1,21)){
    const row=/^([^\n]{1,600})\nURL: (https:\/\/[^\s]{1,1700})(?:\nPublished: ([^\n]{1,50}))?/.exec(block);
    if(!row)continue;
    const url=URL.parse(row[2]);
    if(!url||url.username||url.password||url.port||!linkedin.test(url.hostname))continue;
    const match=/^\/posts\/([a-z0-9-]+)_[\p{L}\d%_.-]{1,1250}-activity-(\d{12,24})[-\w]*\/?$/iu.exec(url.pathname);
    if(!match||match[1].toLowerCase()!==slug)continue;
    const title=clean(row[1].split(' | ')[0]);
    if(title.length<10||/[<>]/.test(title))continue;
    const date=/^\d{4}-\d\d-\d\dT/.test(row[3])&&Date.parse(row[3])<=now?row[3].slice(0,10):'';
    if(date&&now-Date.parse(date)>365*86400000)continue;
    if(items.has(match[2]))continue;
    items.set(match[2],{url:'https://www.linkedin.com'+url.pathname,title,category:'linkedin',origin:'free',
      excerpt:'',publisher:'LinkedIn · '+slug,date});
  }
  return [...items.values()].slice(0,6);
}
async function responseData(r){
  if(!r.ok||!/(text\/event-stream|application\/json)/i.test(r.headers.get('content-type'))||
    Number(r.headers.get('content-length'))>limit){
    await r.body?.cancel();
    throw new Error();
  }
  const chunks=[];
  let size=0;
  for await (const data of r.body){
    size+=data.byteLength;
    if(size>limit)throw new Error();
    chunks.push(data);
  }
  const body=Buffer.concat(chunks).toString('utf8');
  const message=body.split(/\r?\n/).find(s=>s.startsWith('data:'));
  return JSON.parse(message?message.slice(5).trim():body);
}
export async function discoverIndexed({domain,linkedin:page,signal}){
  const result=(status,detail,items=[])=>({items,channels:[{label:'LinkedIn via Exa',origin:'free',status,detail}]});
  const throttled=()=>result('limited','Free search limit reached. The next daily check can try again.');
  if(Date.now()<resumeAt)return throttled();
  try{
    const slug=publisher(normalize(domain),page);
    if(!/^[a-z0-9-]{2,100}$/.test(slug))return result('limited','Publisher unavailable.');
    const deadline=AbortSignal.timeout(11500);
    const r=await fetch(endpoint,{method:'POST',credentials:'omit',redirect:'error',
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      signal:signal?AbortSignal.any([signal,deadline]):deadline,
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'web_search_exa',arguments:{
        query:'site:linkedin.com/posts/'+slug+'_ '+slug.replaceAll('-',' ')+' company posts on announcements, investment and partnerships',
        objective:'Prefer recent original public company posts from the official LinkedIn publisher. Exclude individual profiles and comments.',
        numResults:8}}})});
    if(r.status===429){await r.body?.cancel();resumeAt=Date.now()+86400000;return throttled();}
    const {result:data}=await responseData(r);
    if(data?._meta?.['ai.exa/rateLimited']){resumeAt=Date.now()+86400000;return throttled();}
    if(!data||data.isError||!Array.isArray(data.content))throw new Error();
    const text=data.content.filter(c=>c.type==='text'&&typeof c.text==='string').map(c=>c.text).join('\n');
    const items=publicPosts(text,slug);
    const inferred=!page?' Publisher inferred from domain.':'';
    return items.length?result(page?'ok':'limited','Public post links only. Check the original date and publisher.'+inferred,items)
      :result('limited','No matching public company posts in the index.'+inferred);
  }catch{return result('unavailable','The public post index was unavailable.');}
}
