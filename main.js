const { app, BrowserWindow, ipcMain, session, clipboard, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
let win, cbUrl = '';

// Electron bug: the gateway page creates/destroys iframes quickly and Electron throws
// "Render frame was disposed before WebFrameMain could be accessed" from its own event code.
// It is harmless, so ignore it instead of showing a crash dialog.
process.on('uncaughtException', (err) => {
  const msg = String((err && err.message) || err);
  if (/Render frame was disposed|WebFrameMain/.test(msg)) { console.warn('ignored:', msg); return; }
  dialog.showErrorBox('Error', (err && err.stack) || msg);
});


function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, title: 'DigiPay Tester', icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), webviewTag: true, contextIsolation: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile('index.html');
}

app.whenReady().then(() => {
  // In-memory session (no "persist:" prefix) -> nothing is saved to disk.
  const ses = session.fromPartition('digipay');
  ses.setUserAgent(ses.getUserAgent().replace(/ Electron\/\S+/, '').replace(/ digipay-tester\/\S+/i, ''));

  // Catch the gateway's return to the callback URL before it leaves the app,
  // including POST bodies (result / amount / trackingCode / type).
  ses.webRequest.onBeforeRequest((d, done) => {
    if (cbUrl && d.resourceType === 'mainFrame') {
      try {
        const t = new URL(cbUrl), u = new URL(d.url);
        if (u.origin + u.pathname === t.origin + t.pathname) {
          const data = Object.fromEntries(u.searchParams);
          const raw = (d.uploadData || []).map((x) => (x.bytes ? Buffer.from(x.bytes).toString() : '')).join('');
          if (raw) {
            try { Object.assign(data, JSON.parse(raw)); }
            catch { Object.assign(data, Object.fromEntries(new URLSearchParams(raw))); }
          }
          win.webContents.send('callback', { method: d.method, url: d.url, data });
          return done({ cancel: true });
        }
      } catch {}
    }
    done({});
  });

  createWindow();
});

ipcMain.on('cb', (_, u) => { cbUrl = u || ''; });
ipcMain.on('copy', (_, t) => clipboard.writeText(String(t)));

// All web-service calls run here (no CORS), and nothing is stored.
ipcMain.handle('http', async (_, r) => {
  const t = Date.now();
  try {
    const res = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body || undefined });
    const body = await res.text();
    const headers = {};
    res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, statusText: res.statusText, headers, body, ms: Date.now() - t };
  } catch (e) {
    return { error: String((e.cause && e.cause.message) || e.message), ms: Date.now() - t };
  }
});


// ---------- Auto-update (public GitHub repo, no token needed) ----------
const send = (d) => win && !win.isDestroyed() && win.webContents.send('upd', d);
autoUpdater.autoDownload = false;
autoUpdater.autoInstallOnAppQuit = false;
autoUpdater.on('checking-for-update', () => send({ type: 'checking' }));
autoUpdater.on('update-available', (i) => {
  const n = Array.isArray(i.releaseNotes) ? i.releaseNotes.map((x) => x.note).join('\n') : i.releaseNotes || '';
  send({ type: 'available', version: i.version, notes: String(n), date: i.releaseDate });
});
autoUpdater.on('update-not-available', (i) => send({ type: 'none', version: i.version }));
autoUpdater.on('download-progress', (p) => send({ type: 'progress', percent: Math.round(p.percent) }));
autoUpdater.on('update-downloaded', () => { send({ type: 'downloaded' }); setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500); });
autoUpdater.on('error', (e) => send({ type: 'error', msg: String((e && e.message) || e).split('\n')[0] }));

ipcMain.handle('ver', () => app.getVersion());
ipcMain.handle('upd:check', async () => {
  if (!app.isPackaged) return send({ type: 'dev' });
  const p = require('./package.json').build.publish;
  autoUpdater.setFeedURL({ provider: 'github', owner: p.owner, repo: p.repo });
  try { await autoUpdater.checkForUpdates(); } catch (e) { send({ type: 'error', msg: String(e.message).split('\n')[0] }); }
});
ipcMain.handle('upd:install', async () => {
  try { await autoUpdater.downloadUpdate(); } catch (e) { send({ type: 'error', msg: String(e.message).split('\n')[0] }); }
});

app.on('window-all-closed', () => app.quit());
