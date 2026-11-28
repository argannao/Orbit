// Orbit — coque de bureau Electron
const { app, BrowserWindow, shell, Menu, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

if (!app.requestSingleInstanceLock()) app.quit();

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#2b2b2b', title: 'Orbit', autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  // Liens externes (commits GitHub, repo) : ouverts dans le navigateur, jamais dans l'appli
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file://')) e.preventDefault(); });
}

// ---------- Mises à jour automatiques (releases GitHub) ----------
// Actives seulement pour les versions installées qui savent se remplacer :
// l'installeur Windows et l'AppImage Linux. Le zip portable et le .deb se mettent à jour à la main.
function canAutoUpdate() {
  if (!app.isPackaged) return false;
  if (process.platform === 'win32') return fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Orbit.exe'));
  if (process.platform === 'linux') return !!process.env.APPIMAGE;
  return false;
}

function setupUpdates() {
  if (!canAutoUpdate()) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  let prompted = false;
  autoUpdater.on('error', e => console.warn('[maj]', e && e.message));
  autoUpdater.on('update-downloaded', async info => {
    if (prompted) return; prompted = true;
    const { response } = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['Redémarrer maintenant', 'Plus tard'], defaultId: 0, cancelId: 1,
      title: 'Mise à jour d\'Orbit',
      message: `La version ${info.version} est prête.`,
      detail: 'Orbit va redémarrer pour l\'installer. Si tu choisis « Plus tard », elle s\'installera à la prochaine fermeture.',
    });
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall());
  });
  const check = () => autoUpdater.checkForUpdates().catch(e => console.warn('[maj]', e && e.message));
  check();
  setInterval(check, 30 * 60 * 1000); // puis toutes les 30 minutes
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => { Menu.setApplicationMenu(null); createWindow(); setupUpdates(); });
app.on('window-all-closed', () => app.quit());
