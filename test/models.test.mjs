import test from 'node:test';
import assert from 'node:assert/strict';
import {getModels, checkModel, generateBrief, ModelError} from '../server/models.mjs';

const settings = {provider: 'ollama', model: 'local:small'};
const hosted = {provider: 'openai', model: 'test-model'};
const quote = 'The nursery will open this autumn.';
const evidence = {
  company: {name: 'Fictional Tree', domain: 'fictional.example', region: 'West', plans: ['private notes']},
  offer: {id: 'o', name: 'Safety training', market: 'West', event: ''},
  sources: [{id: 'one', title: 'Launch', quote, date: '2026-03-04', kind: 'priority', url: 'https://fictional.example/private'}]
};
const brief = {
  summary: 'A new nursery is planned.', implication: 'Training needs remain unclear.',
  question: 'Does the nursery have a training plan?', draft: 'How do you train new team members?',
  citations: [{ref: 'S1', quote: 'nursery will open'}]
};
const json = body => Response.json(body);
const openai = body => json({status: 'completed', output: [
  {type: 'reasoning'}, {type: 'message', content: [{type: 'output_text', text: JSON.stringify(body)}]}
]});
const anthropic = body => json({stop_reason: 'end_turn', content: [
  {type: 'thinking'}, {type: 'text', text: JSON.stringify(body)}
]});

// No network access, even if a developer has configured keys in their shell.
test.beforeEach(t => {
  const keys = ['AG_OLLAMA_URL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
  const original = keys.map(k => process.env[k]);
  for (const k of keys) delete process.env[k];
  t.after(() => keys.forEach((k,i) => {
    if (original[i] == null) delete process.env[k]; else process.env[k] = original[i];
  }));
  t.mock.method(globalThis, 'fetch', () => { throw new Error('Unmocked request'); });
});

test('discovery only calls local tags and reports key presence without exposing keys', async () => {
  process.env.OPENAI_API_KEY = 'test-secret';
  fetch.mock.mockImplementation(() => json({models: [
    {name: 'local:small'}, {name: 'vendor:cloud'}, {name: 'vendor:12b-cloud'},
    {name: 'alias', remote_model: 'remote'}, {name: 'alias2', remote_host: 'https://cloud.example'},
    {name: 'alias3', details: {remote_model: 'remote'}}, {name: 'not valid'}
  ]}));
  const state = await getModels();
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(fetch.mock.calls[0].arguments[0], 'http://127.0.0.1:11434/api/tags');
  assert.deepEqual(state.ollama, ['local:small']);
  assert.equal(state.ollamaOnline, true);
  assert.equal(state.openai, true);
  assert.equal(state.anthropic, false);
  assert.ok(!JSON.stringify(state).includes('test-secret'));
});

test('non-local servers, URL credentials, invalid models and missing hosted keys fail before any request', async () => {
  for (const host of ['https://example.org','http://key@127.0.0.1:11434','http://localhost.example','http://localhost/path']) {
    process.env.AG_OLLAMA_URL = host;
    assert.equal((await getModels()).ollamaOnline, false);
    await assert.rejects(checkModel(settings), ModelError);
  }
  await assert.rejects(checkModel(hosted), ModelError);
  process.env.OPENAI_API_KEY = 'test-secret';
  await assert.rejects(checkModel({...hosted, model: 'sk-proj-accidental-paste'}), ModelError);
  await assert.rejects(checkModel({...hosted, model: 'test-secret'}), ModelError);
  await assert.rejects(checkModel({...settings, model: 'x\ny'}), ModelError);
  await assert.rejects(checkModel({provider: 'other', model: 'x'}), ModelError);
  await assert.rejects(generateBrief(settings, {...evidence, sources: []}), ModelError);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a remote Ollama alias is rejected before sending company data', async () => {
  fetch.mock.mockImplementation(url => url.endsWith('/tags')
    ? json({models:[{name: settings.model}]})
    : json({remote_host: 'https://ollama.example', capabilities: ['completion'], model_info: {family:'demo'}}));
  await assert.rejects(generateBrief(settings, evidence), /downloaded weights/);
  assert.equal(fetch.mock.callCount(), 2);
  assert.ok(!JSON.stringify(fetch.mock.calls.map(c=>c.arguments)).includes('Fictional Tree'));
});

test('a local structured response resolves a citation to the saved source ID', async () => {
  process.env.AG_OLLAMA_URL = 'http://host.docker.internal:11434';
  process.env.OPENAI_API_KEY = 'test-secret';
  fetch.mock.mockImplementation(url => {
    if (url.endsWith('/tags')) return json({models: [{name: settings.model}]});
    if (url.endsWith('/show')) return json({capabilities: ['completion'], model_info: {family:'test'}});
    return json({done:true, message:{content:JSON.stringify(brief)}});
  });
  assert.deepEqual(await generateBrief(settings, evidence), {...brief, citations:['one']});
  assert.equal(fetch.mock.callCount(), 3);
  const [url, req] = fetch.mock.calls[2].arguments;
  assert.equal(url, 'http://host.docker.internal:11434/api/chat');
  assert.equal(req.redirect, 'error');
  assert.ok(!JSON.stringify(req).includes('test-secret'));
  const b = JSON.parse(req.body);
  assert.equal(b.stream, false);
  assert.equal(b.format.additionalProperties, false);
});

test('cloud checks use the selected provider and a generic prompt', async () => {
  process.env.OPENAI_API_KEY = 'test-a';
  process.env.ANTHROPIC_API_KEY = 'test-b';
  fetch.mock.mockImplementation(url => url.includes('openai') ? openai({ok:true}) : anthropic({ok:true}));
  await checkModel(hosted);
  await checkModel({...hosted, provider:'anthropic'});
  assert.equal(fetch.mock.callCount(), 2);
  const [a,b] = fetch.mock.calls.map(c => c.arguments);
  assert.equal(a[0], 'https://api.openai.com/v1/responses');
  assert.equal(a[1].headers.Authorization, 'Bearer test-a');
  assert.equal(JSON.parse(a[1].body).store, false);
  assert.equal(JSON.parse(a[1].body).text.format.strict, true);
  assert.equal(b[0], 'https://api.anthropic.com/v1/messages');
  assert.equal(b[1].headers['x-api-key'], 'test-b');
  assert.equal(JSON.parse(b[1].body).output_config.format.type, 'json_schema');
  for (const [,request] of [a,b]) {
    assert.equal(request.redirect, 'error');
    assert.doesNotMatch(request.body,/test-a|test-b|Fictional Tree/);
  }
});

test('brief limits data, prioritizes relevant holds, and withholds draft regardless of model output', async () => {
  process.env.ANTHROPIC_API_KEY = 'test-b';
  const sources = Array.from({length: 16}, (_, n) => ({
    ...evidence.sources[0], date: '2026-04-' + String(n + 1).padStart(2,'0'), id:'r' + n, title: 'Post ' + n
  }));
  sources.push(
    {...sources[0], id:'older', date:'2025-01-03', kind:'block', quote: quote + 'x'.repeat(1000) + 'private-tail'},
    {...sources[0], id:'skip', excluded:true, kind:'block', quote:'excluded quote'},
    {...sources[0], id:'other', offerId:'other', kind:'block', quote:'another offer'}
  );
  fetch.mock.mockImplementation(() => anthropic(brief));
  const result = await generateBrief({...hosted, provider:'anthropic'}, {...evidence,sources});
  assert.equal(result.draft, '');
  assert.deepEqual(result.citations, ['older']);
  const request = fetch.mock.calls[0].arguments[1];
  assert.doesNotMatch(request.body,/private|another offer|excluded quote/);
  const rows = JSON.parse(JSON.parse(request.body).messages[0].content).sources;
  assert.equal(rows.length, 12);
  assert.equal(rows[0].quote.length, 1000);
  assert.equal(rows[1].title, 'Post 15');
});

test('unverified excerpts, missing evidence, unsupported fields and incomplete outputs fail closed', async () => {
  process.env.OPENAI_API_KEY = 'test-a';
  for (const citations of [[],[{ref:'S2', quote}],[{ref:'S1',quote:'This is made up'}],[{ref:'S1',quote:'the'}]]) {
    fetch.mock.mockImplementation(() => openai({...brief,citations}));
    await assert.rejects(generateBrief(hosted, evidence), ModelError);
  }
  for (const response of [
    () => openai({...brief, role:'Chief buyer'}),
    () => openai({...brief, summary:''}),
    () => json({status:'incomplete',output:[]}),
    () => json({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]})
  ]) {
    fetch.mock.mockImplementation(response);
    await assert.rejects(generateBrief(hosted,evidence), ModelError);
  }
});

test('provider failures are sanitized and never cause a fallback', async () => {
  process.env.OPENAI_API_KEY = 'test-a';
  for (const response of [
    () => new Response('private API response', {status:401}),
    () => new Response('private API response', {status:429}),
    () => new Response('x'.repeat(1_048_577)),
    () => { throw new Error('private connection failure'); }
  ]) {
    fetch.mock.mockImplementation(response);
    await assert.rejects(checkModel(hosted), e => e instanceof ModelError && !/private|test-a/.test(e.message));
  }
  assert.equal(fetch.mock.callCount(), 4);
});

test('unrelated citations cannot stand in for the leadership priority, and internal notes stay local', async () => {
  process.env.OPENAI_API_KEY = 'test-secret';
  const input = {
    ...evidence,
    offer:{...evidence.offer,event:'Private event',exclusions:'Private client'},
    sources:[...evidence.sources,{...evidence.sources[0],id:'two',kind:'hiring',quote:'A vacancy for a manager.'}]
  };
  fetch.mock.mockImplementation(() => openai({...brief,citations:[{ref:'S2',quote:'vacancy for a manager'}]}));
  await assert.rejects(generateBrief(hosted,input), /primary source/);
  assert.doesNotMatch(fetch.mock.calls[0].arguments[1].body,/Private event|Private client|fictional.example\/private/);
});

