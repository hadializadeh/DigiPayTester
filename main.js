const { app, BrowserWindow, ipcMain, session, clipboard, safeStorage, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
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


// ---------- Auto-update (private GitHub repo) ----------
// GitHub token (read-only, this repo only) is stored encrypted via the OS (safeStorage).
const tokFile = () => path.join(app.getPath('userData'), 'gh.token');
const getToken = () => { try { return safeStorage.decryptString(fs.readFileSync(tokFile())); } catch { return ''; } };
const say = (msg, extra = {}) => win && win.webContents.send('upd', { msg, ...extra });

autoUpdater.autoDownload = true;
autoUpdater.on('update-available', (i) => say('نسخه جدید ' + i.version + ' پیدا شد. در حال دانلود...'));
autoUpdater.on('update-not-available', () => say('برنامه به‌روز است.', { done: true }));
autoUpdater.on('download-progress', (p) => say('دانلود: ' + Math.round(p.percent) + '%'));
autoUpdater.on('update-downloaded', () => { say('دانلود تمام شد. برنامه دوباره اجرا می‌شود...', { done: true }); setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500); });
autoUpdater.on('error', (e) => say('خطا: ' + (e && e.message ? e.message.split('\n')[0] : e), { done: true }));

ipcMain.handle('ver', () => app.getVersion());
ipcMain.handle('tok:has', () => !!getToken());
ipcMain.handle('tok:set', (_, t) => {
  t = String(t || '').trim();
  if (!t) { try { fs.unlinkSync(tokFile()); } catch {} return false; }
  if (!safeStorage.isEncryptionAvailable()) return false;
  fs.writeFileSync(tokFile(), safeStorage.encryptString(t));
  return true;
});
ipcMain.handle('upd:check', async () => {
  if (!app.isPackaged) return say('به‌روزرسانی فقط در نسخه نصب‌شده (exe) کار می‌کند.', { done: true });
  const token = getToken();
  if (!token) return say('ابتدا توکن GitHub را ذخیره کنید.', { done: true });
  const p = require('./package.json').build.publish;
  autoUpdater.setFeedURL({ provider: 'github', owner: p.owner, repo: p.repo, private: true, token });
  say('در حال بررسی...');
  try { await autoUpdater.checkForUpdates(); } catch (e) { say('خطا: ' + String(e.message).split('\n')[0], { done: true }); }
});

app.on('window-all-closed', () => app.quit());
