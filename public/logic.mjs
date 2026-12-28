export const id = () => crypto.randomUUID();
export const today = () => new Date().toISOString().slice(0,10);
export const providerNames = {none:'Source highlights only', ollama:'Ollama', openai:'OpenAI', anthropic:'Anthropic'};
export const kinds = {priority:'Leadership priority', need:'Business need', role:'Who leads the work', hiring:'Hiring activity', block:'Restriction', context:'Background'};
export const types = ['Press release','Company blog','Leadership interview','Careers page','LinkedIn post','Company report','News article','Other'];
export const order = ['Ready for review','Needs research','Other offer','On hold'];

export function domainOf(value) {
  const clean = value.trim();
  if (!clean || /[\s@\\]/.test(clean) || /^[a-z]+:(?!\/\/)/i.test(clean)) throw new Error('Use a company domain such as example.com.');
  const url = new URL(clean.includes('://') ? clean : 'https://' + clean);
  const domain = url.hostname.replace(/^www\./,'').replace(/\.$/,'');
  if (!['http:','https:'].includes(url.protocol) || url.port || domain.length>253 ||
      !domain.includes('.') || /\.(localhost|internal|local|lan|home|invalid|\d+)$/i.test(domain) ||
      !domain.split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error('Enter a public company domain, for example example.com.');
  }
  return domain;
}

function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : ',';
  const tokens = [''];
  let quoted = false;
  for(let i=0;i<line.length;i++){
    const c=line[i];
    if(c==='"'){
      if(quoted && line[i+1]==='"'){ tokens[tokens.length-1]+='"'; i++; }
      else quoted=!quoted;
    } else if(c===sep && !quoted) tokens.push('');
    else tokens[tokens.length-1]+=c;
  }
  if(quoted || tokens.length>3) throw new Error('Use domain, company name and market, in that order.');
  return tokens.map(x=>x.trim());
}

export function parseCompanies(input, current=[]) {
  const seen=new Set(current.map(c=>c.domain));
  const companies=[], errors=[];
  let skipped=0;
  input.split(/\r?\n/).forEach((line,i)=>{
    if(!line.trim()) return;
    try{
      const [address, label, region='']=splitLine(line);
      if(i===0 && /^(domain|website|url)$/i.test(address)) return;
      const domain=domainOf(address);
      if(seen.has(domain)){skipped++;return;}
      const name=label||domain.split('.')[0].replace(/[-_]/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
      if(name.length>120 || region.length>120) throw new Error('Names and markets can each have up to 120 characters.');
      companies.push({id:id(),name,domain,region,sources:[],briefs:{},plans:[]});
      seen.add(domain);
    } catch (error) {
      errors.push('Line '+(i+1)+'. '+(error instanceof TypeError ? 'Check the company domain.' : error.message));
    }
  });
  if(current.length+companies.length>500) errors.push('The workspace limit is 500 companies.');
  return {companies,errors,skipped};
}

export const newest = (a,b) => b.date.localeCompare(a.date);
export const activeSources = (company,offer) => company.sources.filter(s=>!s.excluded && (!s.offerId || s.offerId===offer.id)).sort(newest);
// Match the project, not just the company. A role on a different initiative
// cannot make an unrelated problem ready for an outreach plan.
function sameWork(priority,s,c){
  if(priority.url&&priority.url===s.url)return true;
  const ignore=new Set(('their there about which company teams business product services chief executive officer director president operations employees support global group today manager management future customers update updates primary statement press release first launch announces announced '+c.name).toLowerCase().split(/\s+/));
  const topics=x=>new Set(((x.title+' '+x.quote).toLowerCase().match(/[\p{L}\d]{5,}/gu)||[]).filter(t=>!ignore.has(t)));
  const lead=topics(priority);
  return [...topics(s)].some(t=>lead.has(t));
}
// These are temporary candidates for a draft. They never enter the saved
// source collection and can never override a restriction or a user correction.
export function withSignals(c,o,m){
  if(m?.domain!==c.domain||m.report?.offerId!==o.id||m.report.status!=='ready')return c;
  const extra=[];
  for(const a of m.report.assessments||[]){
    const s=m.items.find(x=>x.id===a.id);
    if(!s||s.source||s.dismissed||s.origin!=='site'||!['press','news','company','hire'].includes(s.category))continue;
    if(!s.date||s.date>today()||s.date<new Date(Date.now()-180*86400000).toISOString().slice(0,10))continue;
    if(!['priority','need','role'].includes(a.kind)||!a.quote||![s.title,s.excerpt].some(t=>t?.includes(a.quote)))continue;
    if(a.kind==='role'&&(!a.role||!(s.title+' '+a.quote).includes(a.role)))continue;
    if(a.kind==='priority'&&m.report.citations?.length&&!m.report.citations.includes(a.id))continue;
    extra.push({id:'signal_'+s.id,title:s.title,date:s.date,quote:a.quote,url:s.url,role:a.role||'',type:'Public update',kind:a.kind,offerId:o.id,automatic:true});
  }
  const priority=activeSources(c,o).find(s=>s.kind==='priority')||extra.find(s=>s.kind==='priority');
  const relevant=extra.filter(s=>s.kind==='priority'?s===priority:priority&&sameWork(priority,s,c));
  return relevant.length?{...c,sources:[...c.sources,...relevant]}:c;
}
export function decide(c, offer) {
  const evidence=activeSources(c,offer);
  const pick=kind=>evidence.find(s=>s.kind===kind);
  const priority=pick('priority'), block=pick('block'), need=pick('need'), role=pick('role');
  const result=(rank,title,reason)=>({status:order[rank],rank,title,reason,priority,block,need,role,evidence});
  if(block) return result(3,'Active restriction','Check the source before contacting this company.');
  if(!priority) return result(1,'Find a company priority','Look for a dated announcement or an interview with a company leader.');
  if(!need && c.sources.some(s=>!s.excluded&&s.kind==='need'&&s.offerId&&s.offerId!==offer.id))
    return result(2,'Check another offer','The need you saved applies to a different offer.');
  if(!need) return result(1,'Find out what the company needs','Look for a specific problem your offer could solve. A job opening alone cannot confirm it.');
  if(!role?.role) return result(1,'Find who leads the work','Look for a source that names the team or person responsible.');
  const linked=[priority,need,role];
  if(linked.some(s=>s.automatic)&&!linked.slice(1).every(s=>sameWork(priority,s,c)))
    return result(1,'Check the connection','Verify that the need and the named role concern this project.');
  if(new Set(linked.map(s=>s.quote.trim().toLowerCase().replace(/\s+/g,' '))).size<3)
    return result(1,'Find distinct quotes','Use a different passage for each claim.');
  if(linked.some(s=>!s.url)) return result(1,'Attach the original links','Link the priority, need and role to their sources before drafting a plan.');
  if(linked.some(s=>s.date < new Date(Date.now()-180*86400000).toISOString().slice(0,10)))
    return result(1,'Check for newer sources','At least one source is more than 180 days old. Find a more recent one.');
  return result(0,'Review your draft','Check whether '+role.role+' is the right contact. The sources do not confirm budget or buying intent.');
}

export async function fingerprint(company, offer) {
  const data = [company.id,company.name,company.region,company.domain,offer.id,offer.name,offer.market,offer.roles,offer.exclusions,offer.event,
    activeSources(company,offer).map(s=>[s.id,s.kind,s.quote,s.url,s.date,s.type,s.title,s.role,s.offerId])];
  if(offer.profile)data.push([offer.profile.website,offer.profile.description,offer.profile.alternatives]);
  if(company.approach?.links?.length){
    data.push(company.approach.links);
    // A publisher can revise an excerpt without changing its URL, title or date.
    if(company.reportStamp)data.push(company.reportStamp);
  }
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}

// A manual brief only used saved sources. A plan also used the monitored report.
export async function planRevision(company,offer,context,report) {
  const manualStamp=company.briefs[offer.id]?await fingerprint(company,offer):null;
  return {...context,manualStamp,analysis:report.status,reportStamp:report.stamp};
}

export function notes(c,o,d,body,includeEvent,day=today()) {
  const lines=[c.name+' | '+o.name, c.domain+' · '+day, '', 'Review status',d.status,'','Role to verify',d.role?.role||'Unknown',
    '', c.approach?.researchOnly?'Research note':'Outreach draft',body.trim()];
  if(includeEvent && o.event) lines.push('','Event context',o.event,'Attendance has not been confirmed.');
  if(o.exclusions) lines.push('','Exclusions to check',o.exclusions);
  lines.push('','Sources');
  for(const s of d.evidence) lines.push('',s.title+' · '+s.date+' · '+kinds[s.kind]+(s.automatic?' · Model interpretation':''),s.quote,s.url||'No public link');
  return lines.join('\n');
}
