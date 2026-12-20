// Orbit — serveur de synchronisation
// - Plusieurs « espaces » (un par projet / équipe), chacun avec son code d'accès
// - Création d'espace via POST /api/spaces, protégée par ADMIN_CODE
// - WebSocket temps réel (/ws?code=CODE_ESPACE)
// - Webhook GitHub (/github/webhook) : routé vers l'espace dont le repo correspond, relie les commits aux tâches via "#12"
// - Notifications Discord par espace (optionnel)
// - Sert aussi l'interface web (dossier ui/) pour un accès navigateur
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = +(process.env.PORT || 8787);
const ADMIN_CODE = process.env.ADMIN_CODE || process.env.TEAM_CODE || '';
const GITHUB_SECRET = process.env.GITHUB_SECRET || '';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || ''; // repli si l'espace n'a pas le sien
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UI_DIR = process.env.UI_DIR || path.join(__dirname, '..', 'ui');
const SPACES_DIR = path.join(DATA_DIR, 'spaces');
const UI_ROOT = path.resolve(UI_DIR);
const MAX_ACTIVITY = 400, MAX_COMMITS = 600, MAX_SPACES = 200, MAX_DAYS = 730, MAX_TASKS = 2000;
const DAY = 864e5;

if (!ADMIN_CODE) console.warn('[orbit] ADMIN_CODE est vide : la création d\'espaces est désactivée.');
if (!GITHUB_SECRET) console.warn('[orbit] GITHUB_SECRET est vide : le webhook GitHub est désactivé.');
fs.mkdirSync(SPACES_DIR, { recursive: true });

// ---------- Modèles ----------
const TEMPLATES = {
  jam: {
    classes: [['prog', 'Programmation', '#ff6a3d'], ['art', 'Graphisme', '#c5dcc8'], ['son', 'Son & musique', '#f2c14e'], ['gd', 'Game & level design', '#8fb3ff']],
    phases: [['Concept & prototype', 2], ['Production', 4], ['Contenu & polish', 2], ['Build & rendu', 1]],
  },
  logiciel: {
    classes: [['dev', 'Développement', '#ff6a3d'], ['design', 'Design & UX', '#c5dcc8'], ['qa', 'Tests & qualité', '#f2c14e'], ['gestion', 'Gestion & doc', '#8fb3ff']],
    phases: [['Cadrage', 15], ['Développement', 55], ['Tests', 20], ['Livraison', 10]],
  },
  vide: { classes: [['general', 'Général', '#c5dcc8']], phases: [] },
};
// Répartit les phases proportionnellement sur la durée, sans trou ni chevauchement
function splitPhases(weights, days) {
  const list = weights.slice(0, days), total = list.reduce((s, w) => s + w[1], 0);
  let from = 1, acc = 0;
  return list.map(([name, w], i) => {
    acc += w;
    const to = i === list.length - 1 ? days : Math.max(from, Math.min(days - (list.length - 1 - i), Math.round(days * acc / total)));
    const ph = { id: 'p' + (i + 1), name, from, to };
    from = to + 1; return ph;
  });
}

// ---------- Validation ----------
const STATUSES = ['todo', 'doing', 'review', 'done'];
const PRIOS = ['basse', 'normale', 'haute', 'crit'];
const str = (v, n = 200) => (typeof v === 'string' ? v : '').slice(0, n);
const int = (v, lo, hi, d) => { v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const id = v => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : null);
const color = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#c5dcc8');
const repoUrl = v => { const m = String(v || '').trim().match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/); return m ? `https://github.com/${m[1]}/${m[2]}` : ''; };
const discordUrl = v => (/^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(String(v || '').trim()) ? String(v).trim() : '');
const PERIODS = ['jour', 'semaine'];
const MAX_LOG = 1000;
const isoDate = (v, d) => { const t = new Date(v); return isNaN(t) ? d : t.toISOString(); };

function cleanProject(p, prev) {
  const start = isoDate(p.start, prev ? prev.start : new Date().toISOString());
  const fallbackEnd = new Date(Date.parse(start) + DAY * 9).toISOString();
  let end = isoDate(p.end, prev && prev.end ? prev.end : fallbackEnd);
  if (Date.parse(end) <= Date.parse(start)) end = new Date(Date.parse(start) + DAY).toISOString();
  // Le client calcule le nombre de jours calendaires dans son fuseau ; on borne et on contrôle la cohérence
  const approx = Math.ceil((Date.parse(end) - Date.parse(start)) / DAY) + 1;
  let days = int(p.days, 1, MAX_DAYS, approx);
  if (Math.abs(days - approx) > 2) days = Math.min(MAX_DAYS, approx);
  return {
    name: str(p.name, 80).trim() || 'Projet', theme: str(p.theme, 160),
    start, end, days, repo: repoUrl(p.repo), discord: discordUrl(p.discord),
    phases: (Array.isArray(p.phases) ? p.phases : []).slice(0, 16).map(ph => {
      const from = int(ph.from, 1, days, 1);
      return { id: id(ph.id) || crypto.randomUUID().slice(0, 8), name: str(ph.name, 60) || 'Phase', from, to: int(ph.to, from, days, from) };
    }),
  };
}
// Le client envoie la définition des compteurs ; le total et l'historique ne bougent que via counter.add
function cleanCounters(list, prev) {
  const old = new Map((prev || []).map(c => [c.id, c]));
  return (Array.isArray(list) ? list : []).filter(c => c && typeof c === 'object').slice(0, 12).map(c => {
    const o = old.get(id(c.id)), per = PERIODS.includes(c.per) ? c.per : '';
    return {
      id: o ? o.id : id(c.id) || crypto.randomUUID().slice(0, 8),
      label: str(c.label, 40).trim() || 'Compteur',
      target: int(c.target, 0, 100000, 0),
      goal: per ? int(c.goal, 1, 10000, 1) : 0, per, solo: !!c.solo,
      count: o ? o.count : 0, log: o ? o.log : [],
    };
  });
}
function cleanTask(st, t, prev) {
  const days = st.project.days;
  const startDay = int(t.startDay, 1, days, 1), endDay = int(t.endDay, startDay, days, startDay);
  return {
    id: id(t.id) || crypto.randomUUID().slice(0, 12),
    num: prev ? prev.num : st.nextNum++,
    title: str(t.title, 140).trim() || 'Sans titre',
    notes: str(t.notes, 4000),
    classId: id(t.classId) || '',
    assignees: Array.isArray(t.assignees) ? t.assignees.map(id).filter(Boolean).slice(0, 12) : [],
    status: STATUSES.includes(t.status) ? t.status : 'todo',
    prio: PRIOS.includes(t.prio) ? t.prio : 'normale',
    startDay, endDay,
    checklist: Array.isArray(t.checklist) ? t.checklist.slice(0, 60).map(c => ({ t: str(c && c.t, 160), done: !!(c && c.done) })).filter(c => c.t) : [],
    counters: cleanCounters(t.counters, prev && prev.counters),
    commits: prev ? prev.commits || [] : [],
    created: prev ? prev.created : Date.now(),
    updated: Date.now(),
  };
}
const cleanMember = m => {
  // Un membre peut avoir plusieurs classes ; classId (la première) reste pour la compatibilité
  const ids = [...new Set((Array.isArray(m.classIds) ? m.classIds : [m.classId]).map(id).filter(Boolean))].slice(0, 12);
  return { id: id(m.id) || crypto.randomUUID().slice(0, 12), name: str(m.name, 40).trim() || 'Anonyme', classIds: ids, classId: ids[0] || '', color: color(m.color) };
};
const cleanClass = c => ({ id: id(c.id) || crypto.randomUUID().slice(0, 8), name: str(c.name, 40).trim() || 'Classe', color: color(c.color) });

// ---------- Espaces : stockage ----------
const spaces = new Map(); // id -> state
const byCode = new Map(); // code -> id
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let c;
  do { const b = crypto.randomBytes(12); c = [0, 4, 8].map(o => Array.from(b.subarray(o, o + 4), x => ALPHA[x % 32]).join('')).join('-'); } while (byCode.has(c));
  return c;
}
const fileOf = sid => path.join(SPACES_DIR, sid + '.json');
const timers = new Map();
function save(st) {
  clearTimeout(timers.get(st.id));
  timers.set(st.id, setTimeout(() => writeNow(st), 300));
}
function writeNow(st) {
  timers.delete(st.id);
  const tmp = fileOf(st.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(st, null, 1));
  fs.renameSync(tmp, fileOf(st.id));
}
function register(st) { st.code = String(st.code).toUpperCase(); spaces.set(st.id, st); byCode.set(st.code, st.id); }

function normalize(st) {
  // Compatibilité avec la v1.0 (pas de date de fin)
  if (!st.project.end) st.project.end = new Date(Date.parse(st.project.start) + DAY * (st.project.days || 9)).toISOString();
  if (!('discord' in st.project)) st.project.discord = '';
  for (const m of st.members) if (!Array.isArray(m.classIds)) m.classIds = m.classId ? [m.classId] : [];
  return st;
}
for (const f of fs.readdirSync(SPACES_DIR)) {
  if (!f.endsWith('.json')) continue;
  try { const st = normalize(JSON.parse(fs.readFileSync(path.join(SPACES_DIR, f), 'utf8'))); if (id(st.id) && st.code) register(st); }
  catch (e) { console.warn('[orbit] espace illisible', f, e.message); }
}
// Migration : ancien fichier unique de la v1.0 → un espace dont le code est l'ancien TEAM_CODE
const LEGACY = path.join(DATA_DIR, 'state.json');
if (fs.existsSync(LEGACY)) {
  try {
    const st = normalize(JSON.parse(fs.readFileSync(LEGACY, 'utf8')));
    st.id = crypto.randomUUID().slice(0, 12); const legacy = String(process.env.TEAM_CODE || '').trim().toUpperCase().replace(/\s+/g, '');
    st.code = legacy && !byCode.has(legacy) ? legacy : newCode();
    st.created = Date.now(); register(st); writeNow(st);
    fs.renameSync(LEGACY, LEGACY + '.migre');
    console.log(`[orbit] Ancien projet migré dans un espace. Code : ${st.code}`);
  } catch (e) { console.warn('[orbit] migration impossible', e.message); }
}

function createSpace(body) {
  const tpl = Object.hasOwn(TEMPLATES, body.template) ? TEMPLATES[body.template] : TEMPLATES.vide;
  const project = cleanProject(body);
  const st = {
    version: 2, id: crypto.randomUUID().slice(0, 12), code: newCode(), created: Date.now(),
    project: { ...project, phases: splitPhases(tpl.phases, project.days) },
    classes: tpl.classes.map(([cid, name, col]) => ({ id: cid, name, color: col })),
    members: [], tasks: [], commits: [], activity: [], nextNum: 1,
  };
  register(st); writeNow(st);
  return st;
}

// ---------- Activité & Discord ----------
function log(st, type, text, extra = {}) {
  st.activity.unshift({ ts: Date.now(), type, text: str(text, 300), ...extra });
  st.activity.length = Math.min(st.activity.length, MAX_ACTIVITY);
}
function discord(st, content) {
  const url = st.project.discord || DISCORD_WEBHOOK_URL; if (!url) return;
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: `Orbit · ${st.project.name}`.slice(0, 80), content: content.slice(0, 1900), allowed_mentions: { parse: [] } }) })
    .catch(e => console.warn('[discord]', e.message));
}
const STATUS_FR = { todo: 'À faire', doing: 'En cours', review: 'À vérifier', done: 'Terminé' };
const memberName = (st, mid) => (st.members.find(m => m.id === mid) || {}).name || 'Quelqu\'un';

// ---------- Opérations client ----------
function apply(st, op, actor) {
  const who = memberName(st, actor);
  switch (op.op) {
    case 'task.put': {
      if (!op.item || typeof op.item !== 'object') return false;
      const prev = st.tasks.find(t => t.id === op.item.id);
      if (!prev && st.tasks.length >= MAX_TASKS) return false;
      const t = cleanTask(st, op.item, prev);
      if (prev) Object.assign(prev, t); else st.tasks.push(t);
      if (!prev) log(st, 'task', `${who} a créé #${t.num} ${t.title}`, { num: t.num });
      else if (op.prevStatus && op.prevStatus !== t.status) {
        log(st, 'status', `${who} a passé #${t.num} ${t.title} en « ${STATUS_FR[t.status]} »`, { num: t.num, status: t.status });
        if (t.status === 'done' || t.status === 'review') discord(st, `**${who}** a passé **#${t.num} ${t.title}** en *${STATUS_FR[t.status]}*`);
      }
      return true;
    }
    case 'counter.add': {
      const t = st.tasks.find(x => x.id === op.taskId), c = t && (t.counters || []).find(x => x.id === op.counterId);
      const n = Math.max(int(op.n, -100, 100, 0), c ? -c.count : 0);
      if (!c || !n) return false;
      c.count += n;
      c.log.push({ ts: Date.now(), by: st.members.some(m => m.id === actor) ? actor : '', n });
      if (c.log.length > MAX_LOG) c.log.splice(0, c.log.length - MAX_LOG);
      return true;
    }
    case 'task.del': {
      const t = st.tasks.find(x => x.id === op.id); if (!t) return false;
      st.tasks = st.tasks.filter(x => x.id !== op.id);
      log(st, 'task', `${who} a supprimé #${t.num} ${t.title}`); return true;
    }
    case 'member.put': {
      if (!op.item || typeof op.item !== 'object') return false;
      const m = cleanMember(op.item), i = st.members.findIndex(x => x.id === m.id);
      if (i < 0) { if (st.members.length >= 100) return false; st.members.push(m); log(st, 'team', `${m.name} a rejoint l'équipe`); } else st.members[i] = m;
      return true;
    }
    case 'member.del':
      st.members = st.members.filter(m => m.id !== op.id);
      st.tasks.forEach(t => { t.assignees = t.assignees.filter(a => a !== op.id); });
      return true;
    case 'class.put': {
      if (!op.item || typeof op.item !== 'object') return false;
      const c = cleanClass(op.item), i = st.classes.findIndex(x => x.id === c.id);
      if (i < 0) { if (st.classes.length >= 30) return false; st.classes.push(c); } else st.classes[i] = c; return true;
    }
    case 'class.del':
      st.classes = st.classes.filter(c => c.id !== op.id);
      for (const m of st.members) { m.classIds = (m.classIds || []).filter(c => c !== op.id); m.classId = m.classIds[0] || ''; }
      return true;
    case 'project.put':
      if (!op.item || typeof op.item !== 'object') return false;
      st.project = cleanProject(op.item, st.project);
      st.tasks.forEach(t => { t.endDay = Math.min(t.endDay, st.project.days); t.startDay = Math.min(t.startDay, t.endDay); });
      return true;
    default: return false;
  }
}

// ---------- GitHub ----------
const CLOSE_RE = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?|termine|terminé|finit|fini)\s+#(\d+)/gi;
function spacesForRepo(payload) {
  const full = String(payload.repository && payload.repository.full_name || '').toLowerCase();
  if (!full) return [];
  return [...spaces.values()].filter(st => st.project.repo && st.project.repo.toLowerCase().endsWith('/' + full));
}
function handlePush(st, payload) {
  const branch = String(payload.ref || '').replace('refs/heads/', '');
  if (String(payload.ref || '').startsWith('refs/tags/')) return 0;
  const repo = payload.repository && payload.repository.full_name;
  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  let linked = 0, added = 0;
  for (const c of commits.slice(0, 50)) {
    const sha = str(c.id, 40); if (!sha || st.commits.some(x => x.sha === sha)) continue;
    added++;
    const msg = str(c.message, 500);
    const nums = [...new Set([...msg.matchAll(/#(\d+)/g)].map(m => +m[1]))];
    const closes = new Set([...msg.matchAll(CLOSE_RE)].map(m => +m[1]));
    const files = [...(c.added || []), ...(c.modified || []), ...(c.removed || [])].slice(0, 40).map(f => str(f, 200));
    const author = str((c.author && (c.author.username || c.author.name)) || 'inconnu', 60);
    const url = /^https:\/\/github\.com\//.test(c.url || '') ? c.url : '';
    st.commits.unshift({ sha, msg, author, url, ts: Date.parse(c.timestamp) || Date.now(), branch: str(branch, 100), repo: str(repo, 120), files, tasks: nums });
    for (const n of nums) {
      const t = st.tasks.find(x => x.num === n); if (!t) continue;
      linked++;
      t.commits = [sha, ...(t.commits || []).filter(s => s !== sha)].slice(0, 50);
      if (closes.has(n) && t.status !== 'done' && t.status !== 'review') {
        t.status = 'review'; t.updated = Date.now();
        log(st, 'status', `Commit de ${author} : #${t.num} ${t.title} passe en « À vérifier »`, { num: n, status: 'review' });
        discord(st, `Commit de **${author}** : **#${t.num} ${t.title}** passe en *À vérifier*`);
      }
    }
    log(st, 'commit', `${author} a poussé sur ${branch} : ${msg.split('\n')[0]}`, { sha, nums });
  }
  st.commits.length = Math.min(st.commits.length, MAX_COMMITS);
  if (added) discord(st, `**${added}** commit(s) poussé(s) sur \`${branch}\`${linked ? `, ${linked} lien(s) vers des tâches` : ''}`);
  return added;
}
function verifySig(raw, sig) {
  if (!GITHUB_SECRET) return false; // sans secret, n'importe qui pourrait inventer des commits
  if (typeof sig !== 'string' || !sig.startsWith('sha256=')) return false;
  const exp = Buffer.from('sha256=' + crypto.createHmac('sha256', GITHUB_SECRET).update(raw).digest('hex'));
  const got = Buffer.from(sig);
  return exp.length === got.length && crypto.timingSafeEqual(exp, got);
}

// ---------- HTTP ----------
function readBody(req, max, cb) {
  const chunks = []; let size = 0, done = false;
  req.on('data', c => { size += c.length; if (size > max) { done = true; req.destroy(); } else chunks.push(c); });
  req.on('end', () => { if (!done) cb(Buffer.concat(chunks)); });
}
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(obj));
}
const safeEq = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
let lastFail = 0;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  // CORS pour l'API : l'appli de bureau tourne depuis file://
  if (req.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
    return res.end();
  }
  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/api/info'))
    return json(res, 200, { ok: true, app: 'orbit', version: 2, canCreate: !!ADMIN_CODE });

  if (req.method === 'POST' && url.pathname === '/api/spaces') {
    return readBody(req, 64 * 1024, raw => {
      let body; try { body = JSON.parse(raw.toString('utf8')); } catch { return json(res, 400, { error: 'Requête invalide.' }); }
      if (!ADMIN_CODE) return json(res, 403, { error: 'La création d\'espaces est désactivée sur ce serveur (ADMIN_CODE non défini).' });
      // Ralentit les essais de code à la chaîne
      if (Date.now() - lastFail < 1500) return json(res, 429, { error: 'Trop d\'essais, patiente quelques secondes.' });
      if (!safeEq(body.adminCode, ADMIN_CODE)) { lastFail = Date.now(); return json(res, 403, { error: 'Code administrateur incorrect.' }); }
      if (spaces.size >= MAX_SPACES) return json(res, 507, { error: 'Nombre maximal d\'espaces atteint sur ce serveur.' });
      const st = createSpace(body);
      console.log(`[orbit] Espace créé : ${st.project.name} (${st.id})`);
      return json(res, 201, { id: st.id, code: st.code, name: st.project.name, webhook: '/github/webhook' });
    });
  }

  if (req.method === 'POST' && url.pathname === '/github/webhook') {
    return readBody(req, 5e6, raw => {
      if (!verifySig(raw, req.headers['x-hub-signature-256'])) { res.writeHead(401); return res.end('bad signature'); }
      const ev = req.headers['x-github-event'];
      let body;
      try {
        const txt = raw.toString('utf8');
        // GitHub envoie du JSON ou du form-urlencoded (payload=...) selon le réglage du webhook
        const form = String(req.headers['content-type'] || '').includes('urlencoded') && new URLSearchParams(txt).get('payload');
        body = JSON.parse(form || txt);
      } catch { res.writeHead(400); return res.end('bad json'); }
      if (!body || typeof body !== 'object') { res.writeHead(400); return res.end('bad payload'); }
      if (ev === 'ping') { res.writeHead(200); return res.end('pong'); }
      if (ev !== 'push') { res.writeHead(200); return res.end('ignored'); }
      try {
        const targets = spacesForRepo(body);
        let n = 0;
        for (const st of targets) { n += handlePush(st, body); save(st); broadcast(st); }
        res.writeHead(200); res.end(targets.length ? `ok ${n}` : 'aucun espace lié à ce repo');
      } catch (e) { console.warn('[webhook]', e.message); res.writeHead(500); res.end('erreur'); }
    });
  }
  if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
  let p;
  try { p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''); } catch { res.writeHead(400); return res.end(); }
  if (!p) p = 'index.html';
  const file = path.join(UI_ROOT, p);
  if (!file.startsWith(UI_ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }); res.end(data);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') return sock.destroy();
  const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
  const sid = byCode.get(code);
  if (!sid) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => { ws.spaceId = sid; wss.emit('connection', ws); });
});
const clientsOf = st => [...wss.clients].filter(c => c.spaceId === st.id && c.readyState === 1);
const stateMsg = (st, n) => JSON.stringify({ type: 'state', state: st, online: n });
// Une rafale d'opérations (ex. décalage de toutes les tâches) ne donne qu'un envoi de l'état complet
const queued = new Set();
function broadcast(st) {
  if (queued.has(st.id)) return;
  queued.add(st.id);
  setTimeout(() => {
    queued.delete(st.id);
    const list = clientsOf(st), msg = stateMsg(st, list.length);
    for (const c of list) c.send(msg);
  }, 25);
}
function presence(st) {
  const list = clientsOf(st), msg = JSON.stringify({ type: 'online', online: list.length });
  for (const c of list) c.send(msg);
}
wss.on('connection', ws => {
  const st = spaces.get(ws.spaceId); if (!st) return ws.close();
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.send(stateMsg(st, clientsOf(st).length));
  presence(st);
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.op !== 'string') return;
    try { if (apply(st, msg, id(msg.actor))) { save(st); broadcast(st); } }
    catch (e) { console.warn('[op]', e.message); ws.send(JSON.stringify({ type: 'error', message: 'Opération refusée' })); }
  });
  ws.on('close', () => presence(st));
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) ws.terminate(); else { ws.isAlive = false; ws.ping(); } } }, 30000);

process.on('uncaughtException', e => console.error('[orbit] erreur inattendue', e));
server.listen(PORT, () => console.log(`[orbit] Orbit en écoute sur :${PORT} — ${spaces.size} espace(s)`));
function flush() { for (const [sid] of timers) { const st = spaces.get(sid); if (st) writeNow(st); } process.exit(0); }
process.on('SIGTERM', flush); process.on('SIGINT', flush);
