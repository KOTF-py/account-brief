import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { readFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.mjs';
import { recoverOwner } from '../server/store.mjs';

const credentials = {email: 'owner@example.test', password: randomBytes(24).toString('hex')};
const source = {id:'publication', title:'Opening a distributor office', type:'Company blog',
  quote:'Our expansion starts in June.', date:'2020-05-01', kind:'priority',
  url:'https://test.example/article', role:'CEO', offerId:'', excluded:false};
const company = {id:'example', name:'Example', domain:'example.test', region:'North',
  sources:[source], plans:[], briefs:{}};
const offer = {id:'workshops', name:'Workshops', market:'North', roles:'Manager', exclusions:'', event:''};
const workspace = {revision:0, name:'Research', activeOffer:offer.id, offers:[offer],
  companies:[company], model:{provider:'none',model:''}};

async function fixture(t, options = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'accountgraph-test-'));
  let server, base;
  const codeFile = join(dataDir,'setup-code');
  const start = async () => {
    server = createApp({dataDir, ...options});
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    base = 'http://127.0.0.1:' + server.address().port;
  };
  const stop = async () => {
    server.close();
    await once(server, 'close');
  };
  await start();
  t.after(async () => {
    await stop();
    rmSync(dataDir, {recursive:true, force:true});
  });
  const setupBody = { ...credentials, code:readFileSync(codeFile,'utf8').trim() };
  let cookie = '';
  async function send(path, data, more = {}) {
    const headers = {origin:base, cookie, ...more};
    if (data !== undefined) headers['content-type'] ??= 'application/json';
    const response = await fetch(base + path, {
      method:data === undefined ? 'GET' : (path === '/api/workspace' ? 'PUT' : 'POST'),
      headers, body:JSON.stringify(data),
    });
    const text = await response.text();
    return {status: response.status, headers: response.headers,
      body:response.headers.get('content-type').includes('application/json') ? JSON.parse(text) : text};
  }
  async function auth(initial = true) {
    const res = initial ? await send('/api/setup', setupBody) : await send('/api/login', credentials);
    assert.deepEqual(res.body, {ok:true});
    cookie = res.headers.get('set-cookie').split(';')[0];
    return res.headers.get('set-cookie');
  }
  return {send, auth, codeFile, setupBody, dataDir, base, restart:async () => {await stop(); await start();}};
}

test('private account creation, durable owner and workspace, ephemeral sessions', async t => {
  const {send, auth, codeFile, setupBody, restart, dataDir} = await fixture(t);
  const state = () => send('/api/state').then(r => r.body);
  assert.deepEqual(await state(), {setup:true,authenticated:false});
  assert.equal((await send('/api/workspace', workspace)).status,401);
  assert.equal((await send('/api/setup', {...setupBody, code:'wrong'})).status,401);
  assert.equal((await send('/api/setup', {...setupBody, password:'short'})).status,400);
  const cookie = await auth();
  assert.match(cookie,/HttpOnly/);
  assert.match(cookie,/SameSite=Strict/);
  assert.equal(existsSync(codeFile),false);
  assert.deepEqual(await state(), {setup:false, authenticated:true,email:credentials.email,workspace:null});
  assert.equal((await send('/api/setup',setupBody)).status,409);
  assert.equal((await send('/api/login',{...credentials,password:'wrong'})).status,401);
  const saved = await send('/api/workspace',workspace);
  assert.deepEqual(saved.body.workspace, {...workspace,revision:1});
  assert.equal((await send('/api/workspace',workspace)).status,409);
  await restart();
  assert.equal(existsSync(codeFile),false);
  assert.deepEqual(await state(), {setup:false,authenticated:false});
  await auth(false);
  assert.deepEqual((await state()).workspace, saved.body.workspace);
  assert.equal((await send('/api/logout',{})).status,200);
  assert.equal((await send('/api/models')).status,401);
  assert.deepEqual(await state(), {setup:false,authenticated:false});
  const persisted = readFileSync(join(dataDir,'accountgraph.sqlite'));
  assert.ok(!persisted.includes(credentials.password));
  assert.ok(!persisted.includes(setupBody.code));
});

test('owner recovery needs a terminal and cannot create an account or bypass first setup', async t => {
  const {dataDir, codeFile, setupBody, auth} = await fixture(t);
  const uninitialized = join(dataDir, 'missing');
  for (const dir of [uninitialized, dataDir]) {
    await assert.rejects(recoverOwner(dir, () => assert.fail('Unexpected prompt')), /No owner found/);
  }
  assert.equal(existsSync(uninitialized), false);
  assert.equal(readFileSync(codeFile, 'utf8').trim(), setupBody.code);
  await auth();
  const result = spawnSync(process.execPath, [join(import.meta.dirname, '../server.mjs'), '--recover-owner'],
    {env: {...process.env, AG_DATA_DIR: dataDir}, input: '', encoding: 'utf8', timeout: 5000});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /interactive terminal/);
  assert.equal(result.stdout, '');
});

test('reset preserves the workspace and revokes every open session without a restart', async t => {
  const {send, auth, dataDir, codeFile} = await fixture(t, {discovery:{site:async()=>({items:[], channels:[]})}});
  await auth();
  const second = await send('/api/login', credentials, {cookie:''});
  const cookie = second.headers.get('set-cookie').split(';')[0];
  const saved = (await send('/api/workspace', workspace)).body.workspace;
  assert.equal(saved.companies.length, 1);
  const state = headers => send('/api/state', undefined, headers).then(r => r.body);
  const recover = (...answers) => recoverOwner(dataDir, () => answers.shift());
  const {email} = credentials;
  const password = randomBytes(24).toString('hex');
  await assert.rejects(recover('other@example.test'), /email does not match/);
  await assert.rejects(recover(email, 'short'), /12 to 256/);
  await assert.rejects(recover(email, password, password + ' '), /Passwords do not match/);
  assert.equal((await state()).authenticated, true);
  assert.equal((await state({cookie})).authenticated, true);
  await recover(email, password, password);
  assert.equal(existsSync(codeFile), false);
  assert.deepEqual(await state(), {setup:false, authenticated:false});
  assert.deepEqual(await state({cookie}), {setup:false, authenticated:false});
  assert.equal((await send('/api/login', credentials)).status, 401);
  const signedIn = await send('/api/login', {email, password});
  assert.equal(signedIn.status, 200);
  const fresh = signedIn.headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await state({cookie:fresh})).workspace, saved);
  assert.ok(!readFileSync(join(dataDir, 'accountgraph.sqlite')).includes(password));
});

test('static assets, same-origin writes, login budget and private routes', async t => {
  const {send, setupBody} = await fixture(t);
  const home = await send('/');
  assert.equal(home.status,200);
  assert.match(home.body,/<title>Account Brief \| Scabera<\/title>/);
  assert.equal((await send('/api/competitors')).status,401);
  assert.doesNotMatch(home.body,/AccountGraph|mark\.svg/i);
  assert.match(home.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(home.headers.get('cache-control'),'no-store');
  for (const file of ['/server.mjs','/server/store.mjs','/data/setup-code','/data/accountgraph.sqlite','/.env'])
    assert.equal((await send(file)).status,404);
  assert.equal((await send('/api/setup',setupBody, {origin:'https://example.test'})).status,403);
  assert.equal((await send('/api/setup',setupBody, {'content-type':'text/plain'})).status,415);
  assert.equal((await send('/api/setup',{...setupBody, extra:'x'.repeat(5000)})).status,413);
  for (const path of ['/api/article','/api/models/test','/api/brief'])
    assert.equal((await send(path,{})).status,401);
  for (let i=0; i<8; i++) assert.equal((await send('/api/setup',{...setupBody,code:'bad'})).status,401);
  assert.equal((await send('/api/setup',setupBody)).status,429);
  assert.equal((await send('/api/state')).body.setup,true);
});

test('a configured HTTPS reverse proxy requires the signed-in origin and uses secure cookies', async t => {
  const origin = 'https://private.example.test';
  const {base,send,setupBody} = await fixture(t, {origin});
  assert.equal((await send('/api/state')).status,403);
  const setup = requestOrigin => new Promise((resolve,reject) => {
    const req = request(base + '/api/setup', {method:'POST', headers:{
      'host':'private.example.test', 'origin':requestOrigin, 'content-type':'application/json',
    }}, response => {
      response.resume();
      response.on('end', () => resolve(response));
    });
    req.on('error',reject);
    req.end(JSON.stringify(setupBody));
  });
  assert.equal((await setup('https://elsewhere.example.test')).statusCode,403);
  const result = await setup(origin);
  assert.equal(result.statusCode,200);
  const cookie = result.headers['set-cookie'][0];
  assert.match(cookie,/^__Host-ag_session=/);
  assert.match(cookie,/Path=\/; Secure/);
  assert.ok(result.headers['strict-transport-security']);
});

test('validates company and source data, bulk saves by revision, rejects duplicate domains', async t => {
  const {send,auth} = await fixture(t);
  await auth();
  const put = data => send('/api/workspace',{...workspace,...data});
  const mutate = changes => put({companies:[{...company, ...changes}]});
  for (const domain of ['bad domain','localhost','a.local','a.invalid','127.0.0.1','a.example/path','first@host.org'])
    assert.equal((await mutate({domain})).status,400);
  assert.equal((await put({companies:[company,{...company,id:'other',domain:'WWW.EXAMPLE.TEST.'}]})).status,400);
  assert.equal((await put({model:{provider:'none',key:'not-accepted'}})).status,400);
  assert.equal((await put({model:{provider:'openai',model:'sk-test'}})).status,400);
  assert.equal((await mutate({id:'__proto__'})).status,400);
  for (const changes of [{quote:''},{kind:'other'},{date:'9999-04-04'},{date:'2023-02-29'},
    {url:'https://user@example.test/'},{url:'https://example.test/a?token=redacted'},
    {url:'https://example.test/a#auth=redacted'},{url:'not a link'},{offerId:'absent'},{excluded:'true'}])
    assert.equal((await mutate({sources:[{...source,...changes}]})).status,400);
  const companies = Array.from({length:50},(_,i) => ({
    ...company, id:'company-'+i,domain:'WWW.X'+i+'.example',
  }));
  const saved = (await put({companies})).body.workspace;
  assert.equal(saved.revision,1);
  assert.equal(saved.companies.length,50);
  assert.equal(saved.companies[0].domain,'x0.example');
  const writes = await Promise.all(['One','Two'].map(name => put({...saved,name})));
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
});

test('brief generation requires consent and sends only the chosen offer and included sources', async t => {
  const events = [];
  const result = {summary:'New office', implication:'Check the timeline.', question:'When?', draft:'Draft', citations:[source.id]};
  const model = {provider:'ollama',model:'test-only'};
  const adapters = {
    getModels: async () => ({ollama:['test-only']}),
    checkModel: async input => {assert.deepEqual(input, model); return {ok:true};},
    generateBrief: async (...args) => {events.push(args);return result;},
    importArticle: async () => {throw new Error('Unpublished URL');},
  };
  const {send,auth} = await fixture(t, {adapters});
  await auth();
  const sourceList = [
    source, {...source,id:'ignored',excluded:true}, {...source,id:'other',offerId:'other'},
  ];
  const privateCompany = {...company, sources:sourceList, plans:[
    {id:'plan',offerId:offer.id,offer:offer.name,date:'2022-01-01',body:'Private notes',stamp:'version'},
  ], briefs:{[offer.id]:{...result,stamp:'old'}}};
  assert.equal((await send('/api/workspace',{...workspace,companies:[privateCompany],model,
    offers:[offer,{...offer,id:'other'}]})).status,200);
  const body = {companyId:company.id,offerId:offer.id,revision:1};
  assert.equal((await send('/api/brief',body)).status,400);
  assert.equal((await send('/api/brief',{...body,consent:true,revision:0})).status,409);
  assert.equal(events.length,0);
  assert.deepEqual((await send('/api/brief',{...body,consent:true})).body,{brief:result});
  const {id,name,domain,region} = company;
  assert.deepEqual(events, [[model, {company:{id,name,domain,region},offer,sources:[source]}]]);
  assert.deepEqual((await send('/api/models')).body,{ollama:['test-only']});
  assert.deepEqual((await send('/api/models/test',model)).body,{ok:true});
  const failed = await send('/api/article',{url:source.url});
  assert.equal(failed.status,502);
  assert.doesNotMatch(failed.body.error,/Unpublished URL/);
});

test('monitoring is authenticated, uses the saved domain and leaves workspace revisions alone',async t=>{
  const seen=[];
  const {send,auth}=await fixture(t,{discovery:{
    site:async domain=>{seen.push(domain);return {items:[],channels:[]};},
    external:async()=>({items:[],channels:[]})
  }});
  const action={action:'pause',companyId:company.id,domain:company.domain};
  assert.equal((await send('/api/monitor')).status,401);
  assert.equal((await send('/api/monitor',action)).status,401);
  await auth();
  const data=(await send('/api/workspace',workspace)).body.workspace;
  assert.deepEqual(seen,[company.domain]);
  assert.equal((await send('/api/monitor',{...action,domain:'example.org'})).status,409);
  assert.equal((await send('/api/monitor',action,{origin:'https://attacker.example'})).status,403);
  assert.equal((await send('/api/monitor',action)).body.state,'paused');
  assert.equal((await send('/api/monitor?company='+company.id)).body.state,'paused');
  assert.equal((await send('/api/monitor')).body.monitors.length,1);
  assert.deepEqual((await send('/api/state')).body.workspace,data);
});


test('only signed-in owners can fetch logos for saved companies, and repeated views use the cache',async t=>{
  const domains=[];
  const {send,auth}=await fixture(t,{adapters:{fetchIcon:async domain=>{
    domains.push(domain);
    return {type:'image/png',bytes:Buffer.from('fixture picture')};
  }}});
  const path='/api/icon?company='+company.id;
  assert.equal((await send(path)).status,401);
  await auth();
  await send('/api/workspace',workspace);
  assert.equal((await send('/api/icon?company=unknown')).status,404);
  assert.equal((await send(path,undefined,{'sec-fetch-site':'cross-site'})).status,403);
  const a=await send(path+'&domain=ignore.test');
  assert.equal(a.headers.get('content-type'),'image/png');
  assert.equal(a.headers.get('cache-control'),'no-store');
  assert.match(a.headers.get('content-security-policy'),/sandbox/);
  assert.equal(a.body,'fixture picture');
  assert.equal((await send(path)).body,a.body);
  assert.deepEqual(domains,[company.domain]);
});

test('paused companies and unavailable icons use a local fallback without accepting remote vectors',async t=>{
  let calls=0;
  const {send,auth}=await fixture(t,{adapters:{fetchIcon:async ()=>{
    calls++;return {type:'image/svg+xml',bytes:Buffer.from('<svg onload="bad"></svg>')};
  }}});
  await auth();
  await send('/api/workspace',workspace);
  const path='/api/icon?company='+company.id;
  const act=action=>send('/api/monitor',{action,companyId:company.id,domain:company.domain});
  await act('pause');
  const fallback=await send(path);assert.equal(calls,0);
  assert.equal(fallback.headers.get('content-type'),'image/svg+xml');
  await act('resume');
  const result=await send(path);
  assert.equal(calls,1);
  assert.equal(result.body,fallback.body);
  assert.doesNotMatch(result.body,/onload|script/);
});


test('product preview and automatic research are private, scoped to the offer and separate from user edits',async t=>{
  const calls=[];
  const signal={title:'New workshop',url:'https://example.test/workshop',category:'press',
    excerpt:'The company is launching a training centre for its newly appointed distributors.',date:new Date().toISOString().slice(0,10)};
  const {send,auth}=await fixture(t,{adapters:{
    readProduct:async host=>{assert.equal(host,'ourproduct.test');return {name:'Our product',description:'Teach people to sell',alternatives:''};},
    analyzeSignals:async(_settings,{items,company,offer})=>{
      calls.push({company,offer,items});
      return {summary:'New workshop',citations:[items[0].id],assessments:[{id:items[0].id,quote:items[0].excerpt,kind:'priority'}]};
    },
    suggestCompetitors:async()=>({items:[{name:'Option A',domain:'optiona.test',verified:false}]}),
  },discovery:{site:async()=>({items:[signal],channels:[],people:[],linkedin:'https://linkedin.com/company/example'}),
    external:async()=>({items:[],channels:[]})}});
  const path='/api/product-preview',preview={website:'www.ourproduct.test'};
  assert.equal((await send(path,preview)).status,401);
  await auth();
  for(const website of ['localhost','127.0.0.1','bad.test?token=x','user:password@domain.org'])
    assert.equal((await send(path,{website})).status,400);
  assert.equal((await send(path,preview)).body.name,'Our product');
  const profile={website:'ourproduct.test',description:'Enablement',alternatives:'Other workshops'};
  const data={...workspace,offers:[{...offer,profile}],model:{provider:'openai',model:'test-only'}};
  const put=payload=>send('/api/workspace',payload);
  assert.equal((await put({...data,model:{...data.model,automatic:'yes'}})).status,400);
  const a=(await put(data)).body.workspace;
  const feed=async()=>(await send('/api/monitor?company=example')).body;
  assert.equal((await feed()).report.status,'off');
  assert.equal(calls.length,0);
  const b=(await put({...a,model:{...a.model,automatic:true}})).body.workspace;
  for(let n=0;n<10&&(await feed()).report.status!=='ready';n++)await new Promise(r=>setImmediate(r));
  const m=await feed();
  assert.equal(m.report.status,'ready');
  assert.equal(m.linkedin,'https://linkedin.com/company/example');
  assert.deepEqual(m.report.citations,[m.items[0].id]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].offer.profile.description,'Enablement');
  assert.doesNotMatch(JSON.stringify(calls),/Our expansion starts in June|exclusions/);
  assert.equal((await send('/api/competitors')).body.items[0].verified,false);
  assert.deepEqual((await send('/api/state')).body.workspace,b);
  assert.match((await send('/api/monitor')).body.monitors[0].report.outreach.title,/needs/);
  await send('/api/monitor',{companyId:'example',domain:company.domain,action:'dismiss',itemId:m.items[0].id});
  assert.equal((await feed()).report.status,'sparse');
  assert.equal((await feed()).report.summary,undefined);
});

