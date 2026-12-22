'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  dialog,
  ipcMain,
  screen,
  shell,
} = require('electron');
const { Peer2ShareCore } = require('./lib/core.cjs');

const APP_NAME = 'Peer2Share';
const DEV_URL = process.env.PEER2SHARE_DEV_URL || '';
const SCREENSHOT_PATH = process.env.PEER2SHARE_SCREENSHOT || '';
const INITIAL_VIEW = process.env.PEER2SHARE_VIEW || '';

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.peer2share.app');

// A named profile lets developers run two instances on one machine for testing.
const profileArg = process.argv.find((arg) => arg.startsWith('--profile='));
const profileName = profileArg ? profileArg.slice('--profile='.length).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) : '';
if (profileName) {
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME, 'profiles', profileName));
} else {
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
}

const allowMultiple = Boolean(profileName) || process.argv.includes('--multi-instance');
let singleInstanceLock = true;
if (!allowMultiple) singleInstanceLock = app.requestSingleInstanceLock();

if (!singleInstanceLock) {
  app.quit();
} else {
  bootstrap();
}

function bootstrap() {
  let mainWindow = null;
  let core = null;
  let isQuitting = false;
  let screenshotTimer = null;

  const logFile = () => path.join(app.getPath('userData'), 'peer2share.log');
  const logLine = (level, ...parts) => {
    const line = `[${new Date().toISOString()}] [${level}] ${parts.map((part) => (part instanceof Error ? part.stack || part.message : typeof part === 'string' ? part : JSON.stringify(part))).join(' ')}\n`;
    try {
      fs.mkdirSync(path.dirname(logFile()), { recursive: true });
      fs.appendFileSync(logFile(), line);
    } catch {
      // Logging must never bring the app down.
    }
    if (!app.isPackaged) process.stdout.write(line);
  };

  const iconPath = () => {
    if (app.isPackaged) {
      const resourceIcon = path.join(process.resourcesPath, 'icon.png');
      if (fs.existsSync(resourceIcon)) return resourceIcon;
    }
    const devPng = path.join(__dirname, '..', 'build', 'icon.png');
    if (fs.existsSync(devPng)) return devPng;
    return undefined;
  };

  const isWindowFocused = () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused());

  const focusWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  };

  const showNativeNotification = (title, body, onClick) => {
    try {
      if (!Notification.isSupported()) return;
      const notification = new Notification({ title, body, icon: iconPath(), silent: false });
      notification.on('click', () => {
        focusWindow();
        onClick?.();
      });
      notification.show();
    } catch (error) {
      logLine('warn', 'Notification failed', error);
    }
  };

  const sendToRenderer = (channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(channel, payload);
    }
    if (channel === 'pair:request' && !isWindowFocused()) {
      showNativeNotification('Pairing request', `${payload.device.name} wants to pair with this computer. Open Peer2Share to respond.`);
    }
  };

  const handleNotifyNative = (payload) => {
    if (isWindowFocused()) return;
    if (payload.type === 'error' || payload.type === 'warning' || payload.type === 'success' || payload.type === 'info') {
      showNativeNotification(payload.title, payload.message);
    }
  };

  function createWindow() {
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const width = Math.max(980, Math.min(1220, workArea.width - 60));
    const height = Math.max(660, Math.min(820, workArea.height - 70));

    const windowOptions = {
      width,
      height,
      minWidth: 960,
      minHeight: 640,
      show: false,
      title: APP_NAME,
      backgroundColor: '#080b13',
      icon: iconPath(),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        spellcheck: false,
        devTools: !app.isPackaged || process.env.PEER2SHARE_DEVTOOLS === '1',
      },
    };

    if (process.platform === 'darwin') {
      windowOptions.titleBarStyle = 'hiddenInset';
      windowOptions.trafficLightPosition = { x: 18, y: 17 };
    } else {
      windowOptions.titleBarStyle = 'hidden';
      windowOptions.titleBarOverlay = { color: '#080b13', symbolColor: '#cbd5e1', height: 44 };
    }

    const win = new BrowserWindow(windowOptions);
    mainWindow = win;

    win.once('ready-to-show', () => {
      if (SCREENSHOT_PATH) return;
      win.show();
    });

    const openExternalSafely = (target) => {
      try {
        const parsed = new URL(target);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') shell.openExternal(parsed.toString()).catch(() => {});
      } catch {
        // Ignore malformed URLs.
      }
    };

    win.webContents.setWindowOpenHandler(({ url }) => {
      openExternalSafely(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      const current = win.webContents.getURL();
      if (url === current) return;
      event.preventDefault();
      openExternalSafely(url);
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      logLine('error', 'Renderer process gone', details);
    });

    win.on('closed', () => {
      if (mainWindow === win) mainWindow = null;
    });

    if (DEV_URL) {
      win.loadURL(INITIAL_VIEW ? `${DEV_URL}#${encodeURIComponent(INITIAL_VIEW)}` : DEV_URL);
    } else {
      win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), INITIAL_VIEW ? { hash: INITIAL_VIEW } : undefined);
    }

    if (SCREENSHOT_PATH) {
      win.webContents.once('did-finish-load', () => {
        screenshotTimer = setTimeout(async () => {
          try {
            const image = await win.webContents.capturePage();
            await fsp.mkdir(path.dirname(SCREENSHOT_PATH), { recursive: true });
            await fsp.writeFile(SCREENSHOT_PATH, image.toPNG());
            logLine('info', 'Screenshot saved', SCREENSHOT_PATH);
          } catch (error) {
            logLine('error', 'Screenshot failed', error);
          }
          await shutdown();
          app.exit(0);
        }, Number(process.env.PEER2SHARE_SCREENSHOT_DELAY || 1600));
      });
    }

    return win;
  }

  function setupMenu() {
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: APP_NAME, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
        { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
        { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'front' }] },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }
  }

  function registerIpc() {
    const handle = (channel, handler) => {
      ipcMain.handle(channel, async (event, ...args) => {
        try {
          return await handler(event, ...args);
        } catch (error) {
          const message = error && error.message ? error.message : 'Something went wrong.';
          const wrapped = new Error(message);
          if (error && error.status) wrapped.status = error.status;
          throw wrapped;
        }
      });
    };

    const validPathArray = (value) => {
      if (!Array.isArray(value)) throw new Error('No files were provided.');
      const paths = value.filter((item) => typeof item === 'string' && item.length > 0).slice(0, 5000);
      if (paths.length === 0) throw new Error('No files were provided.');
      return paths;
    };

    handle('app:getState', () => core.getState());

    handle('dialog:pickFiles', async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose files to send',
        buttonLabel: 'Add files',
        properties: ['openFile', 'multiSelections', 'dontAddToRecent'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return core.inspectPaths(result.filePaths);
    });

    handle('dialog:pickFolders', async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose folders to send',
        buttonLabel: 'Add folders',
        properties: ['openDirectory', 'multiSelections', 'dontAddToRecent'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return core.inspectPaths(result.filePaths);
    });

    handle('paths:inspect', (_event, paths) => core.inspectPaths(validPathArray(paths)));
    handle('paths:inspectShare', (_event, paths) => core.inspectSharePaths(validPathArray(paths)));

    handle('dialog:pickReceiveDir', async () => {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Choose where received files are saved',
        buttonLabel: 'Use this folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return core.setReceiveDir(result.filePaths[0]);
    });

    handle('device:rename', (_event, deviceName) => core.updateSettings({ deviceName }));
    handle('device:connect', (_event, input) => core.connectManual(String(input || '')));
    handle('device:forget', (_event, deviceId) => core.forgetDevice(String(deviceId || '')));
    handle('pair:with', (_event, deviceId) => core.pairWith(String(deviceId || '')));
    handle('pair:respond', (_event, requestId, accept) => core.respondPair(String(requestId || ''), accept === true));
    handle('discovery:announce', () => {
      core.discovery?.announce();
      return { ok: true };
    });

    handle('transfer:send', (_event, payload) => {
      if (!payload || typeof payload !== 'object') throw new Error('Invalid transfer request.');
      return core.sendFiles({
        deviceId: String(payload.deviceId || ''),
        mode: payload.mode,
        paths: validPathArray(payload.paths),
      });
    });
    handle('transfer:cancel', (_event, id) => core.cancelTransfer(String(id || '')));
    handle('history:clear', () => core.clearHistory());

    handle('share:create', (_event, payload) => {
      if (!payload || typeof payload !== 'object') throw new Error('Invalid share request.');
      return core.createShare({
        paths: validPathArray(payload.paths),
        expiresInMinutes: Number(payload.expiresInMinutes || 60),
      });
    });
    handle('share:stop', (_event, id) => core.stopShare(String(id || '')));

    handle('app:openReceiveDir', async () => {
      const error = await shell.openPath(core.config.receiveDir);
      if (error) throw new Error(error);
      return { ok: true };
    });
    handle('shell:showItemInFolder', (_event, targetPath) => {
      if (typeof targetPath !== 'string' || !targetPath) throw new Error('Nothing to show.');
      shell.showItemInFolder(path.resolve(targetPath));
      return { ok: true };
    });
    handle('app:openExternal', async (_event, url) => {
      if (typeof url !== 'string') throw new Error('Invalid link.');
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Only web links can be opened.');
      await shell.openExternal(parsed.toString());
      return { ok: true };
    });
    handle('app:setLaunchAtLogin', async (_event, enabled) => {
      const value = enabled === true;
      if (process.platform === 'win32' || process.platform === 'darwin') {
        try {
          if (app.isPackaged) {
            app.setLoginItemSettings({ openAtLogin: value, openAsHidden: false });
          }
        } catch (error) {
          logLine('warn', 'Could not update login item', error);
        }
      }
      return core.setLaunchAtLogin(value);
    });
  }

  async function shutdown() {
    if (screenshotTimer) {
      clearTimeout(screenshotTimer);
      screenshotTimer = null;
    }
    if (core) {
      const current = core;
      core = null;
      await current.stop().catch((error) => logLine('warn', 'Shutdown error', error));
    }
  }

  app.on('second-instance', () => focusWindow());
  app.on('activate', () => {
    if (app.isReady() && !mainWindow && core) createWindow();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    isQuitting = true;
    shutdown().finally(() => app.exit(0));
  });

  app.whenReady().then(async () => {
    try {
      core = new Peer2ShareCore({
        dataDir: app.getPath('userData'),
        receiveDir: path.join(app.getPath('downloads'), APP_NAME),
        version: app.getVersion(),
        port: 47800,
        emit: sendToRenderer,
        notifyNative: handleNotifyNative,
        logError: (error) => logLine('error', error),
      });
      await core.start();
      logLine('info', 'Started', { version: app.getVersion(), port: core.port, profile: profileName || 'default' });
    } catch (error) {
      logLine('error', 'Startup failed', error);
      dialog.showErrorBox('Peer2Share couldn\'t start', `${error.message || error}\n\nIf another copy of Peer2Share is already running, close it and try again.`);
      app.exit(1);
      return;
    }
    setupMenu();
    registerIpc();
    createWindow();
  }).catch((error) => {
    logLine('error', 'Fatal startup error', error);
    app.exit(1);
  });
}
