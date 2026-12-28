import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { domainToASCII } from 'node:url';
import { promisify } from 'node:util';

export class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function requireValue(condition, message) {
  if (!condition) throw new RequestError(message);
}

export function record(value, fields) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => fields.includes(key)), 'Unexpected request fields.');
  return value;
}

function text(value, field, max, required = false) {
  if (!required && value === undefined) return '';
  requireValue(typeof value === 'string' && value.length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value),
    'Check ' + field + '. Use up to ' + max + ' characters.');
  const result = value.trim();
  requireValue(!required || result, 'Enter ' + field + '.');
  return result;
}

export function id(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value) &&
    !(value in Object.prototype) && value !== 'prototype', 'Invalid record ID.');
  return value;
}

function list(values, max, label, normalize) {
  requireValue(Array.isArray(values) && values.length <= max, 'Provide up to ' + max + ' ' + label + '.');
  const result = values.map(normalize);
  requireValue(new Set(result.map(item => item.id)).size === result.length, 'Duplicate ID in ' + label + '.');
  return result;
}

function calendarDate(input) {
  const d = text(input, 'date', 10, true);
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d && Date.parse(d) <= Date.now(),
    'Choose a valid date no later than today.');
  return d;
}

export function domain(value) {
  const raw = text(value, 'company domain', 253, true);
  const host = domainToASCII(raw).toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const labels = host.split('.');
  requireValue(!/[\s/\\@#%:?\[\]]/.test(raw) && host.length <= 253 && labels.length > 1 &&
    !isIP(host) && !['localhost', 'local', 'internal', 'lan', 'home', 'invalid'].includes(labels.at(-1)) &&
    /^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)) &&
    labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)),
    'Enter a domain such as example.com, without a path or port.');
  return host;
}

export function sourceURL(value, required = false) {
  const url = text(value, 'source URL', 2048, required);
  if (!url) return '';
  const parsed = URL.parse(url);
  requireValue(/^https?:\/\/[^/]/i.test(url) && !/[\s\\]/.test(url) && parsed && !parsed.username && !parsed.password,
    'Enter an HTTP or HTTPS source link without credentials.');
  const keys = [...parsed.searchParams.keys(), ...new URLSearchParams(parsed.hash.slice(1)).keys()];
  requireValue(!keys.some(key => /(?:token|signature|secret|password|api[-_]?key|credential|^auth$|^code$|^sig$)/i.test(key)),
    'Remove credentials and private access parameters from the link.');
  return url;
}

export function modelChoice(value) {
  const {provider, model, automatic} = record(value, ['provider', 'model', 'automatic']);
  requireValue(automatic === undefined || typeof automatic === 'boolean', 'Invalid background analysis choice.');
  requireValue(['none', 'ollama', 'openai', 'anthropic'].includes(provider), 'Choose a supported model provider.');
  if (provider === 'none') return {provider,model:''};
  const name = text(model, 'model name', 160, true);
  requireValue(/^[a-z0-9][a-z0-9._:/-]*$/i.test(name) && !/^sk-/i.test(name),
    'Use a model name. API keys belong in the server configuration.');
  return { provider, model: name, ...(automatic === undefined ? {} : {automatic}) };
}

function normalizeOffer(o) {
  record(o, ['id', 'name', 'market', 'roles', 'exclusions', 'event', 'profile','checkSites']);
  requireValue(o.checkSites===undefined||typeof o.checkSites==='boolean','Invalid competitor verification choice.');
  const profile = o.profile === undefined ? {} : record(o.profile, ['website','description','alternatives']);
  const website=text(profile.website, 'product domain', 253);
  const description=text(profile.description, 'product details', 1500);
  const alternatives=text(profile.alternatives, 'alternatives', 500);
  return {
    id: id(o.id), name: text(o.name, 'offer name', 120, true),
    market: text(o.market, 'market', 120), roles: text(o.roles, 'target roles', 500),
    exclusions: text(o.exclusions, 'exclusions', 1000), event: text(o.event, 'event', 1000),
    ...(o.checkSites?{checkSites:true}:{}),
    ...(website||description||alternatives ? {profile:{website:website?domain(website):'',description,alternatives}} : {}),
  };
}

function normalizeSource(s, offers) {
  record(s, ['id', 'type', 'title', 'url', 'date', 'quote', 'kind', 'role', 'offerId', 'excluded']);
  requireValue(['priority', 'need', 'role', 'hiring', 'block', 'context'].includes(s.kind),
    'Choose what this source shows.');
  const offerId = s.offerId ?? '';
  requireValue(offerId === '' || offers.has(offerId), 'Check which offer the source applies to.');
  requireValue(s.excluded === undefined || typeof s.excluded === 'boolean', 'Invalid source selection.');
  return {
    id: id(s.id), type: text(s.type, 'source type', 50, true), title: text(s.title, 'source title', 200, true),
    url: sourceURL(s.url), date: calendarDate(s.date), quote: text(s.quote, 'excerpt', 4000, true),
    kind: s.kind, role: text(s.role, 'role', 200), offerId, excluded: s.excluded ?? false,
  };
}

function normalizeBrief(b) {
  record(b, ['summary', 'implication', 'question', 'draft', 'citations', 'stamp']);
  requireValue(Array.isArray(b.citations) && b.citations.length <= 100, 'Check the source citations.');
  return {
    summary: text(b.summary, 'summary', 4000), implication: text(b.implication, 'implication', 4000),
    question: text(b.question, 'question', 4000), draft: text(b.draft, 'draft', 6000),
    citations: b.citations.map(id), stamp: text(b.stamp, 'brief version', 256),
  };
}

function normalizePlan(p) {
  record(p, ['id', 'offerId', 'offer', 'date', 'body', 'stamp']);
  const date = text(p.date, 'plan date', 32, true);
  calendarDate(date.slice(0, 10));
  requireValue(date.length === 10 || (date[10] === 'T' && Number.isFinite(Date.parse(date))), 'Invalid plan date.');
  return {
    id: id(p.id), offerId: id(p.offerId), offer: text(p.offer, 'offer', 120),
    // A snapshot can include all 100 dated excerpts and their full URLs.
    date, body: text(p.body, 'plan', 650000, true), stamp: text(p.stamp, 'plan version', 256),
  };
}

function normalizeCompany(c, offers) {
  record(c, ['id', 'name', 'domain', 'region', 'sources', 'briefs', 'plans']);
  const briefs = c.briefs ?? {};
  requireValue(typeof briefs === 'object' && !Array.isArray(briefs) && Object.keys(briefs).length <= 30,
    'Check the briefs for this company.');
  return {
    id: id(c.id), name: text(c.name, 'company name', 120, true), domain: domain(c.domain),
    region: text(c.region, 'company region', 120),
    sources: list(c.sources ?? [], 100, 'sources per company', s => normalizeSource(s, offers)),
    briefs: Object.fromEntries(Object.entries(briefs).map(([key,b]) => [id(key), normalizeBrief(b)])),
    plans: list(c.plans ?? [], 100, 'plans per company', normalizePlan),
  };
}

function normalizeWorkspace(w) {
  record(w, ['name', 'revision', 'offers', 'activeOffer', 'companies', 'model']);
  const offers = list(w.offers, 30, 'offers', normalizeOffer);
  const ids = new Set(offers.map(o => o.id));
  requireValue(ids.has(w.activeOffer), 'Choose an existing offer.');
  requireValue(Number.isSafeInteger(w.revision) && w.revision >= 0, 'Invalid workspace version.');
  const companies = list(w.companies ?? [], 500, 'companies', c => normalizeCompany(c, ids));
  requireValue(new Set(companies.map(c => c.domain)).size === companies.length,
    'This company domain is already on your watchlist.');
  return {
    name: text(w.name, 'workspace name', 120, true), revision: w.revision + 1,
    offers, activeOffer: w.activeOffer, companies, model: modelChoice(w.model ?? {provider: 'none'}),
  };
}

const deriveKey = promisify(scrypt);
function passwordKey(password, salt) {
  return deriveKey(password, salt, 64, {N: 2 ** 16, r: 8, p: 2, maxmem: 96 * 1024 * 1024});
}

function validatePassword(password) {
  requireValue(typeof password === 'string' && password.length >= 12 && password.length <= 256 &&
    password.trim().length > 0, 'Use 12 to 256 characters for your password.');
}

// Recovery opens an existing database without running first-time setup or starting monitoring.
export async function recoverOwner(dir, prompt) {
  const file = join(dir, 'accountgraph.sqlite');
  const missing = 'No owner found. Check the data directory and complete first setup.';
  requireValue(existsSync(file), missing);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 3000;');
    const owner = db.prepare('SELECT email, salt FROM owner WHERE id=1').get();
    requireValue(owner, missing);
    const email = await prompt('Owner email: ');
    requireValue(email.trim().toLowerCase() === owner.email, 'Owner email does not match.');
    const password = await prompt('New password: ');
    validatePassword(password);
    requireValue(await prompt('Confirm new password: ') === password, 'Passwords do not match.');
    const salt = randomBytes(16);
    const hash = await passwordKey(password, salt);
    const updated = db.prepare('UPDATE owner SET salt=?, password_hash=? WHERE id=1 AND email=? AND salt=?')
      .run(salt, hash, owner.email, owner.salt);
    requireValue(updated.changes === 1, 'Owner credentials changed during recovery. Try again.');
  } finally {
    db.close();
  }
}

const loginFailure = () => new RequestError('Check your email and password.', 401);
export const conflict = () => new RequestError('The workspace changed. Reload before saving or generating a brief.', 409);

export function openStore(dir) {
  const db = new DatabaseSync(join(dir, 'accountgraph.sqlite'));
  db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 3000;');
  db.exec('CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), email TEXT NOT NULL, salt BLOB NOT NULL, password_hash BLOB NOT NULL) STRICT;');
  db.exec('CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, data TEXT) STRICT;');
  db.exec('INSERT OR IGNORE INTO workspace VALUES (1, 0, NULL)');
  const ownerEmail = () => db.prepare('SELECT email FROM owner').get()?.email;
  // The salt changes on each reset, including resets made by a separate console process.
  const revision = db.prepare('SELECT hex(salt) AS version FROM owner WHERE id=1');
  const ownerVersion = () => revision.get()?.version;
  const setupFile = join(dir, 'setup-code');
  if (!ownerEmail() && !existsSync(setupFile)) {
    const code = randomBytes(18).toString('base64url');
    writeFileSync(setupFile, code + '\n', {mode: 0o600, flag: 'wx'});
  }

  async function authenticate(body, setup) {
    record(body, setup ? ['email', 'password', 'code'] : ['email', 'password']);
    const {password} = body;
    const email = text(body.email, 'email', 254, true).toLowerCase();
    if (setup) {
      if (ownerEmail()) throw new RequestError('Setup is complete. Sign in instead.', 409);
      const expected = Buffer.from(readFileSync(setupFile, 'utf8').trim());
      const code = Buffer.from(text(body.code, 'setup code', 128, true));
      if (code.length !== expected.length || !timingSafeEqual(expected, code))
        throw new RequestError('Check the code in your setup-code file.', 401);
      requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email), 'Enter a valid email address.');
      validatePassword(password);
      const salt = randomBytes(16);
      const passwordHash = await passwordKey(password, salt);
      const created = db.prepare('INSERT OR IGNORE INTO owner VALUES (1, ?, ?, ?)').run(email, salt, passwordHash);
      if (!created.changes) throw new RequestError('Setup is complete. Sign in instead.', 409);
      // A stale code file cannot reopen setup. The owner row is authoritative.
      try { unlinkSync(setupFile); } catch { console.warn('Setup completed. Remove the obsolete setup-code file.'); }
      return salt.toString('hex').toUpperCase();
    }
    const owner = db.prepare('SELECT *, hex(salt) AS version FROM owner WHERE id=1').get();
    if (!owner || typeof password !== 'string' || password.length > 256) throw loginFailure();
    const key = await passwordKey(password, owner.salt);
    if (!timingSafeEqual(key, owner.password_hash) || email !== owner.email) throw loginFailure();
    return owner.version;
  }

  function save(workspace) {
    const result = normalizeWorkspace(workspace);
    const data = JSON.stringify(result);
    if (Buffer.byteLength(data) > 8 * 1024 * 1024) throw new RequestError('Workspace size exceeds 8 MiB.', 413);
    const updated = db.prepare('UPDATE workspace SET revision=?, data=? WHERE id=1 AND revision=?')
      .run(result.revision, data, workspace.revision);
    if (!updated.changes) throw conflict();
    return result;
  }

  return {
    db, close: () => db.close(), ownerEmail, ownerVersion, authenticate, save,
    workspace: () => JSON.parse(db.prepare('SELECT data FROM workspace').get().data),
  };
}
