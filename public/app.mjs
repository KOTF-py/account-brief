import {signals,signalList,watchSummary,reviewFields,scanning} from './signals.mjs';
import {id,parseCompanies,domainOf,decide,fingerprint,planRevision,notes,today} from './logic.mjs';
import {e,ic,btn,area,text,alertBox,entry,wizard,modal,offerFields,companiesFields,sourceFields,modelFields,modelDetail,provider} from './ui.mjs';
import {planningContext,approachNotes} from './outreach.mjs';
import {briefing} from './briefing.mjs';
import {shell,watchlist,watchRows,companyView,plans,settings,product,competitors,badge} from './views.mjs';

const $=s=>document.querySelector(s), root=$('#app'), dialog=$('#dialog');
let auth,w,models,epoch=0,step=0,context={},page={},busy=false,timer;
let pendingLink;
const filter={q:'',status:''}, drafts=new Map();
const setup={name:'My workspace',offer:{id:id()},companies:[],lines:'',model:{provider:'none',model:''}};
let setupDirty=false;
function markSetupDirty(){
 if(setupDirty)return;
 setupDirty=true;
 window.addEventListener('beforeunload',warnUnsavedSetup);
}
function warnUnsavedSetup(event){
 if(w||!$('#onboard'))return;
 event.preventDefault();
 event.returnValue=true;
}
const first=(array,key)=>array.find(x=>x.id===key);
const fields=form=>Object.fromEntries(new FormData(form));
const offer=()=>first(w.offers,w.activeOffer);
const company=()=>first(w.companies,page.cid);
const activeForm=()=>dialog.open?dialog.querySelector('form'):root.querySelector('form');

async function api(path,body,method=body?'POST':'GET'){
 const r=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},credentials:'same-origin',cache:'no-store',body:body?JSON.stringify(body):undefined});
 const data=await r.json().catch(()=>({error:'The server did not return valid data.'}));
 if(!r.ok||data.error){
   if(r.status===401 && auth?.authenticated){ location.reload(); return; }
   throw new Error(data.error||'Please try again.');
 }
 return data;
}
function notice(message){
 clearTimeout(timer);
 $('#notice').textContent=message;
 timer=setTimeout(()=>{$('#notice').textContent='';},4400);
}
function showError(message) {
 const box=activeForm()?.querySelector('.error');
 if(!box) return notice(message);
 box.hidden=false;
 box.textContent=message;
 box.focus();
}
async function run(fn,trigger){
 if(busy) return;
 busy=true;
 const startedAt=location.hash;
 pendingLink=null;
 const form=activeForm(), msg=form?.querySelector('.error');
 if(msg) msg.hidden=true;
 const original=trigger?.innerHTML;
 const label=({'generate':'Generating…','article':'Reading…','read-product':'Reading…','test-model':'Testing…'})[trigger?.dataset.act];
 if(trigger){
   trigger.setAttribute('aria-busy','true');
   if(label||form?.id==='generate') trigger.textContent=label||'Generating…';
 }
 try {
   await fn();
   // A quick click on another tab while a save is in flight should still
   // open it. A failed save, a dialog or an explicit redirect takes priority.
   if(pendingLink&&location.hash===startedAt&&!dialog.open)location.hash=pendingLink;
 }
 catch(error){showError(error.name==='TypeError'?'Could not complete the request. Check the connection and try again.':error.message);}
 finally{
   if(trigger?.isConnected){
     trigger.removeAttribute('aria-busy');
     if(original!==undefined && (label||form?.id==='generate'))trigger.innerHTML=original;
   }
   pendingLink=null;
   busy=false;
 }
}
function hideDialog(){if(dialog.open)dialog.close();dialog.replaceChildren();context={};}
function show(title,html,action='',formId='edit',ctx={}){
 context=ctx;
 dialog.innerHTML=modal(title,html,action,formId);
 dialog.showModal();
 const initial=dialog.querySelector('input:not([type="file"]),textarea');
 if(initial && initial.type!=='radio')initial.focus({preventScroll:true});
 dialog.scrollTop=0;
}
function go(hash){
 if(location.hash==='#'+hash) return draw();
 location.hash=hash;
}
async function save(update){
 const next=structuredClone(w);
 update(next);
 const result=await api('workspace',next,'PUT');
 w=result.workspace;
}
async function finish(update,message,hash){
 await save(update);
 hideDialog();
 if(hash) await go(hash); else await draw();
 notice(message);
}
function replaceCompany(fn){
 const cid=page.cid;
 return next=>fn(first(next.companies,cid));
}
let alternatives;
const signalFilters=new Map();
const writing=r=>['writing','queued'].includes(r?.status);
let feed, signalFilter={bucket:'review',category:''}, monitors=new Map(), monitorTimer, monitorRequest=0;
function paintFeed(){
 const container=$('#monitor')||$('#briefing');
 if(!container||!feed)return;
 const opened=container.querySelector('details[open]');
 const html=page.tab==='brief'?briefing(w,company(),offer(),feed,page.stamp,badge):signals(feed,signalFilter);
 if(container.rendered===html)return;
 container.innerHTML=html;
 container.rendered=html;
 if(opened&&container.querySelector('details')) container.querySelector('details').open=true;
}
function filterFeed(){
 if(!feed)return;
 $('#monitor').rendered=signals(feed,signalFilter);
 $('#finds').innerHTML=signalList(feed,signalFilter);
}
function monitorLater(wait){
 clearTimeout(monitorTimer);
 monitorTimer=setTimeout(refreshMonitoring,wait);
}
async function refreshMonitoring(){
 clearTimeout(monitorTimer);
 const individual=['signals','brief','plan'].includes(page.tab);
 const comparing=page.view==='product';
 if(comparing&&(!w||!auth?.authenticated))return;
 if(!comparing&&(!auth?.authenticated||!w?.companies.length||(!individual&&page.view!=='watchlist')))return;
 if(dialog.open||busy||document.hidden){monitorLater(2500);return;}
 const request=++monitorRequest, task=epoch;
 try{
   const data=await api(comparing?'competitors':'monitor'+(individual?'?company='+encodeURIComponent(page.cid):''));
   if(request!==monitorRequest||task!==epoch)return;
   if(busy||dialog.open){monitorLater(2500);return;}
   if(comparing){
     if(data.offerId!==w.activeOffer)throw new Error('Workspace changed');
     alternatives=data.items||[];
     const box=$('#competitors'), html=competitors(w,data);
     if(html!==box.rendered){box.innerHTML=html;box.rendered=html;}
     if(writing(data)||data.checking)monitorLater(1700);
   }else if(individual){
     if(data.report.offerId!==w.activeOffer||data.domain!==company().domain)throw new Error('Workspace changed');
     if(page.tab==='plan'){
       const c=company(),o=offer(),context=await planContext(c,o,data);
       const stamp=await fingerprint(context,o);
       if(request!==monitorRequest||task!==epoch)return;
       if(stamp!==page.stamp||page.analysis!==data.report.status){
         if(drafts.has(page.stamp)||$('#plan')?.contains(document.activeElement)){
           const hint=$('#plan-updates');
           if(hint)hint.textContent='The research changed. Your edits are preserved here.';
         }else{
           page.stamp=stamp;page.analysis=data.report.status;
           $('#main').innerHTML=companyView(w,c,o,'plan',page.sid,stamp,drafts.get(stamp),context);
         }
       }
     }else{feed=data;paintFeed();}
     monitorLater(scanning(data)||data.outsideBusy||writing(data.report)?1800:30000);
   }else{
     const rows=data.monitors;
     const change=JSON.stringify(rows)!==JSON.stringify([...monitors.values()]);
     monitors=new Map(rows.map(m=>[m.id,m]));
     if(change||!$('#monitor-summary')?.firstElementChild)updateRows();
     monitorLater(rows.some(r=>scanning(r)||r.outsideBusy||writing(r.report))?1800:30000);
   }
 }catch{
   if(request!==monitorRequest||task!==epoch)return;
   const el=$(comparing?'#competitors':individual?page.tab==='brief'?'#briefing':'#monitor':'#monitor-summary');
   if(el)el.innerHTML='<p class="warning">Could not load monitoring. Retrying shortly.</p>';
   if(el)delete el.rendered;
   monitorLater(10000);
 }
}
async function manage(action,itemId){
 const c=company(),task=epoch;
 ++monitorRequest;
 const result=await api('monitor',{companyId:c.id,domain:c.domain,action,itemId});
 if(task!==epoch)return;
 if(dialog.open)hideDialog();
 feed=result;
 paintFeed();
 monitorLater(scanning(result)||result.outsideBusy||writing(result.report)?1500:30000);
 const feedback={'dismiss':'Moved to Dismissed.','restore':'Signal restored.','pause':'Daily checks paused.',
   'free-on':'Outside coverage enabled.','free-off':'Outside coverage removed.','resume':'Monitoring resumed.','search-on':'Web search enabled for this company.','search-off':'Web search disabled.','check':'Checking public sources.'};
 notice(feedback[action]);
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)monitorLater(50);});



function updateRows(){
 if(!$('#results')) return;
 const {html,count}=watchRows(w,offer(),filter,monitors);
 $('#monitor-summary').innerHTML=watchSummary(w.companies.map(c=>monitors.get(c.id)).filter(Boolean));
 $('#results').innerHTML=html;
 $('#count').textContent=(count===w.companies.length?'':count+' of ')+w.companies.length+(w.companies.length===1?' company':' companies');
}
function preview(){
 if(!$('#preview')) return;
 const {companies,errors,skipped}=parseCompanies(activeForm().elements.lines.value,w?.companies);
 const total=companies.length;
 $('#preview').innerHTML=`${errors.length?`<p class="warning">${e(errors[0])}</p>`:''}
 ${total||skipped?`<small>${total} new ${total===1?'company':'companies'}${skipped?' · '+skipped+' duplicates skipped':''}</small>
 ${companies.slice(0,4).map(c=>`<div class="between"><b>${e(c.name)}</b><small>${e(c.domain)}</small></div>`).join('')}
 ${total>4?`<small>and ${total-4} more</small>`:''}`:''}`;
}
function readList(lines){
 const {companies,skipped,errors}=parseCompanies(lines,w?.companies);
 if(errors.length)throw new Error(errors[0]);
 if(!companies.length) throw new Error(skipped?'These companies are already on your watchlist.':'Enter a company domain.');
 return companies;
}
function modelInput(f){
 const p=f.provider;
 if(!p||p==='none') return {provider:'none',model:''};
 if(!models || (p==='ollama'?!models.ollama.includes(f.model):!models[p])) throw new Error('Connect the provider first, or select No model.');
 if(!f.model?.trim())throw new Error('Choose a model.');
 return {provider:p,model:f.model.trim(),automatic:!!f.automatic};
}
async function refreshModels(){
 const el=$('#model-fields');
 if(!el)return;
 const chosen=fields(activeForm());
 models=await api('models');
 if(el!==$('#model-fields')) return;
 const value=fields(activeForm());
 const prior=w?.model||setup.model;
 const choice=value.model?{...value,automatic:!!value.automatic}:prior.provider===value.provider?prior:chosen;
 el.innerHTML=modelDetail(value.provider,choice,models);
}
async function draw(){
 const task=++epoch;
 clearTimeout(monitorTimer);feed=null;
 if(dialog.open)hideDialog();
 if(!auth.authenticated){root.innerHTML=entry(auth.setup);return;}
 if(!w){
   root.innerHTML=wizard(step,setup,models);
   $('h1')?.focus();preview();
   if(step===2&&!models) refreshModels().catch(err=>showError(err.message));
   return;
 }
 const [view,cid,sub,sid]=location.hash.slice(1).split('/');
 const c=first(w.companies,cid),o=offer();
 let content;
 if(view==='company'&&c){
   if(!signalFilters.has(cid))signalFilters.set(cid,{bucket:'review',category:''});
   signalFilter=signalFilters.get(cid);
   const tab=sub==='evidence'?'sources':['signals','brief','sources','plan'].includes(sub)?sub:'brief';
   const context=tab==='plan'?await planContext(c,o):c;
   const stamp=await fingerprint(context,o);
   if(task!==epoch)return;
   page={view,cid,tab,sid,stamp,analysis:context.analysis};
   content=companyView(w,c,o,tab,sid,stamp,drafts.get(stamp),context);
 } else{
   page={view:['settings','plans','product'].includes(view)?view:'watchlist'};
   content=page.view==='product'?product(o):page.view==='settings'?settings(w,auth.email):page.view==='plans'?plans(w):watchlist(w,filter);
 }
 root.innerHTML=shell(w,o,page.view,content);
 monitorLater(30);
 updateRows();
 document.title=($('h1')?.textContent||'Workspace')+' | Account Brief | Scabera';
 $('h1')?.focus({preventScroll:true});
 window.scrollTo(0,0);
}

async function start(){
 try{auth=await api('state');w=auth.workspace;await draw();}
 catch{root.innerHTML=`<main class="empty"><h1>Workspace unavailable</h1><p>Check that the server is running.</p>${btn('retry','Try again','reset')}</main>`;}
}
function takeOffer(f,oid){
 return {id:oid,name:f.name.trim(),market:f.market.trim(),roles:f.roles.trim(),exclusions:f.exclusions.trim(),event:f.event.trim(),
   profile:{website:f.website?.trim()?domainOf(f.website):'',description:f.description.trim(),alternatives:f.alternatives.trim()}};
}
function retainWizard(){
 const f=fields($('#onboard'));
 if(step===0){setup.name=f.workspace;setup.offer=takeOffer(f,setup.offer.id);}
 if(step===1)setup.lines=f.lines;
 if(step===2)setup.model={provider:f.provider,model:f.model||'',automatic:!!f.automatic};
}
async function wizardNext(f){
 retainWizard();
 if(step===0 && (!setup.name.trim()||!setup.offer.name)) throw new Error('Give the workspace and your offer a name.');
 if(step===1) setup.companies=readList(f.lines);
 if(step<2) {markSetupDirty();step++;return draw();}
 const workspace={name:setup.name,revision:0,offers:[setup.offer],activeOffer:setup.offer.id,companies:setup.companies,model:modelInput(f)};
 w=(await api('workspace',workspace,'PUT')).workspace;
 setupDirty=false;
 window.removeEventListener('beforeunload',warnUnsavedSetup);
 await go('watchlist');
 notice(w.companies.length?'Workspace created. Open a company to see its brief.':'Workspace created. Add your first company when you’re ready.');
}

async function submitForm(form){
 const f=fields(form);
 const c=companySafe(),o=w&&offer();
 switch(form.id){
 case 'account':
   await api(auth.setup?'setup':'login',f);return start();
 case 'onboard':return wizardNext(f);
 case 'offers':{
   const next=takeOffer(f,context.id||id());
   return finish(ws=>{
     const prior=first(ws.offers,next.id);
     if(prior) Object.assign(prior,next);
     else{ws.offers.push(next);ws.activeOffer=next.id;}
   },'Offer saved.');
 }
 case 'workspace-name':return finish(ws=>ws.name=f.name,'Workspace updated.');
 case 'companies':{
   const list=readList(f.lines);
   filter.q='';filter.status='';
   return finish(ws=>ws.companies.push(...list),list.length===1?'Company added.':list.length+' companies added.','watchlist');
 }
 case 'company-name':{
   const domain=domainOf(f.domain);
   if(c.domain!==domain && (c.sources.length||c.plans.length)) throw new Error('Add the new domain as a separate company to keep existing sources and plans intact.');
   return finish(replaceCompany(v=>Object.assign(v,{name:f.name,domain,region:f.region})),'Company updated.');
 }
 case 'remove-company':{
   if(!c||context.id!==c.id||context.domain!==c.domain||f.domain.trim().toLowerCase()!==c.domain)
     throw new Error('Enter the exact domain to confirm removal.');
   await finish(ws=>{ws.companies=ws.companies.filter(v=>v.id!==c.id);},c.name+' removed.','watchlist');
   signalFilters.delete(c.id);
   monitors.delete(c.id);
   for(const [stamp,draft] of drafts)if(draft.companyId===c.id)drafts.delete(stamp);
   return;
 }
 case 'models':{
   const choice=modelInput(f);
   return finish(ws=>ws.model=choice,'Model preference saved.');
 }
 case 'source':{
   const old=first(c.sources,context.id);
   const item={id:old?.id||id(),title:f.title.trim(),url:f.url.trim(),quote:f.quote.trim(),date:f.date,type:f.type,kind:f.kind,role:f.kind==='role'?f.role.trim():'',offerId:f.offerId,excluded:old?.excluded||false};
   if(old?.kind==='block'&&!old.excluded&&(item.kind!=='block'||item.offerId!==old.offerId))
     throw new Error('Resolve the restriction first before changing its scope.');
   if(item.kind==='role'&&!item.role)throw new Error('Enter the role the source identifies.');
   if(c.sources.some(s=>s.id!==item.id&&s.quote.toLowerCase()===item.quote.toLowerCase()))throw new Error('This excerpt is already on file. Use a distinct passage.');
   return finish(replaceCompany(v=>{
     if(old)Object.assign(first(v.sources,item.id),item);
     else v.sources.unshift(item);
   }),'Source saved.','company/'+c.id+'/sources/'+item.id);
 }
 case 'web-search':return manage('search-on');
 case 'free-search':return manage('free-on');
 case 'resolve':return toggleSource(context.id);
 case 'generate':{
   const {stamp}=page;
   if(!f.consent) throw new Error('Confirm the data to process.');
   const {brief}=await api('brief',{companyId:c.id,offerId:o.id,revision:w.revision,consent:true});
   if(!dialog.open || stamp!==page.stamp) return;
   return finish(replaceCompany(v=>v.briefs[o.id]={...brief,stamp}),'Brief ready. Check it against your sources.');
 }
 case 'plan':{
   const context=await planContext(c,o);
   if(await fingerprint(context,o)!==page.stamp)throw new Error('The signals changed. Copy your draft and reopen the outreach plan to see the latest sources.');
   const d=decide(context,o);
   if(d.block||d.rank===2||d.rank===0&&!f.confirm||d.rank!==0&&!context.approach.draft||!f.body.trim())throw new Error('Check the sources and enter a draft first.');
   const body=notes(context,o,d,f.body,!!f.event)+'\n\n'+approachNotes(context.approach,d.rank!==0);
   const plan={id:id(),date:new Date().toISOString(),offerId:o.id,offer:o.name,body,stamp:page.stamp};
   const stamp=page.stamp;
   await finish(replaceCompany(v=>v.plans.push(plan)),'Plan saved. No message was sent.','plans');
   drafts.delete(stamp);
   return;
 }
 }
}
function companySafe(){return w&&page.cid?company():null;}
function toggleSource(key){
 return finish(replaceCompany(c=>{const s=first(c.sources,key);s.excluded=!s.excluded;}),'Source updated.');
}
function download(name,content,type='text/plain'){
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([content],{type:type+';charset=utf-8'}));
 link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
async function readArticle(){
 const form=activeForm(),url=form.elements.url.value.trim();
 if(!url.startsWith('https://'))throw new Error('Use a public HTTPS address.');
 const result=await api('article',{url});
 if(form!==activeForm()||url!==form.elements.url.value.trim())return;
 if(!form.elements.title.value)form.elements.title.value=result.title.slice(0,200);
 if(!form.elements.date.value&&result.date && result.date<=today())form.elements.date.value=result.date;
 const panel=$('#article-preview');
 panel.hidden=false;
 panel.innerHTML=`${area('preview','Article preview',result.text,'',6500,5,'readonly')}<small>Select the passage you want to quote.</small>
 ${btn('use-passage','Use selected text','source')}`;
 panel.querySelector('textarea').focus();
}
function openSource(s){
 show(s?'Edit source':'Add source',sourceFields(w.offers,w.activeOffer,s),'Save source','source',{id:s?.id});
}
async function planContext(c,o,data){
 const result=data??await api('monitor?company='+encodeURIComponent(c.id));
 if(result.domain!==c.domain||result.report.offerId!==o.id)throw new Error('The workspace changed. Reload this page.');
 return planRevision(c,o,planningContext(c,o,result),result.report);
}
async function saved(value){
 const [cid,pid]=value.split('/'),c=first(w.companies,cid),p=first(c.plans,pid);
 const o=first(w.offers,p.offerId);
 const fresh=o && await fingerprint(o.id===w.activeOffer?await planContext(c,o):c,o)===p.stamp;
 show('Saved plan',`${fresh?'':'<p class="warning">The offer or sources changed since you saved this plan. Check the latest brief.</p>'}
 <pre>${e(p.body)}</pre>${btn('download','Download notes','download','primary')}`,'','snapshot',{body:p.body,domain:c.domain});
}
async function action(key,value){
 const c=companySafe();
 switch(key){
 case 'cancel':hideDialog();break;
 case 'retry':return start();
 case 'logout':
   if(setupDirty && !confirm('Sign out and discard your unsaved setup?'))return;
   await api('logout',{});
   window.removeEventListener('beforeunload',warnUnsavedSetup);
   location.replace('/');break;
 case 'back':retainWizard();step--;return draw();
 case 'skip':retainWizard();setup.companies=[];step++;return draw();
 case 'refresh-models':return refreshModels();
 case 'test-model':{
   const input=modelInput(fields(activeForm())),el=$('#test-result');
   el.textContent='Checking…';
   try{await api('models/test',input);el.textContent='Connected. Test passed.';}
   catch(err){el.textContent='';throw err;}
   break;
 }
 case 'template':return download('scabera-companies.csv','domain,company,market\r\n','text/csv');
 case 'add-companies':show('Add companies',companiesFields(),'Add to watchlist','companies');break;
 case 'track':{
   const candidate=alternatives?.find(x=>x.domain===value);
   if(!candidate||page.view!=='product')throw new Error('Reload the product first.');
   const [target]=readList(value);
   target.name=candidate.name;
   return finish(ws=>ws.companies.push(target),'Added '+candidate.name+' to the watchlist.');
 }
 case 'reset-filter':filter.q='';filter.status='';return draw();
 case 'new-offer':show('New offer',offerFields(),'Save offer','offers');break;
 case 'edit-offer':show('Edit offer',offerFields(first(w.offers,value)),'Save offer','offers',{id:value});break;
 case 'rename':show('Rename workspace',text('name','Workspace name',w.name,'',120,'required'),'Save','workspace-name');break;
 case 'models':
   show('Model settings',modelFields(w.model,models),'Save settings','models');
   if(!models)refreshModels().catch(err=>showError(err.message));
   break;
 case 'edit-company':show('Edit company',text('name','Company name',c.name,'',120,'required')+text('domain','Domain',c.domain,'',253,c.sources.length||c.plans.length?'readonly':'required')+text('region','Market',c.region)+btn('ask-remove','Remove company','','plain remove-company'),'Save company','company-name');break;
 case 'ask-remove':
   show('Remove '+c.name+'?',`<p>This permanently removes the company from your watchlist, stops monitoring and clears its signals, brief history, ${c.sources.length} saved source${c.sources.length===1?'':'s'} and ${c.plans.length} saved plan${c.plans.length===1?'':'s'} across all offers. You can pause monitoring in Signals to keep this history.</p>`+
     text('domain','Type '+c.domain+' to confirm','','',253,'required autocomplete="off" spellcheck="false"'),'Remove permanently','remove-company',{id:c.id,domain:c.domain});break;
 case 'retry-checks':{
   const task=epoch;
   const result=await api('competitors/recheck',{offerId:offer().id,stamp:value});
   if(task!==epoch)return;
   const box=$('#competitors');
   box.innerHTML=box.rendered=competitors(w,result);
   monitorLater(500);
   notice('Checking the suggested websites again.');
   return;
 }
 case 'pause':case 'resume':case 'check':case 'dismiss':case 'restore':case 'free-off':case 'search-off':return manage(key,value);
 case 'clear-type':signalFilter.category='';return filterFeed();
 case 'outside':
   show('Search outside '+c.name+'?',`<p>Each day, Apple Podcasts and Hacker News search receive the public brand from ${e(c.domain)}. Exa searches for posts under the company’s public LinkedIn name.</p>
   <p>These free services have limits. Account Brief stores matching titles and links locally. If automatic analysis is on, your selected model can use the headlines. No sign-in details, private notes or product description go to search services.</p>`,'Enable free search','free-search');break;
 case 'ask-search':
   show('Search the web for '+c.name+'?',`<p>Brave Search receives the domain <b>${e(c.domain)}</b>, its public brand or LinkedIn page name and search terms. Each check can use two paid API requests.</p>
   <p>Matches appear for an hour. Verify the originals independently. No LinkedIn account or private workspace details are sent.</p>
   <label class="tick"><input type="checkbox" required> Enable this search on each check for this company.</label>`,'Enable search','web-search');break;
 case 'pin-signal':{
   const s=first(feed.items,value);
   if(!s||s.origin==='search')throw new Error('Open the original page directly.');
   const assessment=feed.report?.assessments?.find(a=>a.id===value);
   const item=reviewFields(s,assessment);
   if(item.kind==='need')item.offerId=w.activeOffer;
   show('Pin source',sourceFields(w.offers,w.activeOffer,item),'Save source','source');break;
 }
 case 'new-source':openSource();break;
 case 'read-product':{
   const form=activeForm(), el=form.elements, original=el.website.value.trim();
   if(!original)throw new Error('Enter your product website first.');
   const preview=await api('product-preview',{website:domainOf(original)});
   if(form!==activeForm()||original!==el.website.value.trim())break;
   const added=[];
   for(const [key,label] of [['name','name'],['description','description'],['alternatives','known competitors']]){
     if(!el[key].value.trim()&&preview[key]){
       el[key].value=preview[key].slice(0,el[key].maxLength);
       added.push(label);
       if(key==='alternatives')$('#known').open=true;
     }
   }
   const links=preview.comparisons||[];
   $('#preview-comparisons').innerHTML=links.length?`<details class="preview-links">
     <summary>Comparison links on this site (${links.length})</summary>
     <small>Check the original pages. These are links from the homepage, not independently verified competitors.</small>
     ${links.map(s=>`<a class="source" href="${e(s.url)}" target="_blank" rel="noopener noreferrer">${e(s.name)} ${ic('ext')}</a>`).join('')}
   </details>`:'';
   $('#preview-product').textContent=added.length?'Filled '+added.join(', ')+'. Edit any details below.':'No new details to fill. Your existing text is unchanged.';
   break;
 }
 case 'edit-source':openSource(first(c.sources,value));break;
 case 'article':return readArticle();
 case 'use-passage':{
   const el=$('[name="preview"]'),quote=el.value.slice(el.selectionStart,el.selectionEnd).trim();
   if(!quote || quote.length>4000)throw new Error('Select up to 4,000 characters in the preview.');
   $('[name="quote"]').value=quote;$('[name="quote"]').focus();break;
 }
 case 'toggle':{
   const s=first(c.sources,value);
   if(s.kind==='block'&&!s.excluded){
     show('Resolve restriction?',`<p>${e(s.title)}</p><p>Only resolve this restriction if it no longer applies. The original source stays on file.</p>
     <label class="tick"><input type="checkbox" required> I verified that this restriction ended.</label>`,'Resolve restriction','resolve',{id:value});break;
   }
   return toggleSource(value);
 }
 case 'generate':{
   const local=w.model.provider==='ollama';
   show('Summarize saved sources',`<p><b>${e(provider(w.model.provider))} · ${e(w.model.model)}</b></p>
   <p>${local?'This runs on your configured Ollama server.':'This sends data to '+e(provider(w.model.provider))+' and can incur a charge.'}</p>
   <p>The model receives the company name, domain, region, offer, market, target roles and up to 12 sources. It receives restrictions first, then the most recent sources. Each excerpt is limited to 1,000 characters.</p>
   <small>Event notes, exclusions, source links and saved plans stay on this server.</small>
   <label class="tick"><input required type="checkbox" name="consent"> I approve this request for ${e(c.name)}.</label>`,'Summarize','generate');break;
 }
 case 'saved':return saved(value);
 case 'download':return download(context.domain+'-outreach-plan.txt',context.body);
 }
}

document.addEventListener('submit',ev=>{ev.preventDefault();run(()=>submitForm(ev.target),ev.submitter);});
document.addEventListener('click',ev=>{
 const button=ev.target.closest('[data-act]');
 if(button){ev.preventDefault();run(()=>action(button.dataset.act,button.dataset.value),button);}
 if(ev.target.closest('.skip')){ev.preventDefault();$('#main').focus();}
 const link=ev.target.closest('a[href^="#"]');
 if(busy&&link&&!ev.defaultPrevented&&!ev.ctrlKey&&!ev.metaKey&&!ev.shiftKey&&!ev.altKey){
   ev.preventDefault();
   if(!dialog.open)pendingLink=link.hash;
 }
});
dialog.addEventListener('cancel',ev=>{ev.preventDefault();if(!busy)hideDialog();});
document.addEventListener('input',ev=>{
 const el=ev.target;
 if(el.form?.id==='onboard')markSetupDirty();
 if(el.id==='filter'){filter.q=el.value;updateRows();}
 if(el.name==='lines')preview();
 if(el.name==='website'&&$('#preview-comparisons')){
   $('#preview-comparisons').replaceChildren();
   $('#preview-product').textContent='Optional. Fill blank fields from the public homepage.';
 }
 if(el.form?.id==='plan'){
   if(el.name!=='confirm'&&el.form.elements.confirm) el.form.elements.confirm.checked=false;
   const f=fields(el.form);drafts.set(page.stamp,{body:f.body,event:!!f.event,companyId:page.cid});
 }
 if(el.name==='model'&&$('#test-result')){
   $('#test-result').textContent='';
   if(el.form.elements.provider.value!=='ollama'&&el.form.elements.automatic)el.form.elements.automatic.checked=false;
 }
});
document.addEventListener('change',ev=>{
 const el=ev.target;
 if(el.id==='verification'){
   if(busy){el.checked=!el.checked;return;}
   run(async()=>{try{await finish(next=>first(next.offers,next.activeOffer).checkSites=el.checked,el.checked?'Checking suggested sites.':'Automatic checks disabled.');}catch(err){el.checked=!el.checked;throw err;}});
 }
 if(el.id==='active-offer'){
   if(busy){el.value=w.activeOffer;return;}
   run(async()=>{try{await finish(next=>next.activeOffer=el.value,'Offer changed.');}catch(err){el.value=w.activeOffer;throw err;}});
 }
 if(el.id==='inbox'||el.id==='category'){
   if(el.id==='inbox'){signalFilter.bucket=el.value;signalFilter.category='';}
   else signalFilter.category=el.value;
   filterFeed();$('#'+el.id)?.focus({preventScroll:true});
 }
 if(el.id==='decision'){filter.status=el.value;updateRows();}
 if(el.name==='provider'){
   $('#model-fields').innerHTML=modelDetail(el.value,w?.model||setup.model,models);
   if(activeForm().querySelector('.error'))activeForm().querySelector('.error').hidden=true;
 }
 if(el.name==='kind'){
   const f=el.form.elements,role=el.value==='role';
   $('#role-input').hidden=!role;f.role.required=role;
   if(!context.id) f.offerId.value=el.value==='need'?w.activeOffer:'';
 }
 if(el.id==='csv'&&el.files[0])run(async()=>{
   const file=el.files[0];
   if(file.size>100000)throw new Error('Choose a smaller CSV, up to 100 KB.');
   const content=await file.text();
   if(content.length>50000)throw new Error('Use up to 50,000 characters per import.');
   $('[name="lines"]').value=content;preview();el.value='';
 });
});
window.addEventListener('hashchange',()=>draw().catch(err=>showError(err.message)));
start();
