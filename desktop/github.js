// Orbit — accès GitHub depuis l'appli de bureau (processus principal uniquement)
// - Connexion par « device flow » : pas de mot de passe ni de secret dans l'appli
// - Envoi de fichiers par l'API Git Data : un commit par dépôt, au nom de l'utilisateur connecté
// - Fichiers suivis par Git LFS (.gitattributes) envoyés par l'API LFS
// Le jeton ne quitte jamais ce module : l'interface ne reçoit que le nom du compte.
'use strict';
const crypto = require('crypto');

const LFS_PATTERNS = ['*.fbx', '*.blend', '*.obj', '*.glb', '*.gltf', '*.dae', '*.3ds', '*.stl', '*.max', '*.ma', '*.mb',
  '*.psd', '*.kra', '*.aseprite', '*.ase', '*.tga', '*.exr', '*.hdr', '*.tif', '*.tiff',
  '*.wav', '*.flac', '*.ogg', '*.mp3', '*.mp4', '*.mov', '*.zip', '*.7z'];
const MAX_PLAIN = 50 * 1024 * 1024;   // au-delà, GitHub refuse ou ralentit : il faut LFS
const MAX_LFS = 2 * 1024 * 1024 * 1024;

class GitHubError extends Error { constructor(msg, code) { super(msg); this.code = code; } }

function createGitHub({ fetch, clientId, store, web = 'https://github.com', api = 'https://api.github.com', openUrl = () => {} }) {
  let token = store.load();
  let login = null;
  let pending = null; // device flow en cours

  const headers = extra => ({ accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'Orbit', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra });
  async function call(method, path, body) {
    const r = await fetch(api + path, { method, headers: headers(body ? { 'content-type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { setToken(null); throw new GitHubError('Connexion GitHub expirée : reconnecte ton compte.', 'auth'); }
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (!r.ok) throw new GitHubError((data && data.message) || `GitHub a répondu ${r.status}`, r.status);
    return data;
  }
  function setToken(t) { token = t; login = null; if (t) store.save(t); else store.clear(); }
  const parseRepo = url => { const m = String(url || '').match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/); if (!m) throw new GitHubError('Lien GitHub du projet invalide.', 'repo'); return { owner: m[1], repo: m[2] }; };

  // ---------- Compte ----------
  async function status() {
    if (!token) return { connected: false, configured: !!clientId };
    if (!login) { try { login = (await call('GET', '/user')).login; } catch (e) { if (e.code === 'auth') return { connected: false, configured: !!clientId }; throw e; } }
    return { connected: true, login, configured: !!clientId };
  }

  async function startLogin(onDone) {
    if (!clientId) throw new GitHubError('Connexion GitHub non configurée dans cette version d\'Orbit.', 'config');
    cancelLogin();
    const r = await fetch(web + '/login/device/code', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Orbit' }, body: JSON.stringify({ client_id: clientId, scope: 'repo' }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.device_code) throw new GitHubError(d.error_description || 'GitHub refuse la connexion (Device Flow activé sur l\'OAuth App ?).', 'device');
    const job = { cancelled: false, interval: Math.max(5, d.interval || 5) };
    pending = job;
    const deadline = Date.now() + (d.expires_in || 900) * 1000;
    (async function poll() {
      while (!job.cancelled && Date.now() < deadline) {
        await new Promise(res => setTimeout(res, job.interval * 1000));
        if (job.cancelled) return;
        try {
          const p = await fetch(web + '/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'Orbit' }, body: JSON.stringify({ client_id: clientId, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }) });
          const t = await p.json().catch(() => ({}));
          if (t.access_token) { setToken(t.access_token); pending = null; return onDone(null, await status()); }
          if (t.error === 'slow_down') job.interval += 5;
          else if (t.error && t.error !== 'authorization_pending') { pending = null; return onDone(new GitHubError(t.error === 'access_denied' ? 'Connexion refusée sur GitHub.' : 'Le code a expiré, recommence.', t.error)); }
        } catch { /* réseau : on réessaie au prochain tour */ }
      }
      if (!job.cancelled) { pending = null; onDone(new GitHubError('Le code a expiré, recommence.', 'expired_token')); }
    })();
    openUrl(d.verification_uri);
    return { userCode: d.user_code, url: d.verification_uri, expiresIn: d.expires_in };
  }
  function cancelLogin() { if (pending) pending.cancelled = true; pending = null; }
  function logout() { cancelLogin(); setToken(null); }

  // ---------- .gitattributes / LFS ----------
  const globRe = g => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$');
  function lfsPatterns(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#') && /\bfilter=lfs\b/.test(l)).map(l => l.split(/\s+/)[0]);
  }
  function isLfs(path, patterns) {
    const base = path.split('/').pop();
    return patterns.some(p => (p.includes('/') ? globRe(p.replace(/^\//, '')).test(path) : globRe(p).test(base)));
  }
  async function readFile(o, r, ref, path) {
    try {
      const f = await call('GET', `/repos/${o}/${r}/contents/${encodeURI(path)}?ref=${encodeURIComponent(ref)}`);
      return { sha: f.sha, text: Buffer.from(f.content || '', 'base64').toString('utf8') };
    } catch (e) { if (e.code === 404) return null; throw e; }
  }
  async function lfsUpload(o, r, branch, buf, progress) {
    const oid = crypto.createHash('sha256').update(buf).digest('hex'), size = buf.length;
    const auth = 'Basic ' + Buffer.from(`${login || 'orbit'}:${token}`).toString('base64');
    const lfsHeaders = { accept: 'application/vnd.git-lfs+json', 'content-type': 'application/vnd.git-lfs+json', authorization: auth, 'user-agent': 'Orbit' };
    const b = await fetch(`${web}/${o}/${r}.git/info/lfs/objects/batch`, { method: 'POST', headers: lfsHeaders, body: JSON.stringify({ operation: 'upload', transfers: ['basic'], ref: { name: `refs/heads/${branch}` }, objects: [{ oid, size }] }) });
    const data = await b.json().catch(() => ({}));
    if (!b.ok) throw new GitHubError(data.message || `LFS a refusé l'envoi (${b.status}). Quota LFS atteint ?`, 'lfs');
    const obj = (data.objects || [])[0] || {};
    if (obj.error) throw new GitHubError(`LFS : ${obj.error.message || 'erreur'}`, 'lfs');
    const up = obj.actions && obj.actions.upload;
    if (up) {
      progress && progress();
      const u = await fetch(up.href, { method: 'PUT', headers: { 'content-type': 'application/octet-stream', ...(up.header || {}) }, body: buf });
      if (!u.ok) throw new GitHubError(`Envoi LFS échoué (${u.status}).`, 'lfs');
      const v = obj.actions.verify;
      if (v) { const vr = await fetch(v.href, { method: 'POST', headers: { ...lfsHeaders, ...(v.header || {}) }, body: JSON.stringify({ oid, size }) }); if (!vr.ok) throw new GitHubError('Vérification LFS échouée.', 'lfs'); }
    }
    return `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
  }

  // ---------- Commit ----------
  async function commitFiles({ repoUrl, files, message, onProgress = () => {} }) {
    if (!token) throw new GitHubError('Connecte ton compte GitHub d\'abord.', 'auth');
    if (!Array.isArray(files) || !files.length) throw new GitHubError('Aucun fichier à envoyer.', 'empty');
    await status();
    const { owner: o, repo: r } = parseRepo(repoUrl);
    onProgress({ step: 'repo' });
    const info = await call('GET', `/repos/${o}/${r}`).catch(e => { throw e.code === 404 ? new GitHubError(`Repo ${o}/${r} introuvable, ou ton compte n'y a pas accès.`, 404) : e; });
    if (info.permissions && !info.permissions.push) throw new GitHubError(`Ton compte (${login}) n'a pas le droit d'écrire sur ${o}/${r}. Demande à être ajouté comme collaborateur.`, 'perm');
    const branch = info.default_branch;
    const attrs = await readFile(o, r, branch, '.gitattributes');
    const patterns = lfsPatterns(attrs && attrs.text);

    // Prépare les blobs (une seule fois, réutilisés si le commit doit être retenté)
    const entries = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const path = String(f.path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
      if (!path || path.split('/').some(s => s === '..' || s === '.' || !s)) throw new GitHubError(`Chemin invalide : ${f.path}`, 'path');
      if (path === '.gitattributes' || path.startsWith('.git/')) throw new GitHubError('Ce chemin est réservé.', 'path');
      const buf = Buffer.from(f.data);
      const lfs = isLfs(path, patterns);
      onProgress({ step: 'file', index: i, total: files.length, name: path, lfs });
      let content;
      if (lfs) {
        if (buf.length > MAX_LFS) throw new GitHubError(`${path} dépasse 2 Go.`, 'size');
        content = Buffer.from(await lfsUpload(o, r, branch, buf));
      } else {
        if (buf.length > MAX_PLAIN) throw new GitHubError(`${path} fait plus de 50 Mo : active Git LFS pour ce type de fichier (bouton « Activer LFS »).`, 'size');
        content = buf;
      }
      const blob = await call('POST', `/repos/${o}/${r}/git/blobs`, { content: content.toString('base64'), encoding: 'base64' });
      entries.push({ path, mode: '100644', type: 'blob', sha: blob.sha, lfs, size: buf.length });
    }
    // Commit + avance de la branche (retente une fois si quelqu'un a poussé entre-temps)
    for (let attempt = 0; attempt < 3; attempt++) {
      onProgress({ step: 'commit' });
      const ref = await call('GET', `/repos/${o}/${r}/git/ref/heads/${encodeURIComponent(branch)}`);
      const head = ref.object.sha;
      const parent = await call('GET', `/repos/${o}/${r}/git/commits/${head}`);
      const tree = await call('POST', `/repos/${o}/${r}/git/trees`, { base_tree: parent.tree.sha, tree: entries.map(({ path, mode, type, sha }) => ({ path, mode, type, sha })) });
      const commit = await call('POST', `/repos/${o}/${r}/git/commits`, { message: String(message || 'Ajout de fichiers').slice(0, 2000), tree: tree.sha, parents: [head] });
      try {
        await call('PATCH', `/repos/${o}/${r}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.sha, force: false });
        return { sha: commit.sha, url: `https://github.com/${o}/${r}/commit/${commit.sha}`, branch, files: entries.map(e => ({ path: e.path, lfs: e.lfs, size: e.size })), login };
      } catch (e) { if (e.code !== 422 || attempt === 2) throw e; }
    }
  }

  async function enableLfs({ repoUrl }) {
    if (!token) throw new GitHubError('Connecte ton compte GitHub d\'abord.', 'auth');
    const { owner: o, repo: r } = parseRepo(repoUrl);
    const info = await call('GET', `/repos/${o}/${r}`);
    const branch = info.default_branch;
    const cur = await readFile(o, r, branch, '.gitattributes');
    const have = new Set(lfsPatterns(cur && cur.text));
    const add = LFS_PATTERNS.filter(p => !have.has(p));
    if (!add.length) return { added: 0 };
    const text = (cur && cur.text ? cur.text.replace(/\s*$/, '\n\n') : '') + '# Fichiers lourds suivis par Git LFS (ajouté par Orbit)\n' + add.map(p => `${p} filter=lfs diff=lfs merge=lfs -text`).join('\n') + '\n';
    await call('PUT', `/repos/${o}/${r}/contents/.gitattributes`, { message: 'Active Git LFS pour les fichiers 3D, images, sons et archives', content: Buffer.from(text).toString('base64'), branch, ...(cur ? { sha: cur.sha } : {}) });
    return { added: add.length };
  }

  async function lfsStatus({ repoUrl }) {
    if (!token) return { enabled: false };
    const { owner: o, repo: r } = parseRepo(repoUrl);
    const info = await call('GET', `/repos/${o}/${r}`);
    const cur = await readFile(o, r, info.default_branch, '.gitattributes');
    const pats = lfsPatterns(cur && cur.text);
    return { enabled: pats.length > 0, patterns: pats, branch: info.default_branch, canPush: !info.permissions || !!info.permissions.push };
  }

  return { status, startLogin, cancelLogin, logout, commitFiles, enableLfs, lfsStatus, _isLfs: isLfs, _lfsPatterns: lfsPatterns };
}

module.exports = { createGitHub, GitHubError, LFS_PATTERNS };
