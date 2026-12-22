// Electron shell: window, tray, global Quick Add hotkey, start-with-Windows and backup files.
const { app, BrowserWindow, Menu, Tray, globalShortcut, ipcMain, nativeTheme, net, protocol, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { registerGoogle } = require('./google.cjs');

const DEV_URL = process.env.VITE_DEV_SERVER_URL;
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ICON = path.join(ROOT, 'build', 'icon.ico');
const APP_ID = 'com.doable.app';
const APP_ORIGIN = 'app://doable';
const QUICK_ADD_HOTKEY = 'Control+Alt+A';
const BACKUPS_TO_KEEP = 14;

// Keep development data, and any test runs, apart from the real task list.
if (process.env.DOABLE_USER_DATA) app.setPath('userData', process.env.DOABLE_USER_DATA);
else if (DEV_URL) app.setPath('userData', path.join(app.getPath('appData'), 'Doable-dev'));

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(start);
}

function start() {
  app.setAppUserModelId(APP_ID);
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerIpc();
  registerGoogle({ app, ipcMain, shell, net, safeStorage, showWindow });
  createWindow();
  createTray();
  globalShortcut.register(QUICK_ADD_HOTKEY, quickAdd);
  if (process.argv.includes('--create-shortcuts')) createShortcuts();
}

function registerAppProtocol() {
  const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";
  protocol.handle('app', async (request) => {
    const { pathname } = new URL(request.url);
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST)) return new Response('Not found', { status: 404 });
    const res = await net.fetch(pathToFileURL(file).toString());
    if (!file.endsWith('.html')) return res;
    const headers = new Headers(res.headers);
    headers.set('Content-Security-Policy', CSP);
    return new Response(res.body, { status: res.status, headers });
  });
}

// ── window ────────────────────────────────────────────────────────────────

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadBounds() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return { width: 1200, height: 820 };
  }
}

let saveTimer;
function saveBounds() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!win || win.isMinimized()) return;
    try {
      fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      /* not important */
    }
  }, 400);
}

function createWindow() {
  const bounds = loadBounds();
  win = new BrowserWindow({
    ...bounds,
    minWidth: 380,
    minHeight: 480,
    title: 'Doable',
    icon: ICON,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (bounds.maximized) win.maximize();

  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });
  win.on('close', (e) => {
    // Closing the window keeps Doable running in the tray so reminders still fire.
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('resize', saveBounds);
  win.on('move', saveBounds);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(DEV_URL || APP_ORIGIN)) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') win.webContents.toggleDevTools();
    if (DEV_URL && input.control && input.key.toLowerCase() === 'r') win.webContents.reload();
  });

  win.loadURL(DEV_URL || `${APP_ORIGIN}/index.html`);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quickAdd() {
  showWindow();
  win?.webContents.send('quick-add');
}

function createTray() {
  tray = new Tray(ICON);
  tray.setToolTip('Doable');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Doable', click: showWindow },
      { label: 'Quick add task', accelerator: 'Ctrl+Alt+A', click: quickAdd },
      { type: 'separator' },
      {
        label: 'Quit Doable',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', showWindow);
}

function createShortcuts() {
  const options = { target: process.execPath, appUserModelId: APP_ID, description: 'Doable task manager', icon: process.execPath, iconIndex: 0 };
  const startMenu = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Doable.lnk');
  const desktop = path.join(app.getPath('desktop'), 'Doable.lnk');
  for (const link of [startMenu, desktop]) {
    try {
      shell.writeShortcutLink(link, fs.existsSync(link) ? 'replace' : 'create', options);
    } catch (err) {
      console.error('Could not create shortcut', link, err);
    }
  }
}

// ── IPC for the renderer (see preload.cjs) ─────────────────────────────────

const backupsDir = () => path.join(app.getPath('userData'), 'backups');

function registerIpc() {
  ipcMain.handle('backup:write', (_e, json) => {
    if (typeof json !== 'string') throw new Error('Backup must be a string');
    const dir = backupsDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `doable-${new Date().toISOString().slice(0, 10)}.json`);
    fs.writeFileSync(file, json);
    const old = fs
      .readdirSync(dir)
      .filter((f) => /^doable-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .reverse()
      .slice(BACKUPS_TO_KEEP);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    return file;
  });
  ipcMain.handle('backup:open-folder', async () => {
    fs.mkdirSync(backupsDir(), { recursive: true });
    await shell.openPath(backupsDir());
  });
  ipcMain.handle('autostart:get', () => app.getLoginItemSettings().openAtLogin);
  ipcMain.handle('autostart:set', (_e, enabled) => {
    app.setLoginItemSettings({ openAtLogin: !!enabled, args: ['--hidden'] });
  });
  ipcMain.on('window:show', showWindow);
}

app.on('before-quit', () => {
  quitting = true;
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {
  // Stay alive in the tray.
});
