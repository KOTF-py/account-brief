const paths={
  search:'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 5 6',
  chart:'M4 20v-6m8 6V7m8 13V3',list:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  file:'M6 3h8l5 5v13H5V3h1m8 0v6h5M9 13h6m-6 4h6',
  person:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a6 6 0 0 1 6-5h4a6 6 0 0 1 6 5v2',
  check:'m4 12 5 5L20 6',board:'M8 5H5v16h14V5h-3M8 3h8v4H8zM9 14l2 2 4-5',
  arrow:'M4 12h16m-6-6 6 6-6 6',chev:'m9 6 6 6-6 6',reset:'M4 4v6h6M4 10a8 8 0 1 1 0 5',
  bag:'M3 7h18v13H3zM9 7V4h6v3m6 5-9 2-9-2',note:'M5 4h14v16H5zM9 8h6m-6 4h6m-6 4h2',
  news:'M5 6H2v14h17V3H6v17m4-13h5m-5 4h5m-5 4h5',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  pause:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 9v6m4-6v6',source:'M7 6H4v15h13v-3M8 3h12v13H8z',
  lens:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
  flag:'M5 21V4c6-6 8 5 15 0v10c-7 5-9-6-15 0',
  help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2l-2 2v1m0 3h.01',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'};
export const ic=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[k]+'"/></svg>';


import {kinds,providerNames,types,today} from './logic.mjs';
Object.assign(paths,{
 plus:'M12 5v14M5 12h14', close:'M6 6l12 12M6 18 18 6',back:'M20 12H4m6-6-6 6 6 6',
 globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9q-8 9 0 18 8-9 0-18',
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
 edit:'m4 16 12-12 4 4L8 20H4zM14 6l4 4', ext:'M13 4h7v7M20 4 9 15M9 5H4v15h15v-5',
 chip:'M5 5h14v14H5zM9 9h6v6H9zM8 2v3m8-3v3m5 3h-2m2 8h-2m-3 5v-2m-8 2v-2m-5-3h2M3 8h2',
 dot:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
 exit:'M10 4H4v16h6M10 12h11m-5-5 5 5-5 5', info:'M12 21a9 9 0 1 1 0-18 9 9 0 1 1 0 18M12 11v5m0-9v.5',
 link:'M10 14 14 10m1 4 4-4a4 4 0 0 0-6-6l-4 4m0 2-4 4a4 4 0 0 0 6 6l4-4',
 bookmark:'M6 4h12v17l-6-4-6 4z', settings:'M3 7h3m5 0h10M3 17h10m5 0h3M6 5h5v4H6zm7 10h5v4h-5z',
 spark:'m10 4 2.4 6.6L19 13l-6.6 2.4L10 22l-2.4-6.6L1 13l6.6-2.4zM19 2v6m-3-3h6',
});
export const e=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
export const btn=(act,label,icon='',cls='',value='')=>`<button type="button" class="btn ${cls}" data-act="${act}" data-value="${e(value)}">${icon?ic(icon):''}${e(label)}</button>`;
export const submit=(text,icon='arrow')=>`<button class="btn primary" type="submit">${e(text)}${ic(icon)}</button>`;
export const alertBox='<div class="error" role="alert" hidden tabindex="-1"></div>';
export const opt=(value,text,selected)=>`<option value="${e(value)}"${value===selected?' selected':''}>${e(text)}</option>`;
export const text=(name,label,value='',placeholder='',max=120,attrs='')=>`<label class="field"><span>${e(label)}</span><input name="${name}" maxlength="${max}" placeholder="${e(placeholder)}" value="${e(value)}" ${attrs}></label>`;
export const area=(name,label,value='',placeholder='',max=1000,rows=3,attrs='')=>`<label class="field"><span>${e(label)}</span><textarea rows="${rows}" name="${name}" placeholder="${e(placeholder)}" maxlength="${max}" ${attrs}>${e(value)}</textarea></label>`;
export const select=(name,label,opts)=>`<label class="field"><span>${e(label)}</span><select name="${name}">${opts}</select></label>`;
export const companyIcon=c=>`<span class="company-icon${c.domain==='scabera.com'?' hat':''}" aria-hidden="true"><img src="/api/icon?company=${encodeURIComponent(c.id)}" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer"></span>`;
export const license=`Personal use only. <a href="mailto:reda@scabera.com?subject=Scabera%20business%20license%20and%20setup">Business licensing and setup</a>`;
export const brand='<span class="scabera"><span><img src="/scabera.png" alt=""></span>Scabera<small>Account Brief</small></span>';
export const pretty=d=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d));
export const provider=p=>providerNames[p]||'Unknown';

export function entry(setup){
  return `<main class="entry">
    <form id="account" class="stack">
      ${brand}
      <div><h1>${setup?'Create your account':'Welcome back'}</h1><p>${setup?'Set up this private workspace.':'Sign in to your watchlist.'}</p></div>
      ${setup?`<div>${text('code','Setup code','','',256,'type="password" autocomplete="one-time-code" required')}
      <small class="help">Open <code>data/setup-code</code> in your installation folder. You only need it once.</small>
      <details class="docker-help"><summary>Using Docker?</summary><code>docker compose exec app cat /state/private/setup-code</code></details></div>`:''}
      ${text('email','Email','','',254,'type="email" autocomplete="username" required')}
      <div>${text('password','Password','','',256,`type="password" autocomplete="${setup?'new-password':'current-password'}" minlength="12" required`)}
      ${setup?'<small class="help">Use at least 12 characters.</small>':`
      <details class="docker-help"><summary>Forgot password?</summary>
        <small class="help">Open a private terminal in the installation folder. Run the command for your setup and enter your owner email.</small>
        <small class="help">Docker</small><code>docker compose exec app node server.mjs --recover-owner</code>
        <small class="help">Node.js</small><code>node server.mjs --recover-owner</code>
      </details>`}</div>
      ${alertBox}${submit(setup?'Set up workspace':'Sign in')}
      <small class="license">${license}</small>
    </form>
  </main>`;
}

export function offerFields(o={},workspaceName){
 return `${workspaceName!==undefined ? text('workspace','Workspace name',workspaceName,'My watchlist',120,'required'):''}
   <div><div class="inline-input">${text('website','Product website',o.profile?.website,'example.com',253)}
   ${btn('read-product','Read site','globe')}</div>
   <small id="preview-product" class="help" role="status">Optional. Fill blank fields from the public homepage.</small><div id="preview-comparisons"></div></div>
   ${text('name','What do you offer?',o.name,'e.g. Training for distributor sales teams',120,'required')}
   <div class="duo">${text('market','Target market',o.market,'e.g. North Africa') }
   ${text('roles','Roles you want to reach',o.roles,'e.g. Partnerships directors',500)}</div>
   ${area('description','What problem do you solve?',o.profile?.description,'Describe your customer, the job they need to do and how your product helps.',1500,3)}
   <details id="known" ${o.profile?.alternatives?'open':''}><summary>Known competitors</summary>
   <div class="stack inset">
   ${area('alternatives','Who do buyers compare you with?',o.profile?.alternatives,'Names or domains, separated by commas',500,3)}
   <small>Your model uses these details to suggest other competitors.</small></div></details>
   <details ${o.exclusions||o.event?'open':''}><summary>Exclusions and event context</summary>
   <div class="stack inset">${area('exclusions','Who should you skip?',o.exclusions,'e.g. Existing clients and public agencies',1000,2)}
   ${area('event','Upcoming event',o.event,'Event name, date and organizer, if confirmed',1000,2)}
   <small>Adding an event does not confirm attendance.</small></div></details>`;
}

export function companiesFields(raw=''){
 return `<div>${area('lines','Company domains',raw,'example.com, Example, Paris\nsecond.example',50000,5,'required spellcheck="false"')}
    <small class="help">One domain per line. Name and market are optional. Saving starts daily checks of public sites and linked job boards. You can pause checks under Signals.</small></div>
    <div class="between"><label class="btn file">${ic('file')} Load CSV<input type="file" id="csv" accept=".csv,text/csv,.txt"></label>
    ${btn('template','CSV template','download','plain')}</div>
    <div id="preview" aria-live="polite"></div>`;
}

export function modelFields(current,models) {
  const options = [['none','list','No model','Source highlights only'],['ollama','chip','Local model','Run with Ollama'],['openai','spark','OpenAI','Your API account'],['anthropic','spark','Anthropic','Your API account']];
  return `<fieldset class="provider-options"><legend class="sr">Choose a model provider</legend>
   ${options.map(([value,icon,name,description])=>`<label><input type="radio" name="provider" value="${value}" ${value===current.provider?'checked':''}>
      <span>${ic(icon)}<b>${name}</b><small>${description}</small></span></label>`).join('')}</fieldset>
   <div class="stack" id="model-fields">${modelDetail(current.provider,current,models)}</div>`;
}
export function modelDetail(p,current,models){
 const normal=p==='none';
 if(normal) return '<p class="hint">No API key needed. You can add a model later in Settings.</p>';
 if(!models) return `<p>Checking available models…</p>${btn('refresh-models','Retry','reset')}`;
 const prior=current.provider===p?current.model:'';
 const local=p==='ollama', ready=local?models.ollama.length>0:models[p];
 const selected = prior || (models.ollama.includes('qwen3.5:4b') ? 'qwen3.5:4b' : '');
 const field = local ? (ready ? select('model','Installed model',opt('','Select an installed model',selected)+models.ollama.map(name=>opt(name,name,selected)).join('')) : '') :
     text('model','Model ID',prior||models.defaults[p],'',160,'required spellcheck="false"');
 const note=local?(ready?'Runs on your Ollama server. No cloud fallback.':models.ollamaOnline?'Install a local model in Ollama, then refresh.':'Start Ollama on the server and refresh the list.') :
   ready?'The server has a key. A connection test sends a small generic prompt and may incur a charge.':
   `Set <code>${p.toUpperCase()}_API_KEY</code> in the server environment and restart. Keep keys out of the browser.`;
 const automatic=current.provider===p && current.automatic!==undefined ? [true,'on'].includes(current.automatic) : local;
 return `${field}<p class="hint">${note}</p>
   ${ready?`<label class="tick"><input name="automatic" type="checkbox" ${automatic?'checked':''}><span>Update briefs and suggest competitors automatically
   <small>${local?'Ollama processes':'Allow '+e(provider(p))+' to receive'} your product details, company names, domains, markets and up to eight public signals per company when inputs change. ${local?'':'Background requests can incur charges across your watchlist.'}</small></span></label>`:''}
   <div class="row wrap">
   ${ready?btn('test-model','Test connection','chip'):''}${btn('refresh-models','Refresh','reset','plain')}
   <small id="test-result" role="status"></small></div>`;
}

export function wizard(step, data, models) {
 const items=[['Define your offer','Choose the market and roles'],['Add companies','Build your first watchlist'],['Choose a model','Set up automatic briefs']];
 return `<main class="wizard"><aside>${brand}<div>
   <ol>${items.map(([t,h],i)=>`<li class="${i<step?'done':i===step?'now':''}" ${i===step?'aria-current="step"':''}><span>${i<step?ic('check'):i+1}</span><div><b>${t}</b><small>${h}</small></div></li>`).join('')}</ol>
   </div></aside>
   <section><div class="wizard-top">${btn('logout','Sign out','exit','plain')}</div>
   <form id="onboard" class="stack"><div><p class="eyebrow">Step ${step+1} of 3</p>
   <h1 tabindex="-1">${items[step][0]}</h1>
   <p>${['Product details help match company updates to your market and suggest competitors.','Paste domains or load a file. You can edit names and add more companies later.','Choose how to turn company updates into leadership briefs.'][step]}</p></div>
   ${step===0?offerFields(data.offer,data.name):step===1?companiesFields(data.lines):modelFields(data.model,models)}
   ${alertBox}<small class="help">Setup is saved when you open the watchlist.</small>
   <div class="actions">${step?btn('back','Back','back','plain'):''}
   ${step===1?btn('skip','Add later','','plain'):''}${submit(step<2?'Continue':'Open watchlist')}</div>
   </form></section></main>`;
}

export function sourceFields(offers,selected,s={}) {
  return `<div><div class="inline-input">${text('url','Source URL',s.url,'https://company.com/news/…',2048,'type="url"')}
    ${btn('article','Read page','link')}</div><small class="help">Read a public HTTPS page, or paste a permitted excerpt below. For LinkedIn, use a manual excerpt.</small></div>
    <div id="article-preview" hidden></div>
    ${text('title','Source title',s.title,'Article or post title',200,'required')}
    <div class="duo">${select('type','Source type',types.map(t=>opt(t,t,s.type)).join(''))}
      ${text('date','Publication date',s.date,'',10,`type="date" max="${today()}" required`)}</div>
    ${area('quote','Excerpt',s.quote,'Paste the exact passage from the source.',4000,4,'required')}
    <div class="duo">${select('kind','What does it show?',Object.entries(kinds).map(([v,t])=>opt(v,t,s.kind||'priority')).join(''))}
    ${select('offerId','Applies to',opt('','All offers',s.offerId||'')+offers.map(o=>opt(o.id,o.name,s.offerId)).join(''))}</div>
    <div id="role-input" ${s.kind==='role'?'':'hidden'}>${text('role','Responsible role',s.role,'e.g. Regional partnerships director',200,s.kind==='role'?'required':'')}</div>
    <small id="scope-hint">Choose the offer this source applies to. An active restriction blocks outreach drafts.</small>`;
}

export function modal(title,content,action='',formId='edit') {
 return `<div class="modal-head"><h2 id="modal-heading">${e(title)}</h2><button class="icon" aria-label="Close dialog" data-act="cancel">${ic('close')}</button></div>
   <form id="${formId}" class="stack">${content}${alertBox}
    ${action?`<div class="actions">${btn('cancel','Cancel','','plain')}${submit(action,'check')}</div>`:''}</form>`;
}
