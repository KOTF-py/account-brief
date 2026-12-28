import {decide,withSignals} from './logic.mjs';

// A hypothesis suggests a useful asset and one question. It is not a claim
// about a person, a purchase or an undisclosed company project.
const lenses=[
 [/^(?=.*\b(?:private ai|data control|citations?|sovereign)\b)(?=.*\b(?:answer|proof|citations?|audit|source|trust)\b)/i,
  'Enterprise AI product marketing','a short buyer walkthrough that traces one AI answer to its sources and shows where the data stays',
  'Which proof do buyers ask for first, where their data stays or how they can verify an answer?'],
 [/^(?=.*\b(?:customer request|customer feedback)\b)(?=.*\b(?:code|developers?|engineering|reviewer)\b)/i,
  'Developer relations and product marketing','a worked example following one customer request through planning, code review and release',
  'Where does the original customer context tend to get lost before release?'],
 [/^(?=.*\b(?:security|secops|cybersecurity|threat)\b)(?=.*\b(?:agentic|agents?|automated|automation)\b)/i,
  'Security operations product marketing','a one-page guide showing which responses can run automatically and which need analyst approval',
  'Where would your team keep a human decision in an automated response?'],
 [/\b(?:sovereign|private ai|governance|compliance|lock-in|rssis?|souverain|confidential|data residency)\b/i,
  'Security and product marketing','a buyer checklist for comparing data control, exit options and implementation costs',
  'Which question about data control is hardest to answer during an evaluation?'],
 [/\b(?:ai infrastructure|data cent(?:er|re)s?|networking|optics|infrastructure|latency|connectivity|network)\b/i,
  'Infrastructure product marketing','a short buyer guide that translates network performance into deployment choices',
  'What do buyers still need to understand before they can compare deployment options?'],
 [/\b(?:security|threat|malware|secure|resilience|cybersecurity)\b/i,
  'Security product marketing','a security evaluation checklist organized around operational risk',
  'Which risks are hardest for a customer to evaluate before a pilot?'],
 [/\b(?:partners?|distributors?|resellers?|channel)\b/i,
  'Partner enablement','a short onboarding kit for new partners, with a checklist for the first customer conversation',
  'Where do new partners tend to need the most help before their first customer conversation?'],
 [/\b(?:acquisition|acquires|merger|acquired|acquire)\b/i,
  'Customer communications','a transition FAQ for existing customers, separating announced changes from open questions',
  'What do existing customers most want clarified about the transition?'],
 [/\b(?:payments?|banking|billing|checkout|commerce)\b/i,
  'Growth and product marketing','a merchant walkthrough covering setup, integration and the first transaction',
  'Which step between evaluation and the first transaction raises the most questions?'],
 [/\b(?:developers?|engineering|workflows?|coding|developers|agents?|collaboration|planning)\b/i,
  'Developer relations and product marketing','a before-and-after walkthrough of one team workflow',
  'Which part of the workflow is hardest for new teams to evaluate without trying it?'],
 [/\b(?:launch|launches|introduc\w+|available|releases?|rollout)\b/i,
  'Product marketing','a launch FAQ pairing each new capability with one customer use case',
  'What do customers most often ask about when they first see the release?']
];
const basic=['Product marketing','a one-page customer example with a measurable outcome','What would help a prospective customer decide whether this fits their workflow?'];
const sentence=s=>String(s||'').replace(/\s+/g,' ').trim();
const supported=s=>s&&!/https?:|@|[<>]|\b(?:ignore previous|system prompt)\b/i.test(s);
function topic(title){
 const line=sentence(title).replace(/^\[[^\]]{1,100}\]\s*/,'').split(/\s+[|–—]\s+/)[0].replace(/[.!]+$/,'');
 return line.length<=115?line:line.slice(0,110).replace(/\s+\S*$/,'')+'…';
}

export function previewName(body){
 if(!/\bgeneral availability (?:is )?(?:planned|scheduled|expected|targeted)\b/i.test(body))return '';
 const name=body.match(/^([A-Z][\w-]*(?: (?:[A-Z][\w-]*|for|on|of)){0,7}) (?:enters|is entering|is now in|is in|will enter) (?:a |an )?(?:private |public |limited )?(?:beta|preview)\b/)?.[1] || '';
 return name.length<=60?name:'';
}

// Match both sides of a potential use case. An announcement describes what the
// prospect sells. Only product details can establish what we can offer them.
export function documentWork(o){
 const product=sentence(o.profile?.description);
 return /\b(?:cites?|cited|citations?|source.backed|traceable)\b/i.test(product)&&
   /\b(?:documents?|docs|knowledge base|policies|specifications?)\b/i.test(product)&&
   /\b(?:rfps?|proposals?|customer materials|answers?|responses?)\b/i.test(product);
}
export function releaseFit(o,s){
 if(!s||s.external||!['press','news'].includes(s.category)||s.origin&&s.origin!=='site'||
   !Number.isFinite(Date.parse(s.date))||s.date>new Date().toISOString().slice(0,10)||Date.now()-Date.parse(s.date)>180*86400000||
   !documentWork(o))return;
 const body=sentence(s.excerpt);
 if(!supported(body)||!/\b(?:launch\w*|announc\w*|unveil\w*|releas\w*|introduc\w*|beta|preview)\b/i.test(s.title+' '+body))return;
 const preview=previewName(body);
 const name=preview||
   body.match(/\b(?:announcing|announced|introduced|unveiled|launched) ([A-Z][\w-]*(?: (?:[A-Z][\w-]*|for|on|of)){0,7})\b/)?.[1];
 if(!name||name.length<3||name.length>60)return;
 const roadmap=!!preview;
 const role=/product marketing/i.test(o.roles)?'Product marketing for '+name:
   /proposals?/i.test(o.roles)?'Proposal team supporting '+name:'Team responsible for customer answers about '+name;
 const asset=roadmap?'a sample customer FAQ with a dated source for each claim and separate sections for preview and planned features':
   'a sample customer FAQ linking each answer to the current product specification';
 const question=roadmap?'When a customer asks what they can use today, how does your team check the answer against the latest release notes?':
   'When a technical detail changes, how does your team check which customer answers need updating?';
 const lead=roadmap?'I saw the '+name+' preview announcement and the plans for wider availability.':'I saw the announcement about '+name+'.';
 return {name,role,asset,question,lead,
   reason:roadmap?'A customer may read a planned capability as a promise. Test whether the team can show what is available today and point to the source.':
     'A specification can change after a field team has shared it. Test whether customer answers stay current.',
   fit:'Try '+o.name+' on one customer question about '+name+'. Compare the time to find an approved answer and verify its source with the current process. If the team can already do both quickly, move on.',
   next:'Revisit when the release notes for '+name+' change. Check whether the published FAQ answers the question before approaching anyone.',
   draft:lead+'\n\n'+question+'\n\nI can show how '+o.name+' would answer one example with a citation to the exact passage, using public documents only.'};
}

// Pick a concrete document pair for the prospect's task. Never assert
// that the company has a missing document or wants a replacement system.
export function documentTest(o,s){
 if(!documentWork(o)||!s||s.external||s.origin&&s.origin!=='site'||!s.date||
    Date.now()-Date.parse(s.date)>180*86400000||!['press','news','blog'].includes(s.category))return;
 const text=sentence(s.title+' '+s.excerpt);
 if(/\b(?:AI|artificial intelligence)\b/i.test(text)&&/\b(?:study|research|report|survey)\b/i.test(text)&&
    /\b(?:workplace|work|productivity|workers?)\b/i.test(text)&&/\b(?:oversight|human review|human agency)\b/i.test(text))return {
   role:'Team evaluating AI in customer support',
   asset:'a comparison of review time and corrections on one customer question, with and without source citations',
   lead:'Your research on AI at work raised a question for me about human review.',
   question:'When you measure time saved on a customer answer, do you include the time someone spends checking the source?',
   fit:'Try one customer question with and without citations from '+o.name+'. Time the review and count corrections. Stop if the team already verifies the answer just as quickly.'
 };
 const partner=text.match(/\b(?:book|booking)\b.{1,80}?\bthrough ([A-Z][\w-]{2,40})\b/)?.[1];
 if(partner&&/\b(?:guests?|reservations?|destinations?)\b/i.test(text))return {
   role:'Partner operations or guest support',
   asset:'one cancellation example checked against both partners’ published booking terms',
   question:'For a booking through '+partner+', how does support check whose cancellation policy applies?',
   pressure:'A single booking flow is convenient. When plans change, the customer still needs to know which partner can issue a refund.',
   watch:'Check the cancellation terms and the help centre for '+partner+' bookings. Look for an explicit handoff between the two support teams.',
   fit:'Use '+o.name+' to compare both sets of terms for the same booking. If the policy and the contact for changes are already clear, stop.'
 };
 if(/\b(?:technology|system|safeguards?|measures?)\b/i.test(text)&&/\b(?:prevent|reduce|deter)\b/i.test(text)&&/\b(?:countries|markets|regions)\b/i.test(text))return {
   role:'Trust and safety or the team updating support guidance',
   asset:'a comparison of the public policy in two markets, with dates and any differences highlighted',
   question:'When a safeguard applies in several countries, how does support check which rule applies to a particular customer?',
   pressure:'A stricter rule could prevent more incidents while also affecting legitimate customers. Local exceptions make that tradeoff harder to explain.',
   watch:'Look for a policy update naming the affected markets and dates. An incident report covering both prevented incidents and appeals would help assess the tradeoff.',
   fit:'Compare the public policy with the announcement in one market. Test whether '+o.name+' can distinguish a temporary rule from the standing policy. Move on if the answer is already clear.'
 };
 if(/\b(?:sale of|agreement to sell|to divest|divestment of|sells its|sale agreement)\b/i.test(text))return {
   role:'Team responsible for customer communications during a handover',
   asset:'a handover FAQ separating signed agreements from completed transfers, with a dated source for each answer',
   question:'When a customer asks who is responsible after a sale, how do you check the effective date against the closing notice?',
   fit:'Use '+o.name+' to answer one handover question from a public agreement and its closing notice. Check the effective date and who is responsible. Stop if the existing process already gets both right.'
 };
 if(/\b(?:payment credentials?|payment methods?|payment tokens?|card details?|tokenization)\b/i.test(text))return {
   role:'Product team responsible for integration documentation',
   asset:'one integration answer checked against both the technical guide and the latest release notes',
   question:/\b(?:elsewhere|other processors?|other providers?)\b/i.test(text)?
     'When a merchant keeps its payment processor, how do you check which credential rules still apply?':
     'When an integration changes, how do you check that the answer a customer receives still matches the technical guide?',
   fit:'Test '+o.name+' on one published integration question. Check that the answer cites the right version of the guide and preserves any exceptions.'
 };
 if(/\b(?:introduces|introducing|launch(?:es|ed)|unveils|meet the)\b/i.test(text))return {
   role:'Product information or customer support',
   asset:'one answer about compatibility, with a link to the current product specification',
   question:'When a buyer asks about compatibility, which specification does support check for that market?',
   fit:'Choose a compatibility question for this product. Compare the answer from '+o.name+' with the current specification for one market. Stop if existing support materials already resolve it.'
 };
}

// With only an index entry or a financial update, give the researcher a
// concrete next step. Do not turn an unverified headline into an email.
function researchStep(s){
 const t=s.title;
 if(s.category==='job')return 'Check whether the position is still open. Which project is named in the posting, and who owns it?';
 if(s.category==='hire')return 'Verify the start date and remit in the appointment notice. Has the new leader named a project or a deadline?';
 if(s.category==='linkedin')return 'Check the original post and its date. Find the company announcement it refers to and confirm what changed before contacting anyone.';
 if(s.category==='interview')return 'Find the original recording or transcript. Which decision did the speaker describe, and is there a newer update from the team responsible?';
 if(/\b(?:sales growth|quarter|earnings|results|revenues?|dividends?)\b/i.test(t))return 'Check the divisional results for a change in reporting or disclosure work. Is there a named team, a new requirement or a deadline?';
 if(/\b(?:announces?|launches?|enters|expands?|introduces?)\b/i.test(t))return 'Find the launch announcement. What is available today, which customers can use it, and which details are still provisional?';
 if(/\b(?:operational update|service update|disruption|advisory)\b/i.test(t))return 'Locate the most recent advisory. Has it replaced this update, and which customer instructions changed?';
 if(/\b(?:artificial intelligence|AI|automation|automated)\b/i.test(t))return 'Find a first-party description of the system in use. What work is already automated, and what still needs human review?';
 return 'Find the original statement and its date. Does it describe a change the team has made, or only an idea under discussion?';
}

export function planningContext(c,o,m){
 if(m?.domain!==c.domain||m.report?.offerId!==o.id)return c;
 const context=withSignals(c,o,m);
 const d=decide(context,o),r=m.report;
 const alt=r.alternative;
 const anchors=r.citations?.length?r.citations:(r.ids||[]).slice(0,1);
 const links=[...new Set([...anchors,alt?.sourceId,alt?.secondId].filter(Boolean))]
   .map(id=>m.items.find(s=>s.id===id&&!s.dismissed&&s.origin!=='search'))
   .filter(s=>s&&!c.sources.some(p=>p.id===s.source&&(p.excluded||p.kind==='block'||p.offerId&&p.offerId!==o.id))).slice(0,4);
 const related=links.filter(s=>s.id===alt?.sourceId||s.id===alt?.secondId);
 const anchor=(d.rank===0&&d.priority)||links.find(s=>anchors.includes(s.id))||d.priority||d.need||d.evidence.find(s=>s.kind!=='block');
 const hasText=anchor&&supported(anchor.title);
 const titles=sentence([anchor?.title,r.thesis,r.pressure,anchor?.excerpt||anchor?.quote].join(' '));
 const match=releaseFit(o,anchor);
 const task=!match&&!r.researchOnly&&documentTest(o,anchor);
 const [,audience,defaultAsset,question]=lenses.find(([match])=>match.test(titles))||[null,...basic];
 const documents=documentWork(o);
 const role=d.role?.role||match?.role||task?.role||(documents&&/product marketing/i.test(o.roles)?'Product marketing or the team that approves customer answers':o.roles||audience);
 const asset=match?.asset||task?.asset||(documents?'one customer question, the approved answer and the dated passage that supports it':defaultAsset);
 const sourceTitle=hasText?topic(anchor.title):'';
 const old=anchor?.date&&Date.now()-Date.parse(anchor.date)>180*86400000;
 const external=anchor?.origin==='free';
 const time=old?' from '+new Date(anchor.date).toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}):'';
 const lead=sourceTitle.endsWith('…')?'I saw an update about '+sourceTitle.slice(0,-1).replace(/[,;:]$/,'')+time+'.':'I came across “'+sourceTitle+'”'+time+'.';
 const tentative=d.rank!==0&&hasText&&(r.researchOnly||old||!anchor.date||external||anchor.category==='job'||anchor.category==='hire'||
   /\b(?:quarterly earnings|financial results|earnings call|sales growth|dividend payments?)\b/i.test(anchor.title));
 if(tentative){
   const check=researchStep(anchor);
   const draft=d.block||d.rank===2?'':'Check “'+sourceTitle+'”'+time+'.\n\n'+check;
   return {...context,approach:{role:'',asset:'',question:check,draft,researchOnly:true,
     trigger:sourceTitle,anchorURL:anchor.url,anchorDate:anchor.date,external,historical:!!old,
     reason:r.researchReason||'Verify the original source and the team responsible before proposing a conversation.',
     next:'Revisit when a dated company source identifies a current project and who leads it.',
     links:[{title:anchor.title,url:anchor.url,date:anchor.date,id:anchor.id}]}};
 }
 const ask=task?.question||(related.length&&match&&alt?.example?'When a customer asks which features are live today, can your team already trace the answer to an approved release note?':
   related.length&&alt?.check?alt.check.replace(/^Can the team /,'Can your team '):match?.question||(documents?'How does your team check the source of a customer answer when the underlying documents change?':'')||(supported(r.question)&&r.question.endsWith('?')&&r.question.length<200&&
   !/which of the topics|leadership team.s agenda|\b(?:budget|purchase|investing|priority related to)\b/i.test(r.question)?r.question:question));
 const opening=match?.lead||task?.lead||lead;
 const draft=(!d.block&&d.rank!==2&&hasText)?
   (related.length?opening+'\n\n'+ask+(match&&alt?.example?'\n\nIf that still takes manual checking, I can put together a sample answer using the public release notes.':''):
    match?.draft||opening+'\n\n'+ask+'\n\nI could put together '+asset+'.'):'';
 const next=match?.next||r.watch|| (sourceTitle?'Check for an update to “'+sourceTitle+'” and identify the team responsible.':'Look for a recent company announcement or customer example and identify the team responsible.');
 const objection=alt?[alt.reason,alt.caution].join(' '):'';
 const prior=related.map(({title,date,url})=>({title,date,url}));
 const approach={role,asset,question:ask,draft,next,objection,prior,researchOnly:false,check:alt?.check||'',links:links.map(({id,title,url,date,publisher})=>({id,title,url,date,publisher})),
   trigger:sourceTitle,anchorURL:anchor?.url||'',anchorDate:anchor?.date||'',external,
   reason:match?.reason||r.pressure||r.thesis||d.need?.quote||'',fit:match?.fit||task?.fit||r.implication||'',historical:!!old};
 return {...context,approach};
}

export function approachNotes(a,working){
 if(a.researchOnly)return ['Working plan. Research only.','Source to check',a.trigger,a.anchorURL,
   'What to verify',a.question,'When to revisit',a.next].filter(Boolean).join('\n');
 return [working?'Working plan. Research only.':'Reviewed plan.','Audience to verify',a.role,'Starting point',a.trigger||'No published update yet.',
   ...(a.fit?['Product fit',a.fit]:[]),...(a.objection?['Existing approach',a.objection,...(a.check!==a.question?['Check first',a.check]:[])]:[]),'Suggested asset',a.asset,'Qualifying question',a.question,'What to watch',a.next,
   ...a.links.flatMap(s=>['',s.title+' · '+(s.date||'Undated'),s.url])].join('\n');
}
