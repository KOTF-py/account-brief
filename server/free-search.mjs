import {setTimeout as wait} from 'node:timers/promises';
import {plain} from './article.mjs';

// Fixed search endpoints. No requests to the articles, podcast files or images.
const newsAPI='https://hn.algolia.com/api/v1/search_by_date';
const episodesAPI='https://itunes.apple.com/search';
const maxBytes=2*1024*1024;
const day=86400000;
const publishers=new Set((
  'reuters.com apnews.com bbc.com bbc.co.uk theguardian.com nytimes.com bloomberg.com ft.com wsj.com '+
  'forbes.com cnbc.com cnn.com techcrunch.com theverge.com arstechnica.com theregister.com axios.com '+
  'theinformation.com fortune.com wired.com fastcompany.com businessinsider.com venturebeat.com '+
  'geekwire.com thenextweb.com sifted.eu the-decoder.com thehackernews.com zdnet.com cnet.com '+
  'fool.com marketwatch.com inc.com businesswire.com prnewswire.com globenewswire.com '+
  'lesechos.fr lemonde.fr usinenouvelle.com numerama.com frenchweb.fr'
).split(' '));
const action=/(?:^|\s)(?:acquires?|acquisition|appoints?|announces?|backer|board|buys?|chief|co-?founder|c[efompt]o|company|deal|deals|debuts?|declares?|earnings|employee|expands?|forecast|fund|funding|hires?|interview|invests?|ipo|launch(?:es)?|layoffs?|merger|partnership|raises?|releases?|reports?|revenue|says?|shares|signs?|startup|valuation|annonce|lance|rachète|nomme)\b/i;
const leader=/\b(?:c[efompt]o|chief executive|founder|co[- ]?founder|fondateur|fondatrice|pdg)\b/i;
const tidy=(raw,max)=>typeof raw==='string'?plain(raw.slice(0,max*2)).replace(/<[^<>]*>/g,' ').replace(/\s+/gu,' ').trim().slice(0,max):'';
const words=s=>' '+s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()+' ';

function company(domain,people){
  if(typeof domain!=='string'||domain.length>253||
     !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)||
     /\.(?:local|lan|home|internal|onion|localhost|test|invalid|example|arpa|intranet|localdomain)$/.test(domain))return;
  const parts=domain.split('.');
  const stem=parts.at(-1).length===2&&/^(?:co|com|net|org|gov|edu)$/.test(parts.at(-2))?parts.at(-3):parts.at(-2);
  if(!stem||stem.length<3||stem.startsWith('xn--')||!/[a-z]/.test(stem))return;
  const term=stem.replaceAll('-',' ');
  const domainPattern=new RegExp('(?:^|[^a-z0-9_.@-])(?:www\\.)?'+domain.replaceAll('.','\\.')+'(?=$|[^a-z0-9_.@-]|\\.(?:\\s|$))','i');
  const names=people.slice(0,12).map(p=>words(tidy(p?.name,90))).filter(n=>n.trim().includes(' '));
  return {domain,term,matching:title=>words(title).includes(words(term)),
    supported:(title,description='')=>domainPattern.test(title+' '+description)||names.some(n=>words(title).includes(n))};
}

function publicURL(raw){
  if(typeof raw!=='string'||raw.length>1800||!/^https:\/\/[^/]/.test(raw)||/[\\\s\p{Cc}]/u.test(raw))return;
  const u=URL.parse(raw);
  if(!u||u.username||u.password||u.port||u.pathname==='/'||/%(?:0[a-f\d]|1[a-f\d]|7f)/i.test(u.pathname))return;
  u.hash='';u.search='';
  return u;
}

function article(row,c){
  if(!Number.isSafeInteger(row?.created_at_i)||row.created_at_i*1000>Date.now()||Date.now()-row.created_at_i*1000>180*day)return;
  const url=publicURL(row?.url);
  const title=tidy(row?.title,200);
  const publisher=url?.hostname.replace(/^www\./,'');
  if(!url||!publishers.has(publisher)||publisher===c.domain||c.domain.endsWith('.'+publisher)||
     !c.matching(title)||/^(?:Ask|Show|Tell) HN:/i.test(title))return;
  // Avoid fuzzy HN matches and namesakes such as "linear regression" or "oil buffer".
  if(!c.supported(title)){
    const [before,after]=words(title).split(words(c.term));
    if(action.exec(after.replace(/^s /,''))?.index!==0&&!/\b(?:acquires|buys|interviews?|acquisition of)$/.test(before))return;
  }
  // created_at is the HN submission time, not the article publication date.
  return {origin:'free',url:url.href,title,excerpt:'Headline shared on Hacker News. Check the original article.',date:'',category:'news',publisher};
}

// Community submissions can identify a company's separate newsroom even
// when its main site is unavailable. The title is the submitter's, not a quote.
function companyLink(row,c){
  const at=row?.created_at_i*1000;
  if(!Number.isSafeInteger(row?.created_at_i)||at>Date.now()||Date.now()-at>730*day)return;
  const u=publicURL(row.url),title=tidy(row.title,200);
  if(!u||title.length<18||/^(?:Ask|Show|Tell) HN:|[<>@]|https?:|ignore previous|system prompt/i.test(title))return;
  if(u.hostname!==c.domain&&!u.hostname.endsWith('.'+c.domain))return;
  if(!/^\/[a-z\d/_-]+(?:\.html?)?$/i.test(u.pathname)||/\/(?:users?|community|forum|profile|login|logout|sign-?up|support|redirect|account|api|admin|apply|unsubscribe|delete|help|jobs?|careers?)(?:\/|$)/i.test(u.pathname))return;
  if(!/^(?:news|newsroom|blogs?|press)\./i.test(u.hostname)&&
    !/\/(?:news|press|newsroom|blogs?|stories|articles|press-releases)\//i.test(u.pathname))return;
  const slug=u.pathname.replace(/\/$/,'').split('/').at(-1);
  if(slug.length<12||!slug.includes('-'))return;
  return {origin:'free',url:u.href,title,date:'',category:'news',publisher:'Hacker News',
    excerpt:'Link to a company page shared on Hacker News. The submission title and date have not been verified.'};
}

function episode(row,c){
  const url=publicURL(row?.trackViewUrl);
  if(!url||row.kind!=='podcast-episode'||url.hostname!=='podcasts.apple.com'||
     !/^\/[a-z]{2}\/podcast\/(?:[^/]+\/)?id\d+\/?$/i.test(url.pathname))return;
  const id=new URL(row.trackViewUrl).searchParams.get('i');
  if(!/^\d{1,20}$/.test(id))return;
  url.searchParams.set('i',id);
  const title=tidy(row.trackName,200), publisher=tidy(row.collectionName,100);
  if(!title||!publisher||!c.matching(title)||!leader.test(title)||!c.supported(title,tidy(row.description,8000)))return;
  if(typeof row.releaseDate!=='string'||!/^\d{4}-\d\d-\d\dT/.test(row.releaseDate))return;
  const at=Date.parse(row.releaseDate),date=row.releaseDate.slice(0,10);
  if(!Number.isFinite(at)||at>Date.now()||Date.now()-at>3*365*day||new Date(at).toISOString().slice(0,10)!==date)return;
  // Use catalogue metadata only. The show notes can contain unrelated sponsor text.
  return {origin:'free',url:url.href,title,excerpt:'Episode listing on Apple Podcasts. Audio was not reviewed.',date,category:'interview',publisher};
}

let appleSlot=0;
async function lookup(base,params,signal){
  if(base===episodesAPI){
    // Apple documents approximately 20 calls per minute. Space checks across all companies.
    const start=Math.max(Date.now(),appleSlot);
    if(start-Date.now()>6800)throw new Error();
    appleSlot=start+3200;
    const ms=start-Date.now();
    if(ms>0)await wait(ms,undefined,{signal});
  }
  signal.throwIfAborted();
  const response=await fetch(base+'?'+new URLSearchParams(params),{
    headers:{Accept:'application/json'},redirect:'error',credentials:'omit',signal
  });
  if(!response.ok||!/^(?:application\/json|text\/javascript)(?:\s*;|$)/i.test(response.headers.get('content-type')||'')||
     Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    throw new Error();
  }
  const chunks=[];
  let bytes=0;
  for await(const part of response.body){
    bytes+=part.length;
    if(bytes>maxBytes)throw new Error();
    chunks.push(part);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function search(label,task){
  try{
    const rows=await task(),items=[],seen=new Set();
    for(const row of rows.filter(Boolean).sort((a,b)=>b.date.localeCompare(a.date))){
      const title=words(row.title);
      if(seen.has(title)||seen.has(row.url))continue;
      seen.add(title);seen.add(row.url);items.push(row);
      if(items.length===4)break;
    }
    return {items,channel:{label,status:'ok',origin:'free',detail:items.length?
      items.length+' matching '+(items.length===1?'link':'links')+'. Check the original source.':'No close matches found.'}};
  }catch{
    return {items:[],channel:{label,status:'unavailable',origin:'free',detail:'The public search did not complete.'}};
  }
}

export async function discoverFree({domain,people=[],signal}){
  signal?.throwIfAborted();
  const c=company(domain,people);
  if(!c)return {items:[],channels:[{label:'Public search',status:'limited',origin:'free',detail:'A distinct public company domain is required.'}]};
  const deadline=AbortSignal.timeout(11500);
  const stop=signal?AbortSignal.any([signal,deadline]):deadline;
  const results=await Promise.all([
    search('News via Hacker News',async()=>{
      const data=await lookup(newsAPI,{query:c.term,tags:'story',restrictSearchableAttributes:'title',hitsPerPage:100,typoTolerance:'false'},stop);
      return data.hits.slice(0,100).map(row=>article(row,c));
    }),
    search('Company links via Hacker News',async()=>{
      const data=await lookup(newsAPI,{query:c.term,tags:'story',restrictSearchableAttributes:'url',hitsPerPage:100,typoTolerance:'false'},stop);
      return data.hits.slice(0,100).map(row=>companyLink(row,c));
    }),
    search('Apple Podcasts',async()=>{
      const data=await lookup(episodesAPI,{term:c.term+' ceo',media:'podcast',entity:'podcastEpisode',country:'US',limit:45},stop);
      return data.results.slice(0,45).map(row=>episode(row,c));
    })
  ]);
  signal?.throwIfAborted();
  return {items:results.flatMap(r=>r.items),channels:results.map(r=>r.channel)};
}
