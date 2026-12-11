import { app, BrowserWindow, Menu, dialog, shell, ipcMain } from 'electron';
import updater from 'electron-updater';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.mjs';

const { autoUpdater } = updater;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RELEASES_URL = 'https://github.com/magician-zlh/tiku-workspace/releases/latest';
let server = null;
let mainWindow = null;
let checkingForUpdates = false;
let manualUpdateCheck = false;
let downloadingUpdate = false;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

function cleanReleaseNotes(value, limit = 480) {
  const raw = Array.isArray(value)
    ? value.map((item) => (typeof item === 'string' ? item : item?.note || '')).join('\n')
    : String(value || '');
  const text = raw
    .replace(/<[^>]+>/g, '')
    .replace(/\r/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).replace(/\s+\S*$/, '')}…`;
}

async function showMessageBox(options) {
  const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options);
}

async function showManualUpdate(message, detail = '') {
  const result = await showMessageBox({
    type: 'warning',
    title: '自动更新暂不可用',
    message,
    detail: detail || '请前往 GitHub Releases 下载并安装最新版本。',
    buttons: ['打开下载页面', '稍后'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (result.response === 0) void shell.openExternal(RELEASES_URL);
}

function setupAutoUpdater() {
  if (setupAutoUpdater.done) return;
  setupAutoUpdater.done = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = console;

  autoUpdater.on('update-available', async (info) => {
    manualUpdateCheck = false;
    const notes = cleanReleaseNotes(info.releaseNotes);
    const detail = [notes, '完整更新说明请查看 GitHub Releases。', '是否现在下载更新？']
      .filter(Boolean)
      .join('\n\n');
    let response = -1;
    while (response !== 0 && response !== 2) {
      const result = await showMessageBox({
        type: 'info',
        title: '发现新版本',
        message: `发现新版本 ${info.version}`,
        detail,
        buttons: ['下载更新', '查看更新说明', '稍后'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      response = result.response;
      if (response === 1) await shell.openExternal(RELEASES_URL);
    }
    if (response !== 0) return;
    downloadingUpdate = true;
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      downloadingUpdate = false;
      console.error('[updater] download failed', error);
      await showManualUpdate('更新下载失败', String(error?.message || error));
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setProgressBar(Math.max(0, Math.min(1, progress.percent / 100)));
    }
  });

  autoUpdater.on('update-downloaded', async (info) => {
    downloadingUpdate = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1);
    const macNote =
      process.platform === 'darwin'
        ? '当前 macOS 安装包未签名，自动安装可能受限；若安装失败，请从 Releases 手动下载。'
        : '';
    const result = await showMessageBox({
      type: 'info',
      title: '更新已下载',
      message: `新版本 ${info.version} 已下载`,
      detail: ['是否现在重启应用完成安装？', macNote].filter(Boolean).join('\n\n'),
      buttons: ['重启并安装', '稍后'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (result.response === 0) autoUpdater.quitAndInstall();
  });

  autoUpdater.on('update-not-available', async () => {
    const shouldNotify = manualUpdateCheck;
    manualUpdateCheck = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1);
    if (!shouldNotify) return;
    await showMessageBox({
      type: 'info',
      title: '检查更新',
      message: `当前已是最新版本（${app.getVersion()}）`,
      buttons: ['知道了'],
      noLink: true,
    });
  });

  autoUpdater.on('error', async (error) => {
    console.error('[updater] error', error);
    const shouldNotify = manualUpdateCheck || downloadingUpdate;
    manualUpdateCheck = false;
    downloadingUpdate = false;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1);
    if (!shouldNotify) return;
    const detail =
      process.platform === 'darwin'
        ? 'macOS 自动更新需要已签名的安装包。当前版本可能无法自动安装，请手动下载最新版。'
        : String(error?.message || error);
    await showManualUpdate('自动更新未完成', detail);
  });
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      await showMessageBox({
        type: 'info',
        title: '检查更新',
        message: '开发模式下不支持自动更新',
        detail: '请使用打包后的正式版测试更新功能。',
        buttons: ['知道了'],
        noLink: true,
      });
    }
    return;
  }
  if (checkingForUpdates) {
    if (manual) {
      await showMessageBox({
        type: 'info',
        title: '检查更新',
        message: '正在检查更新，请稍候…',
        buttons: ['知道了'],
        noLink: true,
      });
    }
    return;
  }
  checkingForUpdates = true;
  manualUpdateCheck = manual;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    console.error('[updater] check failed', error);
    if (manualUpdateCheck) {
      manualUpdateCheck = false;
      await showManualUpdate('检查更新失败', String(error?.message || error));
    }
  } finally {
    checkingForUpdates = false;
  }
}

function isMainRenderer(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

ipcMain.handle('app:version', (event) => {
  if (!isMainRenderer(event)) throw new Error('无效的调用来源');
  return app.getVersion();
});

ipcMain.handle('app:check-for-updates', async (event) => {
  if (!isMainRenderer(event)) throw new Error('无效的调用来源');
  await checkForUpdates(true);
  return { ok: true, version: app.getVersion() };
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
      preload: path.join(__dirname, 'preload.cjs'),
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
      {
        label: '帮助',
        submenu: [
          { label: '检查更新…', click: () => void checkForUpdates(true) },
          { label: '打开 GitHub 仓库', click: () => void shell.openExternal('https://github.com/magician-zlh/tiku-workspace') },
          {
            label: '打开最新版本下载页',
            click: () => void shell.openExternal(RELEASES_URL),
          },
          { type: 'separator' },
          {
            label: '关于 通用刷题',
            click: () =>
              void showMessageBox({
                type: 'info',
                title: '关于 通用刷题',
                message: `通用刷题 ${app.getVersion()}`,
                detail: '本地优先的通用题库刷题系统',
                buttons: ['知道了'],
                noLink: true,
              }),
          },
        ],
      },
    ]),
  );
  try {
    await createWindow();
    setupAutoUpdater();
    const timer = setTimeout(() => void checkForUpdates(false), 5000);
    timer.unref?.();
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
