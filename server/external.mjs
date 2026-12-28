import {setTimeout as delay} from 'node:timers/promises';
import {isIP} from 'node:net';

const brave = 'https://api.search.brave.com/res/v1/web/search';
const key = () => process.env.BRAVE_SEARCH_API_KEY?.trim();
export const searchAvailable = () => Boolean(key());

// Only fetch fixed API origins. Board URLs and search results are never fetched directly.
async function json(url, signal, limit, token) {
  const headers = {Accept:'application/json'};
  if (token) {
    if (url !== brave && !url.startsWith(brave + '?')) throw new Error();
    headers['X-Subscription-Token'] = token;
  }
  const response = await fetch(url, {headers, signal, redirect:'error', credentials:'omit'});
  const type = response.headers.get('content-type') || '';
  if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(type) ||
      Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error();
  }
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error();
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function clean(value, max = 600) {
  if (typeof value !== 'string') return '';
  return value.slice(0, 4096).replace(/<[^<>]*>/g, ' ')
    .replace(/&amp;/gi,'&').replace(/&quot;/gi,'"').replace(/&#39;/g,"'")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/g,' ').trim().slice(0,max);
}

function publicLink(value) {
  if (typeof value !== 'string' || value.length > 2000 || !/^https:\/\/[^/]/i.test(value) ||
      /[\s\\\p{Cc}]/u.test(value) || /%(?:0[a-f\d]|1[a-f\d]|7f)/i.test(value)) return;
  const url = URL.parse(value);
  if (!url || url.port || url.username || url.password || isIP(url.hostname) ||
      !/^(?:[a-z\d-]+\.)+[a-z]{2,63}$/i.test(url.hostname) ||
      /\.(local|internal|localhost|test|invalid|lan|home|arpa|example|onion)$/i.test(url.hostname)) return;
  url.hash = '';
  return url;
}

const greenhouse = /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/;
const lever = /^jobs(?:\.eu)?\.lever\.co$/;
function boardFor(link) {
  const url = publicLink(link);
  if (!url) return;
  const host = url.hostname;
  const slug = greenhouse.test(host) && url.pathname.startsWith('/embed/')
    ? url.searchParams.get('for') : url.pathname.split('/')[1];
  if (!slug || !/^[a-z\d][\w-]{0,99}$/i.test(slug) || slug === 'embed') return;
  let label, api;
  if (greenhouse.test(host)) {
    label = 'Greenhouse';
    api = 'https://boards-api.greenhouse.io/v1/boards/' + slug + '/jobs';
  } else if (lever.test(host)) {
    label = 'Lever';
    api = 'https://api.' + host.slice(5) + '/v0/postings/' + slug + '?mode=json&limit=100';
  } else if (host === 'jobs.ashbyhq.com') {
    label = 'Ashby';
    api = 'https://api.ashbyhq.com/posting-api/job-board/' + slug;
  } else return;
  return {label,api,url:url.origin + '/' + slug};
}

function published(value) {
  if (typeof value !== 'string') return '';
  const date = value.match(/^\d{4}-\d{2}-\d{2}(?=$|T)/)?.[0];
  if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) return '';
  return date;
}

function opening(row, board, domain) {
  if (!row || row.isListed === false || (board.label === 'Ashby' && row.isListed !== true) ||
      row.internal_job_id === null || Date.parse(row.application_deadline) < Date.now()) return;
  const title = clean(row.title ?? row.text, 180);
  const link = publicLink(row.absolute_url ?? row.jobUrl ?? row.hostedUrl);
  if (!link || !title) return;
  const employer = link.hostname === domain || link.hostname.endsWith('.' + domain);
  if (!employer && boardFor(link.href)?.api !== board.api) return;
  // Keep the identifier on custom Greenhouse career pages. Drop tracking and application parameters.
  const id = link.searchParams.get('gh_jid');
  link.search = '';
  if (employer && id && /^\d+$/.test(id)) link.searchParams.set('gh_jid', id);
  const location = clean(row.location?.name ?? row.categories?.location ?? row.location, 160);
  const team = clean(row.department ?? row.categories?.team, 100);
  const excerpt = [title, team, location].filter(Boolean).join(' · ');
  // Lever creation times and Greenhouse edit times are not publication dates.
  const date = published(row.first_published ?? row.publishedAt);
  if (Date.parse(date) > Date.now()) return;
  return {title, url:link.href, date, excerpt, category:'job', origin:'board'};
}

async function vacancies(board, domain, signal) {
  const channel = {label:board.label + ' openings', origin:'board', url:board.url};
  try {
    const data = await json(board.api, signal, 4 * 1024 * 1024);
    const rows = board.label === 'Lever' ? data : data.jobs;
    if (!Array.isArray(rows)) throw new Error();
    const jobs = rows.slice(0, 5000).map(row => opening(row, board, domain)).filter(Boolean)
      .sort((a,b) => b.date.localeCompare(a.date));
    const distinct = new Map();
    for (const job of jobs) {
      if (!distinct.has(job.url)) distinct.set(job.url,job);
      if (distinct.size === 10) break;
    }
    const items = [...distinct.values()];
    const partial = rows.length > items.length;
    const detail = items.length ? 'Showing ' + items.length + ' listed role' + (items.length === 1 ? '' : 's') +
      '. Openings do not confirm hires.' : 'No eligible public openings found.';
    return {items, channels:[{...channel,status:partial ? 'limited' : 'ok',detail}]};
  } catch {
    return {items:[], channels:[{...channel,status:'unavailable',detail:'Could not check the public job board.'}]};
  }
}

const linkedinHost = /^(?:(?:www|[a-z]{2})\.)?linkedin\.com$/;
const wires = /(^|\.)(prnewswire\.com|businesswire\.com|globenewswire\.com|prweb\.com)$/;
const announcement = /\b(?:appoints?|appointments?|appointed|joins as|names|announces?|launches|expands|press release|acquires|raises|nomme|rejoint|annonce|lance)\b/i;
const appointment = /\b(?:appoints|appointed|appointment of|joins as|nomme|nommée?|rejoint)\b/i;
const role = /\b(?:c[eofimtrpds]o|chief|head of|president|président|chair|director|vp|vice president|directeur|directrice)\b/i;

function indexed(row, social, domain, slug) {
  const link = publicLink(row?.url);
  const title = clean(row?.title,180);
  const excerpt = clean(row?.description);
  if (!link || !title || link.pathname === '/') return;
  link.search = '';
  let category;
  if (social) {
    const sender = /^\/posts\/([a-z0-9-]+)_[^/]+\/?$/i.exec(link.pathname)?.[1]?.toLowerCase();
    if (!linkedinHost.test(link.hostname) || !sender || sender !== slug) return;
    category = 'linkedin';
  } else {
    const official = link.hostname === domain || link.hostname.endsWith('.' + domain);
    const wire = wires.test(link.hostname);
    const text = title + ' ' + excerpt;
    if (linkedinHost.test(link.hostname) || !announcement.test(text)) return;
    if (!official && !text.toLowerCase().split(/[^a-z0-9.-]+/).some(word =>
      word.replace(/\.+$/, '').replace(/^www\./,'') === domain)) return;
    category = appointment.test(title) && role.test(title) ? 'hire' : wire ? 'press' : 'news';
  }
  // Brave's page_age may be a modification date. Leave publication unverified.
  return {title, url:link.href, date:'', excerpt, category, origin:'search'};
}

// Search output is for transient display only. Do not copy it into workspace or evidence records.
async function web(domain, linkedin, signal) {
  const token = key();
  const unavailable = detail => ({items:[], channels:[{label:'Brave Search',origin:'search',status:'unavailable',detail}]});
  if (!token) return unavailable('Configure the Brave Search key on the server.');
  if (!domain || publicLink('https://' + domain)?.hostname !== domain)
    return unavailable('A public company domain is required.');
  const company = publicLink(linkedin);
  const slug = company && linkedinHost.test(company.hostname) &&
    /^\/company\/([a-z0-9-]{1,100})(?:\/|$)/i.exec(company.pathname)?.[1].toLowerCase();
  const sender = slug || domain.split('.')[0];
  const channels = [], items = [];
  for (const social of [true,false]) {
    const channel = {label:social ? 'LinkedIn posts' : 'Press and appointments', origin:'search'};
    try {
      const q = social ? 'site:linkedin.com "' + sender.replaceAll('-', ' ') + '" posts' :
        '"' + domain + '" appoints OR "joins as" OR "press release" OR announces';
      const params = new URLSearchParams({q, count:'20',freshness:'py',text_decorations:'false',
        result_filter:'web',spellcheck:'false',country:'ALL'});
      const start = Date.now();
      const data = await json(brave + '?' + params, signal, 1024 * 1024, token);
      if (!data || (!Array.isArray(data.web?.results) && !(data.query && !data.web))) throw new Error();
      const matches = (data.web?.results || []).slice(0,20)
        .map(row=>indexed(row,social,domain,sender)).filter(Boolean);
      const results = [...new Map(matches.map(item=>[item.url,item])).values()].slice(0,8);
      items.push(...results);
      const detail = (results.length ? 'Review indexed matches at the source.' : 'No matching indexed results.') +
        (social && !slug ? ' Publisher inferred from domain.' : '');
      channels.push({...channel,status:social && !slug ? 'limited' : 'ok',detail});
      if (social) await delay(Math.max(0,1050 - (Date.now() - start)),undefined,{signal});
    } catch {
      if (!channels.length || !social) channels.push({...channel,status:'unavailable',
        detail:'Search failed. Check the server key, access and quota.'});
      break;
    }
  }
  return {items,channels};
}

export async function discoverExternal({domain,linkedin,boards=[],search=false,signal}) {
  const timeout = AbortSignal.timeout(12000);
  const stop = signal ? AbortSignal.any([signal,timeout]) : timeout;
  stop.throwIfAborted();
  const tasks = [];
  const checked = new Set();
  for (const link of boards.slice(0,100)) {
    const board = boardFor(link);
    if (!board || checked.has(board.api)) continue;
    checked.add(board.api);
    tasks.push(vacancies(board,domain,stop));
    if (checked.size === 2) break;
  }
  if (search === true) tasks.push(web(domain,linkedin,stop));
  const results = await Promise.all(tasks);
  return {items:results.flatMap(r=>r.items), channels:results.flatMap(r=>r.channels)};
}
