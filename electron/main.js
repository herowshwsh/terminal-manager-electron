const path = require('path');
const net = require('net');
const { app, BrowserWindow, dialog } = require('electron');
const appConfig = require('../config/app-config.json');

const isDev = !app.isPackaged;
const preferredPort = Number(process.env.SERVER_PORT || appConfig.serverPort || 9006);
const appIconPath = path.join(__dirname, '../build/icons/icon.png');
let mainWindow = null;
let serverControl = null;

function isPortAvailable(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, '127.0.0.1');
  });
}

async function resolveServerPort() {
  if (await isPortAvailable(preferredPort)) {
    return preferredPort;
  }

  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once('error', reject);
    tester.listen(0, '127.0.0.1', () => {
      const address = tester.address();
      const port = typeof address === 'object' && address ? address.port : preferredPort;
      tester.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

function createRuntimeDirs() {
  const baseDir = path.join(app.getPath('userData'), 'runtime');
  return {
    baseDir,
    uploadsDir: path.join(baseDir, 'uploads'),
  };
}

async function waitForUrl(url, timeoutMs = 30000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url, { method: 'HEAD' });
      if (response.ok || response.status < 500) {
        return;
      }
    } catch {}

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(`Timed out waiting for ${url}`);
}

async function startEmbeddedServer() {
  const runtimeDirs = createRuntimeDirs();
  process.env.CLIENT_DIST_DIR = path.join(__dirname, '../client/dist');
  process.env.UPLOADS_DIR = runtimeDirs.uploadsDir;
  process.env.LOCAL_TERMINAL_ALLOW_SERVER_FALLBACK = 'true';

  const backend = require('../server/index.js');
  const port = await resolveServerPort();
  serverControl = {
    ...backend,
    ...(await backend.startServer({ port })),
  };
  return port;
}

async function createMainWindow() {
  const port = await startEmbeddedServer();
  const rendererUrl = isDev
    ? (process.env.ELECTRON_RENDERER_URL || `http://127.0.0.1:${appConfig.clientPort || 3007}`)
    : `http://127.0.0.1:${port}`;

  if (isDev) {
    await waitForUrl(rendererUrl);
  }

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    title: 'Terminal Manager',
    icon: appIconPath,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(rendererUrl);

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

async function shutdownServer() {
  if (!serverControl || typeof serverControl.stopServer !== 'function') {
    return;
  }

  if (serverControl.server?.listening) {
    await serverControl.stopServer();
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(createMainWindow).catch(async (error) => {
    console.error('Electron 启动失败:', error);
    await dialog.showErrorBox('启动失败', String(error.message || error));
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow().catch((error) => {
        console.error('重新打开窗口失败:', error);
      });
    }
  });

  app.on('before-quit', () => {
    shutdownServer().catch((error) => {
      console.error('关闭内置服务失败:', error);
    });
  });
}
