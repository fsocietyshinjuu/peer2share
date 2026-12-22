'use strict';

// Dev helper: renders site/index.html in Electron and saves a screenshot.
// Usage: npx electron scripts/screenshot-site.cjs [width] [height] [full|viewport] [output]
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const width = Number(process.argv[2] || 1440);
const height = Number(process.argv[3] || 950);
const mode = process.argv[4] || 'viewport';
const output = path.resolve(process.argv[5] || path.join(__dirname, '..', 'screenshots', `site-${width}.png`));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    backgroundColor: '#070a12',
    webPreferences: { backgroundThrottling: false },
  });
  await win.loadFile(path.join(__dirname, '..', 'site', 'index.html'));
  await win.webContents.executeJavaScript("document.querySelectorAll('.reveal').forEach((el) => el.classList.add('is-visible'))");
  await win.webContents.executeJavaScript("document.querySelectorAll('img[loading]').forEach((img) => { img.loading = 'eager'; })");
  await new Promise((resolve) => setTimeout(resolve, 1300));

  if (mode === 'full') {
    const contentHeight = await win.webContents.executeJavaScript('document.documentElement.scrollHeight');
    win.setContentSize(width, Math.min(contentHeight, 10000));
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }

  const image = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, image.toPNG());
  console.log('saved', output, image.getSize());
  app.exit(0);
});
