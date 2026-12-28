import { createMonitor } from './server/monitor.mjs';
import { createResearch } from './server/research.mjs';
import {readProduct} from './server/discover.mjs';
import {decide,withSignals} from './public/logic.mjs';
import { createBrands } from './server/brand.mjs';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { mkdirSync, realpathSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { ArticleError, importArticle } from './server/article.mjs';
import { ModelError, checkModel, generateBrief, getModels } from './server/models.mjs';
import { RequestError, conflict, domain as productDomain, id, modelChoice, openStore, record, recoverOwner, sourceURL } from './server/store.mjs';

const root = import.meta.dirname;
const publicDir = realpathSync(join(root, 'public'));
const types = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.webp', 'image/webp'], ['.woff2', 'font/woff2'],
]);
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; object-src 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(),microphone=(),geolocation=()',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cache-Control': 'no-store',
};
const notFound = () => new RequestError('Resource not found.', 404);

function json(res, body, status = 200) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(body));
}

async function serveFile(req, res, path) {
  const name = path === '/' ? 'index.html' : path.slice(1);
  const type = types.get(extname(name));
  if (!type || !/^[\w-]+(?:\/[\w-]+)*\.[a-z0-9]+$/i.test(name)) throw notFound();
  const file = await realpath(join(publicDir, name)).catch(() => null);
  if (!file || !file.startsWith(publicDir + sep)) throw notFound();
  const body = await readFile(file);
  res.writeHead(200, {'Content-Type': type, 'Content-Length': body.length});
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function readJSON(req, max = 4096) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))
    throw new RequestError('Expected JSON.', 415);
  const tooLarge = () => new RequestError('Request too large.', 413);
  if (Number(req.headers['content-length']) > max) throw tooLarge();
  let length = 0;
  const parts = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > max) throw tooLarge();
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new RequestError('Invalid JSON.');
  }
}

// A single-owner installation has one sign-in budget, independent of proxy headers.
function createSessions(secure, ownerVersion) {
  const sessions = new Map();
  const duration = 12 * 60 * 60;
  const name = secure ? '__Host-ag_session' : 'ag_session';
  const suffix = '; HttpOnly; SameSite=Strict; ' + (secure ? 'Path=/; Secure' : 'Path=/api');
  let failures = [];
  let busy = false;

  function read(req) {
    const cookie = (req.headers.cookie ?? '').split(';').map(k => k.trim()).find(k => k.startsWith(name + '='));
    const token = cookie?.slice(name.length + 1);
    const session = sessions.get(token);
    if (!session) return;
    if (session.expires > Date.now() && session.version === ownerVersion()) return token;
    sessions.delete(token);
  }
  function logout(res, token) {
    sessions.delete(token);
    res.setHeader('Set-Cookie', name + '=; Max-Age=0' + suffix);
  }
  async function login(res, token, authenticate) {
    failures = failures.filter(time => Date.now() - time < 60000);
    if (busy || failures.length >= 8) throw new RequestError('Too many attempts. Try again in one minute.', 429);
    busy = true;
    let version;
    try {
      version = await authenticate();
      if (version !== ownerVersion()) throw new RequestError('Please sign in again.', 401);
    } catch (err) {
      failures.push(Date.now());
      throw err;
    } finally {
      busy = false;
    }
    failures = [];
    sessions.delete(token);
    if (sessions.size >= 12) sessions.delete(sessions.keys().next().value);
    const fresh = randomBytes(32).toString('base64url');
    sessions.set(fresh, {version, expires: Date.now() + duration * 1000});
    res.setHeader('Set-Cookie', name + '=' + fresh + '; Max-Age=' + duration + suffix);
  }
  return { read, login, logout };
}

function allowedOrigin(req, configured) {
  const host = req.headers.host;
  if (configured) {
    if (configured.host === host) return configured.origin;
  } else {
    const port = req.socket.localPort;
    const suffix = port === 80 ? '' : ':' + port;
    if (['localhost', '127.0.0.1', '[::1]'].some(name => host === name + suffix))
      return 'http://' + host;
  }
  throw new RequestError('Unexpected host.', 403);
}

function briefInputs(store, body) {
  record(body, ['companyId', 'offerId', 'revision', 'consent']);
  if (body.consent !== true) throw new RequestError('Confirm that the selected model can use these sources.');
  const w = store.workspace();
  if (!w || w.revision !== body.revision) throw conflict();
  if (w.model.provider === 'none') throw new RequestError('Choose a model first.');
  const companyId = id(body.companyId);
  const offerId = id(body.offerId);
  const company = w.companies.find(c => c.id === companyId);
  const offer = w.offers.find(o => o.id === offerId);
  if (!company || !offer) throw notFound();
  const sources = company.sources.filter(s => !s.excluded && (!s.offerId || s.offerId === offerId));
  if (!sources.length) throw new RequestError('Add a source for this offer first.');
  const {name, domain, region} = company;
  return [w.model, {company: {id: companyId, name, domain, region}, offer, sources}];
}

export function createApp({
  dataDir = join(root, 'data'), origin = '', discovery = {},
  adapters = {importArticle, checkModel, generateBrief, getModels},
} = {}) {
  const site = origin ? new URL(origin) : null;
  if (site && (site.protocol !== 'https:' || site.origin !== origin))
    throw new Error('AG_ORIGIN must be an HTTPS origin such as https://account-brief.example.com');
  mkdirSync(dataDir, {recursive: true, mode: 0o700});
  const resolvedDir = realpathSync(dataDir);
  if (resolvedDir === publicDir || resolvedDir.startsWith(publicDir + sep))
    throw new Error('Choose a private data directory outside public/.');
  const store = openStore(resolvedDir);
  const sessions = createSessions(Boolean(site), store.ownerVersion);
  const monitor = createMonitor(store,{...discovery,onScan:cid=>research.reconcile(store.workspace(),cid)});
  const research = createResearch(store,monitor,adapters);
  const detail = m=>({...m,report:research.report(m.id)});
  const brands = createBrands(monitor,adapters.fetchIcon);
  let running = false;

  // Serialize explicitly requested imports and generation on this single-owner instance.
  async function integrate(req, res, route) {
    const body = await readJSON(req, 16384);
    if (!sessions.read(req)) throw new RequestError('Please sign in again.', 401);
    if (running) throw new RequestError('One request is already in progress. Try again shortly.', 429);
    running = true;
    try {
      if(route==='POST /api/product-preview'){
        const {website}=record(body,['website']);
        const domain=productDomain(website);
        const comparisons=[];
        const result=await (adapters.readProduct??readProduct)(domain,{signal:AbortSignal.timeout(20000),
          onComparison:({name,url})=>comparisons.push({name,url})})
          .catch(()=>{throw new RequestError('Could not read the public homepage. Add a description instead.',422);});
        if(!sessions.read(req))throw new RequestError('Please sign in again.',401);
        return json(res,{...result,comparisons});
      }
      if (route === 'POST /api/article') {
        record(body, ['url']);
        const url = sourceURL(body.url, true);
        try {
          json(res, await adapters.importArticle(url));
        } catch (error) {
          if (error instanceof ArticleError) throw new RequestError(error.message, 422);
          throw new RequestError('Source unavailable. Paste a verified excerpt instead.', 502);
        }
        return;
      }
      const isTest = route === 'POST /api/models/test';
      const params = isTest ? modelChoice(body) : briefInputs(store, body);
      try {
        if (isTest) json(res, await adapters.checkModel(params));
        else json(res, {brief: await adapters.generateBrief(...params)});
      } catch (error) {
        if (error instanceof ModelError)
          throw new RequestError(error.message, error.status >= 400 && error.status < 600 ? error.status : 422);
        throw new RequestError('Model unavailable. Check your provider and try again.', 502);
      }
    } finally {
      running = false;
    }
  }

  async function handle(req, res) {
    for (const [k,v] of Object.entries(securityHeaders)) res.setHeader(k,v);
    const expected = allowedOrigin(req, site);
    if (site) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (!req.url.startsWith('/') || req.url.startsWith('//')) throw notFound();
    const path = req.url.split('?', 1)[0];
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    if (!path.startsWith('/api/')) {
      if (!readOnly) throw notFound();
      return serveFile(req, res, path);
    }
    if ((!readOnly || req.headers.origin) && req.headers.origin !== expected)
      throw new RequestError('Unexpected request origin.', 403);
    if (['cross-site','same-site'].includes(req.headers['sec-fetch-site']))
      throw new RequestError('Use this workspace directly.', 403);

    const route = req.method + ' ' + path;
    const token = sessions.read(req);
    if (route === 'GET /api/state') {
      const email = store.ownerEmail();
      return json(res, token ? {setup: false, authenticated: true, email, workspace: store.workspace()}
        : {setup: !email, authenticated: false});
    }
    if (route === 'POST /api/setup' || route === 'POST /api/login') {
      const body = await readJSON(req);
      await sessions.login(res, token, () => store.authenticate(body, route === 'POST /api/setup'));
      return json(res, {ok:true});
    }
    if (route === 'POST /api/logout') {
      sessions.logout(res, token);
      return json(res, {ok:true});
    }
    if (!token) throw new RequestError('Please sign in again.', 401);
    switch (route) {
      case 'PUT /api/workspace': {
        const workspace = await readJSON(req, 8 * 1024 * 1024);
        if (!sessions.read(req)) throw new RequestError('Please sign in again.', 401);
        const result = store.save(workspace);
        monitor.reconcile(result);
        research.reconcile(result);
        brands.reconcile();
        return json(res, {workspace: result});
      }
      case 'GET /api/icon': {
        const cid=new URL(req.url,expected).searchParams.get('company');
        const image=await brands.get(cid);
        if (!sessions.read(req)) throw new RequestError('Please sign in again.',401);
        res.writeHead(200,{'Content-Type':image.type,'Content-Length':image.bytes.length,
          'Content-Security-Policy':"default-src 'none'; sandbox",'Referrer-Policy':'no-referrer'});
        return res.end(image.bytes);
      }
      case 'GET /api/monitor': {
        const m=monitor.get(new URL(req.url,expected).searchParams.get('company'));
        if(m.monitors){
          const w=store.workspace(), offer=w?.offers.find(o=>o.id===w.activeOffer);
          const byId=new Map(w?.companies.map(c=>[c.id,c]));
          return json(res,{monitors:m.monitors.map(row=>{
            const report=research.report(row.id,false);
            if(report.status==='ready'){
              const {rank,status,title}=decide(withSignals(byId.get(row.id),offer,detail(monitor.get(row.id))),offer);
              report.outreach={rank,status,title};
            }
            return {...row,report};
          })});
        }
        return json(res,detail(m));
      }
      case 'GET /api/competitors': return json(res,research.report(''));
      case 'POST /api/competitors/recheck': {
        const {offerId,stamp}=record(await readJSON(req),['offerId','stamp']);
        if(!sessions.read(req))throw new RequestError('Please sign in again.',401);
        return json(res,research.recheck(id(offerId),stamp));
      }
      case 'POST /api/monitor': {
        const body = await readJSON(req);
        if (!sessions.read(req)) throw new RequestError('Please sign in again.',401);
        const changed=monitor.command(body);
        research.reconcile(store.workspace(),changed.id);
        brands.reconcile();
        return json(res,detail(changed));
      }
      case 'GET /api/models': {
        return json(res, await adapters.getModels());
      }
      case 'POST /api/product-preview':
      case 'POST /api/article':
      case 'POST /api/models/test':
      case 'POST /api/brief':
        return integrate(req, res, route);
      default:
        throw notFound();
    }
  }

  const server = createServer({requestTimeout: 20000, headersTimeout: 10000}, (req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.end();
      if (error instanceof RequestError) return json(res, {error:error.message}, error.status);
      json(res, {error:'Could not complete the request. Check the local installation.'}, 500);
    });
  });
  server.once('listening', () => {monitor.start();research.reconcile();});
  server.once('close', () => { research.stop();brands.stop(); monitor.stop(); store.close(); });
  return server;
}

async function recoverFromTerminal(dataDir) {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new RequestError('Password recovery requires an interactive terminal.');
  // Readline handles terminal editing, but its echo and history must never retain a password.
  const output = new Writable({write(_chunk, _encoding, done) { done(); }});
  const input = createInterface({input: process.stdin, output, terminal: true, historySize: 0});
  const cancel = new AbortController();
  input.once('SIGINT', () => input.close());
  input.once('close', () => cancel.abort());
  try {
    if (!process.stdin.isRaw) throw new RequestError('Cannot hide terminal input.');
    await recoverOwner(dataDir, async label => {
      process.stdout.write(label);
      const value = await input.question('', {signal: cancel.signal});
      process.stdout.write('\n');
      return value;
    });
    console.log('Password updated. All sessions signed out.');
  } finally {
    input.close();
  }
}

function startServer(dataDir) {
  const port = Number(process.env.AG_PORT || 3483);
  const host = process.env.AG_HOST || '127.0.0.1';
  const origin = process.env.AG_ORIGIN || '';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid AG_PORT.');
  const app = createApp({dataDir, origin});
  app.on('error', startupFailure);
  app.listen(port, host);
}

function startupFailure() {
  console.error('Cannot start Account Brief. Check the server settings and data directory.');
  process.exitCode = 1;
}

if (import.meta.main) {
  process.umask(0o077);
  const dataDir = resolve(process.env.AG_DATA_DIR || join(root,'data'));
  if (process.argv.length === 2) {
    try {
      startServer(dataDir);
    } catch {
      startupFailure();
    }
  } else if (process.argv.length === 3 && process.argv[2] === '--recover-owner') {
    try {
      await recoverFromTerminal(dataDir);
    } catch (error) {
      console.error(error instanceof RequestError ? error.message :
        error.name === 'AbortError' ? 'Recovery cancelled.' : 'Recovery failed. Check the private data directory.');
      process.exitCode = 1;
    }
  } else {
    console.error('Usage: node server.mjs [--recover-owner]');
    process.exitCode = 1;
  }
}
