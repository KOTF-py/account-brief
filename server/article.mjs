import dns from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

export class ArticleError extends Error {}

const manual = 'Paste a permitted excerpt instead.';
const invalid = 'Use the direct HTTPS link to a public article.';
const restricted = 'This site restricts automated access. ' + manual;
const unavailable = 'Could not load a public article. Check the URL or paste a permitted excerpt.';
const robot = 'AccountGraph';
const social = /(^|\.)(linkedin\.com|linkedin\.cn|lnkd\.in|facebook\.com|instagram\.com|threads\.(com|net)|x\.com|twitter\.com|t\.co|tiktok\.com|youtube\.com|youtu\.be)$/;
const reserved = /\.(localhost|intranet|internal|local|localdomain|test|invalid|lan|home|arpa|example|onion)$/;

function articleURL(raw) {
  if (typeof raw !== 'string' || raw.length > 2000 || !/^https:\/\/[^/]/i.test(raw)
      || /[\s\\\p{Cc}]/u.test(raw) || /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(raw)
      || raw.split(/[/?#]/)[2]?.includes('@')) throw new ArticleError(invalid);
  const url = URL.parse(raw);
  if (!url) throw new ArticleError(invalid);
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.username || url.password || url.port
      || !host.includes('.') || host.length > 253 || isIP(host) || reserved.test(host)
      || !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    throw new ArticleError(invalid);
  if (social.test(host)) throw new ArticleError(restricted);
  for (const key of url.searchParams.keys()) {
    if (/(?:token|signature|secret|password|api[-_]?key|credential|^auth$|^code$|^sig$)/i.test(key))
      throw new ArticleError('Remove credentials and private access parameters from the link.');
  }
  url.hash = '';
  if (url.href.length > 2000) throw new ArticleError(invalid);
  return url;
}

// Exclude private and special-use networks, including nonstandard IPv4 encodings
// normalized by URL. Only ordinary global-unicast IPv6 addresses are eligible.
const blocked = new BlockList();
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '168.63.129.16/32',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24',
  '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3fff::/20',
]) {
  const [addr, bits] = range.split('/');
  blocked.addSubnet(addr, Number(bits), 'ipv' + isIP(addr));
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

async function resolvePublic(host, signal) {
  signal.throwIfAborted();
  const {promise, reject} = Promise.withResolvers();
  const cancel = () => reject(signal.reason);
  signal.addEventListener('abort', cancel, {once:true});
  let answers;
  try {
    answers = await Promise.race([dns.lookup(host + '.', {all:true,order:'ipv4first'}), promise]);
    // Load-balanced sites may return different public pools to a DNS64
    // resolver and to an A lookup. Never dial the translation address. For
    // mismatches require public embedded destinations AND a second, A-only
    // lookup that independently confirms the exact IPv4 we will pin.
    const addresses=answers.filter(x=>x.family===4);
    const translated=answers.filter(x=>x.family===6&&/^64:ff9b::/i.test(x.address));
    if(translated.length&&addresses.length){
      const embedded=translated.map(x=>{
        if(isIP(x.address)!==6)throw new ArticleError(invalid);
        const parts=x.address.slice(9).split(':').filter(Boolean);
        if(parts.length!==2||parts.some(part=>!/^[0-9a-f]{1,4}$/i.test(part)))throw new ArticleError(invalid);
        return parts.flatMap(part=>[parseInt(part,16)>>8,parseInt(part,16)&255]).join('.');
      });
      if(embedded.some(ip=>blocked.check(ip,'ipv4')))throw new ArticleError(invalid);
      if(embedded.some(ip=>!addresses.some(a=>a.address===ip))){
        const direct=await Promise.race([dns.lookup(host+'.',{all:true,family:4}),promise]);
        if(!direct.every(a=>a.family===4&&isIP(a.address)===4&&!blocked.check(a.address,'ipv4'))||
          !direct.some(a=>a.address===addresses[0].address))throw new ArticleError(invalid);
        answers=answers.filter(x=>!translated.includes(x));
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
  // Some DNS64 resolvers synthesize an IPv6 twin for every public A record.
  // Accept such twins only alongside the same public IPv4. Never connect to
  // a translation address, even if it appeared first in the DNS answers.
  const v4 = answers.filter(a => a.family === 4);
  const twins = new Set(v4.filter(a => isIP(a.address) === 4)
    .map(a => new URL('https://[64:ff9b::' + a.address + ']').hostname.slice(1, -1)));
  if (!answers.length || !answers.every(({address, family}) =>
    (family === 4 || family === 6) && isIP(address) === family &&
    (family === 4 || globalV6.check(address, 'ipv6') || twins.has(address))
    && !blocked.check(address, 'ipv' + family))) throw new ArticleError(invalid);
  return (v4[0] ?? answers[0]).address;
}

const articles = ['text/html','application/xhtml+xml','text/plain'];
const feeds = ['text/xml','application/xml','application/atom+xml','application/rss+xml',
  'application/rdf+xml','application/json','application/feed+json'];
const icons = ['image/png','image/x-icon','image/vnd.microsoft.icon','image/ico','image/icon','application/octet-stream'];

function get(url, address, signal, {robots = false, discovery = false, icon = false} = {}) {
  const limit = robots ? 512 * 1024 : icon ? 256 * 1024 : 2 * 1024 * 1024;
  const types = robots ? ['text/plain'] : icon ? icons : discovery ? articles.concat(feeds) : articles;
  return new Promise((resolve, reject) => {
    // Keep the original name for TLS verification and HTTP routing. Never
    // send credentials or automatically follow redirects.
    const req = https.get({
      hostname: address, servername: url.hostname, port: 443, rejectUnauthorized: true,
      path: url.pathname + url.search, agent: false, signal,
      headers: { Host: url.hostname, 'User-Agent': robot + '/1.0',
        Accept: types.join(', '),
        'Accept-Encoding': 'identity' },
    }, async res => {
      try {
        const status = res.statusCode;
        if (robots && [404, 410].includes(status)) return resolve({body: ''});
        if (discovery && [301,302,303,307,308].includes(status) && res.headers.location)
          return resolve({location:res.headers.location});
        if (discovery && [429,503].includes(status)) return resolve({pause:true});
        if (!robots && status >= 300 && status < 400)
          throw new ArticleError('This link redirects. Paste the final public article URL.');
        if (status !== 200) throw new ArticleError(robots || [401, 403, 429].includes(status)
          ? restricted : unavailable);
        const type = (res.headers['content-type'] || '').toLowerCase().split(';')[0].trim();
        if (!types.includes(type))
          throw new ArticleError(robots ? restricted : 'Choose an HTML or text article. ' + manual);
        if ((res.headers['content-encoding'] || 'identity') !== 'identity'
            || /\b(noai|noarchive|nosnippet|none)\b/i.test(res.headers['x-robots-tag'] || ''))
          throw new ArticleError(restricted);
        const tooLarge = 'This page exceeds the import limit. ' + manual;
        let size = 0;
        if (Number(res.headers['content-length']) > limit) throw new ArticleError(tooLarge);
        const chunks = [];
        for await (const chunk of res) {
          size += chunk.length;
          if (size > limit) throw new ArticleError(tooLarge);
          chunks.push(chunk);
        }
        if (icon) return resolve({type,bytes:Buffer.concat(chunks)});
        const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
        resolve({type, body, nofollow:/\bnofollow\b/i.test(res.headers['x-robots-tag'] || '')});
      } catch (e) {
        reject(e);
      } finally {
        res.destroy();
      }
    });
    req.on('error', reject);
  });
}

function normalized(path) {
  return path.replace(/[^\x21-\x7e]/gu, ch => encodeURIComponent(ch))
    .replace(/%([a-f0-9]{2})/ig, (match, hex) => {
      const ch = String.fromCharCode(parseInt(hex, 16));
      return /[a-z0-9._~-]/i.test(ch) ? ch : match.toUpperCase();
    });
}

// Match '*' and the optional terminal '$' without running site-supplied regex.
function matches(pattern, path) {
  const exact = pattern.endsWith('$');
  const parts = (exact ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0])) return false;
  if (parts.length === 1) return !exact || path === parts[0];
  let offset = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (exact && i === parts.length - 1) return path.endsWith(part) && offset + part.length <= path.length;
    const start = path.indexOf(part, offset);
    if (start < 0) return false;
    offset = start + part.length;
  }
  return true;
}

function policy(body) {
  const rules = { all: [], specific: [] };
  const delay = { all: 0, specific: 0 };
  const sitemaps = [];
  let allAgents = false, thisAgent = false, inRules = false, specific = false;
  for (const line of body.split(/[\r\n]/)) {
    const pair = line.split('#', 1)[0].trim();
    const colon = pair.indexOf(':');
    if (colon < 1) continue;
    const key = pair.slice(0, colon).trim().toLowerCase();
    const value = pair.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (inRules) allAgents = thisAgent = false;
      inRules = false;
      thisAgent ||= value.toLowerCase() === robot.toLowerCase();
      allAgents ||= value === '*';
      specific ||= thisAgent;
    } else if (key === 'sitemap') {
      if (value && value.length <= 2000 && sitemaps.length < 20) sitemaps.push(value);
    } else if (key === 'crawl-delay' && /^\d+(?:\.\d+)?$/.test(value)) {
      inRules = true;
      if (thisAgent) delay.specific = Math.max(delay.specific, Number(value) * 1000);
      if (allAgents) delay.all = Math.max(delay.all, Number(value) * 1000);
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (!value) continue;
      const rule = { allow:key === 'allow', pattern:normalized(value) };
      if (thisAgent) rules.specific.push(rule);
      if (allAgents) rules.all.push(rule);
    }
  }
  const group = specific ? 'specific' : 'all';
  return {rules:rules[group], delay:delay[group], sitemaps};
}

function allowed({rules}, url) {
  const path = normalized(url.pathname + url.search);
  let best = -1, allow = true;
  for (const rule of rules) {
    if (matches(rule.pattern, path) && (rule.pattern.length > best ||
      (rule.pattern.length === best && rule.allow))) {
      best = rule.pattern.length;
      allow = rule.allow;
    }
  }
  return allow;
}

const entities = new Map(Object.entries({
  amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',lsquo:'‘',rsquo:'’',
  ldquo:'“',rdquo:'”',ndash:'\u2013',mdash:'\u2014',hellip:'…',copy:'©',euro:'€',
}));
export function plain(value) {
  return value.replace(/&(#x[a-f\d]{1,6}|#\d{1,7}|[a-z]{2,12});/ig, (whole, name) => {
    if (name[0] !== '#') return entities.get(name.toLowerCase()) ?? whole;
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2),16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : '';
  }).replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

export function attributes(tag) {
  const attrs = Object.create(null);
  for (const match of tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4];
  return attrs;
}

function isoDate(raw) {
  const value = raw.match(/^\d{4}-\d{2}-\d{2}(?=$|T|\s)/)?.[0];
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? value : '';
}

// This is an editable text preview, never safe HTML or a verified quotation.
function extract(body, type) {
  if (type === 'text/plain') return {title:'',date:'',text:plain(body)};
  let title = '', date = '', heading = '', fallback = '', skip = '', field = '';
  let area = 'body', head = false, paragraph = '';
  const text = { article:[], main:[], body:[] };
  function flush() {
    const line = plain(paragraph);
    if (line) text[area].push(line);
    paragraph = '';
  }
  const html = body.replace(/<!--[^]*?(?:-->|$)/g, ' ');
  for (const [part] of html.matchAll(/<[^<>]{1,8192}>|[^<]+/g)) {
    if (part[0] !== '<') {
      if (skip) continue;
      if (field === 'title') fallback += part;
      else if (!head) {
        if (field === 'h1') heading += part;
        paragraph += part;
      }
      continue;
    }
    const tag = /^<\/?([\w-]+)/.exec(part)?.[1]?.toLowerCase();
    if (!tag) continue;
    const close = part[1] === '/';
    if (skip) {
      if (close && tag === skip) skip = '';
      continue;
    }
    if (['script','style','noscript','svg','iframe','nav','aside','footer','form','template'].includes(tag)) {
      if (!close && !part.endsWith('/>')) skip = tag;
    } else if (tag === 'head') head = !close;
    else if (tag === 'title' || tag === 'h1') {
      flush();
      field = close ? '' : tag;
    } else if (tag === 'meta' && !close) {
      const a = attributes(part);
      const key = (a.name || a.property || a.itemprop || '').toLowerCase();
      const value = a.content || '';
      if (key === 'og:title') title ||= value;
      if (['article:published_time','datepublished','pubdate','publishdate'].includes(key)) date ||= isoDate(value);
      if ((key === 'robots' || key === robot.toLowerCase()) && /\b(noai|noarchive|nosnippet|none)\b/i.test(value))
        throw new ArticleError(restricted);
    } else if (tag === 'main' || tag === 'article') {
      flush();
      area = close ? 'body' : tag;
    } else if (/^(p|div|li|br|h[2-6]|section|blockquote|tr|hr)$/.test(tag)) flush();
  }
  flush();
  const lines = text.article.length ? text.article : text.main.length ? text.main : text.body;
  return { title:plain(title || heading || fallback).slice(0,180), date, text:lines.join('\n\n') };
}

export async function importArticle(input) {
  const signal = AbortSignal.timeout(12_000);
  try {
    const url = articleURL(input);
    const ip = await resolvePublic(url.hostname, signal);
    const robots = await get(new URL('/robots.txt', url), ip, signal, {robots:true});
    if (!allowed(policy(robots.body), url)) throw new ArticleError(restricted);
    const page = await get(url, ip, signal);
    const {title,date,text} = extract(page.body, page.type);
    if (text.length < 40) throw new ArticleError('This page has too little readable text. ' + manual);
    return {title, date, url:url.href, text:text.slice(0,6500).trimEnd()};
  } catch (e) {
    if (e instanceof ArticleError) throw e;
    throw new ArticleError(signal.aborted ? 'The site took too long to respond. ' + manual : unavailable);
  }
}

// Scope DNS pins, crawl policy, rate limits and redirect budgets to one scan.
// Public page bodies are untrusted input. Never render them as HTML.
export function createSiteReader(domain, {signal} = {}) {
  if (typeof domain !== 'string' || /[\\/:?#@%]/.test(domain)) throw new ArticleError(invalid);
  const root = articleURL('https://' + domain).hostname.replace(/^www\.(?=[^.]+\.)/, '');
  const deadline = AbortSignal.timeout(90_000);
  const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const pins = new Map(), policies = new Map();
  let next = 0, remaining = 20, paused = false, queue = Promise.resolve();

  function scoped(raw, base) {
    if (base) {
      if (typeof raw !== 'string' || raw.length > 2000 || /[\\\p{Cc}]/u.test(raw))
        throw new ArticleError(invalid);
      raw = URL.parse(raw, base)?.href;
    }
    const url = articleURL(raw);
    if (url.hostname !== root && !url.hostname.endsWith('.' + root))
      throw new ArticleError('Only links on the company domain can be monitored.');
    return url;
  }

  async function fetchOne(url, abort, robots, delay = 0, icon = false) {
    abort.throwIfAborted();
    if (paused) throw new ArticleError(restricted);
    if (!pins.has(url.hostname)) {
      if (pins.size >= 8) throw new ArticleError('Site host limit reached.');
      pins.set(url.hostname, resolvePublic(url.hostname, abort));
    }
    const address = await pins.get(url.hostname);
    if (next > Date.now()) await wait(next - Date.now(), undefined, {signal:abort});
    next = Date.now() + Math.max(delay, 300);
    const result = await get(url, address, abort, {robots, discovery:true, icon});
    if (result.pause) {
      paused = true;
      throw new ArticleError(restricted);
    }
    return result;
  }

  async function sitePolicy(url, abort) {
    if (policies.has(url.origin)) return policies.get(url.origin);
    // Cache denial as well as success. Do not retry an unavailable robots file
    // for every article on this host. Allow canonical www redirects only to
    // another robots file, never to an arbitrary page.
    const request = (async () => {
      let robots = new URL('/robots.txt', url);
      for (let hop = 0; hop <= 3; hop++) {
        const page = await fetchOne(robots, abort, true);
        if (!page.location) {
          const result = policy(page.body);
          if (result.delay > 10_000) throw new ArticleError(restricted);
          next = Math.max(next, Date.now() + result.delay);
          return result;
        }
        robots = scoped(page.location, robots);
        if (robots.pathname !== '/robots.txt' || robots.search ||
          robots.hostname.replace(/^www\./,'') !== url.hostname.replace(/^www\./,''))
          throw new ArticleError(restricted);
      }
      throw new ArticleError(restricted);
    })();
    policies.set(url.origin, request);
    return request;
  }

  async function read(raw, icon) {
    const abort = AbortSignal.any([lifetime, AbortSignal.timeout(15_000)]);
    try {
      let url = scoped(raw);
      const visited = new Set(), sitemaps = new Set();
      for (let hop = 0; hop <= 3; hop++) {
        if (remaining-- <= 0) throw new ArticleError('Site page limit reached.');
        if (visited.has(url.href)) break;
        visited.add(url.href);
        const rules = await sitePolicy(url, abort);
        if (!allowed(rules, url)) throw new ArticleError(restricted);
        for (const map of rules.sitemaps) {
          try { sitemaps.add(scoped(map, url).href); } catch { /* Outside this scan. */ }
        }
        const page = await fetchOne(url, abort, false, rules.delay, icon);
        if (page.location) {
          url = scoped(page.location, url);
          continue;
        }
        const preview = articles.includes(page.type) ? extract(page.body, page.type) : {title:'',date:'',text:''};
        return {...page, ...preview, url:url.href, sitemaps:[...sitemaps]};
      }
      throw new ArticleError('Site redirect limit reached.');
    } catch (error) {
      if (error instanceof ArticleError) throw error;
      throw new ArticleError(abort.aborted ? 'Site check timed out or stopped.' : unavailable);
    }
  }
  return (raw, {icon = false} = {}) => {
    const result = queue.then(() => read(raw, icon));
    queue = result.catch(() => {});
    return result;
  };
}
