// Orbit — interface (vanilla JS, partagée entre l'appli de bureau et le navigateur)
'use strict';
(() => {
const COLS = [['todo', 'À faire', 0], ['doing', 'En cours', 50], ['review', 'À vérifier', 85], ['done', 'Terminé', 100]];
const PRIO = { basse: 'Basse', normale: 'Normale', haute: 'Haute', crit: 'Critique' };
const PALETTE = ['#ff6a3d', '#c5dcc8', '#f2c14e', '#8fb3ff', '#e58fd0', '#7fd6c2', '#d9a373', '#b8a6ff'];
const DAY = 864e5;

let S = null, ws = null, online = 0, connected = false, retry = 0, retryTimer = null;
let view = 'bord', fClass = '', dragId = null;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: k => { try { return localStorage.getItem('orbit.' + k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem('orbit.' + k) : localStorage.setItem('orbit.' + k, v); } catch {} } };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const safeUrl = u => (/^https:\/\//.test(u || '') ? u : '');
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3000); }

// ---------- Connexion ----------
const me = () => LS.get('me');
function serverUrl() { return LS.get('url') || (location.protocol.startsWith('http') ? location.origin : ''); }
function wsUrl() {
  const u = new URL(serverUrl());
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = u.pathname.replace(/\/$/, '') + '/ws';
  u.search = '?code=' + encodeURIComponent(LS.get('code') || '');
  return u.toString();
}
function connect() {
  clearTimeout(retryTimer);
  if (!serverUrl()) return showConnect();
  let opened = false;
  try { ws = new WebSocket(wsUrl()); } catch { return showConnect('Adresse invalide.'); }
  ws.onopen = () => { opened = true; retry = 0; connected = true; $('connect').hidden = true; setConn(); };
  ws.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'state') { S = m.state; online = m.online || 0; afterState(); }
    if (m.type === 'error') toast(m.message);
  };
  ws.onclose = () => {
    connected = false; setConn();
    if (!opened && !S) return showConnect('Connexion refusée : vérifie l\'adresse et le code d\'équipe.');
    retryTimer = setTimeout(connect, Math.min(15000, 1000 * 2 ** retry++));
    render();
  };
}
function send(op) {
  if (!connected) { toast('Hors ligne : modification non envoyée.'); return false; }
  ws.send(JSON.stringify({ ...op, actor: me() })); return true;
}
function setConn() {
  const c = $('conn'); c.classList.toggle('ok', connected);
  c.querySelector('span').textContent = connected ? `En ligne · ${online} connecté${online > 1 ? 's' : ''}` : 'Reconnexion…';
}
function showConnect(err) {
  $('connect').hidden = false; $('cErr').textContent = err || '';
  $('cUrl').value = serverUrl(); $('cCode').value = LS.get('code') || '';
}
$('connectForm').addEventListener('submit', e => {
  e.preventDefault();
  let u = $('cUrl').value.trim(); if (!/^https?:\/\//.test(u)) u = 'http://' + u;
  try { new URL(u); } catch { $('cErr').textContent = 'Adresse invalide.'; return; }
  LS.set('url', u.replace(/\/$/, '')); LS.set('code', $('cCode').value);
  S = null; $('cErr').textContent = 'Connexion…'; if (ws) { ws.onclose = null; ws.close(); } connect();
});
function afterState() {
  setConn();
  if (!S.members.find(m => m.id === me())) { LS.set('me', null); if (!$('ov').classList.contains('on')) pickMe(); }
  render();
}

// ---------- Calculs ----------
const P = () => S.project;
const startTs = () => new Date(P().start).getTime();
const today = () => Math.floor((Date.now() - startTs()) / DAY) + 1; // jour courant (peut être <1 ou >days)
const dayDate = n => new Date(startTs() + (n - 1) * DAY);
const fmtDay = n => dayDate(n).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
const cls = id => S && S.classes.find(c => c.id === id);
const mem = id => S && S.members.find(m => m.id === id);
function prog(t) { if (t.status === 'done') return 100; const c = t.checklist || []; if (c.length) return Math.round(100 * c.filter(x => x.done).length / c.length); return COLS.find(x => x[0] === t.status)[2]; }
const isLate = t => t.status !== 'done' && today() > t.endDay;
const pct = ts => ts.length ? Math.round(ts.reduce((s, t) => s + prog(t), 0) / ts.length) : 0;
const ini = n => String(n || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const av = m => m ? `<span class="av" style="background:${esc(m.color)}" title="${esc(m.name)}">${esc(ini(m.name))}</span>` : '';
const ctag = c => c ? `<span class="tag"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>` : '<span class="tag">Sans classe</span>';
function fmtLeft(ms) { if (ms <= 0) return '00h'; const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / 36e5), m = Math.floor(ms % 36e5 / 6e4); return d ? `${d}j ${String(h).padStart(2, '0')}h` : `${h}h ${String(m).padStart(2, '0')}`; }
const endTs = () => startTs() + P().days * DAY;
const curPhase = () => P().phases.find(p => today() >= p.from && today() <= p.to);
const relTime = ts => { const s = (Date.now() - ts) / 1e3; return s < 60 ? 'à l\'inst.' : s < 3600 ? Math.floor(s / 60) + ' min' : s < 86400 ? Math.floor(s / 3600) + ' h' : Math.floor(s / 86400) + ' j'; };

// ---------- Rendu ----------
function render() {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  const m = mem(me());
  $('meBtn').innerHTML = m ? `${av(m)}<span><b>${esc(m.name)}</b><small>${esc((cls(m.classId) || {}).name || 'Sans classe')}</small></span>` : '<span><b>Choisir mon profil</b></span>';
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
  const now = new Date();
  $('clock').textContent = now.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).toUpperCase();
  const el = $('leftVal'); if (el) el.textContent = Date.now() < startTs() ? 'J-' + fmtLeft(startTs() - Date.now()) : fmtLeft(endTs() - Date.now());
}
setInterval(tick, 20000);

function vBord() {
  const ts = S.tasks, d = today(), days = P().days, done = ts.filter(t => t.status === 'done').length, late = ts.filter(isLate);
  const pc = pct(ts), before = Date.now() < startTs(), cp = curPhase();
  const dayLbl = before ? 'Avant' : d > days ? 'Fini' : `J${d}`;
  const grid = `grid-template-columns:repeat(${days},minmax(0,1fr))`;
  const phases = P().phases;
  const phTasks = ph => ts.filter(t => t.startDay <= ph.to && t.endDay >= ph.from);
  return `
  <div class="hero">
    <div><p class="mono" style="margin-bottom:10px">Tableau de bord de mission · ${esc(dayDate(1).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }))}</p>
      <h1>${esc(P().name)}</h1><p>${esc(P().theme || (cp ? cp.name : 'Game jam'))}</p></div>
    <div class="big">${pc}<sup>%</sup><small>Progression globale</small></div>
  </div>
  <div class="tiles">
    <div class="tile hot"><span class="mono">Jour</span><b>${dayLbl}<span style="font-size:18px"> / ${days}</span></b><span class="mono"><span>${esc(cp ? cp.name : '—')}</span><span>PHASE</span></span></div>
    <div class="tile"><span class="mono">${before ? 'Avant le départ' : 'Temps restant'}</span><b id="leftVal">—</b><span class="mono"><span>Rendu ${esc(new Date(endTs()).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span></span></div>
    <div class="tile sage"><span class="mono">Tâches terminées</span><b>${done}<span style="font-size:18px"> / ${ts.length}</span></b><span class="mono"><span>${ts.filter(t => t.status === 'doing').length} en cours</span><span>${ts.filter(t => t.status === 'review').length} à vérifier</span></span></div>
    <div class="tile"><span class="mono">En retard</span><b style="color:${late.length ? 'var(--orange)' : 'inherit'}">${late.length}</b><span class="mono"><span>${S.members.length} membres</span><span>${online} en ligne</span></span></div>
  </div>
  <div class="section-h"><h2>Phases</h2><span class="mono">${days} jours</span></div>
  <div class="phases">
    <div class="ph-head" style="${grid}">${phases.map(p => `<div class="${p === cp ? 'cur' : ''}" style="grid-column:${p.from}/${p.to + 1}">${esc(p.name)}</div>`).join('')}</div>
    <div class="ph-days" style="${grid}">${Array.from({ length: days }, (_, i) => `<span class="${i + 1 === d ? 'today' : ''}">${String(i + 1).padStart(2, '0')}</span>`).join('')}</div>
    <div class="ph-blocks" style="${grid}">${phases.map(p => { const pt = phTasks(p); return `<div class="ph-block ${p === cp ? 'cur' : d > p.to ? 'past' : ''}" style="grid-column:${p.from}/${p.to + 1}"><small>${esc(fmtDay(p.from))} → ${esc(fmtDay(p.to))}</small><b>${pct(pt)}%</b><small>${pt.filter(t => t.status === 'done').length}/${pt.length} tâches</small></div>`; }).join('')}</div>
  </div>
  <div class="section-h"><h2>Par classe</h2><span class="mono">Avancement</span></div>
  <div class="cls-rows">${S.classes.map(c => { const ct = ts.filter(t => t.classId === c.id); return `<div class="cls-row">${ctag(c)}<div class="bar"><i style="width:${pct(ct)}%;background:${esc(c.color)}"></i></div><span class="mono">${pct(ct)}% · ${ct.filter(t => t.status === 'done').length}/${ct.length}</span></div>`; }).join('') || '<div class="empty">Crée des classes dans les réglages.</div>'}</div>
  <div class="two">
    <div><div class="section-h"><h2>À surveiller</h2><span class="mono">${late.length} en retard</span></div>
      ${late.length ? `<div class="mine-list">${late.slice(0, 8).map(t => mineItem(t, false)).join('')}</div>` : '<div class="empty">Rien en retard. Continuez comme ça.</div>'}</div>
    <div><div class="section-h"><h2>Journal</h2><span class="mono">Derniers événements</span></div>${feed(S.activity.slice(0, 10))}</div>
  </div>`;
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
    <div class="foot"><span class="tag">${isLate(t) ? '<span style="color:var(--orange)">Retard · </span>' : ''}J${t.startDay}${t.endDay !== t.startDay ? '→' + t.endDay : ''}${cl.length ? ` · ${cl.filter(x => x.done).length}/${cl.length}` : ''}${t.commits && t.commits.length ? ` · ${t.commits.length} commit${t.commits.length > 1 ? 's' : ''}` : ''}</span>${pr}<span class="avs">${ms.map(av).join('')}</span></div>
    ${cl.length ? `<div class="mini"><i style="width:${prog(t)}%"></i></div>` : ''}
  </button>`;
}

function mineItem(t, actions = true) {
  const next = { todo: ['doing', 'Commencer'], doing: ['review', 'À vérifier'], review: ['done', 'Valider'] }[t.status];
  const free = !t.assignees.length;
  return `<div class="mine-item ${isLate(t) ? 'late' : ''}">
    <div><h3 data-id="${esc(t.id)}">${esc(t.title)} <span class="num">#${t.num}</span></h3>
      <div class="meta">${ctag(cls(t.classId))}<span class="tag">${esc(COLS.find(c => c[0] === t.status)[1])}</span><span class="tag">J${t.startDay}${t.endDay !== t.startDay ? '→J' + t.endDay : ''}${isLate(t) ? ' · <span style="color:var(--orange)">en retard</span>' : ''}</span><span class="tag">${prog(t)}%</span></div></div>
    ${actions ? `<div class="acts">${free ? `<button class="btn sm sage" data-take="${esc(t.id)}">Je prends</button>` : ''}${next && !free ? `<button class="btn sm" data-move="${esc(t.id)}" data-to="${next[0]}">${next[1]}</button>` : ''}</div>` : `<div class="avs">${t.assignees.map(mem).filter(Boolean).map(av).join('')}</div>`}
  </div>`;
}

function vMoi() {
  const m = mem(me());
  if (!m) return '<div class="empty">Choisis ton profil pour voir tes tâches. <button class="btn sm" data-pickme="1">Choisir</button></div>';
  const c = cls(m.classId), po = { crit: 0, haute: 1, normale: 2, basse: 3 };
  const sort = a => a.sort((x, y) => (isLate(y) - isLate(x)) || (po[x.prio] - po[y.prio]) || x.endDay - y.endDay);
  const mine = sort(S.tasks.filter(t => t.assignees.includes(m.id) && t.status !== 'done'));
  const free = sort(S.tasks.filter(t => !t.assignees.length && t.status !== 'done' && (!c || t.classId === c.id)));
  const done = S.tasks.filter(t => t.assignees.includes(m.id) && t.status === 'done');
  return `<div class="mine-head"><div><p class="mono" style="margin-bottom:8px">Ordre de mission · ${esc(m.name)}</p><h1>Classe <em>${esc(c ? c.name : 'non définie')}</em></h1></div>
    <button class="btn" data-newtask="1">+ Nouvelle tâche</button></div>
  <div class="section-h"><h2>Mes tâches</h2><span class="mono">${mine.length} active${mine.length > 1 ? 's' : ''}</span></div>
  ${mine.length ? `<div class="mine-list">${mine.map(t => mineItem(t)).join('')}</div>` : '<div class="empty">Rien d\'assigné. Prends une tâche disponible ci-dessous.</div>'}
  <div class="section-h"><h2>Disponibles${c ? ' en ' + esc(c.name) : ''}</h2><span class="mono">${free.length} libre${free.length > 1 ? 's' : ''}</span></div>
  ${free.length ? `<div class="mine-list">${free.map(t => mineItem(t)).join('')}</div>` : '<div class="empty">Aucune tâche libre pour ta classe.</div>'}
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
  const grid = `grid-template-columns:repeat(${days},minmax(0,1fr));background-size:calc(100% / ${days}) 100%`;
  const ts = S.tasks.filter(t => !fClass || t.classId === fClass);
  const groups = [...S.classes.map(c => [c, ts.filter(t => t.classId === c.id)]), [null, ts.filter(t => !cls(t.classId))]].filter(g => g[1].length);
  const todayLine = d >= 1 && d <= days ? `<div class="g-today" style="left:calc(220px + (100% - 220px) * ${(d - 1 + (Date.now() - dayDate(d)) / DAY) / days})"></div>` : '';
  return `<div class="rowf" style="justify-content:space-between;flex-wrap:wrap">${classFilter()}<button class="btn" data-newtask="1">+ Nouvelle tâche</button></div>
  <div class="gantt">
    <div class="g-row g-phases"><div class="g-label mono">Phases</div><div class="g-track" style="${grid};background-image:none">${P().phases.map(p => `<div class="${p === cp ? 'cur' : ''}" style="grid-column:${p.from}/${p.to + 1}">${esc(p.name)}</div>`).join('')}</div></div>
    <div class="g-row g-days"><div class="g-label mono">Jours</div><div class="g-track" style="${grid}">${Array.from({ length: days }, (_, i) => `<span class="${i + 1 === d ? 'today' : ''}">J${i + 1} · ${esc(fmtDay(i + 1))}</span>`).join('')}</div></div>
    ${groups.map(([c, list]) => `<div class="g-group">${ctag(c)}<span class="num">${list.length} tâche${list.length > 1 ? 's' : ''} · ${pct(list)}%</span></div>
      ${list.sort((a, b) => a.startDay - b.startDay || a.num - b.num).map(t => `<div class="g-row"><div class="g-label"><span class="avs">${t.assignees.map(mem).filter(Boolean).map(av).join('') || '<span class="av" style="background:#444;color:#aaa">?</span>'}</span><span>${esc(t.title)}</span></div>
        <div class="g-track" style="${grid}"><button class="g-bar ${isLate(t) ? 'late' : t.status}" data-id="${esc(t.id)}" style="grid-column:${t.startDay}/${t.endDay + 1}" title="#${t.num} ${esc(t.title)} — ${prog(t)}%">#${t.num} · ${prog(t)}%</button></div></div>`).join('')}`).join('') || '<div class="empty" style="margin:14px 0">Aucune tâche planifiée.</div>'}
    ${todayLine}
  </div>
  <div class="legend"><span><i style="background:var(--sage)"></i>À faire</span><span><i style="background:var(--orange)"></i>En cours</span><span><i style="background:var(--yellow)"></i>À vérifier</span><span><i style="background:#4a5a4c"></i>Terminé</span><span><i class="hatch"></i>En retard</span></div>`;
}

function vEquipe() {
  const days = P().days, d = today();
  const rows = S.members.map(m => {
    const mt = S.tasks.filter(t => t.assignees.includes(m.id));
    const cells = Array.from({ length: days }, (_, i) => {
      const n = i + 1, on = mt.filter(t => t.startDay <= n && t.endDay >= n);
      const open = on.filter(t => t.status !== 'done'), warn = open.some(isLate);
      const cl = warn ? 'warn' : open.length >= 3 ? 'l3' : open.length === 2 ? 'l2' : open.length === 1 ? 'l1' : on.length ? 'done' : '';
      const tip = on.map(t => `#${t.num} ${t.title}`).join('\n') || 'Libre';
      return `<button class="cell ${cl}" title="${esc(fmtDay(n) + '\n' + tip)}" data-cellm="${esc(m.id)}">${open.length || (on.length ? '✓' : '')}</button>`;
    }).join('');
    return `<div class="who">${av(m)}<span>${esc(m.name)}</span></div>${cells}`;
  }).join('');
  const un = S.tasks.filter(t => !t.assignees.length && t.status !== 'done');
  return `<div class="mine-head"><div><p class="mono" style="margin-bottom:8px">Charge de l'équipe</p><h1>Qui fait <em>quoi</em>, quand</h1></div><button class="btn" data-newmember="1">+ Membre</button></div>
  ${S.members.length ? `<div class="heat" style="grid-template-columns:180px repeat(${days},minmax(0,1fr))"><span></span>${Array.from({ length: days }, (_, i) => `<span class="hd ${i + 1 === d ? 'today' : ''}">J${i + 1}</span>`).join('')}${rows}</div>
  <div class="legend"><span><i style="background:#333"></i>Libre</span><span><i style="background:#56695a"></i>1 tâche</span><span><i style="background:var(--sage2)"></i>2 tâches</span><span><i style="background:var(--sage)"></i>3 ou plus</span><span><i style="background:#3d4a3f"></i>Terminé</span><span><i style="background:var(--orange)"></i>Retard</span></div>` : '<div class="empty" style="margin-top:14px">Personne dans l\'équipe pour l\'instant.</div>'}
  <div class="section-h"><h2>Membres</h2><span class="mono">${S.members.length}</span></div>
  <div class="members">${S.members.map(m => { const mt = S.tasks.filter(t => t.assignees.includes(m.id)); const act = mt.filter(t => t.status !== 'done');
    return `<article class="mcard"><header>${av(m)}<div><h3>${esc(m.name)}</h3>${ctag(cls(m.classId))}</div><button class="ghost sm" style="margin-left:auto" data-editmember="${esc(m.id)}">Modifier</button></header>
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
    <div><div class="section-h"><h2>Commits du jeu</h2><span class="mono">${S.commits.length}</span></div>
    ${commits.length ? `<ul class="commits">${commits.map(c => `<li><span class="mono" style="width:60px;flex:none">${esc(relTime(c.ts))}</span><span style="flex:1"><b>${esc(c.author)}</b> · ${esc(c.msg.split('\n')[0])}<br><span class="num">${safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.sha.slice(0, 7))}</a>` : esc(c.sha.slice(0, 7))} · ${esc(c.branch)} · ${c.files.length} fichier${c.files.length > 1 ? 's' : ''}${c.tasks.length ? ' · ' + c.tasks.map(n => `<a href="#" data-num="${+n}">#${+n}</a>`).join(' ') : ''}</span></span></li>`).join('')}</ul>`
    : `<div class="empty">Aucun commit reçu. Configure le webhook GitHub du repo du jeu (voir le README), puis écris <code style="color:var(--sage)">#12</code> dans un message de commit pour le relier à la tâche 12.</div>`}</div>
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
  open(`<h2>Qui es-tu ?</h2><p class="hint">Ton profil sert à savoir qui fait quoi. Il est gardé sur cet ordinateur.</p>
    <div class="pick">${S.members.map(m => `<button data-iam="${esc(m.id)}">${av(m)}<span><b>${esc(m.name)}</b><br><span class="tag">${esc((cls(m.classId) || {}).name || 'Sans classe')}</span></span></button>`).join('')}</div>
    <div class="section-h" style="margin-top:22px"><h2 style="font-size:16px">Nouveau membre</h2></div>
    <form id="fNewMe"><div class="g2"><div><label for="nmName">Pseudo</label><input id="nmName" required maxlength="40"></div>
    <div><label for="nmClass">Classe</label><select id="nmClass">${S.classes.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div></div>
    <div class="dlg-acts"><button class="btn">Rejoindre l'équipe</button></div></form>`);
  $('fNewMe').onsubmit = e => {
    e.preventDefault();
    const used = S.members.map(m => m.color), id = rid();
    if (send({ op: 'member.put', item: { id, name: $('nmName').value.trim(), classId: $('nmClass').value, color: PALETTE.find(c => !used.includes(c)) || PALETTE[S.members.length % PALETTE.length] } })) { LS.set('me', id); close(); view = 'moi'; render(); }
  };
}

function memberForm(m) {
  const col = m ? m.color : PALETTE[S.members.length % PALETTE.length];
  open(`<h2>${m ? 'Modifier le membre' : 'Nouveau membre'}</h2><form id="fMem">
    <div class="g2"><div><label for="mName">Pseudo</label><input id="mName" required maxlength="40" value="${esc(m ? m.name : '')}"></div>
    <div><label for="mClass">Classe</label><select id="mClass">${S.classes.map(c => `<option value="${esc(c.id)}"${m && m.classId === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div>
    <label for="mColor">Couleur</label><input id="mColor" type="color" value="${esc(col)}" style="width:80px">
    <div class="dlg-acts">${m ? '<button type="button" class="ghost danger" id="mDel">Retirer de l\'équipe</button>' : ''}<button type="button" class="ghost" data-close="1">Annuler</button><button class="btn">Enregistrer</button></div></form>`);
  $('fMem').onsubmit = e => { e.preventDefault(); if (send({ op: 'member.put', item: { id: m ? m.id : rid(), name: $('mName').value.trim(), classId: $('mClass').value, color: $('mColor').value } })) close(); };
  if (m) $('mDel').onclick = ev => confirmBtn(ev.target, 'Confirmer le retrait', () => { send({ op: 'member.del', id: m.id }); if (m.id === me()) LS.set('me', null); close(); });
}

function confirmBtn(b, label, fn) { if (b.dataset.sure) return fn(); b.dataset.sure = '1'; b.textContent = label; }

function taskForm(t, preset = {}) {
  const days = P().days, m = mem(me());
  const d0 = Math.min(Math.max(today(), 1), days);
  const v = t || { title: '', classId: preset.classId || fClass || (m && m.classId) || '', assignees: preset.assignees || [], status: 'todo', prio: 'normale', startDay: d0, endDay: d0, checklist: [], notes: '' };
  let cl = (v.checklist || []).map(x => ({ ...x }));
  const sel = new Set(v.assignees);
  const dayOpts = cur => Array.from({ length: days }, (_, i) => `<option value="${i + 1}"${cur === i + 1 ? ' selected' : ''}>J${i + 1} · ${esc(fmtDay(i + 1))}</option>`).join('');
  const commits = t ? (t.commits || []).map(sha => S.commits.find(c => c.sha === sha)).filter(Boolean) : [];
  open(`<h2>${t ? `Tâche <span style="color:var(--orange)">#${t.num}</span>` : 'Nouvelle tâche'}</h2>
  ${t ? `<p class="hint">Écris <code>#${t.num}</code> dans un message de commit pour la relier, ou <code>fix #${t.num}</code> pour la passer en « À vérifier ».</p>` : ''}
  <form id="fTask">
    <label for="tTitle">Titre</label><input id="tTitle" required maxlength="140" value="${esc(v.title)}" placeholder="Ex. Système de saut du joueur">
    <div class="g2"><div><label for="tClass">Classe</label><select id="tClass"><option value="">Aucune</option>${S.classes.map(c => `<option value="${esc(c.id)}"${v.classId === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    <div><label for="tPrio">Priorité</label><select id="tPrio">${Object.entries(PRIO).map(([k, l]) => `<option value="${k}"${v.prio === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <label>Assignée à</label><div class="chips" id="tWho"></div>
    <div class="g4" style="grid-template-columns:1fr 1fr 1fr"><div><label for="tStatus">Statut</label><select id="tStatus">${COLS.map(([k, l]) => `<option value="${k}"${v.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div><label for="tStart">Début</label><select id="tStart">${dayOpts(v.startDay)}</select></div>
    <div><label for="tEnd">Fin</label><select id="tEnd">${dayOpts(v.endDay)}</select></div></div>
    <label>Sous-tâches · la progression se calcule dessus</label><div id="tCl"></div>
    <div class="rowf"><input id="tClNew" placeholder="Ajouter une étape…" maxlength="160"><button type="button" class="ghost" id="tClAdd">Ajouter</button></div>
    <label for="tNotes">Notes</label><textarea id="tNotes" maxlength="4000">${esc(v.notes)}</textarea>
    ${commits.length ? `<label>Commits liés</label><ul class="commits">${commits.map(c => `<li>${safeUrl(c.url) ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.sha.slice(0, 7))}</a>` : esc(c.sha.slice(0, 7))}<span><b>${esc(c.author)}</b> · ${esc(c.msg.split('\n')[0])}</span></li>`).join('')}</ul>` : ''}
    <div class="dlg-acts">${t ? '<button type="button" class="ghost danger" id="tDel">Supprimer</button>' : ''}<button type="button" class="ghost" data-close="1">Annuler</button><button class="btn">Enregistrer</button></div>
  </form>`, true);
  const drawWho = () => {
    const c = $('tClass').value;
    const list = [...S.members].sort((a, b) => (b.classId === c) - (a.classId === c));
    $('tWho').innerHTML = list.map(x => `<button type="button" class="chip" data-who="${esc(x.id)}" aria-pressed="${sel.has(x.id)}">${av(x)}${esc(x.name)}</button>`).join('') || '<span class="hint">Aucun membre.</span>';
  };
  const drawCl = () => { $('tCl').innerHTML = cl.map((x, i) => `<div class="cl ${x.done ? 'done' : ''}"><input type="checkbox" data-ci="${i}" ${x.done ? 'checked' : ''} aria-label="Fait"><span>${esc(x.t)}</span><button type="button" data-cr="${i}" aria-label="Retirer">×</button></div>`).join(''); };
  drawWho(); drawCl();
  $('tClass').onchange = drawWho;
  $('tWho').onclick = e => { const b = e.target.closest('[data-who]'); if (!b) return; const i = b.dataset.who; sel.has(i) ? sel.delete(i) : sel.add(i); b.setAttribute('aria-pressed', sel.has(i)); };
  $('tCl').onclick = e => { const r = e.target.dataset.cr; if (r !== undefined) { cl.splice(+r, 1); drawCl(); } };
  $('tCl').onchange = e => { const i = e.target.dataset.ci; if (i !== undefined) { cl[+i].done = e.target.checked; drawCl(); } };
  const addCl = () => { const x = $('tClNew').value.trim(); if (x) { cl.push({ t: x, done: false }); $('tClNew').value = ''; drawCl(); } };
  $('tClAdd').onclick = addCl; $('tClNew').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addCl(); } };
  $('tStart').onchange = () => { if (+$('tEnd').value < +$('tStart').value) $('tEnd').value = $('tStart').value; };
  $('fTask').onsubmit = e => {
    e.preventDefault();
    const item = { id: t ? t.id : rid(), title: $('tTitle').value.trim(), classId: $('tClass').value, prio: $('tPrio').value, assignees: [...sel], status: $('tStatus').value, startDay: +$('tStart').value, endDay: Math.max(+$('tEnd').value, +$('tStart').value), checklist: cl, notes: $('tNotes').value };
    if (send({ op: 'task.put', item, prevStatus: t ? t.status : null })) close();
  };
  if (t) $('tDel').onclick = ev => confirmBtn(ev.target, 'Confirmer la suppression', () => { send({ op: 'task.del', id: t.id }); close(); });
}

function settingsForm(tab = 'projet') {
  const p = P();
  const loc = new Date(new Date(p.start).getTime() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
  let phases = p.phases.map(x => ({ ...x })), classes = S.classes.map(x => ({ ...x }));
  const tabs = `<div class="tabs">${[['projet', 'Projet'], ['phases', 'Phases'], ['classes', 'Classes'], ['connexion', 'Connexion']].map(([k, l]) => `<button type="button" class="${tab === k ? 'on' : ''}" data-stab="${k}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (tab === 'projet') body = `<form id="fSet"><label for="sName">Nom du jeu / projet</label><input id="sName" required maxlength="80" value="${esc(p.name)}">
    <label for="sTheme">Thème de la jam</label><input id="sTheme" maxlength="120" value="${esc(p.theme)}">
    <div class="g2"><div><label for="sStart">Début de la jam</label><input id="sStart" type="datetime-local" value="${esc(loc)}"></div><div><label for="sDays">Durée (jours)</label><input id="sDays" type="number" min="1" max="60" value="${p.days}"></div></div>
    <label for="sRepo">Repo GitHub du jeu</label><input id="sRepo" placeholder="https://github.com/equipe/mon-jeu" value="${esc(p.repo)}">
    <p class="hint">Les commits arrivent via le webhook GitHub configuré sur ce repo (voir le README).</p>
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'phases') body = `<form id="fSet"><p class="hint">Découpe la jam en grandes étapes. Elles apparaissent sur le bord et le planning.</p><div class="edit-list" id="phList"></div>
    <button type="button" class="ghost" id="phAdd" style="margin-top:10px">+ Phase</button>
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'classes') body = `<form id="fSet"><p class="hint">Chaque membre a une classe : elle définit les tâches qui lui sont proposées.</p><div class="edit-list" id="clList"></div>
    <button type="button" class="ghost" id="clAdd" style="margin-top:10px">+ Classe</button>
    <div class="dlg-acts"><button type="button" class="ghost" data-close="1">Fermer</button><button class="btn">Enregistrer</button></div></form>`;
  if (tab === 'connexion') body = `<p class="hint" style="margin-top:14px">Serveur : <code>${esc(serverUrl())}</code></p>
    <div class="dlg-acts" style="justify-content:flex-start"><button type="button" class="ghost" id="swMe">Changer de profil</button><button type="button" class="ghost danger" id="logout">Changer de serveur</button></div>`;
  open(`<h2>Réglages</h2>${tabs}${body}`, true);
  if (tab === 'phases') {
    const opts = (cur) => Array.from({ length: p.days }, (_, i) => `<option value="${i + 1}"${cur === i + 1 ? ' selected' : ''}>J${i + 1}</option>`).join('');
    const draw = () => { $('phList').innerHTML = phases.map((x, i) => `<div class="rowf"><input data-pn="${i}" value="${esc(x.name)}" maxlength="60"><select data-pf="${i}" style="width:90px">${opts(x.from)}</select><select data-pt="${i}" style="width:90px">${opts(x.to)}</select><button type="button" class="ghost sm" data-pr="${i}">×</button></div>`).join(''); };
    draw();
    $('phList').oninput = $('phList').onchange = e => { const t = e.target; if (t.dataset.pn) phases[t.dataset.pn].name = t.value; if (t.dataset.pf) phases[t.dataset.pf].from = +t.value; if (t.dataset.pt) phases[t.dataset.pt].to = +t.value; };
    $('phList').onclick = e => { const r = e.target.dataset.pr; if (r !== undefined) { phases.splice(+r, 1); draw(); } };
    $('phAdd').onclick = () => { const last = phases[phases.length - 1]; const f = Math.min(p.days, last ? last.to + 1 : 1); phases.push({ id: rid(), name: 'Nouvelle phase', from: f, to: f }); draw(); };
    $('fSet').onsubmit = e => { e.preventDefault(); if (send({ op: 'project.put', item: { ...p, phases: phases.map(x => ({ ...x, to: Math.max(x.to, x.from) })) } })) toast('Phases enregistrées'); };
  }
  if (tab === 'classes') {
    const draw = () => { $('clList').innerHTML = classes.map((x, i) => `<div class="rowf"><input type="color" data-cc="${i}" value="${esc(x.color)}"><input data-cn="${i}" value="${esc(x.name)}" maxlength="40"><button type="button" class="ghost sm" data-cr="${i}">×</button></div>`).join(''); };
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
  if (tab === 'projet') $('fSet').onsubmit = e => {
    e.preventDefault();
    const st = new Date($('sStart').value);
    if (send({ op: 'project.put', item: { ...p, name: $('sName').value.trim(), theme: $('sTheme').value.trim(), start: isNaN(st) ? p.start : st.toISOString(), days: +$('sDays').value || 9, repo: $('sRepo').value.trim() } })) toast('Projet enregistré');
  };
  if (tab === 'connexion') {
    $('swMe').onclick = () => { LS.set('me', null); close(); pickMe(); };
    $('logout').onclick = () => { LS.set('url', null); LS.set('code', null); LS.set('me', null); close(); if (ws) { ws.onclose = null; ws.close(); } S = null; connected = false; render(); showConnect(); };
  }
}

// ---------- Événements ----------
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-num]');
  if (a) { e.preventDefault(); const t = S.tasks.find(x => x.num === +a.dataset.num); return t ? taskForm(t) : toast('Tâche introuvable.'); }
  const b = e.target.closest('button,[data-id],li[data-id],h3[data-id]'); if (!b) return;
  const ds = b.dataset;
  if (ds.view) { view = ds.view; return render(); }
  if (ds.close) return close();
  if (ds.stab) return settingsForm(ds.stab);
  if (ds.iam) { LS.set('me', ds.iam); close(); return render(); }
  if (b.id === 'meBtn' || ds.pickme) return pickMe();
  if (b.id === 'settingsBtn') return S && settingsForm();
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

render();
connect();
})();
