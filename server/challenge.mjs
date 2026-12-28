// Compare the work a prospect may already have covered with the work the
// offer does. A headline is a lead to check, never proof of adoption.
const families=[
  [/\b(?:enterprise search|internal (?:documents?|knowledge|docs)|knowledge management|knowledge base|citations?|rfps?|proposals?)\b/i,
   /\b(?:enterprise search|knowledge management|knowledge base|workplace search|internal (?:ai|search|knowledge)|knowledge search|document analysis|renewals? agent|ai renewals?|proposal automation|drafting proposals|document (?:retrieval|search)|employee assistant|copilot|glean|intranet)\b/i,
   'Can the team already trace a customer answer to an approved document and see when it changed?',
   'Ask for one answer that still needs a manual check. If the existing tool can show the current source, there is little reason to switch.'],
  [/\b(?:crm|leads?|outbound|sales automation|pipeline)\b/i,
   /\b(?:crm|salesforce|hubspot|sales (?:cloud|automation|platform)|lead routing)\b/i,
   'Which handoff still needs work outside the current sales system?',
   'Check whether a configuration change would remove the extra step before suggesting another tool.'],
  [/\b(?:campaigns?|email marketing|social media|marketing automation)\b/i,
   /\b(?:marketing automation|mailchimp|klaviyo|social media management|email campaigns?|campaign management|sprout social|hootsuite)\b/i,
   'Does the team already plan, approve and measure campaigns in one place?',
   'Look for a repeated manual approval or reporting step. If the current workflow covers it, leave the account on the watchlist.'],
  [/\b(?:analytics|reporting|data warehouse|dashboards?)\b/i,
   /\b(?:data warehouse|snowflake|tableau|power bi|analytics platform|reporting platform|looker|amplitude)\b/i,
   'What question still takes a custom report to answer?',
   'Check whether an existing dashboard could answer it before suggesting a new platform.']
];
const action=/\b(?:adopt\w*|implement\w*|deploy(?:ed|ing|s)?|built|using|used|uses|integrat\w*|partner(?:s|ed|ship)?|in.house|employee\w*|already|powers?|rolled out)\b/i;
const adjacent=/\b(?:AI (?:assistant|partners?|agents?|tools?)|generative AI|internal automation|AI for employees|mistral AI)\b/i;
const cleanTerms=s=>new Set(s.toLowerCase().match(/[\p{L}]{5,}/gu)?.filter(w=>!/^(?:their|tools|users|offers|about|teams?|market|solutions?|company|using|enterprises?|customers?|products?|technology|software|systems?|platform|service|enables?|business|across|application|based|which|through|improve|efficiency|digital|marketing|support|ready|makes|every|first|helps?)$/i.test(w))||[]);
function family(o){return families.find(f=>f[0].test(o.name+' '+(o.profile?.description||'')));}
export function overlap(item,o){
  if(item.category==='job'||item.category==='hire'||item.category==='linkedin'||item.origin==='search')return 0;
  const text=item.title+' '+(item.origin==='free'?'':item.excerpt||'');
  const f=family(o),deployed=action.test(text);
  if(f?.[1].test(text))return deployed?5:4;
  if(f===families[0]&&adjacent.test(text)&&deployed)return 3;
  const words=cleanTerms(o.name+' '+(o.profile?.description||''));
  if(deployed&&[...cleanTerms(text)].filter(w=>words.has(w)).length>=2)return 2;
  return 0;
}

export function challenge(offer,items,trial){
  const f=family(offer);
  const candidates=items.map(s=>({s,score:overlap(s,offer)})).filter(x=>x.score)
    .sort((a,b)=>b.score-a.score||Number(a.s.origin==='free')-Number(b.s.origin==='free')||b.s.date.localeCompare(a.s.date));
  const match=candidates[0]?.s;
  const external=items.every(i=>i.origin==='free');
  const dated=items.some(i=>i.origin==='site'&&i.recent);
  const internal=match?.origin==='site'&&/\b(?:our (?:own|internal)|employees? (?:use|used|are using)|we (?:use|deployed|built|implemented|rolled out))\b/i.test(match.excerpt);
  const check=trial?'Can the team already trace the answer to an approved release note and see when it changed?':f?.[2]||'How is this work done today, and where does the current approach fall short?';
  let caution=f?.[3]||'Compare one task with the existing process. Stop if the team has already solved it.';
  if(external||!dated)caution='Wait for a dated statement from the company before proposing a change.';
  if(trial)caution='Test one changing product claim against the current release notes. If the team can already find and verify it quickly, move on.';
  const reason=internal?'The company describes a workflow it already uses. Check which teams it covers and which steps still require manual review.':match?(match.origin==='free'?'This listing may point to related work. Check the original and who uses it before assuming a gap.':
    'The company has described related work. Verify whether it is an internal tool, a partner service or something sold to customers.'):
    external?'Only listings were found. Verify an original company statement before treating these headlines as a priority.':
    !dated?'No recent first-party update establishes a current project. Check whether the older material still applies.':
    'The sources reviewed do not identify an existing solution for this task. That does not mean the task is unsolved.';
  return {example:internal?match.excerpt.slice(0,400):'',sourceId:match?.id||'',secondId:candidates[1]?.score>=3?candidates[1].s.id:'',reason,check,caution,external,dated};
}
