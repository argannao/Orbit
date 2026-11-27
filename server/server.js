// Orbit — serveur de synchronisation d'équipe
// - WebSocket temps réel (/ws) protégé par un code d'équipe
// - Webhook GitHub (/github/webhook) : relie les commits aux tâches via "#12"
// - Notifications Discord optionnelles
// - Sert aussi l'interface web (dossier ui/) pour un accès navigateur
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = +(process.env.PORT || 8787);
const TEAM_CODE = process.env.TEAM_CODE || '';
const GITHUB_SECRET = process.env.GITHUB_SECRET || '';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UI_DIR = process.env.UI_DIR || path.join(__dirname, '..', 'ui');
const DATA_FILE = path.join(DATA_DIR, 'state.json');
const MAX_ACTIVITY = 400, MAX_COMMITS = 600;

if (!TEAM_CODE) console.warn('[orbit] ATTENTION : TEAM_CODE est vide, n\'importe qui peut se connecter.');

// ---------- État ----------
function defaultState() {
  const start = new Date(); start.setHours(18, 0, 0, 0);
  return {
    version: 1,
    project: {
      name: 'Notre jeu de jam', theme: '', start: start.toISOString(), days: 9, repo: '',
      phases: [
        { id: 'p1', name: 'Concept & prototype', from: 1, to: 2 },
        { id: 'p2', name: 'Production', from: 3, to: 6 },
        { id: 'p3', name: 'Contenu & polish', from: 7, to: 8 },
        { id: 'p4', name: 'Build & rendu', from: 9, to: 9 },
      ],
    },
    classes: [
      { id: 'prog', name: 'Programmation', color: '#ff6a3d' },
      { id: 'art', name: 'Graphisme', color: '#c5dcc8' },
      { id: 'son', name: 'Son & musique', color: '#f2c14e' },
      { id: 'gd', name: 'Game & level design', color: '#8fb3ff' },
    ],
    members: [], tasks: [], commits: [], activity: [], nextNum: 1,
  };
}
let state;
try { state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
catch { state = defaultState(); }
fs.mkdirSync(DATA_DIR, { recursive: true });

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, DATA_FILE);
  }, 300);
}

// ---------- Validation ----------
const STATUSES = ['todo', 'doing', 'review', 'done'];
const PRIOS = ['basse', 'normale', 'haute', 'crit'];
const str = (v, n = 200) => (typeof v === 'string' ? v : '').slice(0, n);
const int = (v, lo, hi, d) => { v = Math.round(+v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const id = v => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : null);
const color = v => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : '#c5dcc8');

function cleanTask(t, prev) {
  const days = state.project.days;
  const startDay = int(t.startDay, 1, days, 1), endDay = int(t.endDay, startDay, days, startDay);
  return {
    id: id(t.id) || crypto.randomUUID().slice(0, 12),
    num: prev ? prev.num : state.nextNum++,
    title: str(t.title, 140) || 'Sans titre',
    notes: str(t.notes, 4000),
    classId: id(t.classId) || '',
    assignees: Array.isArray(t.assignees) ? t.assignees.map(id).filter(Boolean).slice(0, 12) : [],
    status: STATUSES.includes(t.status) ? t.status : 'todo',
    prio: PRIOS.includes(t.prio) ? t.prio : 'normale',
    startDay, endDay,
    checklist: Array.isArray(t.checklist) ? t.checklist.slice(0, 60).map(c => ({ t: str(c && c.t, 160), done: !!(c && c.done) })).filter(c => c.t) : [],
    commits: prev ? prev.commits || [] : [],
    created: prev ? prev.created : Date.now(),
    updated: Date.now(),
  };
}
function cleanMember(m) { return { id: id(m.id) || crypto.randomUUID().slice(0, 12), name: str(m.name, 40) || 'Anonyme', classId: id(m.classId) || '', color: color(m.color) }; }
function cleanClass(c) { return { id: id(c.id) || crypto.randomUUID().slice(0, 8), name: str(c.name, 40) || 'Classe', color: color(c.color) }; }
function cleanProject(p) {
  const days = int(p.days, 1, 60, 9);
  const start = new Date(p.start);
  return {
    name: str(p.name, 80) || 'Projet', theme: str(p.theme, 120),
    start: isNaN(start) ? state.project.start : start.toISOString(), days,
    repo: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(p.repo || '') ? p.repo.replace(/\/$/, '') : '',
    phases: (Array.isArray(p.phases) ? p.phases : []).slice(0, 12).map(ph => {
      const from = int(ph.from, 1, days, 1); return { id: id(ph.id) || crypto.randomUUID().slice(0, 8), name: str(ph.name, 60) || 'Phase', from, to: int(ph.to, from, days, from) };
    }),
  };
}

// ---------- Activité & Discord ----------
function log(type, text, extra = {}) {
  state.activity.unshift({ ts: Date.now(), type, text: str(text, 300), ...extra });
  state.activity.length = Math.min(state.activity.length, MAX_ACTIVITY);
}
function discord(content) {
  if (!DISCORD_WEBHOOK_URL) return;
  fetch(DISCORD_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: content.slice(0, 1900), allowed_mentions: { parse: [] } }) })
    .catch(e => console.warn('[discord]', e.message));
}
const STATUS_FR = { todo: 'À faire', doing: 'En cours', review: 'À vérifier', done: 'Terminé' };
const memberName = mid => (state.members.find(m => m.id === mid) || {}).name || 'Quelqu\'un';

// ---------- Opérations client ----------
function apply(op, actor) {
  const who = memberName(actor);
  switch (op.op) {
    case 'task.put': {
      const prev = state.tasks.find(t => t.id === op.item.id);
      const t = cleanTask(op.item, prev);
      if (prev) Object.assign(prev, t); else state.tasks.push(t);
      if (!prev) log('task', `${who} a créé #${t.num} ${t.title}`, { num: t.num });
      else if (prev && op.prevStatus && op.prevStatus !== t.status) {
        log('status', `${who} a passé #${t.num} ${t.title} en « ${STATUS_FR[t.status]} »`, { num: t.num, status: t.status });
        if (t.status === 'done' || t.status === 'review') discord(`**${who}** a passé **#${t.num} ${t.title}** en *${STATUS_FR[t.status]}*`);
      }
      return true;
    }
    case 'task.del': {
      const t = state.tasks.find(x => x.id === op.id); if (!t) return false;
      state.tasks = state.tasks.filter(x => x.id !== op.id);
      log('task', `${who} a supprimé #${t.num} ${t.title}`); return true;
    }
    case 'member.put': {
      const m = cleanMember(op.item), i = state.members.findIndex(x => x.id === m.id);
      if (i < 0) { state.members.push(m); log('team', `${m.name} a rejoint l'équipe`); } else state.members[i] = m;
      return true;
    }
    case 'member.del':
      state.members = state.members.filter(m => m.id !== op.id);
      state.tasks.forEach(t => { t.assignees = t.assignees.filter(a => a !== op.id); });
      return true;
    case 'class.put': {
      const c = cleanClass(op.item), i = state.classes.findIndex(x => x.id === c.id);
      if (i < 0) state.classes.push(c); else state.classes[i] = c; return true;
    }
    case 'class.del':
      state.classes = state.classes.filter(c => c.id !== op.id); return true;
    case 'project.put':
      state.project = cleanProject(op.item);
      state.tasks.forEach(t => { t.endDay = Math.min(t.endDay, state.project.days); t.startDay = Math.min(t.startDay, t.endDay); });
      return true;
    default: return false;
  }
}

// ---------- GitHub ----------
const CLOSE_RE = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?|termine|terminé|finit|fini)\s+#(\d+)/gi;
function handlePush(payload) {
  const repo = payload.repository && payload.repository.full_name;
  const branch = String(payload.ref || '').replace('refs/heads/', '');
  const commits = Array.isArray(payload.commits) ? payload.commits : [];
  let linked = 0;
  for (const c of commits.slice(0, 50)) {
    const sha = str(c.id, 40); if (!sha || state.commits.some(x => x.sha === sha)) continue;
    const msg = str(c.message, 500);
    const nums = [...new Set([...msg.matchAll(/#(\d+)/g)].map(m => +m[1]))];
    const closes = new Set([...msg.matchAll(CLOSE_RE)].map(m => +m[1]));
    const files = [...(c.added || []), ...(c.modified || []), ...(c.removed || [])].slice(0, 40).map(f => str(f, 200));
    const author = str((c.author && (c.author.username || c.author.name)) || 'inconnu', 60);
    const url = /^https:\/\/github\.com\//.test(c.url || '') ? c.url : '';
    state.commits.unshift({ sha, msg, author, url, ts: Date.parse(c.timestamp) || Date.now(), branch: str(branch, 100), repo: str(repo, 120), files, tasks: nums });
    for (const n of nums) {
      const t = state.tasks.find(x => x.num === n); if (!t) continue;
      linked++;
      t.commits = [sha, ...(t.commits || []).filter(s => s !== sha)].slice(0, 50);
      if (closes.has(n) && t.status !== 'done' && t.status !== 'review') {
        t.status = 'review'; t.updated = Date.now();
        log('status', `Commit de ${author} : #${t.num} ${t.title} passe en « À vérifier »`, { num: n, status: 'review' });
        discord(`Commit de **${author}** : **#${t.num} ${t.title}** passe en *À vérifier*`);
      }
    }
    log('commit', `${author} a poussé sur ${branch} : ${msg.split('\n')[0]}`, { sha, nums });
  }
  state.commits.length = Math.min(state.commits.length, MAX_COMMITS);
  if (commits.length) discord(`**${commits.length}** commit(s) poussé(s) sur \`${branch}\`${linked ? ` — ${linked} lien(s) vers des tâches` : ''}`);
  return commits.length;
}
function verifySig(raw, sig) {
  if (!GITHUB_SECRET) return true;
  if (typeof sig !== 'string' || !sig.startsWith('sha256=')) return false;
  const exp = Buffer.from('sha256=' + crypto.createHmac('sha256', GITHUB_SECRET).update(raw).digest('hex'));
  const got = Buffer.from(sig);
  return exp.length === got.length && crypto.timingSafeEqual(exp, got);
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, app: 'orbit' })); }
  if (req.method === 'POST' && url.pathname === '/github/webhook') {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > 5e6) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (!verifySig(raw, req.headers['x-hub-signature-256'])) { res.writeHead(401); return res.end('bad signature'); }
      const ev = req.headers['x-github-event'];
      let body;
      try {
        const txt = raw.toString('utf8');
        // GitHub envoie du JSON ou du form-urlencoded (payload=...) selon le réglage du webhook
        body = String(req.headers['content-type'] || '').includes('urlencoded') ? JSON.parse(new URLSearchParams(txt).get('payload')) : JSON.parse(txt);
      } catch { res.writeHead(400); return res.end('bad json'); }
      if (ev === 'ping') { res.writeHead(200); return res.end('pong'); }
      if (ev === 'push') { const n = handlePush(body); save(); broadcast(); res.writeHead(200); return res.end(`ok ${n}`); }
      res.writeHead(200); res.end('ignored');
    });
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  if (!p) p = 'index.html';
  const file = path.join(UI_DIR, p);
  if (!file.startsWith(path.resolve(UI_DIR))) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(data);
  });
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on('upgrade', (req, sock, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') return sock.destroy();
  const code = url.searchParams.get('code') || '';
  const ok = !TEAM_CODE || (code.length === TEAM_CODE.length && crypto.timingSafeEqual(Buffer.from(code), Buffer.from(TEAM_CODE)));
  if (!ok) { sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy(); }
  wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws));
});
function broadcast() {
  const msg = JSON.stringify({ type: 'state', state, online: wss.clients.size });
  for (const c of wss.clients) if (c.readyState === 1) c.send(msg);
}
wss.on('connection', ws => {
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.send(JSON.stringify({ type: 'state', state, online: wss.clients.size }));
  broadcast();
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg.op !== 'string') return;
    try { if (apply(msg, id(msg.actor))) { save(); broadcast(); } }
    catch (e) { console.warn('[op]', e.message); ws.send(JSON.stringify({ type: 'error', message: 'Opération refusée' })); }
  });
  ws.on('close', broadcast);
});
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) ws.terminate(); else { ws.isAlive = false; ws.ping(); } } }, 30000);

server.listen(PORT, () => console.log(`[orbit] Orbit en écoute sur :${PORT}`));
process.on('SIGTERM', () => { clearTimeout(saveTimer); fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 1)); process.exit(0); });
