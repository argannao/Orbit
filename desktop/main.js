// Orbit — coque de bureau Electron
const { app, BrowserWindow, shell, Menu, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');

const REPO = 'argannao/Orbit';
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
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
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

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { Menu.setApplicationMenu(null); createWindow(); setupUpdates(); });
app.on('window-all-closed', () => app.quit());
