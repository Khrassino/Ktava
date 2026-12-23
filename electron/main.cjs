const { app, BrowserWindow, net, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const APP_SCHEME = 'app';
const APP_HOST = 'ktava';

// A stable secure origin is important for IndexedDB, OPFS and file handles.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      allowServiceWorkers: false
    }
  }
]);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

function isInternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === `${APP_SCHEME}:` && url.hostname === APP_HOST;
  } catch {
    return false;
  }
}

async function registerAppProtocol() {
  const distDirectory = path.join(app.getAppPath(), 'dist');
  const indexFile = path.join(distDirectory, 'index.html');

  await protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.hostname !== APP_HOST) {
      return new Response('Not found', { status: 404 });
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }

    let requestedFile = pathname === '/'
      ? indexFile
      : path.resolve(distDirectory, `.${pathname}`);

    const isInsideDist = requestedFile === indexFile ||
      requestedFile.startsWith(`${distDirectory}${path.sep}`);
    if (!isInsideDist) return new Response('Not found', { status: 404 });

    if (!fs.existsSync(requestedFile) || !fs.statSync(requestedFile).isFile()) {
      if (path.extname(pathname)) {
        return new Response('Not found', { status: 404 });
      }
      requestedFile = indexFile;
    }

    return net.fetch(pathToFileURL(requestedFile).toString());
  });
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#18181b',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    const isDevOrigin = process.argv.includes('--dev') &&
      url.startsWith('http://127.0.0.1:3000/');
    if (!isInternalUrl(url) && !isDevOrigin) {
      event.preventDefault();
      if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
    }
  });

  if (process.argv.includes('--dev')) {
    void window.loadURL('http://127.0.0.1:3000');
    window.webContents.openDevTools({ mode: 'detach' });
  } else {
    void window.loadURL(`${APP_SCHEME}://${APP_HOST}/`);
  }
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    await registerAppProtocol();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
