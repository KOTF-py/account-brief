import {outsidePanel} from './signals.mjs';
import {decide,kinds,withSignals} from './logic.mjs';
import {ic,e,btn,pretty} from './ui.mjs';

const external=(url,label)=>/^https:\/\//.test(url||'')?`<a class="source" href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(label)} ${ic('ext')}</a>`:'';
const dates=s=>s.date?pretty(s.date):'Undated';
const isRecent=s=>s.date&&Date.now()-Date.parse(s.date)<=180*86400000;
const link=(c,s)=>s.automatic?external(s.url,s.title):`<a class="source" href="#company/${c.id}/sources/${s.id}">${ic('source')}${e(s.title)}</a>`;
const peopleList=people=>people.map(p=>`<article class="person">
 <b>${e(p.name)}</b><small>${e(p.role)}</small>
 ${p.summary?'<p>'+e(p.summary)+'</p>':''}
 <div class="row wrap">${external(p.url,'Company profile')}${external(p.linkedin,'LinkedIn')}${external(p.resume,'CV')}</div>
 </article>`).join('');

export function briefing(w,c,offer,m,stamp,badge){
 const d=decide(withSignals(c,offer,m),offer);
 const pinned=d.evidence.filter(s=>!s.automatic);
 const report=m.report;
 const articles=(report.ids||[]).map(id=>m.items.find(s=>s.id===id)).filter(Boolean);
 const cited=(report.citations||[]).map(id=>articles.find(s=>s.id===id)).filter(Boolean);
 const automatic=report.status==='ready'&&cited.length;
 const saved=c.briefs[offer.id],manual=saved?.stamp===stamp?saved:null;
 const prior=automatic?cited:articles;
 const historical=prior.length&&!prior.some(isRecent);
 const checking=['queued','checking'].includes(m.state);
 const paused=m.state==='paused';
 const incomplete=m.state==='limited'||(paused&&m.last>m.lastSuccess);
 const status={writing:'Writing the brief…',queued:'Analysis queued',paused:'Monitoring paused',off:'Source highlights',
   failed:'Source highlights',sparse:checking?'Checking company sources…':'Source highlights',ready:report.researchOnly?'Research note':'Leadership brief'}[report.status];
 const listings=articles.length&&articles.every(s=>s.origin==='free');
 const headline=automatic?report.thesis||report.summary:manual?.summary||d.priority?.quote||articles[0]?.title;
 const needsSource=incomplete&&!headline&&!d.evidence.length&&!articles.length;
 const message=headline||(checking?'Looking for company news, posts and appointments.':
   incomplete?'We could not finish checking this company’s website.':'No published priority found yet.');
 const coverage=incomplete?`
   ${headline?'<p class="warning">The last check was incomplete. These findings may be out of date.</p>':''}
   <a class="source" href="#company/${c.id}/signals">${paused?'Open Signals to resume checks':'Review sites and retry in Signals'} ${ic('arrow')}</a>`:'';
 const sourceHint=w.model.provider==='none'?'Add a source to see highlights. For automatic briefs, choose a model in Settings.':
   'A brief starts with one detailed company update or two shorter excerpts.';
 const issue=report.status==='failed'?`<p class="warning">The model couldn’t produce a supported brief. Showing original sources. ${btn('models','Model settings','chip','plain')}</p>`:'';
 const note=(title,value,s)=>value?`<div class="item"><h3>${e(title)}</h3><p>${e(value)}</p>${s?link(c,s):''}</div>`:'';
 const context=automatic?report:manual;
 const alt=automatic&&!report.researchOnly&&report.alternative;
 const related=alt?[alt.sourceId,alt.secondId].map(id=>articles.find(s=>s.id===id&&!s.dismissed)).filter(Boolean):[];
 const profiles=m.people||[];
 const recent=articles.some(isRecent);
 const basis={current:'Announced activity',positioning:'Market positioning',historical:'Historical context',external:'Outside reporting',hiring:'Hiring activity',financial:'Financial results'};
 const label=automatic?basis[report.basis]||'Preliminary':listings?'Unverified listing':historical?'Historical context':'';
 const method={pattern:cited.length===1?'Rule-based hypothesis from one source.':'Rule-based hypothesis from the linked sources.',fallback:'A question to investigate from the available material.',model:'Model interpretation of the linked updates.'}[report.method];
 const developments=(report.developments||[]).map(x=>{
   const s=cited.find(v=>v.id===x.id);
   return s?`<div class="development"><small>${e(dates(s))} · ${e(s.publisher||new URL(s.url).hostname)}</small><p>${e(x.text)}</p>${external(s.url,s.title===x.text?'Open source':s.title)}</div>`:'';
 }).join('');
 return `<div class="cols research"><section>
 <article class="focus"><p class="eyebrow">${e(status)}${label?' · '+e(label):''}</p>
 <h2>${e(message)}</h2>
 ${coverage}
 ${method?'<small class="reading">'+e(method)+'</small>':''}
 ${developments?'':automatic?cited.map(s=>external(s.url,dates(s)+' · '+s.title)).join(''):d.priority?link(c,d.priority):articles.length?external(articles[0].url,dates(articles[0])+' · Original source'):''}
 ${listings?'<p>Only listings were found. Check the original and save a dated passage before treating this as a company priority.</p>':
   report.researchReason?'<p>'+e(report.researchReason)+'</p>':historical?'<p>The cited material is older than six months or undated. Current priorities are unconfirmed.</p>':''}
 </article>${issue}
 ${note('The tradeoff',report.pressure)}
 ${developments?'<section class="item"><h3>What the sources show</h3>'+developments+'</section>':''}
 ${alt?`<section class="item"><h3>What may already be covered</h3><p>${e(alt.reason)}</p>
 ${related.map(s=>external(s.url,dates(s)+' · '+s.title)).join('')}
 ${alt.example&&related.length?`<blockquote>${e(alt.example)}</blockquote>`:''}
 <p><b>${e(alt.check)}</b></p><p>${e(alt.caution)}</p></section>`:''}
 ${automatic?note('Where '+offer.name+' could fit',report.implication):''}
 ${automatic&&!offer.profile?.description?btn('edit-offer','Describe your product','edit','plain',offer.id):''}
 ${automatic&&!d.priority?.automatic?note('Stated priority',d.priority?.quote,d.priority):''}
 ${note(d.need?.automatic?'Possible need':'What the company needs',d.need?.quote,d.need)}
 ${note(d.role?.automatic?'Role to verify':'Who leads the work',d.role?.quote,d.role)}
 ${note(d.block?'Restriction':'What to verify',d.block?.quote||(!automatic?context?.question:'')||(!automatic&&articles.length&&!recent?'Has the company published a more recent update on this subject?':''),d.block)}
 ${note('What to watch next',report.watch)}
 ${manual?`<div class="item"><h3>From your saved sources</h3>${automatic?'<p>'+e(manual.summary)+'</p>':''}
 <p>${e(manual.implication)}</p>${d.evidence.filter(s=>manual.citations.includes(s.id)).map(s=>link(c,s)).join('')}</div>`:''}
 <section class="people"><div class="between wrap"><h3>Leadership team</h3>${external(m.linkedin,'Company LinkedIn')}</div>
 ${profiles.length?peopleList(profiles):'<p class="sub">'+(checking?'Checking team pages…':
   incomplete?'Leadership details could not be verified.':'No named leaders found on the pages checked.')+'</p>'}
 </section>
 </section><aside class="right-stack">
 <section class="decision panel">${badge(d)}
 ${needsSource?`<h3>Start with a source</h3>
 <p>Have an announcement or interview? Save a passage that describes what the company is working on.</p>
 ${btn('new-source','Add a source','plus','primary')}`:`<h3>${e(d.block?'Outreach is on hold':d.rank===0?'Review your draft':'Question to explore')}</h3>
 <p>${e(d.block?.quote||report.question||d.reason)}</p>${d.block?link(c,d.block):''}
 <a class="btn primary" href="#company/${c.id}/plan">Open outreach plan ${ic('arrow')}</a>`}</section>
 ${outsidePanel(m,true)}
 <section class="panel originals"><div class="between"><h3>Brief sources</h3><a class="source" href="#company/${c.id}/signals">All signals ${ic('arrow')}</a></div>
 ${articles.slice(0,4).map(s=>`<a class="signal" href="${e(s.url)}" target="_blank" rel="noopener noreferrer"><div>
 <small>${dates(s)} · ${e(kinds[report.assessments?.find(a=>a.id===s.id)?.kind]||new URL(s.url).hostname)}</small><b>${e(s.title)}</b></div></a>`).join('')}
 ${!articles.length&&!d.evidence.length?'<p class="sub">'+e(sourceHint)+'</p>':''}
 ${pinned.length?`<div class="pins"><small>Saved sources</small>${pinned.slice(0,4).map(s=>link(c,s)).join('')}
 ${w.model.provider!=='none'?btn('generate','Summarize saved sources','note','plain'):''}</div>`:''}
 </section>
 </aside></div>`;
}
