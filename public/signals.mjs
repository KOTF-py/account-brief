import {kinds} from './logic.mjs';
import {e,ic,btn,opt,pretty} from './ui.mjs';

const categories = {
  interview:['Podcast appearance','person','Leadership interview'],
  press:['Press release','news','Press release'],blog:['Blog post','note','Company blog'],
  hire:['Appointment','person','News article'],job:['Job posting','bag','Careers page'],
  linkedin:['LinkedIn post','source','LinkedIn post'],news:['News','news','News article'],
  company:['Company page','globe','Other']
};
const labels={watching:'Checking daily',checking:'Checking sources',queued:'Check queued',paused:'Paused',limited:'Check incomplete'};
const clock=t=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(t);
const count=(n,label)=>n+' '+label+(n===1?'':'s');
const anchor=(url,label)=>'<a class="source" href="'+e(url)+'" target="_blank" rel="noopener noreferrer">'+e(label)+ic('ext')+'</a>';
const host=s=>new URL(s.url).hostname.replace(/^www\./,'');
export const scanning=m=>m?.state==='checking'||m?.state==='queued';
export function reviewFields(s,assessment) {
  return {title:s.title,type:categories[s.category][2],date:s.date,url:s.url,quote:s.category==='linkedin'||s.origin==='free'?'':s.excerpt,
    role:assessment?.role||'',kind:assessment?.kind||(['hire','job'].includes(s.category)?'hiring':'context')};
}
export function watchStatus(m){
  if(!m) return 'Loading signals…';
  if(scanning(m))return labels[m.state]+'…';
  return [m.total?count(m.total,'signal'):m.links?m.links+' search '+(m.links===1?'match':'matches'):'No signals',
    m.state==='watching'?'':labels[m.state]].filter(Boolean).join(' · ');
}
export function watchSummary(all) {
  if(!all.length)return '';
  const pending=all.reduce((n,m)=>n+m.total,0), busy=all.filter(scanning).length;
  const paused=all.filter(x=>x.state==='paused').length, failed=all.filter(x=>x.state==='limited').length;
  const links=all.reduce((n,m)=>n+m.links,0);
  const detail=[busy?'Checking '+busy+' now':'',paused?paused+' paused':'',failed?failed+' incomplete':'',
    links?links+' temporary search '+(links===1?'match':'matches'):''].filter(Boolean).join(' · ');
  return `<div class="monitor-summary"><b>${pending?count(pending,'signal'):busy?'Looking for signals':'No signals'}</b>
    ${detail?'<small>'+e(detail)+'</small>':''}</div>`;
}
const buckets={review:'All signals',outside:'Outside coverage',latest:'Last check',saved:'Saved sources',hidden:'Dismissed'};
function bucket(s){return s.source?'saved':s.dismissed?'hidden':'review';}
function story(s,m) {
  const [label,icon]=categories[s.category];
  const old=s.date && Date.now()-Date.parse(s.date)>180*86400000;
  const search=s.origin==='search';
  const a=m.report?.assessments?.find(a=>a.id===s.id);
  const hints=[s.origin==='free'?s.publisher||'Outside coverage':'',s.date?(s.origin==='free'?'Listed ':'')+pretty(s.date):'Date unknown',old?'Over 180 days old':'',
    s.origin==='free'?'Index result':search?'Search result':s.lastSeen!==m.last?(s.category==='job'?'Not seen at last check':'Earlier check'):s.changed===m.last?
      s.changed>s.firstSeen?'Page changed':'New to watchlist':''].filter(Boolean);
  return `<article class="find">
    <div class="row find-meta"><b class="row">${ic(icon)}${e(label)}</b><small>${e(hints.join(' · '))}</small></div>
    <h3><a href="${e(s.url)}" rel="noopener noreferrer" target="_blank">${e(s.title)}</a></h3>
    ${s.excerpt?'<p>'+e(s.excerpt)+'</p>':''}
    ${a?'<p class="interpret"><b>'+e(kinds[a.kind])+'</b> '+e(a.reason)+'</p>':m.report?.ids?.includes(s.id)?'<small>In brief sources</small>':''}
    <div class="between wrap">${anchor(s.url,host(s))}
    ${search?'<small>Temporary result</small>':s.source?`<a class="source" href="#company/${m.id}/sources/${s.source}">View source ${ic('arrow')}</a>`:
      s.dismissed?btn('restore','Restore','reset','',s.id):`<div class="row">${btn('dismiss','Dismiss','','plain',s.id)}${btn('pin-signal','Pin source','bookmark','',s.id)}</div>`}
    </div>
  </article>`;
}
export function signalList(m,filter) {
  const inBucket=(s,v)=>v==='outside'?s.origin==='free'&&!s.dismissed:v==='review'?!s.dismissed:v==='latest'?!s.dismissed&&s.changed===m.last:bucket(s)===v;
  const group=m.items.filter(s=>inBucket(s,filter.bucket));
  const showing=group.filter(s=>!filter.category||s.category===filter.category);
  const counts=Object.entries(buckets).map(([v,label])=>opt(v,label+' ('+m.items.filter(s=>inBucket(s,v)).length+')',filter.bucket)).join('');
  let empty=['No signals yet','New links appear here when the next check finds them.'];
  if(group.length) empty=['No matches for this filter','Choose another source type to see more.'];
  else if(filter.bucket==='outside') empty=['No outside matches',m.free?'Public indexes may have limited coverage.':'Enable free search to check public indexes.'];
  else if(filter.bucket==='latest') empty=['No changes at the last check','Select “All signals” for earlier signals.'];
  else if(filter.bucket==='hidden') empty=['No dismissed signals','You can restore a dismissed result here.'];
  else if(filter.bucket==='saved') empty=['No saved sources','Pin a signal to keep it in Sources.'];
  else if(scanning(m)) empty=['Looking for public updates','You can leave this page. The check will continue on your server.'];
  else if(m.state==='paused') empty=['Checks are paused','Resume monitoring to check for new publications.'];
  else if(m.state==='limited') empty=['The check was incomplete','Check which sites were available or add a source manually.'];
  else if(m.items.length) empty=['No other signals','Use the filter to see saved or dismissed signals.'];
  return `<div class="row find-filter">
    <select id="inbox" aria-label="Signal status">${counts}</select>
    <select id="category" aria-label="Signal type">${opt('','All types',filter.category)}${Object.entries(categories).map(([v,[label]])=>opt(v,label,filter.category)).join('')}</select>
    </div>
    ${showing.map(s=>story(s,m)).join('')||`<div class="empty"><h3>${e(empty[0])}</h3><p>${e(empty[1])}</p>${group.length?btn('clear-type','Show all types','reset'):''}</div>`}`;
}
export function signals(m,filter) {
  const paused=m.state==='paused';
  
  const checked=m.last?'Last check '+clock(m.last):'Waiting for first check';
  const ready=m.next && !scanning(m)?'Next check '+clock(m.next):'';
  return `<div class="monitor-bar between wrap">
    <div><b class="row"><i class="monitor-dot ${m.state}"></i>${labels[m.state]}</b>
    <small>${e([checked,ready].filter(Boolean).join(' · '))}</small></div>
    <div class="row">
      ${paused?btn('resume','Resume checks','reset'):btn('pause','Pause','pause','plain')+(scanning(m)?'':btn('check','Check now','reset'))}
    </div>
  </div>
  <div class="cols discovery">
    <section><div class="between wrap"><h2>Signals</h2><small>${m.added?m.added+' new at last check':''}</small></div>
    <div id="finds">${signalList(m,filter)}</div></section>
    <aside class="right-stack">
    ${outsidePanel(m)}
    <section class="panel coverage"><h3>Sites checked</h3>
    ${m.channels.map(x=>`<div class="channel ${x.status}">${ic(x.status==='ok'?'check':x.status==='limited'?'help':'close')}
      <div>${x.url?anchor(x.url,x.label):'<b>'+e(x.label)+'</b>'}<small>${e(x.detail)}</small></div></div>`).join('')||
      '<p class="sub">We look for newsrooms, blogs, feeds and careers pages linked to this domain.</p>'}
    </section>
    ${m.search?btn('search-off','Disable legacy Brave Search','',''):m.configured?'<details><summary>Additional paid search</summary>'+btn('ask-search','Configure Brave Search','search')+'</details>':''}
    </aside>
  </div>`;
}


export function outsidePanel(m,compact=false){
 const f=m.free;
 return `<section class="panel outside">
   <div class="between"><h3>Outside coverage</h3>${m.outsideBusy?'<small>Checking…</small>':''}</div>
   ${!f?`<p class="sub">Find press coverage, podcast appearances and public LinkedIn posts. No key required.</p>
    ${m.state==='paused'?'<small>Resume monitoring to enable search.</small>':btn('outside','Set up free search','search')}`:
    `${!m.outsideBusy?`<p class="sub">${f.count} matching links${f.last?' · '+clock(f.last):''}</p>`:''}
    ${compact?m.items.filter(x=>x.origin==='free'&&!x.dismissed).slice(0,3).map(x=>`<a class="signal" href="${e(x.url)}" target="_blank" rel="noopener noreferrer"><div><small>${e(x.publisher)}</small><b>${e(x.title)}</b></div></a>`).join('')+
    `<a class="source" href="#company/${m.id}/signals">Search coverage ${ic('arrow')}</a>`:
    f.channels.map(x=>`<div class="channel ${x.status}">${ic(x.status==='ok'?'check':'help')}<div><b>${e(x.label)}</b><small>${e(x.detail)}</small></div></div>`).join('')+
     (m.state==='paused'?'<p class="sub">Checks paused.</p>':f.next?'<p class="sub">Next search '+clock(f.next)+'</p>':'')+
     btn('free-off','Turn off and remove matches','','plain')}`}
   </section>`;
}
