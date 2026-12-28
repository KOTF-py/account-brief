import { attributes, createSiteReader, plain } from './article.mjs';
import { profileRoute, collectPeople } from './people.mjs';

// Each run has a small fixed budget. The reader also bounds redirects, response
// sizes and elapsed time, checks robots and pins DNS for each host.
const pages = 16;
const board = /^(?:(?:job-)?boards(?:\.eu)?\.greenhouse\.io|jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com)$/;
const linkedin = /(^|\.)linkedin\.com$/;
const roles = /\b(?:c[eofimtrpds]o|chief|head of|director|president|vp|manager|officer|leadership|executive|board|directeur|directrice|président|vice-président)\b/i;
const appointment = /\b(?:appoints|appointed|appointment of|hires|joins as|has joined|joins .{1,60} as|welcomes .{1,60} as|nomme|nomination de|rejoint)\b/i;
const sections = {
  press: /^(?:press|pressroom|press-room|press-center|press-releases?|presse|communiques?-de-presse|media-releases?|news-and-media-releases|media-room)$/,
  news: /^(?:news|newsroom|news-room|company-news|news-releases?|announcements?|actualites?|nouvelles|updates|changelog|releases)$/,
  blog: /^(?:blogs?|posts?|articles?|insights?|journal|stories|now|writing|perspectives|publications)$/,
  job: /^(?:jobs?|openings|careers?|carrieres|emplois?|join-us|recrutement|open-(?:roles|positions)|vacancies)$/,
};

// Newsroom subdomains make every route look like a story. Route directories
// to their own readers, and discard utility pages even when they have metadata.
const feedDirectory=/\/(?:(?:rss|atom)[_-]?feeds?|feeds|feed-directory)(?:\.html?)?\/?$/i;
const feedFile=/\/(?:rss[-_]?feed|feed|rss|atom)(?:\.xml|\.json)?\/?$|\.(?:rss|atom)$/i;
const staffDirectory=/\/(?:executives|executive-(?:team|bios|leadership)|leadership-team|management-team)(?:\.html?)?\/?$/i;
const executiveBio=/\/(?:executives|executive-bios)\/[a-z][a-z0-9-]{2,100}(?:\.html?)?\/?$/i;
const utility=/\/(?:press-kits?|media-kits?|assets|awards|coverage|media-coverage|(?:media-|press-)?contacts?|(?:global-|industry-)?(?:analyst|investor|media)-relations|analyst-reports|events|archives?|benefits|diversity|culture|life-at-[\w-]+|early-talent|employer-brand|talent-network|team|community|product-launches|people|videos?|filter-results|multimedia|newsletters?|resources|media-library|feeds?)(?:\.html?)?\/?$/i;
const indexTitle=/^(?:media (?:& |and )?(?:analyst )?contacts?|executive bios?|rss feeds?|press room|newsroom|(?:corporate |collaboration |innovation )?news|articles|(?:20\d\d )?(?:press|media) releases|people(?:@\S+)?|videos?|archives?|media kit)(?:\s+(?:[|–—-])\s+.{1,60})?$/i;
const logistics=/\b(?:schedules? (?:a )?(?:conference call|earnings)|to host .{0,30}annual meeting|to participate in .{0,60}financial (?:community|conference)|webcast details)\b/i;
const launch=/\b(?:launch(?:es|ed)?|unveils?|introduces?|rolls? out|announces? (?:a |the )?(?:new|availability))\b/i;
const availability=/\b(?:general availability|generally available|(?:enters?|begins?|in|available (?:as|in)) (?:a |an )?(?:(?:limited|private|public|open|closed) )?(?:beta|preview)|beta preview)\b/i;

// Keep the publisher's qualifiers and dates intact. A preview is not a release.
function releaseExcerpt(text,excerpt) {
  for(const line of text.slice(0,32000).split(/\n+/)){
    if(!availability.test(line))continue;
    // Keep dates like "(Nov. 30 to Dec. 4)" together.
    for (const segment of line.split(/(?<=[.!?])\s+(?=[A-Z])/)) {
      const sentence=plain(segment);
      if(sentence.length<24||sentence.length>280||!availability.test(sentence)||!/[.!]$/.test(sentence)||
         /https?:|@|[<>]/.test(sentence)||sentence.split('(').length!==sentence.split(')').length)continue;
      if(excerpt.includes(sentence))return excerpt;
      return (sentence+' '+excerpt).slice(0,600);
    }
  }
  return excerpt;
}

const blogHost = url => /^blogs?\./i.test(url.hostname);
// Slugs only influence which public page to read. Require dated article text
// about the author's own deployment before reserving space for it.
function workflowPriority(slug) {
  if (!/\b(?:ai|assistant|automation|search|platform|software|knowledge|workflows?|agents?)\b/i.test(slug) ||
      /\b(?:how to|tutorial|guide|tips|certification|customers? stories|webinar)\b/i.test(slug)) return 0;
  if (/\b(?:internal|employees?|in house|our own|operationali[sz]ed|customer zero)\b/i.test(slug)) return 99;
  if (/\bhow (?:we|[\w]+(?: it)?) (?:use[sd]?|built|deployed|scaled|adopted|implemented|modernized)\b/i.test(slug)) return 86;
  return 0;
}

function workflowExcerpt(text) {
  let use='', deployment='';
  for (const raw of text.slice(0,32000).split(/\n+|(?<=[.!?])\s+(?=[A-Z])/)) {
    const s=plain(raw);
    if (s.length<24 || s.length>330 || !/[.!]$/.test(s) || /https?:|@|[<>]/.test(s)) continue;
    if (!use && /\b(?:our (?:own |internal |in.house )|employees? (?:use|used|are using)|we (?:use|deployed|rolled out|built|implemented))\b/i.test(s) &&
        /\b(?:internal|knowledge|documents?|search|workflows?|assistant|automation|automate[ds]?)\b/i.test(s)) use=s;
    if (!deployment && /\b(?:we (?:built|deployed|rolled out|implemented)|us to build|our (?:own |internal ))\b/i.test(s) &&
        /\b(?:platform|assistant|software|system|tool|agent)\b/i.test(s)) deployment=s;
    if (use && deployment) break;
  }
  if (!use || !deployment || use===deployment || use.length+deployment.length>597) return use || deployment;
  return text.indexOf(use)<text.indexOf(deployment) ? use+' … '+deployment : deployment+' … '+use;
}

function section(url) {
  const segments = url.pathname.toLowerCase().replace(/\.html?$/, '').split('/').filter(Boolean);
  const host = url.hostname.split('.')[0];
  if (url.hostname.split('.').length > 2) segments.unshift(host);
  for (let n = segments.length - 1; n >= 0; n--) {
    for (const [kind,re] of Object.entries(sections)) {
      if (!re.test(segments[n])) continue;
      const rest = segments.slice(n + 1);
      const index = !rest.length || rest.every(s => /^(?:home|index|[a-z]{2}(?:-[a-z]{2})?|20\d\d)$/.test(s)) ||
        (kind==='news' && rest.at(-2)==='region' && /^[a-z-]{2,36}$/.test(rest.at(-1)));
      return {kind,index};
    }
  }
  return {};
}

function classify(kind, title) {
  if (kind === 'job' || kind === 'linkedin') return kind;
  // A role in the publisher's name or an award is not an appointment.
  const named = /\bname[sd]\b(.+)/i.exec(title)?.[1].split(/\bby\b/i)[0] || '';
  const namedRole = roles.test(named) && !/\b(?:awards?|of the year|top \d+|winner|one of the)\b/i.test(named);
  if ((namedRole || roles.test(title) && appointment.test(title)) &&
      !/\b(?:how to|why|could|seeks?|looking for|rumou?r|might|may|should|denies|not|never|expected|to appoint)\b|\?/i.test(title)) return 'hire';
  return kind;
}

// Only explicit links are followed. Ignore fragments, tracking parameters,
// arbitrary query strings and action URLs. Keep the public vacancy ID if any.
function link(raw, base) {
  if (!raw || raw.length > 2000 || /^[#?]|[\p{Cc}\\]/u.test(raw)) return;
  const u = URL.parse(plain(raw), base);
  if (!u || u.protocol !== 'https:' || u.port || u.username || u.password || u.href.length > 2000) return;
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) {
    if (/^(utm_.+|ref|ref_src|trk|trackingId|icid|fbclid|gclid|source|hsLang)$/i.test(k)) u.searchParams.delete(k);
    else if (!/^(?:p|post|id|job|jobid|gh_jid|for|feed|lang)$/i.test(k) || !/^[a-z0-9_+-]{1,120}$/i.test(u.searchParams.get(k))) return;
  }
  if (/\.(?:png|jpe?g|svg|webp|gif|mp4|mp3|zip|gz|pdf|docx?|pptx?|xml\.gz|css|js|ics|csv)$|\/(?:assets|static|tags?|category|categories|authors?|page|search|user|admin|apply|login|signup|app|sign-?in|logout|remove|delete|subscribe|unsubscribe|register|wp-admin)(?:\/|$)/i.test(u.pathname)) return;
  return u;
}

function dateOf(input) {
  if (!input || input.length>100) return '';
  const day = input.trim().match(/^\d{4}-\d\d-\d\d(?=$|T|\s)/i)?.[0];
  if (!day && !/^(?:\w{3}, )?\d\d? \w{3} \d{4}\b/.test(input)) return '';
  const ms = Date.parse(day || input);
  if (!Number.isFinite(ms) || ms > Date.now() || ms < 0) return '';
  const date = new Date(ms).toISOString().slice(0,10);
  return day && day !== date ? '' : date;
}

function clean(s) {
  return plain((s || '').replace(/<!\[CDATA\[|\]\]>/g,'').replace(/<[^<>]{1,8192}>/g, ' '));
}

function metadata(page) {
  const body = page.body;
  let description = '', date = page.date, time = '', nofollow = !!page.nofollow;
  for (const [tag] of body.matchAll(/<(?:meta|time)\s[^<>]{1,4096}>/ig)) {
    const a = attributes(tag);
    const key = (a.name || a.property || a.itemprop || '').toLowerCase();
    if (['robots','accountgraph'].includes(key) && /\b(?:none|nofollow)\b/i.test(a.content)) nofollow = true;
    if (/^(og:)?description$/.test(key)) description ||= plain(a.content || '');
    if (['dateposted','published-at','datepublished'].includes(key)) date ||= dateOf(a.content);
    if (/^<time/i.test(tag) && !/modified|updated|enddate/i.test(key)) time ||= dateOf(a.datetime);
  }
  const ld = body.match(/"(?:datePublished|datePosted)"\s{0,8}:\s{0,8}"([^"]{10,48})"/i);
  const paragraphs = page.text.split(/\n+/).map(s => s.trim()).filter(s => s.length > 35 && s !== page.title);
  const excerpt = description.length >= 60 ? description : paragraphs[0] || description || page.text;
  const deadline=body.match(/"validThrough"\s*:\s*"(\d{4}-\d\d-\d\d(?:T[^"]{1,32})?)"/i)?.[1];
  const expired=deadline && Date.parse(deadline.length===10 ? deadline+'T23:59:59.999Z' : deadline)<Date.now();
  const copy=page.text+' '+description;
  const closed=/\b(?:applications (?:for this (?:position|role|job) )?(?:are |have )?(?:now )?closed|no longer (?:accepting applications|available for applications)|this (?:role|job|position) (?:has been filled|is no longer available))\b/i.test(copy);
  const vacancy = !expired && !closed && (/"@type"\s{0,8}:\s{0,8}"JobPosting"|"datePosted"\s{0,8}:/i.test(body) ||
    /\b(?:apply now|apply for (?:this )?(?:position|role|job)|apply for .{2,55} at |job description|postuler)\b/i.test(copy));
  let published = dateOf(date || ld?.[1] || time);
  // A dated route alone might be an event date. Require a matching masthead.
  const slugDay = dateOf(new URL(page.url).pathname.match(/\/(\d{4}-\d\d-\d\d)(?:-|\/|$)/)?.[1]);
  if(!published){
    const stamp=page.text.slice(0,600).match(/(?:^|\n)(?:Published(?: on)?[: ]+|By [^\n·|]{1,80} [·|] )?((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]{0,6}\.? \d{1,2}, 20\d\d|\d{1,2} [A-Za-z]{3,9} 20\d\d)(?=\s*(?:\n|$|\|))/i)?.[1];
    if(stamp){
      const byline=new Date(stamp+' UTC');
      if(byline.getUTCDate()===Number(stamp.match(/\b\d{1,2}\b/)[0]))published=dateOf(byline.toISOString());
    }
  }
  if (!published && slugDay) {
    const heading = page.text.slice(0,160);
    const long = new Date(slugDay).toLocaleDateString('en-US',{dateStyle:'long',timeZone:'UTC'});
    if (heading.includes(slugDay) || heading.includes(long)) published=slugDay;
  }
  return {date:published,excerpt:plain(excerpt).slice(0,600),nofollow,vacancy};
}

function* links(html,pressIndex) {
  let skip = '';
  const body = html.replace(/<!--[^]*?(?:-->|$)/g,' ');
  for (const match of body.matchAll(/<\/?(?:script|style|template|textarea|svg|a|link|iframe)\b[^<>]{0,8192}>/ig)) {
    const tag = match[0], name = tag.match(/^<\/?(\w+)/)[1].toLowerCase();
    if (skip) {
      if (tag[1] === '/' && name === skip) skip = '';
      continue;
    }
    if (tag[1] === '/') continue;
    if (!['a','link','iframe'].includes(name)) {
      if (!tag.endsWith('/>')) skip = name;
      continue;
    }
    const a = attributes(tag);
    if (/\b(?:nofollow|ugc|sponsored)\b/i.test(a.rel)) continue;
    // Some press directories render their release cards from a public
    // same-page JSON preload. Never guess endpoints or follow other preloads.
    if (pressIndex && name==='link' && a.rel==='preload' && a.as==='fetch' && a.type==='application/json') {
      const url=link(a.href,pressIndex);
      if (url && /\.html$/i.test(pressIndex.pathname) && url.origin===pressIndex.origin &&
          !url.search && url.pathname===pressIndex.pathname.replace(/\.html$/i,'.model.json'))
        yield {raw:url.href,feed:true};
      continue;
    }
    const feed = /(?:rss|atom|feed\+json)/i.test(a.type) && /\balternate\b/i.test(a.rel);
    if (name === 'link' && !feed) continue;
    const i = match.index + tag.length;
    const label = a['aria-label'] || a.title || (name === 'a' ? clean(body.slice(i,i+600).split(/<\/a\s*>/i)[0]) : '');
    yield {raw:name === 'iframe' ? a.src : a.href, label, feed, embed:name === 'iframe'};
  }
}

// Some WordPress descriptions contain only an attribution, not an excerpt.
function feedExcerpt(row,field) {
  const withoutCredit = value=>value.replace(/(?:^| )The post .{1,600} appeared first on .{1,140}\.$/i,'').trim();
  const summary=withoutCredit(field('description')) || withoutCredit(field('summary')) || withoutCredit(field('content'));
  if(summary)return summary;
  const content=row.match(/<content:encoded\b[^<>]{0,512}>([^]*?)(?:<\/content:encoded>|$)/i)?.[1];
  if(!content)return '';
  const body=content.replace(/<!--[^]*?(?:-->|$)|<(script|style|template|noscript)\b[^<>]{0,1024}>[^]*?(?:<\/\1\s*>|$)/ig,' ');
  let excerpt='';
  for(const [part] of body.matchAll(/<p\b[^<>]{0,512}>[^]{1,3000}?<\/p>/ig)){
    const text=withoutCredit(clean(part));
    if(text.length<40)continue;
    excerpt+=(excerpt?' ':'')+text;
    if(excerpt.length>=280)break;
  }
  return excerpt;
}

// No DTD resolution, entity expansion or code execution. A sitemap's lastmod
// may order candidates but is never used as the publication date.
function* entries(body,pressIndex=false) {
  if (/^\s*\{/.test(body)) {
    let data;
    try { data = JSON.parse(body); } catch { return; }
    if (pressIndex && data?.organism==='Page') {
      const pages=[data];
      for (const {organism,children,model} of pages) {
        if (Array.isArray(children)) {
          for (const child of children) {
            if (pages.length>=500) break;
            if (child && typeof child==='object') pages.push(child);
          }
        }
        if (organism!=='PressRelease' || !Array.isArray(model?.links)) continue;
        const raw=model.links[0]?.value;
        const date=typeof model.date==='string' && dateOf(model.date);
        if (date && typeof raw==='string' && typeof model.title==='string' && typeof model.text==='string')
          yield {raw,title:model.title,excerpt:clean(model.text),date};
      }
      return;
    }
    const list=data?.items;
    if (Array.isArray(list)) for (const entry of list.slice(0,100)) {
      const field = key => typeof entry?.[key] === 'string' ? entry[key] : '';
      yield {raw:field('url'),title:field('title'),excerpt:clean(field('summary') || field('content_text') ||
        field('content_html')),date:dateOf(field('date_published'))};
    }
    return;
  }
  const tags = /<(url|sitemap|item|entry)(?:\s[^<>]{0,1024})?>/ig;
  const lower = body.replace(/[A-Z]+/g,s=>s.toLowerCase());
  let start;
  while ((start = tags.exec(body))) {
    const kind = start[1].toLowerCase();
    const end = lower.indexOf('</'+kind+'>',tags.lastIndex);
    if (end < 0) break;
    const row = body.slice(tags.lastIndex,Math.min(end,tags.lastIndex+24000));
    tags.lastIndex = end+kind.length+3;
    const field = name => {
      const start = row.match(new RegExp('<'+name+'(?:\\s[^<>]{0,1024})?>','i'));
      if (!start) return '';
      const from = start.index+start[0].length;
      const end = row.slice(from).search(new RegExp('</'+name+'>','i'));
      return end < 0 ? '' : clean(row.slice(from,from+end));
    };
    if (kind === 'sitemap' || kind === 'url') {
      yield {raw:field('loc'), map:kind==='sitemap',modified:dateOf(field('lastmod'))};
      continue;
    }
    let raw = field('link');
    for (const [tag] of row.matchAll(/<link\s[^<>]{1,2048}>/ig)) {
      const a = attributes(tag);
      if (a.href && (!a.rel || a.rel === 'alternate')) { raw = a.href; break; }
    }
    yield {raw,title:field('title'),excerpt:feedExcerpt(row,field),
      date:dateOf(field('pubDate') || field('published') || field('dc:date'))};
  }
}


export async function discoverSite(domain,{signal,read}={}) {
  const fetchPage = read ?? createSiteReader(domain,{signal});
  const root = 'https://' + domain + '/';
  const site = u => u.hostname === domain || u.hostname.endsWith('.'+domain);
  const key = u => u.hostname.replace(/^www\./,'') + u.pathname.replace(/\/$/,'') + u.search;
  const seen = new Set(), queue = new Map(), found = new Map(), boards = new Set();
  const workflows = new Set();
  const stats = {maps:0,feed:0,story:0,home:0,people:0,release:0};
  const people = new Map();
  const channels = new Map();
  let linkedinCompany = '', homepage, context, attempts = 0, tryNews = false;
  const track = kind => {
    const k = ['hire','press','news'].includes(kind) ? 'news' : ['maps','feed'].includes(kind) ? 'feeds' : kind;
    if (!channels.has(k)) channels.set(k,{ok:0,missed:0,url:''});
    return channels.get(k);
  };
  function add(url,kind,title,date,excerpt) {
    title = clean(title).slice(0,200);
    if (!['job','linkedin'].includes(kind) && (utility.test(url.pathname)||feedDirectory.test(url.pathname)||
      staffDirectory.test(url.pathname)||executiveBio.test(url.pathname)||indexTitle.test(title))) return;
    excerpt = clean(excerpt).replace(/\s+(?:more\s+)?rss feeds?:\s*https?:\/\/\S+\s*$/i,'').slice(0,600);
    const category = classify(kind,title);
    if (!title || !excerpt || found.has(key(url)) || found.size >= 240) return;
    if (!workflows.has(url.href) && [...found.values()].filter(i=>i.category===category).length >= 40) return;
    found.set(key(url),{url:url.href,category,title,date,excerpt});
  }
  function queueLink(raw,base,{mode,source,label='',modified='',fallback,embed}={}) {
    const u = link(raw,base);
    if (!u) return;
    if (board.test(u.hostname)) {
      if (boards.size < 12) boards.add(u.href);
      return;
    }
    if (linkedin.test(u.hostname)) {
      // Only record the public permalink. Never fetch the iframe or the social site.
      if (/^\/embed\/feed\/update\/urn:li:(?:share|ugcPost|activity):\d+\/?$/i.test(u.pathname))
        u.pathname=u.pathname.slice(6);
      // Team pages can also link to former employers. Do not assign those
      // profiles to the monitored company.
      if (/^\/company\/[a-z0-9._-]+\/?$/i.test(u.pathname)) {
        const key = s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
        const own=key(u.pathname.split('/')[2])===key(domain.split('.')[0]);
        if (own || (!linkedinCompany && source!=='people')) linkedinCompany = u.origin + u.pathname;
      }
      else if (/^\/(?:posts\/[\p{L}\d_%.-]+|feed\/update\/urn:li:(?:share|ugcPost|activity):\d+)\/?$/iu.test(u.pathname))
        add(u,'linkedin','LinkedIn post linked on the company site','',label || 'View the original post to verify its author and date.');
      return;
    }
    if (embed || !site(u) || seen.has(key(u)) || found.has(key(u))) return;
    if (!mode && feedFile.test(u.pathname)) mode = 'feed';
    if (!mode && /sitemap[^/]*\.xml$/i.test(u.pathname)) mode = 'maps';
    const route = section(u);
    let kind = route.kind;
    if (kind==='news' && blogHost(u) && !route.index) kind='blog';
    if (!mode && feedDirectory.test(u.pathname)){
      mode='section'; kind='feeds';
    } else if (!mode) {
      const profile = profileRoute(u) || (!u.search && staffDirectory.test(u.pathname) && 'team') ||
        (!u.search && source==='people' && executiveBio.test(u.pathname) && 'bio');
      if (profile) {kind=profile; mode='people';}
    }
    if (mode==='feed'){
      if (/\/comments\/feed\/?$/i.test(u.pathname)) return;
      const name=u.searchParams.get('feed')||'';
      if (sections.press.test(name.toLowerCase()) ||
          (fallback==='press' && u.pathname.endsWith('.model.json'))) kind='press';
      else if (!kind && fallback!=='feeds') kind=fallback;
    }
    if (!kind && !mode && source === 'section' && fallback && !['job','feeds'].includes(fallback) &&
        /\/20\d\d\/\d\d?\/[a-z0-9-]{10,}\/?$/i.test(u.pathname)) kind = fallback;
    if (!kind && !mode) return;
    if (!mode && (utility.test(u.pathname)||executiveBio.test(u.pathname)))return;
    if(!mode && /\/(?:newsroom|news)\/(?:corporate|collaborations|innovation|company|product|business|financial|announcements)\/?$/i.test(u.pathname)){
      mode='section';kind='topics';
    }
    mode ||= route.index ? 'section' : 'story';
    const year = Number(/\/(?:y)?(20\d\d)[/-]/i.exec(u.pathname)?.[1]);
    const nowYear=new Date().getUTCFullYear();
    const recency = !year?0:year===nowYear?20:year===nowYear-1?6:-25;
    if(/\/20\d\d-(?:media|press)-releases(?:\.html?)?\/?$/i.test(u.pathname))return;
    const slug = u.pathname.replace(/[-_/]+/g,' ');
    const blogStory = mode==='story' && kind==='blog';
    const workflow = blogStory && workflowPriority(slug);
    // Sample the first few visible newsroom articles before revisiting older
    // announcements from the sitemap. The normal per-story penalty still applies.
    const priority = source==='newsRoot' && mode==='story' ? 116 :
      mode === 'people' ? ({team:108,about:105,bio:60})[kind] :
      mode === 'feed' ? (kind==='press'?126:120) : mode === 'section' ? (kind==='feeds'?116:kind==='topics'?88:110) : mode === 'maps' ?
      (blogHost(u) || /news|press|blog|posts?|career/.test(slug) ? 100 : 85) :
      blogStory && source==='home' && blogHost(u) ? 98 :
      workflow ? workflow :
      (source === 'section' ? 55 : source === 'home' ? 45 : 30) +
      (classify(kind,slug+' '+label) === 'hire' ? 28 : 0) +
      (kind==='press'?18:0) + recency + (/\/y?20\d\d[/-]m?\d{1,2}[/-]|-\d{6}(?:\.html?)?\/?$/i.test(u.pathname)?15:0);
    const before = queue.get(key(u));
    if (before && before.priority >= priority || queue.size >= 4000 && priority <= 30) return;
    if (queue.size >= 5500) return;
    // A CMS may list a landing page in its first map, updated at the
    // same time as the newest numbered post archive. Prefer the archive.
    const part=mode==='maps' ? Number(/post-sitemap(\d{1,6})\.xml$/i.exec(u.pathname)?.[1]||0) : 0;
    queue.set(key(u),{u,mode,kind,priority,modified,part});
  }

  const check = () => signal?.throwIfAborted();
  async function visit(raw, mode, kind) {
    check();
    const status = track(['maps','feed','home','people'].includes(mode) ? mode : kind);
    attempts++;
    let page;
    try {
      page = await fetchPage(raw);
    } catch {
      check();
      status.missed++;
      return;
    }
    check();
    const u = link(page.url, raw);
    if (!u || !site(u)) {status.missed++;return;}
    if (mode==='newsRoot' && (u.href!==raw || !/html/i.test(page.type) || !/\b(?:news(?:room)?|press)\b/i.test(page.title))) {
      status.missed++;return;
    }
    seen.add(key(u));
    const record = () => {status.ok++;status.url ||= u.href;};
    if(mode==='release'){
      const item=found.get(key(u));
      if(!item||item.url!==raw||!/(?:html|text\/plain)/i.test(page.type)){status.missed++;return;}
      item.excerpt=releaseExcerpt(page.text,item.excerpt);
      record();
      return;
    }
    if (mode === 'maps' || mode === 'feed' || /(?:rss|atom|json)/i.test(page.type)) {
      const preamble = page.body.slice(0,4096).replace(/<\?xml[^>]{0,1024}>|<!--[^]*?-->/ig,'');
      if (!/^\s*(?:\{|<(?:rss|feed|urlset|sitemapindex|rdf:RDF)\b)/i.test(preamble)) {
        status.missed++; return;
      }
      record();
      let count = 0;
      const directory=kind==='press' && mode==='feed' && u.pathname.endsWith('.model.json');
      for (const e of entries(page.body,directory)) {
        if (++count > 5000) break;
        const dest = link(e.raw,u);
        if (!dest || !site(dest)) continue;
        if (directory && (dest.origin!==u.origin || !dest.pathname.startsWith(u.pathname.slice(0,-'.model.json'.length)+'/'))) continue;
        if (e.title && e.excerpt) {
          add(dest,kind==='press'?'press':section(dest).kind || kind || 'news',e.title,e.date,e.excerpt);
        } else queueLink(e.raw,u,{source:mode,mode:e.map?'maps':undefined,modified:e.modified});
      }
      return;
    }
    if (!/html|text\/plain/i.test(page.type)) {status.missed++;return;}
    const meta = metadata(page);
    if (mode === 'home') {
      homepage = u;
      tryNews = !meta.nofollow && !domain.startsWith('news.');
      if (page.title && meta.excerpt.length >= 25) context = {
        url:u.href,category:'company',title:plain(page.title).slice(0,200),date:'',excerpt:meta.excerpt
      };
    }
    if (mode === 'story') {
      if (!page.title || !meta.excerpt || (section(u).index && !meta.date) || u.href === homepage?.href) {
        status.missed++;return;
      }
      if (kind==='blog' && Date.parse(meta.date)>=Date.now()-1095*86400000) {
        const excerpt=workflowExcerpt(page.text);
        if (excerpt) {
          meta.excerpt=excerpt;
          workflows.add(u.href);
        }
      }
      if (kind !== 'job' || meta.vacancy) add(u,kind,page.title,meta.date,meta.excerpt);
    }
    record();
    if (meta.nofollow) return;
    if (mode === 'home' || mode === 'people') collectPeople(people,page.body,u,domain,profileRoute(u)||(mode==='people'?kind:undefined));
    for (const map of page.sitemaps || []) queueLink(map,u,{mode:'maps'});
    // Some careers pages render their board from serialized jobUrl fields.
    // Extract the public board address without executing the site's scripts.
    if (kind==='job') for (const m of page.body.matchAll(/["'](?:jobUrl|postingUrl|hostedUrl)\\?["']\s{0,16}:\s{0,16}\\?["'](https:\/\/(?:(?:job-)?boards(?:\.eu)?\.greenhouse\.io|jobs(?:\.eu)?\.lever\.co|jobs\.ashbyhq\.com)\/[a-z\d][\w-]{0,99})(?=\/|[?"\\])/ig)) {
      queueLink(m[1],u,{embed:true});
      if (boards.size>=12) break;
    }
    let count = 0;
    for (const {raw,label,feed,embed} of links(page.body,mode==='section' && kind==='press' ? u : undefined)) {
      if (++count > 1000) break;
      if (mode==='newsRoot') {
        const dest=link(raw,u);
        if (!dest || embed || dest.origin!==u.origin || dest.search) continue;
        const route=section(dest);
        if (!feed && (route.index || !['news','press','blog'].includes(route.kind) ||
            !/[a-z\d][\w-]{11,}/i.test(dest.pathname) ||
            /^\/(?:product-releases|media-assets|help|contact)(?:\/|$)/i.test(dest.pathname))) continue;
      }
      if (mode === 'story' && !feed && !/linkedin\.com|greenhouse\.io|lever\.co|ashbyhq\.com/i.test(raw)) continue;
      queueLink(raw,u,{mode:feed?'feed':undefined,source:mode,label,embed,fallback:mode==='people'?undefined:kind});
    }
  }

  await visit(root,'home');
  if (!homepage && !domain.startsWith('www.')) await visit('https://www.'+domain+'/','home');
  if (homepage && ![...queue.values()].some(p => p.mode === 'maps')) queueLink('/sitemap.xml',homepage,{mode:'maps'});
  const sectionCounts = {}, storyCounts = {};
  while (homepage && attempts < pages && (queue.size || tryNews)) {
    check();
    const score = row => row.priority - (row.mode==='story' ? 9*(storyCounts[row.kind] || 0) : 0);
    let next;
    for (const [k,p] of queue) {
      if (seen.has(k) || found.has(k) || p.mode === 'maps' && stats.maps+stats.release >= 3 || p.mode === 'feed' && stats.feed >= 2 ||
          p.mode === 'section' && sectionCounts[p.kind] >= 1 ||
          p.mode === 'people' && (stats.people >= 4 || sectionCounts[p.kind] >= (p.kind==='bio'?2:1)) ||
          p.mode === 'story' && (stats.story >= 9 || p.kind==='job' && boards.size)) continue;
      if (!next || score(p)>score(next) || score(p)===score(next) &&
          (p.modified>next.modified || p.modified===next.modified && p.part>next.part)) next = p;
    }
    // Use one sitemap slot to check the latest release from a press feed.
    // Dedicated feeds, section directories and team pages still come first.
    if(!stats.release && stats.maps<3 && (!next||score(next)<=100)){
      const item=[...found.values()].filter(i=>i.category==='press'&&launch.test(i.title)&&
        Date.parse(i.date)>=Date.now()-180*86400000&&!seen.has(key(new URL(i.url)))&&!availability.test(i.excerpt))
        .sort((a,b)=>b.date.localeCompare(a.date))[0];
      if(item)next={u:new URL(item.url),mode:'release',kind:'press'};
    }
    // A client-rendered homepage may omit its footer. If neither it nor its
    // sitemaps offered another lead, try one conventional first-party root.
    if (!next && tryNews && !found.size && !boards.size && !people.size && !linkedinCompany &&
        [...channels.keys()].every(k=>k==='home'||k==='feeds')) {
      tryNews=false;
      await visit('https://news.'+domain+'/','newsRoot','news');
      continue;
    }
    if (!next) break;
    const {u,mode,kind} = next, id = key(u);
    queue.delete(id);
    seen.add(id);
    if (mode === 'section') sectionCounts[kind] = (sectionCounts[kind] || 0)+1;
    else stats[mode]++;
    if (mode === 'people') sectionCounts[kind] = (sectionCounts[kind] || 0)+1;
    if (mode === 'story') storyCounts[kind] = (storyCounts[kind] || 0)+1;
    await visit(u.href,mode,kind);
  }
  // Avoid burying every appointment or opening behind one high-volume feed.
  const newest = (a,b) => b.date.localeCompare(a.date);
  const categories = new Map();
  // Keep the latest strategic announcements ahead of scheduled call notices
  // when a press feed contains more items than the category cap.
  const sample=(a,b)=>Number(logistics.test(a.title))-Number(logistics.test(b.title))||newest(a,b);
  for (const item of [...found.values()].sort(sample)) {
    if (!categories.has(item.category)) categories.set(item.category,[]);
    categories.get(item.category).push(item);
  }
  const blogs=categories.get('blog');
  const workflow=blogs?.findIndex(i=>workflows.has(i.url));
  if (workflow>0) blogs.unshift(...blogs.splice(workflow,1));
  const items = [];
  for (let i=0;i<8;i++) for (const rows of categories.values()) {
    if (rows[i] && items.length<24) items.push(rows[i]);
  }
  items.sort(newest);
  if (context && items.length<24 && !items.some(i=>i.date)) items.push(context);
  const reports = [{label:'Company site',status:homepage?'ok':'unavailable',url:homepage?.href || root,
    detail:homepage ? 'Read the public homepage.' : 'No readable public homepage. The site may limit automated access.'}];
  if (homepage) for (const [kind,label] of [['news','News & press'],['blog','Blog'],['job','Careers'],['feeds','Feeds & sitemaps']]) {
    const {ok,missed,url} = track(kind);
    const signals = items.filter(item => (kind === 'news' ? ['news','press','hire'].includes(item.category) : item.category===kind));
    reports.push({label,...(url ? {url} : {}), status:ok || signals.length ? (missed?'limited':'ok') : missed?'unavailable':'limited',
      detail:(ok ? 'Read '+ok+' '+(kind==='feeds'?'file':'page')+(ok===1?'':'s')+'.' :
        signals.length ? 'Found in the company feed.' : missed ? 'Could not read the public links.' : 'No public links found in this check.') +
        (ok && missed ? ' Some links were unavailable.' : '')});
  }
  if (homepage) {
    const {url,ok,missed} = track('people');
    reports.push({label:'Leadership',url:url || homepage.href,status:people.size?'ok':missed && !ok?'unavailable':'limited',
      detail:people.size ? 'Found named leaders on the company website.' : 'No named leaders found in the pages checked.'});
  }
  return {items,channels:reports,linkedin:linkedinCompany,boards:[...boards],people:[...people.values()]};
}

// Product details are proposed from the explicitly submitted site alone. Read
// comparison labels, not the linked pages. A versus article about two other
// vendors does not establish a comparison with this product.
const brandKey = s=>s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\d]/gu,'');
function productLabel(s) {
  const name=plain(s).replace(/[™®]/g,'').trim();
  if (name.length<2 || name.length>38 || name.split(' ').length>5 ||
      !/^[\p{L}\d][\p{L}\d&+ .'’_-]*$/u.test(name) || !/\p{L}/u.test(name) ||
      /\b(?:home(?:page)?|website|pricing|products?|features?|prices?|plans?|packages?|tiers?|options?|competitors?|software|services?|tools?|others?|alternatives?|compare|comparison|vs|versus|free|log in|learn|more|see|read|try|demo|best)\b/i.test(name)) return '';
  return name;
}

function comparison(label, path, own) {
  const s=plain(label);
  if (!s || s.length>110) return '';
  const pair=/^(?:compare|comparer)\s+/i.test(s)
    ? s.replace(/^\S+\s+/,'').split(/\s+(?:vs\.?|versus|with|to|avec|and|et)\s+/i)
    : s.split(/\s+(?:vs\.?|versus|compared to)\s+/i);
  if (pair.length===2 && own.has(brandKey(pair[0]))) return productLabel(pair[1]);
  if (pair.length===2 && own.has(brandKey(pair[1]))) return productLabel(pair[0]);
  const direct=s.match(/^(?:an? )?(?:alternatives? (?:to|à)|compare (?:with|to)|comparer avec)\s+(.+)$/i);
  if (direct) return productLabel(direct[1]);
  const named=s.match(/^(.+?) alternatives?$/i);
  if (named) return productLabel(named[1]);
  if (/\/(?:compare|alternatives?|vs)\//i.test(path) && brandKey(path.split('/').filter(Boolean).at(-1))===brandKey(s))
    return productLabel(s);
  return '';
}

export async function readProduct(domain,{signal,read,onComparison}={}) {
  const fetchPage=read ?? createSiteReader(domain,{signal});
  signal?.throwIfAborted();
  const home='https://'+domain+'/';
  const page=await fetchPage(home);
  signal?.throwIfAborted();
  const base=link(page.url || home,home);
  const local=u=>u && (u.hostname===domain || u.hostname.endsWith('.'+domain));
  if (!local(base) || !/html/i.test(page.type)) throw new Error('No readable product homepage.');
  const html=page.body.replace(/<!--[^]*?(?:-->|$)/g,' ')
    .replace(/<(script|style|template|noscript)\b[^<>]{0,8192}>[^]*?(?:<\/\1\s*>|$)/ig,' ');
  const head=html.split(/<\/head>|<body\b/i,1)[0].slice(0,128000);
  const fields=new Map();
  let nofollow=page.nofollow;
  for (const [tag] of head.matchAll(/<meta\s[^<>]{1,4096}>/ig)) {
    const a=attributes(tag), key=(a.name||a.property||'').toLowerCase();
    const value=clean(plain(a.content||''));
    if (['robots','accountgraph'].includes(key) && /\b(?:none|nofollow)\b/i.test(value)) nofollow=true;
    if (value && !fields.has(key)) fields.set(key,value);
  }
  const own=new Set([brandKey(domain.split('.')[0]),brandKey(domain)]);
  const site=fields.get('og:site_name')||'';
  const title=fields.get('og:title') || page.title || clean(head.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]);
  const parts=[site,title].flatMap(s=>s.split(/\s*(?:\||:|\u2013|\u2014)\s*|\s+-\s+/)).map(productLabel);
  const name=productLabel(site) || parts.find(p=>p && own.has(brandKey(p))) || '';
  if (name) own.add(brandKey(name));
  const description=(fields.get('description') || fields.get('og:description') || fields.get('twitter:description') || '').slice(0,1500);
  const alternatives=[];
  let count=0;
  if (!nofollow) for (const {raw,label,feed,embed} of links(html)) {
    if (++count>1000 || alternatives.length>=12) break;
    if (feed || embed) continue;
    const url=link(raw,base);
    if (!local(url) || url.href===base.href) continue;
    const candidate=comparison(label,url.pathname,own);
    if (candidate && !own.has(brandKey(candidate)) && !alternatives.some(x=>brandKey(x)===brandKey(candidate))){
      alternatives.push(candidate);
      if (!url.search) onComparison?.({name:candidate,label:clean(label).slice(0,120),url:url.href});
    }
  }
  return {name,description,alternatives:alternatives.join(', ')};
}
