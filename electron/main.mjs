import { app, BrowserWindow, Menu, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let server = null;
let mainWindow = null;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

async function createWindow() {
  const dataDir = path.join(app.getPath('userData'), 'data');
  const staticDir = path.join(__dirname, '..', 'dist');
  server = await startServer({ dataDir, staticDir, port: 0, host: '127.0.0.1' });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    title: '通用刷题',
    backgroundColor: '#f2ecdf',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const session = mainWindow.webContents.session;
  session.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'localFonts' || permission === 'local-fonts');
  });
  session.setPermissionCheckHandler((_webContents, permission) =>
    permission === 'localFonts' || permission === 'local-fonts',
  );

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  await mainWindow.loadURL(server.url);
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin'
        ? [{ role: 'appMenu' }]
        : []),
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' },
    ]),
  );
  try {
    await createWindow();
  } catch (error) {
    console.error(error);
    const failure = new BrowserWindow({ width: 760, height: 460, title: '启动失败' });
    await failure.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(
        `<body style="font-family:system-ui;padding:40px;background:#f2ecdf;color:#241f18"><h1>正式版启动失败</h1><pre style="white-space:pre-wrap">${String(
          error?.stack || error,
        )}</pre></body>`,
      )}`,
    );
  }
});

app.on('activate', () => {
  if (!mainWindow) void createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  if (server) {
    void server.close().catch(() => undefined);
    server = null;
  }
});
