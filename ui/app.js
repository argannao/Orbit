// Orbit — interface (vanilla JS, partagée entre l'appli de bureau et le navigateur)
'use strict';
(() => {
const COLS = [['todo', 'À faire', 0], ['doing', 'En cours', 50], ['review', 'À vérifier', 85], ['done', 'Terminé', 100]];
const PRIO = { basse: 'Basse', normale: 'Normale', haute: 'Haute', crit: 'Critique' };
const PALETTE = ['#ff6a3d', '#c5dcc8', '#f2c14e', '#8fb3ff', '#e58fd0', '#7fd6c2', '#d9a373', '#b8a6ff'];
const DAY = 864e5;

let S = null, ws = null, online = 0, connected = false, retry = 0, retryTimer = null;
let view = 'bord', fClass = '', dragId = null, pendingSpace = null;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: k => { try { return localStorage.getItem('orbit.' + k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem('orbit.' + k) : localStorage.setItem('orbit.' + k, v); } catch {} } };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const safeUrl = u => (/^https:\/\//.test(u || '') ? u : '');
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3000); }
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copié'); } catch { toast('Copie impossible, sélectionne le texte à la main.'); } }

// ---------- Dates ----------
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localInput = d => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const calDiff = (a, b) => Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY);
const spanDays = (start, end) => Math.max(1, calDiff(start, end) + 1); // jours calendaires couverts, bornes incluses
const fmtDate = d => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });

// ---------- Connexion ----------
const code = () => LS.get('code') || '';
const me = () => LS.get('me.' + code());
const setMe = v => LS.set('me.' + code(), v);
function serverUrl() { return LS.get('url') || (location.protocol.startsWith('http') ? location.origin : ''); }
function normUrl(u) { u = String(u || '').trim(); if (!/^https?:\/\//.test(u)) u = 'http://' + u; const x = new URL(u); return x.origin + x.pathname.replace(/\/$/, ''); }
const normCode = c => String(c || '').trim().toUpperCase().replace(/\s+/g, '');
function wsUrl() {
  const u = new URL(serverUrl());
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/$/, '') + '/ws';
  u.search = '?code=' + encodeURIComponent(code());
  return u.toString();
}
function recent() { try { return JSON.parse(LS.get('recent') || '[]').filter(r => r && r.url && r.code); } catch { return []; } }
function remember(url, c, name) {
  const list = recent().filter(r => !(r.url === url && r.code === c));
  list.unshift({ url, code: c, name: name || (recent().find(r => r.url === url && r.code === c) || {}).name || '' });
  LS.set('recent', JSON.stringify(list.slice(0, 8)));
}
function connect() {
  clearTimeout(retryTimer);
  if (!serverUrl() || !code()) return showConnect();
  let opened = false;
  try { ws = new WebSocket(wsUrl()); } catch { return showConnect('Adresse invalide.'); }
  ws.onopen = () => { opened = true; retry = 0; connected = true; $('connect').hidden = true; setConn(); };
  ws.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'state') { S = m.state; online = m.online || 0; afterState(); }
    if (m.type === 'online') { online = m.online || 0; setConn(); if (S && view === 'bord') render(); }
    if (m.type === 'error') toast(m.message);
  };
  ws.onclose = () => {
    connected = false; setConn();
    if (!opened && !S) return showConnect('Connexion refusée : vérifie l\'adresse du serveur et le code de l\'espace.');
    retryTimer = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
    render();
  };
}
function disconnect() { if (ws) { ws.onclose = null; ws.close(); } ws = null; S = null; connected = false; clearTimeout(retryTimer); }
function send(op) {
  if (!connected) { toast('Hors ligne : modification non envoyée.'); return false; }
  ws.send(JSON.stringify({ ...op, actor: me() })); return true;
}
function setConn() {
  const c = $('conn'); c.classList.toggle('ok', connected);
  c.querySelector('span').textContent = connected ? `En ligne · ${online} connecté${online > 1 ? 's' : ''}` : 'Reconnexion…';
}
function afterState() {
  setConn();
  remember(serverUrl(), code(), S.project.name);
  if (!S.members.find(m => m.id === me())) { setMe(null); if (!$('ov').classList.contains('on')) pickMe(); }
  render(); liveCounters();
}

// ---------- Écran de connexion / création ----------
function showConnect(err, tab = 'join') {
  $('connect').hidden = false;
  ctab(tab);
  $('cErr').textContent = err || '';
  $('cUrl').value = serverUrl(); $('cCode').value = code();
  if (!$('nUrl').value) $('nUrl').value = serverUrl();
  if (!$('nStart').value) { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); $('nStart').value = localInput(d); syncEnd(); }
  drawRecent();
}
function ctab(t) {
  document.querySelectorAll('[data-ctab]').forEach(b => b.setAttribute('aria-selected', b.dataset.ctab === t));
  $('paneJoin').hidden = t !== 'join'; $('paneCreate').hidden = t !== 'create';
}
function drawRecent() {
  const list = recent();
  $('recent').innerHTML = list.length ? `<label>Espaces récents</label>${list.map((r, i) => `<button type="button" data-recent="${i}"><b>${esc(r.name || 'Espace')}</b><span>${esc(r.url.replace(/^https?:\/\//, ''))} · ${esc(r.code)}</span></button>`).join('')}` : '';
}
// Début + durée ↔ deadline restent cohérents
function syncEnd() {
  const s = new Date($('nStart').value), n = Math.max(1, +$('nDays').value || 1);
  if (isNaN(s)) return;
  const e = new Date(s); e.setDate(e.getDate() + n - 1); e.setHours(23, 59, 0, 0);
  $('nEnd').value = localInput(e);
}
function syncDays() {
  const s = new Date($('nStart').value), e = new Date($('nEnd').value);
  if (isNaN(s) || isNaN(e)) return;
  $('nDays').value = spanDays(s, e);
}
$('nStart').addEventListener('change', syncEnd);
$('nDays').addEventListener('input', syncEnd);
$('nEnd').addEventListener('change', syncDays);
document.querySelectorAll('[data-ctab]').forEach(b => b.addEventListener('click', () => { ctab(b.dataset.ctab); }));
$('recent').addEventListener('click', e => {
  const b = e.target.closest('[data-recent]'); if (!b) return;
  const r = recent()[+b.dataset.recent]; if (!r) return;
  LS.set('url', r.url); LS.set('code', r.code); $('cErr').textContent = 'Connexion…'; disconnect(); connect();
});
$('connectForm').addEventListener('submit', e => {
  e.preventDefault();
  let u; try { u = normUrl($('cUrl').value); } catch { $('cErr').textContent = 'Adresse invalide.'; return; }
  LS.set('url', u); LS.set('code', normCode($('cCode').value));
  $('cErr').textContent = 'Connexion…'; disconnect(); connect();
});
$('createForm').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('nErr'); err.textContent = '';
  let u; try { u = normUrl($('nUrl').value); } catch { err.textContent = 'Adresse du serveur invalide.'; return; }
  const s = new Date($('nStart').value), en = new Date($('nEnd').value);
  if (isNaN(s) || isNaN(en) || en <= s) { err.textContent = 'La deadline doit être après le début.'; return; }
  const repo = $('nRepo').value.trim();
  if (repo && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo)) { err.textContent = 'Le lien GitHub doit ressembler à https://github.com/compte/projet'; return; }
  const btn = e.submitter; if (btn) btn.disabled = true;
  err.textContent = 'Création…';
  try {
    const r = await fetch(u + '/api/spaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      adminCode: $('nAdmin').value, name: $('nName').value.trim(), template: $('nTpl').value,
      start: s.toISOString(), end: en.toISOString(), days: spanDays(s, en), repo,
    }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = data.error || `Le serveur a refusé (${r.status}).`; return; }
    err.textContent = '';
    pendingSpace = { url: u, code: data.code };
    remember(u, data.code, data.name);
    $('createForm').hidden = true; $('created').hidden = false;
    $('newCode').textContent = data.code;
    $('createdHint').textContent = repo ? `Pour relier les commits, ajoute un webhook sur ${repo} vers ${u}/github/webhook (détails dans Réglages → Projet).` : 'Tu pourras ajouter le lien GitHub plus tard dans Réglages → Projet.';
  } catch { err.textContent = 'Serveur injoignable : vérifie l\'adresse (et qu\'il est bien à jour).'; }
  finally { if (btn) btn.disabled = false; }
});
$('copyCode').addEventListener('click', () => copy($('newCode').textContent));
$('enterSpace').addEventListener('click', () => {
  if (!pendingSpace) return;
  LS.set('url', pendingSpace.url); LS.set('code', pendingSpace.code);
  $('createForm').hidden = false; $('created').hidden = true; $('createForm').reset(); $('nStart').value = ''; pendingSpace = null;
  disconnect(); view = 'bord'; connect();
});

// ---------- Calculs ----------
const P = () => S.project;
const startDate = () => new Date(P().start);
const startTs = () => startDate().getTime();
const endTs = () => new Date(P().end).getTime();
const today = () => calDiff(startDate(), new Date()) + 1; // jour courant (peut être <1 ou >days)
const dayDate = n => { const s = startDate(); return new Date(s.getFullYear(), s.getMonth(), s.getDate() + n - 1); };
const fmtDay = n => dayDate(n).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
const dayToInput = n => ymd(dayDate(n));
const inputToDay = v => { const [y, m, d] = String(v).split('-').map(Number); if (!y) return 1; return Math.min(P().days, Math.max(1, calDiff(startDate(), new Date(y, m - 1, d)) + 1)); };
// Échelle du planning : jours pour un projet court, semaines ou mois pour un projet long
const unit = () => P().days <= 31 ? 1 : P().days <= 150 ? 7 : 30;
const unitCount = () => Math.ceil(P().days / unit());
const unitStart = u => u * unit() + 1;
const unitEnd = u => Math.min(P().days, (u + 1) * unit());
function unitLabel(u) {
  const U = unit(), n = unitStart(u);
  if (U === 1) return `J${n}`;
  if (U === 7) return `S${u + 1} · ${fmtDate(dayDate(n))}`;
  return `Dès le ${fmtDate(dayDate(n))}`;
}
const unitShort = u => unit() === 1 ? `J${unitStart(u)}` : unit() === 7 ? `S${u + 1}` : fmtDate(dayDate(unitStart(u)));
const curUnit = () => { const d = today(); return d >= 1 && d <= P().days ? Math.floor((d - 1) / unit()) : -1; };
const fmtRange = t => unit() === 1 ? `J${t.startDay}${t.endDay !== t.startDay ? '→' + t.endDay : ''}` : `${fmtDate(dayDate(t.startDay))}${t.endDay !== t.startDay ? ' → ' + fmtDate(dayDate(t.endDay)) : ''}`;
const cls = id => S && S.classes.find(c => c.id === id);
// Classes d'un membre (plusieurs possibles ; les anciens profils n'en ont qu'une)
const mClassIds = m => (m ? (Array.isArray(m.classIds) ? m.classIds : m.classId ? [m.classId] : []) : []);
const mClasses = m => mClassIds(m).map(cls).filter(Boolean);
const mClassNames = m => mClasses(m).map(c => c.name).join(' · ') || 'Sans classe';
const hasClass = (m, cid) => !!cid && mClassIds(m).includes(cid);
const mem = id => S && S.members.find(m => m.id === id);
function prog(t) {
  if (t.status === 'done') return 100;
  const parts = [], c = t.checklist || [];
  if (c.length) parts.push(c.filter(x => x.done).length / c.length);
  for (const k of t.counters || []) if (k.target) parts.push(Math.min(1, k.count / k.target));
  if (parts.length) return Math.round(100 * parts.reduce((a, b) => a + b, 0) / parts.length);
  return COLS.find(x => x[0] === t.status)[2];
}
// Compteurs : le jour et la semaine se calculent dans le fuseau de chacun, à partir de l'historique
const PER_FR = { jour: 'aujourd\'hui', semaine: 'cette semaine' };
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const weekStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); };
const since = k => k.per === 'semaine' ? weekStart() : dayStart();
const periodCount = (k, who, from = since(k)) => (k.log || []).reduce((s, e) => s + (e.ts >= from && (!who || e.by === who) ? e.n : 0), 0);
const ctrTotal = k => `${k.count}${k.target ? '/' + k.target : ''} ${k.label}`;
function ctrGoal(k, who) {
  if (!k.per || (k.solo && !who)) return '';
  const n = periodCount(k, k.solo ? who : null);
  return `${PER_FR[k.per]} ${n}/${k.goal}${k.solo ? ' (toi)' : ''}`;
}
function ctrToday(k) {
  const by = new Map();
  for (const e of k.log || []) if (e.ts >= dayStart() && e.by) by.set(e.by, (by.get(e.by) || 0) + e.n);
  return [...by].filter(x => x[1]).map(([w, n]) => `${(mem(w) || {}).name || '?'} ${n}`).join(' · ');
}
const ctrBtns = (t, k) => `<button type="button" class="ghost sm" data-cadd="${esc(t.id)}" data-cid="${esc(k.id)}" data-n="-1" aria-label="Retirer un">−</button><button type="button" class="btn sm" data-cadd="${esc(t.id)}" data-cid="${esc(k.id)}" data-n="1">+1</button>`;
const ctrLine = (t, k, btns) => `<div class="ctr"><span class="tag" data-live="${esc(t.id)}:${esc(k.id)}">${esc([ctrTotal(k), ctrGoal(k, me())].filter(Boolean).join(' · '))}</span>${btns ? `<span class="acts">${ctrBtns(t, k)}</span>` : ''}</div>`;
function liveCounters() {
  document.querySelectorAll('#dlg [data-live]').forEach(el => {
    const [tid, cid] = el.dataset.live.split(':'), t = S.tasks.find(x => x.id === tid), k = t && (t.counters || []).find(x => x.id === cid);
    if (k) el.textContent = [ctrTotal(k), ctrGoal(k, me()), ctrToday(k) && 'détail du jour : ' + ctrToday(k)].filter(Boolean).join(' · ');
  });
}
const isLate = t => t.status !== 'done' && today() > t.endDay;
const pct = ts => ts.length ? Math.round(ts.reduce((s, t) => s + prog(t), 0) / ts.length) : 0;
const ini = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const av = m => m ? `<span class="av" style="background:${esc(m.color)}" title="${esc(m.name)}">${esc(ini(m.name))}</span>` : '';
const ctag = c => c ? `<span class="tag"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>` : '<span class="tag">Sans classe</span>';
function fmtLeft(ms) { if (ms <= 0) return '00h'; const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5), m = Math.floor(ms % 36e5 / 6e4); return d ? `${d}j ${String(h).padStart(2, '0')}h` : `${h}h ${String(m).padStart(2, '0')}`; }
const curPhase = () => P().phases.find(p => today() >= p.from && today() <= p.to);
const relTime = ts => { const s = (Date.now() - ts) / 1e3; return s < 60 ? 'à l\'inst.' : s < 3600 ? Math.floor(s / 60) + ' min' : s < 86400 ? Math.floor(s / 3600) + ' h' : Math.floor(s / 86400) + ' j'; };
// Colonnes d'une grille : un « jour » par colonne, les en-têtes couvrent une unité
const dayGrid = () => `grid-template-columns:repeat(${P().days},minmax(0,1fr))`;
const unitCols = u => `grid-column:${unitStart(u)}/${unitEnd(u) + 1}`;

// ---------- Rendu ----------
function render() {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  const m = mem(me());
  $('meBtn').innerHTML = m ? `${av(m)}<span><b>${esc(m.name)}</b><small>${esc(mClassNames(m))}</small></span>` : '<span><b>Choisir mon profil</b></span>';
  if (!S) { $('view').innerHTML = '<p class="mono">Connexion au serveur…</p>'; return; }
  $('crumb').textContent = `MISSION CONTROL · ${P().name}`.toUpperCase();
  const banner = connected ? '' : '<div class="offline-banner">Connexion perdue, reconnexion en cours. Les données affichées peuvent être en retard.</div>';
  const V = { bord: vBord, moi: vMoi, tableau: vTableau, planning: vPlanning, equipe: vEquipe, activite: vActivite }[view];
  const scroll = $('view').scrollTop;
  $('view').innerHTML = banner + V();
  $('view').scrollTop = scroll;
  tick();
}
function tick() {
  if (!S) return;
  $('clock').textContent = new Date().toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).toUpperCase();
  const el = $('leftVal'); if (el) el.textContent = Date.now() < startTs() ? 'J-' + fmtLeft(startTs() - Date.now()) : fmtLeft(endTs() - Date.now());
}
setInterval(tick, 20000);

function unitHeader(cls = '') {
  const cu = curUnit();
  return Array.from({ length: unitCount() }, (_, u) => `<span class="${u === cu ? 'today' : ''} ${cls}" style="${unitCols(u)}">${esc(unit() === 1 ? String(u + 1).padStart(2, '0') : unitShort(u))}</span>`).join('');
}

function vBord() {
  const ts = S.tasks, d = today(), days = P().days, done = ts.filter(t => t.status === 'done').length, late = ts.filter(isLate);
  const pc = pct(ts), before = Date.now() < startTs(), cp = curPhase();
  const dayLbl = before ? 'Avant' : d > days ? 'Fini' : `J${d}`;
  const phases = P().phases;
  const phTasks = ph => ts.filter(t => t.startDay <= ph.to && t.endDay >= ph.from);
  const dateFmt = { day: 'numeric', month: 'long', year: 'numeric' };
  return `
  <div class="hero">
    <div><p class="mono" style="margin-bottom:10px">Tableau de bord · ${esc(startDate().toLocaleDateString('fr-FR', dateFmt))} → ${esc(new Date(endTs()).toLocaleDateString('fr-FR', dateFmt))}</p>
      <h1>${esc(P().name)}</h1><p>${esc(P().theme || (cp ? cp.name : 'Projet'))}</p></div>
    <div class="big">${pc}<sup>%</sup><small>Progression globale</small></div>
  </div>
  <div class="tiles">
    <div class="tile hot"><span class="mono">Jour</span><b>${dayLbl}<span style="font-size:18px"> / ${days}</span></b><span class="mono"><span>${esc(cp ? cp.name : '—')}</span><span>PHASE</span></span></div>
    <div class="tile"><span class="mono">${before ? 'Avant le départ' : 'Temps restant'}</span><b id="leftVal">—</b><span class="mono"><span>Deadline ${esc(new Date(endTs()).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span></span></div>
    <div class="tile sage"><span class="mono">Tâches terminées</span><b>${done}<span style="font-size:18px"> / ${ts.length}</span></b><span class="mono"><span>${ts.filter(t => t.status === 'doing').length} en cours</span><span>${ts.filter(t => t.status === 'review').length} à vérifier</span></span></div>
    <div class="tile"><span class="mono">En retard</span><b style="color:${late.length ? 'var(--orange)' : 'inherit'}">${late.length}</b><span class="mono"><span>${S.members.length} membres</span><span>${online} en ligne</span></span></div>
  </div>
  <div class="section-h"><h2>Phases</h2><span class="mono">${days} jours${unit() > 1 ? ' · par ' + (unit() === 7 ? 'semaine' : '30 jours') : ''}</span></div>
  ${phases.length ? `<div class="phases">
    <div class="ph-head" style="${dayGrid()}">${phases.map(p => `<div class="${p === cp ? 'cur' : ''}" style="grid-column:${p.from}/${p.to + 1}">${esc(p.name)}</div>`).join('')}</div>
    <div class="ph-days" style="${dayGrid()}">${unitHeader()}</div>
    <div class="ph-blocks" style="${dayGrid()}">${phases.map(p => { const pt = phTasks(p); return `<div class="ph-block ${p === cp ? 'cur' : d > p.to ? 'past' : ''}" style="grid-column:${p.from}/${p.to + 1}"><small>${esc(fmtDate(dayDate(p.from)))} → ${esc(fmtDate(dayDate(p.to)))}</small><b>${pct(pt)}%</b><small>${pt.filter(t => t.status === 'done').length}/${pt.length} tâches</small></div>`; }).join('')}</div>
  </div>` : '<div class="empty">Aucune phase. Découpe le projet en étapes dans Réglages → Phases.</div>'}
  <div class="section-h"><h2>Par classe</h2><span class="mono">Avancement</span></div>
  <div class="cls-rows">${S.classes.map(c => { const ct = ts.filter(t => t.classId === c.id); return `<div class="cls-row">${ctag(c)}<div class="bar"><i style="width:${pct(ct)}%;background:${esc(c.color)}"></i></div><span class="mono">${pct(ct)}% · ${ct.filter(t => t.status === 'done').length}/${ct.length}</span></div>`; }).join('') || '<div class="empty">Crée des classes dans les réglages.</div>'}</div>
  ${ctrRecap()}
  <div class="two">
    <div><div class="section-h"><h2>À surveiller</h2><span class="mono">${late.length} en retard</span></div>
      ${late.length ? `<div class="mine-list">${late.slice(0, 8).map(t => mineItem(t, false)).join('')}</div>` : '<div class="empty">Rien en retard. Continuez comme ça.</div>'}</div>
    <div><div class="section-h"><h2>Journal</h2><span class="mono">Derniers événements</span></div>${feed(S.activity.slice(0, 10))}</div>
  </div>`;
}

// Récap des compteurs de l'espace, regroupés par libellé
function ctrRecap() {
  const g = new Map();
  for (const t of S.tasks) for (const k of t.counters || []) {
    const key = k.label.toLowerCase(), x = g.get(key) || { label: k.label, count: 0, target: 0, today: 0 };
    x.count += k.count; x.target += k.target; x.today += periodCount(k, null, dayStart()); g.set(key, x);
  }
  if (!g.size) return '';
  return `<div class="section-h"><h2>Compteurs</h2><span class="mono">Tout l'espace</span></div>
  <div class="cls-rows">${[...g.values()].map(x => `<div class="cls-row" style="grid-template-columns:200px minmax(0,1fr) 140px"><span class="tag">${esc(x.label)}</span><div class="bar"><i style="width:${x.target ? Math.min(100, Math.round(100 * x.count / x.target)) : 0}%"></i></div><span class="mono">${x.count}${x.target ? '/' + x.target : ''} · +${x.today} auj.</span></div>`).join('')}</div>`;
}

function feed(items) {
  if (!items.length) return '<div class="empty">Aucune activité pour l\'instant.</div>';
  return `<ul class="feed">${items.map(a => `<li class="${a.type === 'commit' ? 'commit' : ''}"><span class="mono">${esc(relTime(a.ts))}</span><span>${a.num ? `<a href="#" data-num="${+a.num}">${esc(a.text)}</a>` : esc(a.text)}</span></li>`).join('')}</ul>`;
}

function card(t) {
  const c = cls(t.classId), cl = t.checklist || [], ms = t.assignees.map(mem).filter(Boolean);
  const pr = t.prio === 'crit' ? '<span class="tag prio-crit">Critique</span>' : t.prio === 'haute' ? '<span class="tag prio-haute">Haute</span>' : '';
  return `<button class="card ${isLate(t) ? 'late' : ''}" draggable="true" data-id="${esc(t.id)}">
    <div class="top">${ctag(c)}<span class="num">#${t.num}</span></div>
    <h3>${esc(t.title)}</h3>
    <div class="foot"><span class="tag">${isLate(t) ? '<span style="color:var(--orange)">Retard · </span>' : ''}${esc(fmtRange(t))}${cl.length ? ` · ${cl.filter(x => x.done).length}/${cl.length}` : ''}${(t.counters || []).map(k => ' · ' + esc(ctrTotal(k))).join('')}${t.commits && t.commits.length ? ` · ${t.commits.length} commit${t.commits.length > 1 ? 's' : ''}` : ''}</span>${pr}<span class="avs">${ms.map(av).join('')}</span></div>
    ${cl.length || (t.counters || []).some(k => k.target) ? `<div class="mini"><i style="width:${prog(t)}%"></i></div>` : ''}
  </button>`;
}

function mineItem(t, actions = true) {
  const next = { todo: ['doing', 'Commencer'], doing: ['review', 'À vérifier'], review: ['done', 'Valider'] }[t.status];
  const free = !t.assignees.length;
  return `<div class="mine-item ${isLate(t) ? 'late' : ''}">
    <div><h3 data-id="${esc(t.id)}">${esc(t.title)} <span class="num">#${t.num}</span></h3>
      <div class="meta">${ctag(cls(t.classId))}<span class="tag">${esc(COLS.find(c => c[0] === t.status)[1])}</span><span class="tag">${esc(fmtRange(t))}${isLate(t) ? ' · <span style="color:var(--orange)">en retard</span>' : ''}</span><span class="tag">${prog(t)}%</span></div>
      ${(t.counters || []).map(k => ctrLine(t, k, actions && t.status !== 'done')).join('')}</div>
    ${actions ? `<div class="acts">${free ? `<button class="btn sm sage" data-take="${esc(t.id)}">Je prends</button>` : ''}${next && !free ? `<button class="btn sm" data-move="${esc(t.id)}" data-to="${next[0]}">${next[1]}</button>` : ''}</div>` : `<div class="avs">${t.assignees.map(mem).filter(Boolean).map(av).join('')}</div>`}
  </div>`;
}

function vMoi() {
  const m = mem(me());
  if (!m) return '<div class="empty">Choisis ton profil pour voir tes tâches. <button class="btn sm" data-pickme="1">Choisir</button></div>';
  const cs = mClasses(m), po = { crit: 0, haute: 1, normale: 2, basse: 3 };
  const sort = a => a.sort((x, y) => (isLate(y) - isLate(x)) || (po[x.prio] - po[y.prio]) || x.endDay - y.endDay);
  const mine = sort(S.tasks.filter(t => t.assignees.includes(m.id) && t.status !== 'done'));
  const free = sort(S.tasks.filter(t => !t.assignees.length && t.status !== 'done' && (!cs.length || cs.some(c => c.id === t.classId))));
  const done = S.tasks.filter(t => t.assignees.includes(m.id) && t.status === 'done');
  const goals = mine.flatMap(t => (t.counters || []).filter(k => k.per).map(k => [t, k, periodCount(k, k.solo ? m.id : null)]));
  return `<div class="mine-head"><div><p class="mono" style="margin-bottom:8px">Ordre de mission · ${esc(m.name)}</p><h1>${cs.length > 1 ? 'Classes' : 'Classe'} <em>${cs.length ? cs.map(c => esc(c.name)).join(' & ') : 'non définie'}</em></h1></div>
    <button class="btn" data-newtask="1">+ Nouvelle tâche</button></div>
  ${goals.length ? `<div class="section-h"><h2>Objectifs en cours</h2><span class="mono">${goals.filter(g => g[2] >= g[1].goal).length}/${goals.length} atteints</span></div>
  <div class="mine-list">${goals.map(([t, k, n]) => `<div class="mine-item ${n >= k.goal ? 'ok' : ''}"><div><h3 data-id="${esc(t.id)}">${n}/${k.goal} ${esc(k.label)} ${esc(PER_FR[k.per])} <span class="num">#${t.num}</span></h3>
    <div class="meta"><span class="tag">${esc(t.title)}</span><span class="tag">${k.solo ? 'Objectif perso' : 'Objectif d\'équipe'}</span><span class="tag">Total ${esc(ctrTotal(k))}</span></div></div><div class="acts">${ctrBtns(t, k)}</div></div>`).join('')}</div>` : ''}
  <div class="section-h"><h2>Mes tâches</h2><span class="mono">${mine.length} active${mine.length > 1 ? 's' : ''}</span></div>
  ${mine.length ? `<div class="mine-list">${mine.map(t => mineItem(t)).join('')}</div>` : '<div class="empty">Rien d\'assigné. Prends une tâche disponible ci-dessous.</div>'}
  <div class="section-h"><h2>Disponibles${cs.length ? (cs.length > 1 ? ' dans tes classes' : ' en ' + esc(cs[0].name)) : ''}</h2><span class="mono">${free.length} libre${free.length > 1 ? 's' : ''}</span></div>
  ${free.length ? `<div class="mine-list">${free.map(t => mineItem(t)).join('')}</div>` : `<div class="empty">Aucune tâche libre ${cs.length > 1 ? 'dans tes classes' : 'pour ta classe'}.</div>`}
  <div class="section-h"><h2>Terminées</h2><span class="mono">${done.length}</span></div>
  ${done.length ? `<div class="mine-list">${done.map(t => mineItem(t, false)).join('')}</div>` : '<div class="empty">Pas encore de tâche terminée.</div>'}`;
}

function classFilter() {
  return `<div class="chips"><button class="chip" data-fclass="" aria-pressed="${!fClass}">Toutes les classes</button>${S.classes.map(c => `<button class="chip" data-fclass="${esc(c.id)}" aria-pressed="${fClass === c.id}"><span class="tag"><i style="background:${esc(c.color)}"></i></span>${esc(c.name)}</button>`).join('')}</div>`;
}

function vTableau() {
  const po = { crit: 0, haute: 1, normale: 2, basse: 3 };
  const ts = S.tasks.filter(t => !fClass || t.classId === fClass).sort((a, b) => po[a.prio] - po[b.prio] || a.num - b.num);
  return `<div class="rowf" style="justify-content:space-between;flex-wrap:wrap">${classFilter()}<button class="btn" data-newtask="1">+ Nouvelle tâche</button></div>
  <div class="board">${COLS.map(([k, l]) => { const c = ts.filter(t => t.status === k); return `<section class="col" data-col="${k}"><h2>${l}<span class="num">${c.length}</span></h2>${c.map(card).join('')}${k === 'todo' ? '<button class="add" data-newtask="1">+ Ajouter</button>' : ''}</section>`; }).join('')}</div>`;
}

function vPlanning() {
  const days = P().days, d = today(), cp = curPhase();
  const grid = `${dayGrid()};background-size:calc(100% * ${unit()} / ${days}) 100%`;
  const ts = S.tasks.filter(t => !fClass || t.classId === fClass);
  const groups = [...S.classes.map(c => [c, ts.filter(t => t.classId === c.id)]), [null, ts.filter(t => !cls(t.classId))]].filter(g => g[1].length);
  const todayLine = d >= 1 && d <= days ? `<div class="g-today" style="left:calc(220px + (100% - 220px) * ${(d - 1 + (Date.now() - dayDate(d)) / DAY) / days})"></div>` : '';
  const cu = curUnit();
  const head = Array.from({ length: unitCount() }, (_, u) => `<span class="${u === cu ? 'today' : ''}" style="${unitCols(u)}">${esc(unit() === 1 ? `J${u + 1} · ${fmtDay(u + 1)}` : unitLabel(u))}</span>`).join('');
  return `<div class="rowf" style="justify-content:space-between;flex-wrap:wrap">${classFilter()}<button class="btn" data-newtask="1">+ Nouvelle tâche</button></div>
  <div class="gantt">
    ${P().phases.length ? `<div class="g-row g-phases"><div class="g-label mono">Phases</div><div class="g-track" style="${dayGrid()};background-image:none">${P().phases.map(p => `<div class="${p === cp ? 'cur' : ''}" style="grid-column:${p.from}/${p.to + 1}">${esc(p.name)}</div>`).join('')}</div></div>` : ''}
    <div class="g-row g-days"><div class="g-label mono">${unit() === 1 ? 'Jours' : unit() === 7 ? 'Semaines' : 'Par 30 jours'}</div><div class="g-track" style="${grid}">${head}</div></div>
    ${groups.map(([c, list]) => `<div class="g-group">${ctag(c)}<span class="num">${list.length} tâche${list.length > 1 ? 's' : ''} · ${pct(list)}%</span></div>
      ${list.sort((a, b) => a.startDay - b.startDay || a.num - b.num).map(t => `<div class="g-row"><div class="g-label"><span class="avs">${t.assignees.map(mem).filter(Boolean).map(av).join('') || '<span class="av" style="background:#444;color:#aaa">?</span>'}</span><span>${esc(t.title)}</span></div>
        <div class="g-track" style="${grid}"><button class="g-bar ${isLate(t) ? 'late' : t.status}" data-id="${esc(t.id)}" style="grid-column:${t.startDay}/${t.endDay + 1}" title="#${t.num} ${esc(t.title)} · ${esc(fmtRange(t))} · ${prog(t)}%">#${t.num} · ${prog(t)}%</button></div></div>`).join('')}`).join('') || '<div class="empty" style="margin:14px 0">Aucune tâche planifiée.</div>'}
    ${todayLine}
  </div>
  <div class="legend"><span><i style="background:var(--sage)"></i>À faire</span><span><i style="background:var(--orange)"></i>En cours</span><span><i style="background:var(--yellow)"></i>À vérifier</span><span><i style="background:#4a5a4c"></i>Terminé</span><span><i class="hatch"></i>En retard</span></div>`;
}

function vEquipe() {
  const n = unitCount(), cu = curUnit();
  const rows = S.members.map(m => {
    const mt = S.tasks.filter(t => t.assignees.includes(m.id));
    const cells = Array.from({ length: n }, (_, u) => {
      const a = unitStart(u), b = unitEnd(u), on = mt.filter(t => t.startDay <= b && t.endDay >= a);
      const open = on.filter(t => t.status !== 'done'), warn = open.some(isLate);
      const cl = warn ? 'warn' : open.length >= 3 ? 'l3' : open.length === 2 ? 'l2' : open.length === 1 ? 'l1' : on.length ? 'done' : '';
      const tip = on.map(t => `#${t.num} ${t.title}`).join('\n') || 'Libre';
      return `<button class="cell ${cl}" title="${esc(unitLabel(u) + '\n' + tip)}" data-cellm="${esc(m.id)}">${open.length || (on.length ? '✓' : '')}</button>`;
    }).join('');
    return `<div class="who">${av(m)}<span>${esc(m.name)}</span></div>${cells}`;
  }).join('');
  const un = S.tasks.filter(t => !t.assignees.length && t.status !== 'done');
  return `<div class="mine-head"><div><p class="mono" style="margin-bottom:8px">Charge de l'équipe · par ${unit() === 1 ? 'jour' : unit() === 7 ? 'semaine' : '30 jours'}</p><h1>Qui fait <em>quoi</em>, quand</h1></div><button class="btn" data-newmember="1">+ Membre</button></div>
  ${S.members.length ? `<div class="heat-wrap"><div class="heat" style="grid-template-columns:180px repeat(${n},minmax(${n > 20 ? 26 : 0}px,1fr))"><span></span>${Array.from({ length: n }, (_, u) => `<span class="hd ${u === cu ? 'today' : ''}">${esc(unitShort(u))}</span>`).join('')}${rows}</div></div>
  <div class="legend"><span><i style="background:#333"></i>Libre</span><span><i style="background:#56695a"></i>1 tâche</span><span><i style="background:var(--sage2)"></i>2 tâches</span><span><i style="background:var(--sage)"></i>3 ou plus</span><span><i style="background:#3d4a3f"></i>Terminé</span><span><i style="background:var(--orange)"></i>Retard</span></div>` : '<div class="empty" style="margin-top:14px">Personne dans l\'équipe pour l\'instant.</div>'}
  <div class="section-h"><h2>Membres</h2><span class="mono">${S.members.length}</span></div>
  <div class="members">${S.members.map(m => { const mt = S.tasks.filter(t => t.assignees.includes(m.id)); const act = mt.filter(t => t.status !== 'done');
    return `<article class="mcard"><header>${av(m)}<div><h3>${esc(m.name)}</h3><div class="ctags">${mClasses(m).map(ctag).join('') || ctag(null)}</div></div><button class="ghost sm" style="margin-left:auto" data-editmember="${esc(m.id)}">Modifier</button></header>
    <div class="bar"><i style="width:${pct(mt)}%"></i></div>
    <div class="counts">${COLS.map(([k, l]) => `<span class="tag" style="flex-direction:column;align-items:flex-start"><b style="color:var(--ink)">${mt.filter(t => t.status === k).length}</b>${l}</span>`).join('')}</div>
    <ul>${act.map(t => `<li data-id="${esc(t.id)}">${t.status === 'doing' ? '▶ ' : ''}#${t.num} ${esc(t.title)}</li>`).join('') || '<li style="color:var(--mute);cursor:default">Aucune tâche active</li>'}</ul></article>`; }).join('')}
  ${un.length ? `<article class="mcard"><header><span class="av" style="background:#555;color:#ddd">?</span><div><h3>Non assignées</h3><span class="tag">${un.length} à distribuer</span></div></header><ul>${un.map(t => `<li data-id="${esc(t.id)}">#${t.num} ${esc(t.title)}</li>`).join('')}</ul></article>` : ''}</div>`;
}

function vActivite() {
  const repo = P().repo;
  const commits = S.commits.slice(0, 80);
  return `<div class="mine-head"><div><p class="mono" style="margin-bottom:8px">Journal de bord</p><h1>Activité</h1></div>${safeUrl(repo) ? `<a class="ghost" href="${esc(repo)}" target="_blank" rel="noopener">Ouvrir le repo ↗</a>` : ''}</div>
  <div class="two">
    <div><div class="section-h"><h2>Commits</h2><span class="mono">${S.commits.length}</span></div>
    ${commits.length ? `<ul class="commits">${commits.map(c => `<li><span class="mono" style="width:60px;flex:none">${esc(relTime(c.ts))}</span><span style="flex:1"><b>${esc(c.author)}</b> · ${esc(c.msg.split('\n')[0])}<br><span class="num">${safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.sha.slice(0, 7))}</a>` : esc(c.sha.slice(0, 7))} · ${esc(c.branch)} · ${c.files.length} fichier${c.files.length > 1 ? 's' : ''}${c.tasks.length ? ' · ' + c.tasks.map(n => `<a href="#" data-num="${+n}">#${+n}</a>`).join(' ') : ''}</span></span></li>`).join('')}</ul>`
    : `<div class="empty">${repo ? 'Aucun commit reçu. Configure le webhook du repo (Réglages → Projet), puis' : 'Ajoute le lien GitHub du projet dans Réglages → Projet et configure son webhook. Ensuite,'} écris <code style="color:var(--sage)">#12</code> dans un message de commit pour le relier à la tâche 12.</div>`}</div>
    <div><div class="section-h"><h2>Équipe</h2><span class="mono">Tâches et statuts</span></div>${feed(S.activity.filter(a => a.type !== 'commit').slice(0, 60))}</div>
  </div>`;
}

// ---------- Dialogues ----------
function open(html, wide) { const d = $('dlg'); d.className = 'dlg' + (wide ? ' wide' : ''); d.innerHTML = html; $('ov').classList.add('on'); const f = d.querySelector('input:not([type=checkbox]),select,textarea'); f && f.focus(); }
function close() { $('ov').classList.remove('on'); }
$('ov').addEventListener('mousedown', e => { if (e.target.id === 'ov' && me()) close(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && me() && $('ov').classList.contains('on')) close(); });

function pickMe() {
  if (!S) return;
  open(`<h2>Qui es-tu ?</h2><p class="hint">Ton profil dans l'espace « ${esc(P().name)} ». Il est gardé sur cet ordinateur.</p>
    ${S.members.length ? `<div class="pick">${S.members.map(m => `<button data-iam="${esc(m.id)}">${av(m)}<span><b>${esc(m.name)}</b><br><span class="tag">${esc(mClassNames(m))}</span></span></button>`).join('')}</div>
    <div class="section-h" style="margin-top:22px"><h2 style="font-size:16px">Nouveau membre</h2></div>` : ''}
    <form id="fNewMe"><label for="nmName">Pseudo</label><input id="nmName" required maxlength="40">
    <label>Tes classes <span class="opt">(plusieurs possibles)</span></label>${classPickerHtml('nmCls')}
    <div class="dlg-acts"><button type="button" class="ghost" data-leave="1">Changer d'espace</button><button class="btn">Rejoindre l'équipe</button></div></form>`);
  const nmSel = new Set(); bindClassPicker('nmCls', nmSel);
  $('fNewMe').onsubmit = e => {
    e.preventDefault();
    const used = S.members.map(m => m.color), mid = rid();
    if (send({ op: 'member.put', item: { id: mid, name: $('nmName').value.trim(), classIds: [...nmSel], color: PALETTE.find(c => !used.includes(c)) || PALETTE[S.members.length % PALETTE.length] } })) { setMe(mid); close(); view = 'moi'; render(); }
  };
}

function memberForm(m) {
  const col = m ? m.color : PALETTE[S.members.length % PALETTE.length];
  open(`<h2>${m ? 'Modifier le membre' : 'Nouveau membre'}</h2><form id="fMem">
    <label for="mName">Pseudo</label><input id="mName" required maxlength="40" value="${esc(m ? m.name : '')}">
    <label>Classes <span class="opt">(plusieurs possibles)</span></label>${classPickerHtml('mCls')}
    <label for="mColor">Couleur</label><input id="mColor" type="color" value="${esc(col)}" style="width:80px">
    <div class="dlg-acts">${m ? '<button type="button" class="ghost danger" id="mDel">Retirer de l\'équipe</button>' : ''}<button type="button" class="ghost" data-close="1">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  const mSel = new Set(mClassIds(m)); bindClassPicker('mCls', mSel);
  $('fMem').onsubmit = e => { e.preventDefault(); if (send({ op: 'member.put', item: { id: m ? m.id : rid(), name: $('mName').value.trim(), classIds: [...mSel], color: $('mColor').value } })) close(); };
  if (m) $('mDel').onclick = ev => confirmBtn(ev.target, 'Confirmer le retrait', () => { send({ op: 'member.del', id: m.id }); if (m.id === me()) setMe(null); close(); });
}

// Sélecteur de classes : plusieurs choix, et création d'une nouvelle classe sur place
function classPickerHtml(id) {
  return `<div class="chips" id="${id}"></div><div class="rowf newcls"><input id="${id}New" maxlength="40" placeholder="Nouvelle classe (ex. Animation, Narration…)"><button type="button" class="ghost sm" id="${id}Add">+ Ajouter</button></div>`;
}
function bindClassPicker(id, sel) {
  const extra = []; // classes créées ici, pas encore revenues du serveur
  const all = () => [...S.classes, ...extra.filter(x => !S.classes.find(c => c.id === x.id))];
  const draw = () => { $(id).innerHTML = all().map(c => `<button type="button" class="chip" data-cp="${esc(c.id)}" aria-pressed="${sel.has(c.id)}"><span class="tag"><i style="background:${esc(c.color)}"></i></span>${esc(c.name)}</button>`).join('') || '<span class="hint">Aucune classe pour l\'instant : crée la tienne.</span>'; };
  draw();
  $(id).onclick = e => { const b = e.target.closest('[data-cp]'); if (!b) return; const c = b.dataset.cp; sel.has(c) ? sel.delete(c) : sel.add(c); b.setAttribute('aria-pressed', sel.has(c)); };
  const add = () => {
    const name = $(id + 'New').value.trim(); if (!name) return;
    const ex = all().find(c => c.name.toLowerCase() === name.toLowerCase());
    if (ex) sel.add(ex.id);
    else { const c = { id: rid(), name, color: PALETTE[all().length % PALETTE.length] }; if (!send({ op: 'class.put', item: c })) return; extra.push(c); sel.add(c.id); }
    $(id + 'New').value = ''; draw();
  };
  $(id + 'Add').onclick = add;
  $(id + 'New').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
}

function confirmBtn(b, label, fn) { if (b.dataset.sure) return fn(); b.dataset.sure = '1'; b.textContent = label; }

function taskForm(t, preset = {}) {
  const days = P().days, m = mem(me());
  const d0 = Math.min(Math.max(today(), 1), days);
  const v = t || { title: '', classId: preset.classId || fClass || mClassIds(m)[0] || '', assignees: preset.assignees || [], status: 'todo', prio: 'normale', startDay: d0, endDay: d0, checklist: [], counters: [], notes: '' };
  let cl = (v.checklist || []).map(x => ({ ...x }));
  const ctrs = (v.counters || []).map(({ id, label, target, goal, per, solo }) => ({ id, label, target, goal, per, solo }));
  const labels = [...new Set(S.tasks.flatMap(x => (x.counters || []).map(k => k.label)))];
  const sel = new Set(v.assignees);
  const minD = dayToInput(1), maxD = dayToInput(days);
  const commits = t ? (t.commits || []).map(sha => S.commits.find(c => c.sha === sha)).filter(Boolean) : [];
  open(`<h2>${t ? `Tâche <span style="color:var(--orange)">#${t.num}</span>` : 'Nouvelle tâche'}</h2>
  ${t ? `<p class="hint">Écris <code>#${t.num}</code> dans un message de commit pour la relier, ou <code>fix #${t.num}</code> pour la passer en « À vérifier ».</p>` : ''}
  <form id="fTask">
    <label for="tTitle">Titre</label><input id="tTitle" required maxlength="140" value="${esc(v.title)}" placeholder="Ex. Système de saut du joueur">
    <div class="g2"><div><label for="tClass">Classe</label><select id="tClass"><option value="">Aucune</option>${S.classes.map(c => `<option value="${esc(c.id)}"${v.classId === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div><label for="tPrio">Priorité</label><select id="tPrio">${Object.entries(PRIO).map(([k, l]) => `<option value="${k}"${v.prio === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <label>Assignée à</label><div class="chips" id="tWho"></div>
    <div class="g4" style="grid-template-columns:1fr 1fr 1fr"><div><label for="tStatus">Statut</label><select id="tStatus">${COLS.map(([k, l]) => `<option value="${k}"${v.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label for="tStart">Début <span id="tStartJ" class="opt"></span></label><input id="tStart" type="date" min="${minD}" max="${maxD}" value="${dayToInput(v.startDay)}" required></div>
    <div><label for="tEnd">Fin <span id="tEndJ" class="opt"></span></label><input id="tEnd" type="date" min="${minD}" max="${maxD}" value="${dayToInput(v.endDay)}" required></div></div>
    <label>Sous-tâches · la progression se calcule dessus</label><div id="tCl"></div>
    <div class="rowf"><input id="tClNew" placeholder="Ajouter une étape…" maxlength="160"><button type="button" class="ghost" id="tClAdd">Ajouter</button></div>
    <label>Compteurs <span class="opt">(total visé, et rythme par jour ou semaine)</span></label><div id="tCtr" class="edit-list"></div>
    <div class="rowf"><input id="tCtrNew" list="tCtrList" placeholder="Ex. Fiches PNJ, Lieux, Rencontres…" maxlength="40"><datalist id="tCtrList">${labels.map(l => `<option value="${esc(l)}">`).join('')}</datalist><button type="button" class="ghost" id="tCtrAdd">Ajouter</button></div>
    <label for="tNotes">Notes</label><textarea id="tNotes" maxlength="4000">${esc(v.notes)}</textarea>
    ${commits.length ? `<label>Commits liés</label><ul class="commits">${commits.map(c => `<li>${safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.sha.slice(0, 7))}</a>` : esc(c.sha.slice(0, 7))}<span><b>${esc(c.author)}</b> · ${esc(c.msg.split('\n')[0])}</span></li>`).join('')}</ul>` : ''}
    ${filesSection(t)}
    <div class="dlg-acts">${t ? '<button type="button" class="ghost danger" id="tDel">Supprimer</button>' : ''}<button type="button" class="ghost" data-close="1">Annuler</button><button class="btn">Enregistrer</button></div>
  </form>`, true);
  bindFiles(t);
  const drawWho = () => {
    const c = $('tClass').value;
    const list = [...S.members].sort((a, b) => hasClass(b, c) - hasClass(a, c));
    $('tWho').innerHTML = list.map(x => `<button type="button" class="chip" data-who="${esc(x.id)}" aria-pressed="${sel.has(x.id)}">${av(x)}${esc(x.name)}</button>`).join('') || '<span class="hint">Aucun membre.</span>';
  };
  const drawCl = () => { $('tCl').innerHTML = cl.map((x, i) => `<div class="cl ${x.done ? 'done' : ''}"><input type="checkbox" data-ci="${i}" ${x.done ? 'checked' : ''} aria-label="Fait"><span>${esc(x.t)}</span><button type="button" data-cr="${i}" aria-label="Retirer">×</button></div>`).join(''); };
  const drawJ = () => { $('tStartJ').textContent = '· J' + inputToDay($('tStart').value); $('tEndJ').textContent = '· J' + inputToDay($('tEnd').value); };
  const drawCtr = () => {
    $('tCtr').innerHTML = ctrs.map((k, i) => { const live = t && t.counters && t.counters.find(x => x.id === k.id);
      return `<div class="ctr-edit"><div class="rowf"><input data-kl="${i}" value="${esc(k.label)}" maxlength="40" aria-label="Libellé">
      <input type="number" data-kt="${i}" min="0" max="100000" value="${k.target || ''}" placeholder="Total" aria-label="Total visé" style="width:90px">
      <input type="number" data-kg="${i}" min="1" max="10000" value="${k.goal || ''}" placeholder="Rythme" aria-label="Objectif par période" style="width:90px">
      <select data-kp="${i}" aria-label="Période" style="width:150px"><option value="jour"${k.per !== 'semaine' ? ' selected' : ''}>par jour</option><option value="semaine"${k.per === 'semaine' ? ' selected' : ''}>par semaine</option></select>
      <button type="button" class="ghost sm" data-kr="${i}" aria-label="Retirer">×</button></div>
      <div class="rowf"><label class="inline"><input type="checkbox" data-ks="${i}"${k.solo ? ' checked' : ''}> Rythme par membre</label>${live ? `<span class="tag" data-live="${esc(t.id)}:${esc(k.id)}"></span><span class="acts">${ctrBtns(t, live)}</span>` : ''}</div></div>`; }).join('');
    liveCounters();
  };
  drawWho(); drawCl(); drawJ(); drawCtr();
  $('tCtr').oninput = $('tCtr').onchange = e => { const d = e.target.dataset;
    if (d.kl) ctrs[d.kl].label = e.target.value; if (d.kt) ctrs[d.kt].target = +e.target.value || 0;
    if (d.kg) ctrs[d.kg].goal = +e.target.value || 0; if (d.kp) ctrs[d.kp].per = e.target.value; if (d.ks) ctrs[d.ks].solo = e.target.checked; };
  $('tCtr').onclick = e => { const r = e.target.dataset.kr; if (r !== undefined) { ctrs.splice(+r, 1); drawCtr(); } };
  // Un libellé déjà utilisé reprend les réglages du compteur existant
  const addCtr = () => {
    const x = $('tCtrNew').value.trim(); if (!x) return;
    const ex = S.tasks.flatMap(y => y.counters || []).find(k => k.label.toLowerCase() === x.toLowerCase());
    ctrs.push(ex ? { id: rid(), label: ex.label, target: ex.target, goal: ex.goal, per: ex.per, solo: ex.solo } : { id: rid(), label: x, target: 0, goal: 0, per: 'jour', solo: false });
    $('tCtrNew').value = ''; drawCtr();
  };
  $('tCtrAdd').onclick = addCtr; $('tCtrNew').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addCtr(); } };
  $('tClass').onchange = drawWho;
  $('tWho').onclick = e => { const b = e.target.closest('[data-who]'); if (!b) return; const i = b.dataset.who; sel.has(i) ? sel.delete(i) : sel.add(i); b.setAttribute('aria-pressed', sel.has(i)); };
  $('tCl').onclick = e => { const r = e.target.dataset.cr; if (r !== undefined) { cl.splice(+r, 1); drawCl(); } };
  $('tCl').onchange = e => { const i = e.target.dataset.ci; if (i !== undefined) { cl[+i].done = e.target.checked; drawCl(); } };
  const addCl = () => { const x = $('tClNew').value.trim(); if (x) { cl.push({ t: x, done: false }); $('tClNew').value = ''; drawCl(); } };
  $('tClAdd').onclick = addCl; $('tClNew').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addCl(); } };
  $('tStart').onchange = () => { if ($('tEnd').value < $('tStart').value) $('tEnd').value = $('tStart').value; drawJ(); };
  $('tEnd').onchange = drawJ;
  $('fTask').onsubmit = e => {
    e.preventDefault();
    const sd = inputToDay($('tStart').value), ed = Math.max(sd, inputToDay($('tEnd').value));
    const item = { id: t ? t.id : rid(), title: $('tTitle').value.trim(), classId: $('tClass').value, prio: $('tPrio').value, assignees: [...sel], status: $('tStatus').value, startDay: sd, endDay: ed, checklist: cl, notes: $('tNotes').value,
      counters: ctrs.map(k => ({ ...k, label: k.label.trim(), per: k.goal ? k.per || 'jour' : '' })) };
    if (send({ op: 'task.put', item, prevStatus: t ? t.status : null })) close();
  };
  if (t) $('tDel').onclick = ev => confirmBtn(ev.target, 'Confirmer la suppression', () => { send({ op: 'task.del', id: t.id }); close(); });
}

function settingsForm(tab = 'projet') {
  const p = P();
  let phases = p.phases.map(x => ({ ...x })), classes = S.classes.map(x => ({ ...x }));
  const tabs = `<div class="tabs">${[['projet', 'Projet'], ['phases', 'Phases'], ['classes', 'Classes'], ['connexion', 'Espace & connexion']].map(([k, l]) => `<button type="button" class="${tab === k ? 'on' : ''}" data-stab="${k}">${l}</button>`).join('')}</div>`;
  const hook = serverUrl() + '/github/webhook';
  let body = '';
  if (tab === 'projet') body = `<form id="fSet"><label for="sName">Nom du projet</label><input id="sName" required maxlength="80" value="${esc(p.name)}">
    <label for="sTheme">Description / thème <span class="opt">(optionnel)</span></label><input id="sTheme" maxlength="160" value="${esc(p.theme)}">
    <div class="g4" style="grid-template-columns:1fr 110px 1fr"><div><label for="sStart">Début</label><input id="sStart" type="datetime-local" value="${esc(localInput(new Date(p.start)))}" required></div>
    <div><label for="sDays">Durée (jours)</label><input id="sDays" type="number" min="1" max="730" value="${p.days}" required></div>
    <div><label for="sEnd">Deadline</label><input id="sEnd" type="datetime-local" value="${esc(localInput(new Date(p.end)))}" required></div></div>
    <label for="sRepo">Lien GitHub du projet</label><input id="sRepo" placeholder="https://github.com/compte/projet" value="${esc(p.repo)}">
    <p class="hint">Pour recevoir les commits : sur ce repo, <b>Settings → Webhooks → Add webhook</b>, Payload URL <code>${esc(hook)}</code>, type <code>application/json</code>, secret = <code>GITHUB_SECRET</code> du serveur, événement <i>push</i>.</p>
    <label for="sDiscord">Webhook Discord <span class="opt">(optionnel : annonces dans un salon)</span></label><input id="sDiscord" placeholder="https://discord.com/api/webhooks/…" value="${esc(p.discord || '')}">
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'phases') body = `<form id="fSet"><p class="hint">Découpe le projet en grandes étapes. Elles apparaissent sur le bord et le planning.</p><div class="edit-list" id="phList"></div>
    <button type="button" class="ghost" id="phAdd" style="margin-top:10px">+ Phase</button>
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'classes') body = `<form id="fSet"><p class="hint">Chaque membre a une classe : elle définit les tâches qui lui sont proposées.</p><div class="edit-list" id="clList"></div>
    <button type="button" class="ghost" id="clAdd" style="margin-top:10px">+ Classe</button>
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'connexion') body = `<label>Code de l'espace, à donner aux nouveaux membres</label><div class="codeline"><code>${esc(S.code || code())}</code><button type="button" class="ghost sm" id="cpCode">Copier</button></div>
    <p class="hint">Serveur : <code>${esc(serverUrl())}</code></p>
    <div class="dlg-acts" style="justify-content:flex-start"><button type="button" class="ghost" id="swMe">Changer de profil</button><button type="button" class="ghost" data-leave="1">Changer d'espace</button></div>`;
  open(`<h2>Réglages</h2>${tabs}${body}`, true);
  if (tab === 'projet') {
    const sEnd = () => { const s = new Date($('sStart').value), n = Math.max(1, +$('sDays').value || 1); if (isNaN(s)) return; const e = new Date(s); e.setDate(e.getDate() + n - 1); e.setHours(23, 59, 0, 0); $('sEnd').value = localInput(e); };
    const sDays = () => { const s = new Date($('sStart').value), e = new Date($('sEnd').value); if (!isNaN(s) && !isNaN(e)) $('sDays').value = spanDays(s, e); };
    $('sStart').onchange = sDays; $('sDays').oninput = sEnd; $('sEnd').onchange = sDays;
    $('fSet').onsubmit = e => {
      e.preventDefault();
      const s = new Date($('sStart').value), en = new Date($('sEnd').value);
      if (isNaN(s) || isNaN(en) || en <= s) return toast('La deadline doit être après le début.');
      const repo = $('sRepo').value.trim(), dc = $('sDiscord').value.trim();
      if (repo && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repo)) return toast('Lien GitHub invalide.');
      if (dc && !/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\//.test(dc)) return toast('Webhook Discord invalide.');
      // Décale le jour de chaque tâche si la date de début change, pour qu'elles gardent leurs dates
      const shift = calDiff(new Date(p.start), s), days = spanDays(s, en);
      const ph = shift ? p.phases.map(x => ({ ...x, from: Math.max(1, x.from - shift), to: Math.max(1, x.to - shift) })) : p.phases;
      if (!send({ op: 'project.put', item: { ...p, phases: ph, name: $('sName').value.trim(), theme: $('sTheme').value.trim(), start: s.toISOString(), end: en.toISOString(), days, repo, discord: dc } })) return;
      if (shift) S.tasks.forEach(t => send({ op: 'task.put', item: { ...t, startDay: Math.max(1, t.startDay - shift), endDay: Math.max(1, t.endDay - shift) } }));
      toast('Projet enregistré');
    };
  }
  if (tab === 'phases') {
    const draw = () => { $('phList').innerHTML = phases.map((x, i) => `<div class="rowf"><input data-pn="${i}" value="${esc(x.name)}" maxlength="60"><input type="date" data-pf="${i}" style="width:160px" min="${dayToInput(1)}" max="${dayToInput(p.days)}" value="${dayToInput(x.from)}"><input type="date" data-pt="${i}" style="width:160px" min="${dayToInput(1)}" max="${dayToInput(p.days)}" value="${dayToInput(x.to)}"><button type="button" class="ghost sm" data-pr="${i}" aria-label="Retirer">×</button></div>`).join('') || '<p class="hint">Aucune phase.</p>'; };
    draw();
    $('phList').oninput = $('phList').onchange = e => { const t = e.target; if (t.dataset.pn) phases[t.dataset.pn].name = t.value; if (t.dataset.pf) phases[t.dataset.pf].from = inputToDay(t.value); if (t.dataset.pt) phases[t.dataset.pt].to = inputToDay(t.value); };
    $('phList').onclick = e => { const r = e.target.dataset.pr; if (r !== undefined) { phases.splice(+r, 1); draw(); } };
    $('phAdd').onclick = () => { const last = phases[phases.length - 1]; const f = Math.min(p.days, last ? last.to + 1 : 1); phases.push({ id: rid(), name: 'Nouvelle phase', from: f, to: f }); draw(); };
    $('fSet').onsubmit = e => { e.preventDefault(); if (send({ op: 'project.put', item: { ...p, phases: phases.map(x => ({ ...x, to: Math.max(x.to, x.from) })) } })) toast('Phases enregistrées'); };
  }
  if (tab === 'classes') {
    const draw = () => { $('clList').innerHTML = classes.map((x, i) => `<div class="rowf"><input type="color" data-cc="${i}" value="${esc(x.color)}"><input data-cn="${i}" value="${esc(x.name)}" maxlength="40"><button type="button" class="ghost sm" data-cr="${i}" aria-label="Retirer">×</button></div>`).join(''); };
    draw();
    $('clList').oninput = e => { const t = e.target; if (t.dataset.cn) classes[t.dataset.cn].name = t.value; if (t.dataset.cc) classes[t.dataset.cc].color = t.value; };
    $('clList').onclick = e => { const r = e.target.dataset.cr; if (r !== undefined) { classes.splice(+r, 1); draw(); } };
    $('clAdd').onclick = () => { classes.push({ id: rid(), name: 'Nouvelle classe', color: PALETTE[classes.length % PALETTE.length] }); draw(); };
    $('fSet').onsubmit = e => {
      e.preventDefault(); if (!connected) return toast('Hors ligne.');
      S.classes.filter(c => !classes.find(x => x.id === c.id)).forEach(c => send({ op: 'class.del', id: c.id }));
      classes.forEach(c => { const o = S.classes.find(x => x.id === c.id); if (!o || o.name !== c.name || o.color !== c.color) send({ op: 'class.put', item: c }); });
      toast('Classes enregistrées');
    };
  }
  if (tab === 'connexion') {
    $('cpCode').onclick = () => copy(S.code || code());
    $('swMe').onclick = () => { setMe(null); close(); pickMe(); };
  }
}

function leaveSpace() { close(); disconnect(); LS.set('code', null); render(); showConnect(); }

// ---------- Événements ----------
document.addEventListener('click', e => {
  if (e.target.closest('#connect')) return;
  const a = e.target.closest('a[data-num]');
  if (a) { e.preventDefault(); const t = S.tasks.find(x => x.num === +a.dataset.num); return t ? taskForm(t) : toast('Tâche introuvable.'); }
  const b = e.target.closest('button,[data-id],li[data-id],h3[data-id]'); if (!b) return;
  const ds = b.dataset;
  if (ds.view) { view = ds.view; return render(); }
  if (ds.close) return close();
  if (ds.leave) return leaveSpace();
  if (ds.stab) return settingsForm(ds.stab);
  if (ds.iam) { setMe(ds.iam); close(); return render(); }
  if (b.id === 'meBtn' || ds.pickme) return pickMe();
  if (b.id === 'settingsBtn') return S && settingsForm();
  if (ds.cadd) { if (!me()) return toast('Choisis ton profil d\'abord.'); send({ op: 'counter.add', taskId: ds.cadd, counterId: ds.cid, n: +ds.n }); return; }
  if (ds.newtask) return taskForm(null);
  if (ds.newmember) return memberForm(null);
  if (ds.editmember) return memberForm(mem(ds.editmember));
  if (ds.cellm) return memberForm(mem(ds.cellm));
  if (ds.fclass !== undefined) { fClass = ds.fclass; return render(); }
  if (ds.take) { const t = S.tasks.find(x => x.id === ds.take); if (t && me()) send({ op: 'task.put', item: { ...t, assignees: [me()], status: t.status === 'todo' ? 'doing' : t.status }, prevStatus: t.status }); return; }
  if (ds.move) { const t = S.tasks.find(x => x.id === ds.move); if (t) { const item = { ...t, status: ds.to }; if (ds.to === 'done') item.checklist = t.checklist.map(c => ({ ...c, done: true })); send({ op: 'task.put', item, prevStatus: t.status }); } return; }
  if (ds.id && !b.closest('#dlg')) { const t = S.tasks.find(x => x.id === ds.id); if (t) taskForm(t); }
});
const V = $('view');
V.addEventListener('dragstart', e => { const c = e.target.closest('.card'); if (c) { dragId = c.dataset.id; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); } });
V.addEventListener('dragend', e => { const c = e.target.closest('.card'); c && c.classList.remove('dragging'); V.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
V.addEventListener('dragover', e => { const c = e.target.closest('.col'); if (c && dragId) { e.preventDefault(); V.querySelectorAll('.over').forEach(x => x !== c && x.classList.remove('over')); c.classList.add('over'); } });
V.addEventListener('drop', e => {
  const c = e.target.closest('.col'); if (!c || !dragId) return; e.preventDefault();
  const t = S.tasks.find(x => x.id === dragId); dragId = null;
  if (t && t.status !== c.dataset.col) { const item = { ...t, status: c.dataset.col }; if (item.status === 'done') item.checklist = t.checklist.map(x => ({ ...x, done: true })); send({ op: 'task.put', item, prevStatus: t.status }); }
});

// ---------- Version et mises à jour (appli de bureau) ----------
const APP = window.orbitApp || null;
const SHOWN = ['available', 'progress', 'ready', 'manual'];
let upd = null, updHidden = false, askedCheck = false;
const fmtMB = b => (b / 1048576).toFixed(1).replace('.', ',') + ' Mo';
function drawVersion() {
  const b = $('appver');
  b.innerHTML = `<i></i>Orbit ${APP ? 'v' + esc(APP.version) : '· web'}`;
  b.classList.toggle('has-update', !!upd && SHOWN.includes(upd.state));
  b.disabled = !APP;
  b.title = APP ? (upd && SHOWN.includes(upd.state) ? 'Mise à jour disponible' : 'Vérifier les mises à jour') : 'Version web';
}
function drawUpdater() {
  const box = $('updater');
  if (!APP || !upd || updHidden || !SHOWN.includes(upd.state)) { box.hidden = true; return; }
  const ready = upd.state === 'ready', manual = upd.state === 'manual';
  const p = ready ? 100 : Math.round(upd.percent || 0);
  const stats = ready ? 'Installation au redémarrage' : upd.total ? `${fmtMB(upd.transferred || 0)} / ${fmtMB(upd.total)}${upd.bps ? ' · ' + fmtMB(upd.bps) + '/s' : ''}` : 'Préparation…';
  box.className = 'updater' + (ready ? ' ready' : '');
  box.innerHTML = `<div class="u-band"></div><div class="u-body">
    <div class="u-top"><span class="mono">${ready ? 'Mise à jour prête' : manual ? 'Nouvelle version disponible' : 'Téléchargement de la mise à jour'}</span><button type="button" class="u-close" data-u="later" aria-label="Masquer">×</button></div>
    <div class="u-ver"><b>v${esc(upd.version || '?')}</b><span>tu as la v${esc(APP.version)}</span></div>
    ${upd.notes ? `<p class="u-notes">${esc(upd.notes)}</p>` : ''}
    ${manual ? `<p class="u-msg">Cette version d'Orbit ne se met pas à jour toute seule : récupère la nouvelle sur GitHub.</p>
      <div class="u-acts"><button type="button" class="ghost sm" data-u="later">Plus tard</button>${safeUrl(upd.url) ? `<a class="btn sm" href="${esc(upd.url)}" target="_blank" rel="noopener">Télécharger</a>` : ''}</div>`
    : `<div class="u-bar"><i style="width:${p}%"></i></div><div class="u-stats"><span>${ready ? 'Téléchargée' : p + ' %'}</span><span>${stats}</span></div>
      ${ready ? '<div class="u-acts"><button type="button" class="ghost sm" data-u="later">Plus tard</button><button type="button" class="btn sm" data-u="now">Redémarrer maintenant</button></div>' : '<p class="u-msg" style="margin:0">Tu peux continuer à travailler pendant le téléchargement.</p>'}`}
  </div>`;
  box.hidden = false;
}
$('updater').addEventListener('click', e => {
  const b = e.target.closest('[data-u]'); if (!b) return;
  if (b.dataset.u === 'later') { updHidden = true; drawUpdater(); toast(upd && upd.state === 'ready' ? 'Elle s\'installera à la prochaine fermeture d\'Orbit.' : 'Clique sur la version en bas à droite pour la retrouver.'); }
  if (b.dataset.u === 'now') { b.disabled = true; b.textContent = 'Redémarrage…'; APP.installUpdate(); }
});
$('appver').addEventListener('click', () => {
  if (!APP) return;
  if (upd && SHOWN.includes(upd.state)) { updHidden = false; return drawUpdater(); }
  askedCheck = true; toast('Recherche de mises à jour…'); APP.checkUpdate();
});
if (APP) {
  APP.onUpdate(d => {
    const fresh = !upd || upd.state !== d.state || upd.version !== d.version;
    if (fresh && (d.state === 'ready' || d.state === 'manual')) updHidden = false;
    upd = d;
    if (askedCheck && (d.state === 'none' || d.state === 'error')) { askedCheck = false; toast(d.state === 'none' ? `Orbit est à jour (v${APP.version}).` : 'Impossible de vérifier les mises à jour pour l\'instant.'); }
    if (SHOWN.includes(d.state)) askedCheck = false;
    drawVersion(); drawUpdater();
  });
  const prev = LS.get('lastVersion');
  if (prev && prev !== APP.version) setTimeout(() => toast(`Orbit est passé en v${APP.version}.`), 1200);
  LS.set('lastVersion', APP.version);
}
drawVersion();

// ---------- GitHub : compte de l'utilisateur et envoi de fichiers (appli de bureau) ----------
const GH = APP && APP.github;
let gh = { connected: false, configured: false }, ghListener = null;
const GH_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 7.2v9.6M18 10.2c0 4-6 3-11 6.6"/></svg>';
const MAX_PLAIN = 50 * 1024 * 1024;
const fmtSize = b => b < 1024 ? b + ' o' : b < 1048576 ? (b / 1024).toFixed(0) + ' Ko' : (b / 1048576).toFixed(1).replace('.', ',') + ' Mo';
const slug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'fichiers';
const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$');
const isLfsPath = (path, pats) => (pats || []).some(p => (p.includes('/') ? globRe(p.replace(/^\//, '')).test(path) : globRe(p).test(path.split('/').pop())));

async function ghRefresh() { if (!GH) return; const r = await GH.status(); if (r.ok) gh = r.data; drawGhBtn(); }
function drawGhBtn() {
  const b = $('ghBtn'); if (!GH) { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = `${GH_ICON}<span>${gh.connected ? `<b>${esc(gh.login)}</b> <small>· GitHub</small>` : 'Connecter GitHub'}</span>`;
}
if (GH) GH.onEvent(d => {
  if (d.state === 'connected') { gh = { connected: true, login: d.login, configured: true }; drawGhBtn(); toast(`GitHub connecté : ${d.login}`); }
  if (ghListener) ghListener(d);
});

// Affiche la connexion par code dans un conteneur (dialogue de compte ou section Fichiers d'une tâche)
async function ghLoginInto(el, onDone) {
  if (!gh.configured) { el.innerHTML = '<p class="hint">La connexion GitHub n\'est pas encore configurée dans cette version d\'Orbit.</p>'; return; }
  el.innerHTML = '<p class="waiting"><i></i>Demande d\'un code à GitHub…</p>';
  const r = await GH.login();
  if (!r.ok) { el.innerHTML = `<p class="gh-status err">${esc(r.error)}</p>`; return; }
  const { userCode, url } = r.data;
  el.innerHTML = `<p class="hint">GitHub s'est ouvert dans ton navigateur. Entre ce code puis valide l'accès :</p>
    <div class="devcode"><code>${esc(userCode)}</code><button type="button" class="ghost sm" data-gh="copy">Copier</button></div>
    <div class="rowf" style="justify-content:space-between"><p class="waiting"><i></i>En attente de validation sur GitHub…</p>
    <span>${safeUrl(url) ? `<a class="ghost sm" href="${esc(url)}" target="_blank" rel="noopener">Rouvrir GitHub</a>` : ''} <button type="button" class="ghost sm" data-gh="cancel">Annuler</button></span></div>`;
  el.onclick = e => { const b = e.target.closest('[data-gh]'); if (!b) return; if (b.dataset.gh === 'copy') copy(userCode); if (b.dataset.gh === 'cancel') { GH.cancel(); ghListener = null; onDone && onDone(false); } };
  ghListener = d => {
    if (d.state === 'connected') { ghListener = null; onDone && onDone(true); }
    if (d.state === 'error') { ghListener = null; el.innerHTML = `<p class="gh-status err">${esc(d.message)}</p><button type="button" class="ghost sm" data-gh="retry">Réessayer</button>`; el.onclick = e => { if (e.target.closest('[data-gh=retry]')) ghLoginInto(el, onDone); }; }
  };
}

async function ghDialog() {
  await ghRefresh();
  open(`<h2>Compte GitHub</h2><div id="ghBody"></div>`);
  const body = $('ghBody');
  if (!gh.connected) {
    body.innerHTML = `<p class="hint">Connecte ton compte pour envoyer tes fichiers (modèles 3D, textures, sons…) directement dans le repo du projet, depuis les tâches. Les commits seront à ton nom.</p>
      <div id="ghLogin" style="margin-top:12px"><button type="button" class="btn" id="ghGo">Se connecter à GitHub</button></div>
      <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button></div>`;
    $('ghGo').onclick = () => ghLoginInto($('ghLogin'), ok => { if (ok) ghDialog(); else ghDialog(); });
    return;
  }
  const repo = S && P().repo;
  body.innerHTML = `<p>Connecté en tant que <b>${esc(gh.login)}</b>.</p>
    <label>Repo du projet</label><p class="hint" style="margin:0">${repo ? `<code>${esc(repo.replace('https://github.com/', ''))}</code>` : 'Aucun lien GitHub dans Réglages → Projet.'}</p>
    <div id="ghLfs" class="gh-status"></div>
    <div class="dlg-acts"><button type="button" class="ghost danger" id="ghOut">Se déconnecter</button><button type="button" class="ghost" data-close="1">Fermer</button></div>`;
  $('ghOut').onclick = async () => { await GH.logout(); gh = { connected: false, configured: gh.configured }; drawGhBtn(); close(); toast('Compte GitHub déconnecté.'); };
  if (repo) drawLfs($('ghLfs'), repo);
}
async function drawLfs(el, repo, after) {
  el.className = 'gh-status'; el.textContent = 'Vérification de Git LFS…';
  const r = await GH.lfsStatus(repo);
  if (!r.ok) { el.className = 'gh-status err'; el.textContent = r.error; return; }
  if (!r.data.canPush) { el.className = 'gh-status err'; el.textContent = `Ton compte n'a pas le droit d'écrire sur ce repo : demande à être ajouté comme collaborateur.`; }
  else if (r.data.enabled) el.innerHTML = `Git LFS actif : les gros fichiers (${esc(r.data.patterns.slice(0, 6).join(', '))}${r.data.patterns.length > 6 ? '…' : ''}) passent par LFS.`;
  else {
    el.innerHTML = 'Git LFS n\'est pas activé : les fichiers de plus de 50 Mo seront refusés. <button type="button" class="ghost sm" id="lfsOn">Activer LFS</button>';
    $('lfsOn').onclick = async ev => { ev.target.disabled = true; ev.target.textContent = 'Activation…'; const x = await GH.enableLfs(repo); if (!x.ok) { el.className = 'gh-status err'; el.textContent = x.error; return; } toast('Git LFS activé pour les fichiers 3D, images, sons et archives.'); drawLfs(el, repo, after); };
  }
  after && after(r.data);
}

// Fichiers liés à une tâche : ceux des commits qui la mentionnent
function linkedFiles(t) {
  const out = [];
  for (const sha of (t && t.commits) || []) {
    const c = S.commits.find(x => x.sha === sha); if (!c) continue;
    for (const f of c.files || []) if (!out.find(o => o.path === f)) out.push({ path: f, url: safeUrl(c.url) ? c.url.replace(/\/commit\/([0-9a-f]+)$/, '/blob/$1/') + f.split('/').map(encodeURIComponent).join('/') : '', author: c.author, ts: c.ts });
  }
  return out;
}
function filesSection(t) {
  const linked = t ? linkedFiles(t) : [];
  return `<div class="files-sec"><label>Fichiers</label>
    ${linked.length ? `<ul class="linked">${linked.map(f => `<li>${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener" title="${esc(f.path)}">${esc(f.path)}</a>` : `<span>${esc(f.path)}</span>`}<span class="num" style="margin-left:auto;flex:none">${esc(f.author)} · ${esc(relTime(f.ts))}</span></li>`).join('')}</ul>` : ''}
    <div id="fBox"></div></div>`;
}
function bindFiles(task) {
  let t = task;
  const box = $('fBox'); if (!box) return;
  const repo = P().repo;
  if (!t) { box.innerHTML = '<p class="hint">Enregistre la tâche pour pouvoir y joindre des fichiers.</p>'; return; }
  if (!GH) { box.innerHTML = '<p class="hint">L\'envoi de fichiers se fait depuis l\'appli de bureau Orbit.</p>'; return; }
  if (!repo) { box.innerHTML = '<p class="hint">Ajoute le lien GitHub du projet dans Réglages → Projet pour pouvoir envoyer des fichiers.</p>'; return; }
  if (!gh.connected) {
    box.innerHTML = '<p class="hint">Connecte ton compte GitHub pour envoyer des fichiers dans le repo du projet.</p><div id="fLogin"><button type="button" class="ghost" id="fGo">Connecter mon compte GitHub</button></div>';
    $('fGo').onclick = () => ghLoginInto($('fLogin'), ok => { if (ok) bindFiles(t); else bindFiles(t); });
    return;
  }
  const c = cls(t.classId), key = `folder.${code()}.${t.classId || 'none'}`;
  const pending = []; let lfsPats = [], sending = false;
  box.innerHTML = `<div class="drop" id="fDrop" tabindex="0" role="button"><b>Glisse tes fichiers ici</b> ou clique pour les choisir<br><span class="num">Envoyés dans le repo avec le message « #${t.num} … », au nom de ${esc(gh.login)}</span></div>
    <input type="file" id="fPick" multiple hidden>
    <ul class="pend" id="fList"></ul>
    <div class="g2" style="margin-top:6px"><div><label for="fDir">Dossier dans le repo</label><input id="fDir" value="${esc(LS.get(key) || 'assets/' + slug(c ? c.name : 'fichiers'))}" placeholder="assets/3d"></div>
    <div><label for="fNote">Message <span class="opt">(optionnel)</span></label><input id="fNote" maxlength="200" placeholder="Ex. modèle low poly de la lanterne"></div></div>
    <label class="cl" style="text-transform:none;font:inherit;color:inherit;margin-top:10px"><input type="checkbox" id="fReview"><span>Passer la tâche en « À vérifier » après l'envoi</span></label>
    <div class="rowf" style="justify-content:space-between;margin-top:8px"><div id="fLfs" class="gh-status" style="margin:0"></div><button type="button" class="btn" id="fSend" disabled>Envoyer sur GitHub</button></div>
    <p class="gh-status" id="fStatus"></p>`;
  const dir = () => $('fDir').value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const draw = () => {
    $('fList').innerHTML = pending.map((f, i) => {
      const path = (dir() ? dir() + '/' : '') + f.name, lfs = isLfsPath(path, lfsPats), big = !lfs && f.size > MAX_PLAIN;
      return `<li><span title="${esc(path)}">${esc(f.name)}</span>${lfs ? '<span class="badge">LFS</span>' : ''}${big ? '<span class="badge o">trop gros sans LFS</span>' : ''}<span class="num">${fmtSize(f.size)}</span><button type="button" data-rm="${i}" aria-label="Retirer">×</button></li>`;
    }).join('');
    const blocked = pending.some(f => !isLfsPath((dir() ? dir() + '/' : '') + f.name, lfsPats) && f.size > MAX_PLAIN);
    $('fSend').disabled = sending || !pending.length || blocked;
    $('fSend').textContent = pending.length > 1 ? `Envoyer ${pending.length} fichiers` : 'Envoyer sur GitHub';
  };
  const addFiles = list => { for (const f of list) { if (!pending.find(p => p.name === f.name && p.size === f.size)) pending.push(f); } draw(); };
  const drop = $('fDrop');
  drop.onclick = () => $('fPick').click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fPick').click(); } };
  $('fPick').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  drop.ondragover = e => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); drop.classList.add('over'); } };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  $('fList').onclick = e => { const r = e.target.dataset.rm; if (r !== undefined) { pending.splice(+r, 1); draw(); } };
  $('fDir').oninput = draw;
  drawLfs($('fLfs'), repo, d => { lfsPats = d.patterns || []; draw(); });
  $('fSend').onclick = async () => {
    if (!pending.length || sending) return;
    sending = true; draw();
    const st = $('fStatus'); st.className = 'gh-status'; st.textContent = 'Lecture des fichiers…';
    LS.set(key, dir());
    try {
      const files = await Promise.all(pending.map(async f => ({ path: (dir() ? dir() + '/' : '') + f.name, data: new Uint8Array(await f.arrayBuffer()) })));
      const note = $('fNote').value.trim(), review = $('fReview').checked;
      const title = note || (pending.length === 1 ? `Ajout de ${pending[0].name}` : `Ajout de ${pending.length} fichiers`);
      const who = mem(me());
      const message = `${review ? 'fix ' : ''}#${t.num} ${title}\n\n${files.map(f => '- ' + f.path).join('\n')}\n\nEnvoyé depuis Orbit${who ? ' par ' + who.name : ''}`;
      ghListener = d => { if (d.state !== 'progress') return; st.textContent = d.step === 'file' ? `Envoi ${d.index + 1}/${d.total} : ${d.name}${d.lfs ? ' (LFS)' : ''}…` : d.step === 'commit' ? 'Création du commit…' : 'Connexion au repo…'; };
      const r = await GH.commit(repo, files, message);
      ghListener = null;
      if (!r.ok) { st.className = 'gh-status err'; st.textContent = r.error; if (r.code === 'auth') { gh.connected = false; drawGhBtn(); } return; }
      st.innerHTML = `Envoyé : <a href="${esc(r.data.url)}" target="_blank" rel="noopener">commit ${esc(r.data.sha.slice(0, 7))} ↗</a>${S.project.repo ? ' · il apparaîtra dans la tâche dès que GitHub aura prévenu le serveur.' : ''}`;
      toast(`${files.length > 1 ? files.length + ' fichiers envoyés' : 'Fichier envoyé'} sur GitHub`);
      if (review && t.status !== 'review' && t.status !== 'done') {
        send({ op: 'task.put', item: { ...t, status: 'review' }, prevStatus: t.status });
        t = { ...t, status: 'review' }; if ($('tStatus')) $('tStatus').value = 'review'; // le formulaire ouvert reste cohérent
      }
      pending.length = 0;
    } catch (e) { st.className = 'gh-status err'; st.textContent = 'Envoi impossible : ' + (e.message || e); }
    finally { sending = false; draw(); }
  };
  draw();
}
$('ghBtn').addEventListener('click', ghDialog);
// Un fichier lâché hors de la zone prévue ne doit rien faire
document.addEventListener('dragover', e => { if ([...(e.dataTransfer.types || [])].includes('Files') && !e.target.closest('.drop')) e.preventDefault(); });
document.addEventListener('drop', e => { if (!e.target.closest('.drop') && e.dataTransfer.files.length) e.preventDefault(); });
ghRefresh();

// Migration du profil de la v1.0 (clé globale → clé par espace)
if (LS.get('me') && code() && !me()) { setMe(LS.get('me')); LS.set('me', null); }
render();
connect();
})();
