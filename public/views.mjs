import {watchStatus} from './signals.mjs';
import {decide,kinds,order,newest} from './logic.mjs';
import {ic,e,btn,submit,alertBox,opt,area,companyIcon,license,brand,pretty,provider} from './ui.mjs';

export const badge=d=>`<span class="badge b${d.rank}">${ic(['check','search','clock','pause'][d.rank])}${d.status}</span>`;
const dotJoin=(...args)=>args.filter(Boolean).map(e).join(' · ');
const excerpt=(s,n=180)=>s.length<=n?e(s):e(s.slice(0,n).replace(/\s+\S*$/,'')||s.slice(0,n))+'…';
const linkTo=(s,label)=>`<a class="source" href="#company/${s.company}/sources/${s.id}">${ic('source')}${e(label||s.title)}</a>`;
const ref=(c,s,label)=>s.automatic?external(s):linkTo({...s,company:c.id},label);
const external=s=>s.url?`<a class="source" target="_blank" rel="noopener noreferrer" href="${e(s.url)}">${ic('ext')}${e(new URL(s.url).hostname)}</a>`:'<small>No public link</small>';
const currentOffer=(w,id)=>w.offers.find(o=>o.id===id);
export function shell(w,o,view,content) {
 const nav=(href,label,active)=>`<a href="#${href}" ${active?'aria-current="page"':''}>${e(label)}</a>`;
 return `<a class="skip" href="#main">Skip to content</a><header class="top">
 <a href="#watchlist" aria-label="Scabera home">${brand}</a>
 <nav aria-label="Workspace">${nav('watchlist','Watchlist',view==='watchlist'||view==='company')}
 ${nav('product','Product',view==='product')}
 ${nav('plans','Saved plans',view==='plans')}
 ${nav('settings','Settings',view==='settings')}</nav>
 <div class="offer-line"><label for="active-offer">Your offer</label>
 <select id="active-offer">${w.offers.map(v=>opt(v.id,v.name,w.activeOffer)).join('')}</select>
 <button class="icon" data-act="new-offer" title="Add another offer" aria-label="Add another offer">${ic('plus')}</button></div>
 <button aria-label="Sign out" title="Sign out" class="icon" data-act="logout">${ic('exit')}</button></header>
 <main id="main" class="workspace" tabindex="-1">${content}</main>
 <footer><span>${license}</span></footer>`;
}
export function watchlist(w,filter) {
 const n=w.companies.length;
 return `<div class="page-head"><div><h1 tabindex="-1">Watchlist</h1>${n?'<div id="monitor-summary" role="status"></div>':''}</div>
 ${n?btn('add-companies','Add companies','plus','primary'):''}</div>
 ${!n?`<section class="empty"><h2>Add your first company</h2><p>Paste a domain or upload a CSV to start checking for updates.</p>
 ${btn('add-companies','Add companies','plus','primary')}</section>`:`
 <div class="tools"><label class="search">${ic('search')}<input id="filter" type="search" aria-label="Search companies" placeholder="Search companies or markets" value="${e(filter.q)}"></label>
 <select id="decision" aria-label="Filter by status">${opt('','All statuses',filter.status)}${order.map(d=>opt(d,d,filter.status)).join('')}</select>
 <small id="count" role="status"></small></div>
 <div id="results"></div>`}`;
}
export function watchRows(w,o,filter,monitors=new Map()) {
 const q=filter.q.trim().toLowerCase();
 const rows=w.companies.map(c=>{
   const report=monitors.get(c.id)?.report;
   return {c,d:{...decide(c,o),...(report?.offerId===o.id?report.outreach:{})}};
 })
 .filter(({c,d})=>(!q||[c.name,c.domain,c.region].join(' ').toLowerCase().includes(q))&&(!filter.status||filter.status===d.status))
 .sort((a,b)=>a.d.rank-b.d.rank||b.d.evidence.length-a.d.evidence.length||a.c.name.localeCompare(b.c.name));
 return {count:rows.length,html:rows.length?`<div class="watch-table"><div class="table-head"><span>Company</span><span>Signals</span><span>Brief</span><span>Outreach</span></div>
 ${rows.map(({c,d})=>`<a href="#company/${c.id}/brief" class="watch-row">
 <div class="identity">${companyIcon(c)}<div><b>${e(c.name)}</b><small>${dotJoin(c.domain,c.region)}</small></div></div>
 <div class="next"><b>${e(watchStatus(monitors.get(c.id)))}</b><small>${monitors.get(c.id)?.title?excerpt(monitors.get(c.id).title,85):e(d.title)}</small></div>
 <div class="signal-count">${briefStatus(monitors.get(c.id)?.report,d)}</div>
 ${badge(d)}${ic('chev')}</a>`).join('')}</div>`:
 `<section class="empty"><h2>No companies match</h2>${btn('reset-filter','Clear filters','reset')}</section>`};
}

function briefStatus(r,d){
  if(r?.status==='ready')return '<b>'+(r.researchOnly?'Research note':'Ready')+'</b><small>'+r.count+(r.count===1?' signal':' signals')+'</small>';
 if(['queued','writing'].includes(r?.status))return '<small>Updating…</small>';
 return r?.count||d.evidence.length?'Highlights':'<small>Waiting for sources</small>';
}

export function companyView(w,c,o,tab,sid,stamp,draft,context=c) {
 const d=decide(context,o), old=c.briefs[o.id], ai=old?.stamp===(context.manualStamp??stamp)?old:null;
 const prefix='#company/'+c.id+'/';
 const nav=(v,label)=>`<a href="${prefix+v}" ${v===tab?'aria-current="page"':''}>${e(label)}</a>`;
 return `<a href="#watchlist" class="back">${ic('back')} Watchlist</a>
 <div class="page-head company-head"><div class="identity">${companyIcon(c)}<div><h1 tabindex="-1">${e(c.name)}</h1>
 <small>${dotJoin(c.domain,c.region)}</small></div></div>
 <div class="row wrap">${btn('edit-company','Edit','edit','plain') }${btn('new-source','Add source','plus','primary')}</div></div>
 <nav class="tabs" aria-label="Company views">${nav('brief','Leadership brief')}${nav('signals','Signals')}${nav('sources','Sources'+(c.sources.length?' '+c.sources.length:''))}${nav('plan','Outreach plan')}</nav>
 ${tab==='signals'?'<div id="monitor" aria-live="polite"><p class="loading">Loading signals…</p></div>':tab==='brief'?'<div id="briefing"><p class="loading">Opening brief…</p></div>':tab==='sources'?sources(w,c,o,sid):plan(context,o,d,ai,draft)}`;
}

export function product(o){
 const section=(title,value)=>value?`<div class="item"><h3>${e(title)}</h3><p>${e(value)}</p></div>`:'';
 return `<div class="page-head"><h1 tabindex="-1">${e(o.name)}</h1>${btn('edit-offer','Edit product','edit','primary',o.id)}</div>
 <div class="cols product"><section><h2>Product details</h2>
 ${section('Website',o.profile?.website)}
 ${section('Problem you solve',o.profile?.description)}
 ${section('Market',o.market)}${section('Buyers',o.roles)}${section('Known alternatives',o.profile?.alternatives)}
 ${section('Exclusions',o.exclusions)}${section('Upcoming event',o.event)}
 ${!o.profile&&!o.market&&!o.roles?'<p>Add your website or describe what your product does and who buys it.</p>':''}</section>
 <section class="alternatives"><h2>Possible competitors</h2><div id="competitors" aria-live="polite"></div></section></div>`;
}

export function competitors(w,r){
 const messages={off:'Turn on automatic analysis to get suggestions.',sparse:'Add a product description, website or buyer and market to get suggestions.',failed:'Could not get suggestions. Check the selected model.',ready:'No clear alternatives found. Add details about how customers use the product.',queued:'Waiting for the model…',writing:'Comparing products…'};
 const enabled=w.offers.find(o=>o.id===w.activeOffer).checkSites;
 const control=`<label class="tick verify"><input id="verification" type="checkbox" ${enabled?'checked':''}><span>Check suggested competitors automatically<small>Visits your product site and up to three suggested websites. Only direct comparisons count as confirmed.</small></span></label>`;
 if(r.covered)return control+'<p>Your known competitors already cover this reference list. Edit the product and choose Read site to inspect the original comparison links.</p>';
 if(!r.items?.length)return control+'<p>'+e(messages[r.status])+'</p>'+(['off','failed'].includes(r.status)?btn('models','Model settings','chip'):'');
 const labels={comparison:'Direct comparison',overlap:'Shared use case',identity:'Company found',mismatch:'Name mismatch',unavailable:'Could not verify'};
 const unresolved=r.checkFailed||r.items.some(x=>x.verification?.status==='unavailable');
 const last=r.checkedAt?new Date(r.checkedAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
 const retry=enabled&&!r.checking&&r.stamp?`<div class="between wrap recheck"><small>${last?'Last check '+e(last):'Website verification'}${unresolved?' · Unavailable sites retry in 24 hours.':''}</small>${btn('retry-checks','Check again','','',r.stamp)}</div>`:'';
 return control+retry+(r.checking?'<small>Checking public websites…</small>':r.checkFailed?'<small>Check failed. Earlier results are shown when available.</small>':'')+r.items.map(x=>{
   const c=w.companies.find(c=>c.domain===x.domain), v=x.verification;
   return `<article class="item"><div class="between wrap"><h3>${e(x.name)}</h3><small class="${x.verified?'confirmed':''}">${e(labels[v?.status]||(x.basis==='reference'?'Workflow match':'Model suggestion'))}</small></div>
   <small>${e(x.domain)}${x.basis==='reference'?' · From the product reference list':''}</small><p>${e(v?.reason||x.reason)}</p>
   ${v?.sources?.map(s=>`<a class="source" href="${e(s.url)}" target="_blank" rel="noopener noreferrer">${e(s.title)} ${ic('ext')}</a>`).join('')||''}
   ${c?`<a class="source" href="#company/${c.id}/brief">On watchlist ${ic('arrow')}</a>`:v?.status==='mismatch'?'':btn('track','Add to watchlist','plus','',x.domain)}</article>`;
 }).join('');
}
function sources(w,c,o,sid) {
 const list=[...c.sources].sort(newest), s=list.find(x=>x.id===sid)||list[0];
 if(!s) return `<section class="empty"><h2>No saved sources</h2><p>Pin a signal or add a source here. The brief already uses public signals.</p>${btn('new-source','Add source','plus')}</section>`;
 return `<div class="cols evidence"><div class="panel signals">${list.map(v=>`<a href="#company/${c.id}/sources/${v.id}" class="signal" ${s.id===v.id?'aria-current="true"':''}>
 ${ic(v.kind==='block'?'pause':'news')}<div><small>${dotJoin(pretty(v.date),v.type)}</small><b>${e(v.title)}</b>
 <small>${v.excluded?(v.kind==='block'?'Resolved':'Excluded'):v.offerId&&v.offerId!==o.id?'Another offer':kinds[v.kind]}</small></div></a>`).join('')}</div>
 <section class="panel inspect"><p class="eyebrow">${e(kinds[s.kind])} · ${e(s.type)}</p>
 <h2>${e(s.title)}</h2><p class="sub">${dotJoin(pretty(s.date),s.offerId?currentOffer(w,s.offerId)?.name:'All offers')}</p>
 <blockquote>${e(s.quote)}</blockquote>${external(s)}
 ${s.role?`<p>Role · ${e(s.role)}</p>`:''}
 <div class="row wrap rule">${btn('edit-source','Edit','edit','',s.id)}
 ${btn('toggle',s.kind==='block'?(s.excluded?'Reopen restriction':'Resolve restriction'):s.excluded?'Restore to brief':'Exclude from brief','','plain',s.id)}</div>
 <a href="#company/${c.id}/brief" class="source">Open leadership brief ${ic('arrow')}</a></section></div>`;
}

function plan(c,o,d,ai,draft){
 const a=c.approach||{}, ready=d.rank===0, hold=d.rank===3;
 const manual=ready||(!a.researchOnly&&a.draft)?ai:null;
 const message=draft?.body??(manual?.draft||a.draft||manual?.question||'');
 const section=(title,value)=>value?`<div><h3>${e(title)}</h3><p>${e(value)}</p></div>`:'';
 return `<div class="cols plan">
 <section class="plan-guide">${badge(d)}
 <h2>${hold?'Outreach is on hold':ready?'Prepare the conversation':a.draft&&!a.researchOnly?'Explore the fit':'Research the account'}</h2>
 ${hold?`<p>${e(d.block.quote)}</p>${ref(c,d.block)}`:''}
 ${a.trigger?`<div><h3>Why this company</h3><p>${e(a.trigger)}</p>
 ${a.anchorURL?external({url:a.anchorURL}):''}${a.historical?'<small>Historical context. Check whether it still matters.</small>':''}</div>`:''}
 ${section(d.role?'Role named in the source':'Audience to test',a.role)}
 ${d.role?ref(c,d.role):''}
 ${section('Possible angle',a.reason||d.need?.quote)}
 ${section('How to test the fit',a.fit)}
 ${a.objection&&!a.researchOnly?`<div><h3>Existing approach</h3><p>${e(a.objection)}</p>
 ${(a.prior||[]).map(s=>`<a class="source" href="${e(s.url)}" target="_blank" rel="noopener noreferrer">${e(s.title)} ${ic('ext')}</a>`).join('')}</div>`:''}
 ${a.trigger&&!a.researchOnly?section('What to prepare',a.asset):''}
 ${section('When to follow up',a.next)}
 ${section('Exclusions',o.exclusions)}
 <a class="source" href="#company/${c.id}/brief">Read the leadership brief ${ic('arrow')}</a></section>
 ${hold?`<section class="focus"><h2>Review the restriction</h2><p>No message will be drafted while this restriction applies.</p>
 <a class="btn" href="#company/${c.id}/sources/${d.block.id}">Review restriction ${ic('arrow')}</a></section>`:
 !message?`<section class="panel inspect"><h2>Research question</h2><p>${e(a.question)}</p><p>${e(d.reason)}</p>
 <a class="btn" href="#company/${c.id}/signals">Find a source ${ic('arrow')}</a></section>`:
 `<form id="plan" class="panel stack">
 <h2>${ready?'Outreach draft':a.researchOnly?'Research note':'Exploratory draft'}</h2>
 ${!ready?`<p class="sub">Research only. ${e(d.reason)}</p>`:'<small>Check the source, role and wording before saving.</small>'}
 ${area('body',a.researchOnly?'What to verify':'Message for review',message,'',5000,9,'required')}
 ${o.event?`<label class="tick"><input name="event" type="checkbox" ${draft?.event?'checked':''}><span>Include the event in my notes<br><small>${e(o.event)}. Attendance is unconfirmed.</small></span></label>`:''}
 ${ready?'<label class="tick"><input required type="checkbox" name="confirm"><span>I checked the sources, role and exclusions and removed unsupported claims.</span></label>':''}
 <div id="plan-updates" class="sub" role="status"></div>
 ${alertBox}${submit(ready?'Save reviewed plan':'Save working plan','bookmark')}<small>Saved privately. Nothing is sent.</small>
 </form>`}</div>`;
}

export function plans(w) {
 const all=w.companies.flatMap(c=>c.plans.map(p=>({p,c}))).sort((a,b)=>newest(a.p,b.p));
 return `<div class="page-head"><h1 tabindex="-1">Saved plans</h1></div>
 ${!all.length?`<section class="empty"><h2>No plans saved yet</h2><p>Open a company’s outreach plan to review and save a draft.</p><a class="btn" href="#watchlist">Open watchlist</a></section>`:
 `<div class="panel saved">${all.map(({p,c})=>`<div class="between wrap"><a href="#company/${c.id}/brief" class="identity">${companyIcon(c)}<div><b>${e(c.name)}</b><small>${dotJoin(p.offer,pretty(p.date),p.body.includes('Working plan. Research only.')?'Working plan':'Reviewed')}</small></div></a>
 ${btn('saved','View plan','file','',c.id+'/'+p.id)}</div>`).join('')}</div>`}`;
}

export function settings(w,email){
 return `<div class="page-head"><div><h1 tabindex="-1">Workspace settings</h1><p>${e(email)}</p></div></div>
 <div class="cols"><div class="panel settings"><div class="between"><h2>Offers</h2>${btn('new-offer','Add offer','plus')}</div>
 ${w.offers.map(o=>`<div class="between"><div><b>${e(o.name)}</b><small>${dotJoin(o.market,o.roles)}</small></div>${btn('edit-offer','Edit','edit','plain',o.id)}</div>`).join('')}</div>
 <aside class="right-stack"><section class="panel inspect"><h2>Analysis</h2><p>${dotJoin(provider(w.model.provider),w.model.model)}</p>
 ${btn('models','Model settings','chip')}</section>
 <div class="panel inspect"><h3>${e(w.name)}</h3>${btn('rename','Rename workspace','edit','plain')}
 <p>For business licensing, connectors or deployment, contact <a href="mailto:reda@scabera.com">reda@scabera.com</a>.</p></div></aside></div>`;
}
