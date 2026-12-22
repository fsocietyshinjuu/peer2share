'use strict';

// Starts the Vite dev server, waits for it to be ready, then launches Electron
// pointed at it. Closing Electron shuts the dev server down too.
const { spawn } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');

const root = path.join(__dirname, '..');
const isWindows = process.platform === 'win32';
const electronBin = require(path.join(root, 'node_modules', 'electron'));

const vite = spawn(
  isWindows ? 'npx.cmd' : 'npx',
  ['vite', '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
  { cwd: root, stdio: 'inherit', shell: isWindows },
);

let electron = null;
let shuttingDown = false;

function waitForServer(url, attempts = 120) {
  return new Promise((resolve, reject) => {
    const tryOnce = (remaining) => {
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode && response.statusCode < 500) resolve();
        else retry(remaining);
      });
      request.on('error', () => retry(remaining));
      request.setTimeout(1000, () => {
        request.destroy();
        retry(remaining);
      });
    };
    const retry = (remaining) => {
      if (remaining <= 0) {
        reject(new Error('Vite dev server did not start in time.'));
        return;
      }
      setTimeout(() => tryOnce(remaining - 1), 400);
    };
    tryOnce(attempts);
  });
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electron && !electron.killed) {
    try {
      electron.kill();
    } catch {
      // ignore
    }
  }
  if (vite && !vite.killed) {
    try {
      vite.kill();
    } catch {
      // ignore
    }
  }
  setTimeout(() => process.exit(code), 150);
}

vite.on('exit', (code) => {
  if (!shuttingDown) shutdown(code || 0);
});

(async () => {
  try {
    await waitForServer('http://127.0.0.1:5173/');
  } catch (error) {
    console.error(error.message);
    shutdown(1);
    return;
  }

  console.log('\n  Peer2Share dev server ready — launching Electron…\n');

  electron = spawn(electronBin, ['.', '--multi-instance'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PEER2SHARE_DEV_URL: 'http://127.0.0.1:5173/' },
  });

  electron.on('exit', (code) => shutdown(code || 0));
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
})();
