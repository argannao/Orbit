// Orbit — coque de bureau Electron
const { app, BrowserWindow, shell, Menu, ipcMain, net, safeStorage, session } = require('electron');
const { createGitHub } = require('./github');
const path = require('path');
const fs = require('fs');

const REPO = 'argannao/Orbit';
// Client ID public de l'OAuth App « Orbit » (Device Flow activé). Ce n'est pas un secret.
const GITHUB_CLIENT_ID = 'Ov23liQ60BgGmH9tj4HE';
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#2b2b2b', title: 'Orbit', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // Liens externes (commits GitHub, repo, page de release) : ouverts dans le navigateur, jamais dans l'appli
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
}

ipcMain.on('app:version', e => { e.returnValue = app.getVersion(); });

// ---------- Mises à jour ----------
// Installeur Windows et AppImage : téléchargement en arrière-plan puis installation au redémarrage.
// Zip portable et .deb : on signale seulement la nouvelle version, avec un lien vers la release.
let lastUpdate = null, uiReady = false, updater = null;
function emit(data) { lastUpdate = data; if (uiReady && win && !win.isDestroyed()) win.webContents.send('update', data); }
ipcMain.on('update:ready', () => { uiReady = true; if (lastUpdate) emit(lastUpdate); });

function canAutoUpdate() {
  if (!app.isPackaged) return false;
  if (process.platform === 'win32') return fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Orbit.exe'));
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}
const plainNotes = n => String(Array.isArray(n) ? n.map(x => x.note).join('\n') : n || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280);
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

async function manualCheck() {
  try {
    const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Orbit' } });
    if (!r.ok) return emit({ state: 'none' });
    const rel = await r.json();
    const v = String(rel.tag_name || '').replace(/^v/, '');
    if (v && newer(v, app.getVersion())) emit({ state: 'manual', version: v, url: rel.html_url, notes: plainNotes(rel.body) });
    else emit({ state: 'none' });
  } catch { emit({ state: 'none' }); }
}

function setupUpdates() {
  if (!app.isPackaged) return;
  if (!canAutoUpdate()) { manualCheck(); setInterval(manualCheck, 3 * 60 * 60 * 1000); return; }
  const { autoUpdater } = require('electron-updater');
  updater = autoUpdater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => emit({ state: 'checking' }));
  autoUpdater.on('update-available', i => emit({ state: 'available', version: i.version, notes: plainNotes(i.releaseNotes) }));
  autoUpdater.on('update-not-available', () => emit({ state: 'none' }));
  autoUpdater.on('download-progress', p => emit({ state: 'progress', version: lastUpdate && lastUpdate.version, notes: lastUpdate && lastUpdate.notes, percent: p.percent, bps: p.bytesPerSecond, transferred: p.transferred, total: p.total }));
  autoUpdater.on('update-downloaded', i => emit({ state: 'ready', version: i.version, notes: plainNotes(i.releaseNotes) }));
  autoUpdater.on('error', e => { console.warn('[maj]', e && e.message); emit({ state: 'error' }); });
  const check = () => autoUpdater.checkForUpdates().catch(e => console.warn('[maj]', e && e.message));
  check();
  setInterval(check, 30 * 60 * 1000);
}
ipcMain.on('update:check', () => { if (updater) updater.checkForUpdates().catch(() => emit({ state: 'error' })); else if (app.isPackaged) manualCheck(); else emit({ state: 'none' }); });
ipcMain.on('update:install', () => { if (updater && lastUpdate && lastUpdate.state === 'ready') setImmediate(() => updater.quitAndInstall(false, true)); });

// ---------- Compte GitHub de l'utilisateur ----------
// Le jeton est chiffré par le système (safeStorage) et ne quitte jamais ce processus.
function tokenStore() {
  const file = path.join(app.getPath('userData'), 'github-token.bin');
  return {
    load() { try { const b = fs.readFileSync(file); return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(b) : null; } catch { return null; } },
    save(t) { if (!safeStorage.isEncryptionAvailable()) return; fs.writeFileSync(file, safeStorage.encryptString(t), { mode: 0o600 }); },
    clear() { try { fs.unlinkSync(file); } catch {} },
  };
}
let gh = null;
function github() {
  if (gh) return gh;
  const dev = !app.isPackaged; // en développement seulement : possibilité de viser un faux GitHub pour les tests
  gh = createGitHub({
    fetch: (url, opts) => net.fetch(url, opts),
    clientId: (dev && process.env.ORBIT_GITHUB_CLIENT_ID) || GITHUB_CLIENT_ID,
    web: (dev && process.env.ORBIT_GITHUB_WEB) || undefined,
    api: (dev && process.env.ORBIT_GITHUB_API) || undefined,
    store: tokenStore(),
    openUrl: url => { if (/^https:\/\//.test(url) || dev) shell.openExternal(url); },
  });
  return gh;
}
const fromApp = e => { try { return new URL(e.senderFrame.url).protocol === 'file:'; } catch { return false; } };
const wrap = fn => async (e, arg) => {
  if (!fromApp(e)) return { ok: false, error: 'Appel refusé.' }; // seule l'interface d'Orbit peut utiliser le compte GitHub
  try { return { ok: true, data: await fn(e, arg || {}) } } catch (err) { return { ok: false, error: err.message || String(err), code: err.code } }
};
ipcMain.handle('gh:status', wrap(() => github().status()));
ipcMain.handle('gh:login', wrap(e => github().startLogin((err, st) => { if (!e.sender.isDestroyed()) e.sender.send('gh', err ? { state: 'error', message: err.message } : { state: 'connected', ...st }); })));
ipcMain.handle('gh:cancel', wrap(() => github().cancelLogin()));
ipcMain.handle('gh:logout', wrap(() => github().logout()));
ipcMain.handle('gh:lfsStatus', wrap((e, a) => github().lfsStatus({ repoUrl: a.repoUrl })));
ipcMain.handle('gh:enableLfs', wrap((e, a) => github().enableLfs({ repoUrl: a.repoUrl })));
ipcMain.handle('gh:commit', wrap((e, a) => github().commitFiles({
  repoUrl: a.repoUrl, message: a.message,
  files: (Array.isArray(a.files) ? a.files : []).slice(0, 50).map(f => ({ path: String(f.path || ''), data: f.data })),
  onProgress: p => { if (!e.sender.isDestroyed()) e.sender.send('gh', { state: 'progress', ...p }); },
})));

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  createWindow(); setupUpdates();
});
app.on('web-contents-created', (_e, wc) => wc.on('will-attach-webview', ev => ev.preventDefault()));
app.on('window-all-closed', () => app.quit());
