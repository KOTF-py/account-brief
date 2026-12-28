import { attributes, plain } from './article.mjs';

// Only explicit first-party links to team pages and their public bio pages.
// Never interpret a press article, vacancy or author page as a staff directory.
export function profileRoute(url) {
  if (url.search) return;
  const path = url.pathname.toLowerCase().replace(/\.html?$|\/$/,'').replace(/^\/[a-z]{2}(?:-[a-z]{2})?\//,'/');
  if (/^\/(?:company\/)?(?:about(?:-us)?|company|who-we-are|a-propos|qui-sommes-nous)$/.test(path)) return 'about';
  if (/^\/company\/[a-z][a-z-]{2,100}-bio$/.test(path)) return 'bio';
  const route=path.match(/^\/(?:(?:our-company|company|about(?:-us)?|who-we-are|a-propos)\/)?(?:our-|executive-|management-|leadership-)?(?:team|leadership|executives|management|founders|equipe|direction|dirigeants)(?:\/([a-z][a-z0-9-]{2,100}))?$/);
  if (route) return route[1] ? 'bio' : 'team';
}

const title = /^(?:(?:interim|acting|group|global|executive|senior|co[- ]?)\s*)?(?:c(?:[eofimtrpds]|is|hr)o|chief [\p{L} &-]{1,50}officer|president|founder|chair(?:man|woman|person)?|(?:vice[- ]president|[es]?vp|head of|managing director|director of|general manager)|direct(?:eur|rice)|président(?:e)?|fondateur|fondatrice|pdg)\b/iu;
const foreign = /\b(?:former|ex-|retired|investor|advisor|partner at|at|chez|of [a-z]+ inc|previously|board of|founder of|CEO of|CTO of)\b/i;
const name = /^(?:(?:Dr|Prof)\.? )?[\p{Lu}][\p{L}\p{M}.'’\-]+(?: (?:[\p{Lu}][\p{L}\p{M}.'’\-]*|van|de|du|von|del|der|da|al|bin)){1,5}$/u;
const disallowed = /\b(?:team|leadership|executives?|founders?|directors?|investors?|board|our|company|officers?|advisors?|contact|meet|about|profiles?|linkedin|learn|more|download|view|bio|cv|resume|vitae)\b/i;
const personal = /@|https?:|www\.|\d[\s().+-]*\d[\s().+-]*\d[\s().+-]*\d[\s().+-]*\d|\b(?:resides|lives|spouse|family|born|children|married|hobbies)\b/i;
const career = /\b(?:leads?|joined|founded|built|managed|appointed|served|spent|previously|oversees|responsible|career|experience|dirige|fondé|rejoint|auparavant)\b/i;

function biography(text) {
  if (!text || text.length < 36 || !career.test(text) || personal.test(text)) return '';
  const end = text.match(/^.{36,360}?[.!?](?=\s|$)/u)?.[0];
  return end || (text.length <= 360 ? text : '');
}

// Record outbound links only. Do not fetch social profiles or download files.
function reference(raw, label, base, domain) {
  if (!raw || typeof raw!=='string' || raw.length>1000 || /[\\\p{Cc}]/u.test(raw)) return;
  const u = URL.parse(plain(raw),base);
  if (!u || u.protocol!=='https:' || u.port || u.username || u.password) return;
  if (/^(?:www\.|[a-z]{2}\.)?linkedin\.com$/.test(u.hostname) &&
      /^\/in\/[\p{L}\d_.-]+\/?$/iu.test(u.pathname)) return {linkedin:u.origin+u.pathname};
  if (u.search || u.hash || !(u.hostname===domain || u.hostname.endsWith('.'+domain)) ||
      !/^\/[\p{L}\d_./-]+$/u.test(u.pathname) || /\/(?:auth|private|users?|login|account|admin|apply|delete|internal|logout)\b/i.test(u.pathname)) return;
  if (/(?:^|[ /_.-])(?:cv|r[eé]sum[eé]|curriculum[- ]vitae)(?:$|[ /_.-])/iu.test(label+' '+u.pathname) &&
      (/\.(?:pdf|html?)$/i.test(u.pathname) || !/\.[^/]+$/.test(u.pathname))) return {resume:u.href};
}

function store(people, candidate, base, refs, summary) {
  const [who,role] = candidate;
  const employer=base.hostname.split('.');
  if (!who || who.length>80 || !name.test(who) || disallowed.test(who) || title.test(who) ||
      !role || role.length>100 || !title.test(role) || foreign.test(role) || /[<>@!?/:;]|\d{4}/.test(role)) return;
  if (role.split(',').slice(1).some(t=>!title.test(t.trim()) && !employer.includes(t.trim().toLowerCase()))) return;
  const key=who.toLowerCase();
  const previous = people.get(key);
  if (!previous && people.size>=12) return;
  const record={name:who,role,url:base.href,linkedin:'',summary:biography(summary),resume:''};
  for (const kind of ['linkedin','resume']) {
    const links = [...new Set(refs.map(ref=>ref[kind]).filter(Boolean))];
    if (links.length===1) record[kind]=links[0];
  }
  // Prefer one coherent record over combining namesakes across pages.
  const score = p=>Number(!!p.linkedin)+Number(!!p.summary)+Number(!!p.resume);
  if (!previous || score(previous)<score(record)) people.set(key,record);
}

// Conservatively read organization records only. Article bylines, comments,
// testimonials and arbitrary Person objects elsewhere are not staff evidence.
function structured(people, raw, base, domain, route) {
  let parsed;
  try { parsed=JSON.parse(raw); } catch { return; }
  const many = x=>Array.isArray(x)?x.slice(0,40):[x];
  function person(p, fallback) {
    if (p?.['@type']!=='Person' || typeof p.name!=='string') return;
    const role=typeof p.jobTitle==='string'?p.jobTitle:fallback;
    if (!role) return;
    const refs=[p.url,...many(p.sameAs)].map(u=>reference(u,'',base,domain)).filter(Boolean);
    store(people,[plain(p.name),plain(role)],base,refs,typeof p.description==='string'?plain(p.description):'');
  }
  for (const obj of many(parsed?.['@graph'] || parsed)) {
    if (obj?.['@type']==='Person' && (route==='bio' || route==='team')) person(obj);
    if (!['Organization','Corporation'].includes(obj?.['@type'])) continue;
    if (obj.url) {
      const org=typeof obj.url==='string' && URL.parse(obj.url,base);
      if (!org || !(org.hostname===domain || org.hostname.endsWith('.'+domain))) continue;
    }
    for (const k of ['founder','founders','employee','employees']) {
      for (const p of many(obj[k])) person(p,k.startsWith('founder')?'Founder':'');
    }
  }
}

const ignored = /^(?:script|style|template|svg|textarea|iframe|aside|nav|footer|form|noscript)$/;
const containers = /^(?:main|article|section|figure|a|div|li|h[1-6])$/;
const outsiders = /customer(?!_+name|_attribution)|client|advisor|investor|testimonial|partner|shareholder|authorInfo|board (?:members?|of directors)|alumni/i;
const team = /team|founder|leadership|executives|management|équipe|equipe|direction|dirigeants/i;
const teamTitle = /^(?:(?:meet|about|our|the|notre|executive|management|leadership|senior) )*(?:team|people|founders?|leadership|executives?|management|équipe|direction|dirigeants)\b/i;

export function collectPeople(people, html, base, domain, route) {
  const stack=[];
  let skip='', scope=['team','bio'].includes(route), other=false, scripts=0;
  const body='<main>'+html.replace(/<!--[^]*?(?:-->|$)/g,' ')+'</main>';
  for (const token of body.matchAll(/<[^<>]{1,8192}>|[^<]+/g)) {
    const part=token[0];
    const parent=stack.at(-1);
    if (part[0]!=='<') {
      if (!skip && parent && parent.text.length<=8) {
        const s=plain(part);
        if (s) parent.text.push(s.slice(0,800));
      }
      continue;
    }
    const tag=part.match(/^<\/?([\w-]+)/)?.[1]?.toLowerCase(), close=part[1]==='/';
    if (!tag) continue;
    if (skip) {
      if (close && tag===skip) skip='';
      continue;
    }
    if (!close && !part.endsWith('/>') && ignored.test(tag)) {
      if (tag==='script' && scripts<8 && attributes(part).type?.toLowerCase()==='application/ld+json') {
        scripts++;
        const raw=body.slice(token.index+part.length,token.index+part.length+64000).split(/<\/script\s*>/i)[0];
        structured(people,raw,base,domain,route);
      }
      skip=tag;
      continue;
    }
    if (!containers.test(tag) || part.endsWith('/>')) continue;
    if (!close) {
      if (stack.length>=60) return;
      const a=attributes(part);
      const classes=(a.class||'')+' '+(a.id||'');
      stack.push({tag,text:[],refs:[],staff:parent?.staff || team.test(classes),person:/schema\.org\/Person$/.test(a.itemtype||''),
        other:parent?.other || outsiders.test(classes),href:tag==='a' && !/\b(?:nofollow|ugc|sponsored)\b/i.test(a.rel)?a.href:''});
      continue;
    }
    if (tag!==parent?.tag) continue;
    const row=stack.pop();
    const lines=row.text;
    if (/^h[12]$/.test(tag)) {
      const h=lines.join(' ');
      if (outsiders.test(h)) other=true;
      else if (teamTitle.test(h)) { scope=true; other=false; }
    }
    const ref=reference(row.href,lines.join(' '),base,domain);
    if (ref) row.refs.push(ref);
    if (!row.other && !other && (scope || row.staff) && (lines.length<=8 || row.person) && (tag!=='main' || route==='bio')) {
      const pair=lines[0]?.split(/(?:, | [|\u2013\u2014-] )/);
      const candidate=pair?.length===2?pair:lines;
      const later=lines.slice(pair?.length===2?1:2);
      // Do not assign a sibling's social or CV link to a preceding leader.
      if (row.person || later.every(t=>!title.test(t) && (!name.test(t.split(/(?:, | [|\u2013\u2014-] )/)[0]) || disallowed.test(t)))) {
        store(people,candidate,base,row.refs,later.find(t=>biography(t)));
      }
    }
    const ancestor=stack.at(-1);
    if (ancestor && !row.other && !other && ancestor.refs.length<=6) {
      if (ancestor.text.length<=8) ancestor.text.push(...lines.slice(0,9));
      ancestor.refs.push(...row.refs);
    }
  }
}
