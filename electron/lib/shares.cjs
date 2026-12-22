'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const QRCode = require('qrcode');
const {
  clampInt,
  cleanText,
  contentDisposition,
  escapeHtml,
  formatDuration,
  httpError,
  isInside,
  keyName,
  randomToken,
  resolveWithin,
} = require('./util.cjs');

const MAX_SHARE_ITEMS = 64;
const ENDED_MEMORY = 500;

function humanSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = value;
  let unit = -1;
  do {
    size /= 1024;
    unit += 1;
  } while (size >= 1024 && unit < units.length - 1);
  return `${size >= 100 ? Math.round(size) : size >= 10 ? size.toFixed(1) : size.toFixed(2)} ${units[unit]}`;
}

function expiresText(expiresAt) {
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) return 'Expired';
  if (remaining < 60000) return 'Expires in less than a minute';
  return `Expires in ${formatDuration(remaining)}`;
}

const BRAND_MARK = `<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><defs><linearGradient id="p2s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><circle cx="9.5" cy="16" r="5.5" fill="none" stroke="url(#p2s)" stroke-width="2.6"/><circle cx="22.5" cy="16" r="5.5" fill="none" stroke="url(#p2s)" stroke-width="2.6" opacity=".72"/><path d="M13 13.2h6M13 18.8h6" stroke="url(#p2s)" stroke-width="2.4" stroke-linecap="round"/></svg>`;

const FILE_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>`;
const FOLDER_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
const DOWNLOAD_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`;
const CHEVRON_ICON = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;

const SHARE_CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{font-family:Inter,"Segoe UI",system-ui,-apple-system,sans-serif;background:#070a12;color:#eef2ff;line-height:1.5;-webkit-font-smoothing:antialiased;background-image:radial-gradient(900px 520px at 12% -8%,rgba(124,108,255,.20),transparent 60%),radial-gradient(760px 460px at 95% 8%,rgba(34,211,238,.12),transparent 60%)}
a{color:inherit}
.shell{max-width:880px;margin:0 auto;padding:28px 20px 64px}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:34px}
.brand{display:inline-flex;align-items:center;gap:10px;text-decoration:none;font-weight:700;letter-spacing:-.02em;font-size:15px}
.brand-mark{width:34px;height:34px;border-radius:11px;display:grid;place-items:center;background:linear-gradient(145deg,rgba(124,108,255,.24),rgba(34,211,238,.12));border:1px solid rgba(255,255,255,.10)}
.chip{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;color:#b6c2dd;background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.08);border-radius:999px;padding:6px 11px;white-space:nowrap}
.dot{width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 10px rgba(52,211,153,.8)}
.card{background:linear-gradient(180deg,rgba(19,26,44,.86),rgba(12,17,31,.86));border:1px solid rgba(255,255,255,.085);border-radius:24px;box-shadow:0 28px 70px -34px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.045);padding:30px}
.eyebrow{font-size:11.5px;font-weight:650;letter-spacing:.13em;text-transform:uppercase;color:#8fa3c7;margin:0 0 10px}
h1{font-size:clamp(25px,4vw,34px);line-height:1.15;letter-spacing:-.035em;margin:0;font-weight:750}
.sub{color:#9aa8c5;margin:10px 0 0;font-size:14.5px}
.hero-head{display:flex;justify-content:space-between;gap:20px;align-items:flex-start;flex-wrap:wrap;margin-bottom:24px}
.meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.list{display:flex;flex-direction:column;gap:8px}
.row{display:flex;align-items:center;gap:13px;padding:13px 14px;border-radius:14px;text-decoration:none;background:rgba(255,255,255,.028);border:1px solid rgba(255,255,255,.055);transition:background .16s,border-color .16s,transform .16s}
.row:hover{background:rgba(124,108,255,.12);border-color:rgba(148,132,255,.34);transform:translateY(-1px)}
.row:focus-visible,.btn:focus-visible,.crumb a:focus-visible{outline:2px solid #8b7dff;outline-offset:2px}
.row-icon{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:rgba(124,108,255,.13);color:#b9adff;border:1px solid rgba(124,108,255,.18)}
.row-icon.folder{background:rgba(34,211,238,.10);color:#75e3f5;border-color:rgba(34,211,238,.16)}
.row-main{min-width:0;flex:1}
.row-name{display:block;font-weight:600;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row-sub{display:block;color:#8494b2;font-size:12.5px;margin-top:1px}
.row-action{flex:none;color:#8ea0c2;display:flex}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:9px;border:0;cursor:pointer;text-decoration:none;font:inherit;font-weight:650;font-size:14px;border-radius:12px;padding:11px 17px;color:#080b13;background:linear-gradient(135deg,#b3a6ff,#6fe7f5);box-shadow:0 10px 28px -12px rgba(124,148,255,.7);transition:filter .16s,transform .16s}
.btn:hover{filter:brightness(1.07);transform:translateY(-1px)}
.btn.ghost{background:rgba(255,255,255,.055);color:#dbe4f7;border:1px solid rgba(255,255,255,.09);box-shadow:none}
.breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:0 0 18px;font-size:13px;color:#8fa0c0}
.crumb{display:inline-flex;align-items:center;gap:5px;min-width:0}
.crumb a{text-decoration:none;border-radius:6px;padding:2px 4px;color:#b8c5df}
.crumb a:hover{color:#fff;background:rgba(255,255,255,.06)}
.crumb span{color:#f0f3fb;font-weight:600;overflow-wrap:anywhere}
.crumb svg{opacity:.5;flex:none}
.empty{padding:34px 18px;text-align:center;color:#94a3c0;border:1px dashed rgba(255,255,255,.12);border-radius:16px;margin-top:18px}
.foot{margin-top:28px;text-align:center;color:#6d7c99;font-size:12.5px}
.error-wrap{min-height:70vh;display:grid;place-items:center}
.error-card{max-width:480px;text-align:center;padding:42px 32px}
.error-code{font-size:12px;letter-spacing:.16em;font-weight:700;color:#a79bff;text-transform:uppercase}
.error-card h1{margin:12px 0 8px}
.error-card p{color:#95a4c2;font-size:14.5px;margin:0}
.summary{display:flex;flex-wrap:wrap;gap:8px 18px;color:#93a2bf;font-size:13px;margin-top:14px}
.summary strong{color:#dbe4f7;font-weight:600}
@media(max-width:560px){.shell{padding:18px 14px 44px}.card{padding:22px 18px;border-radius:20px}.topbar{margin-bottom:24px}.chip{font-size:11.5px}}
`;

function faviconDataUrl() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#101629"/><circle cx="10" cy="16" r="5" fill="none" stroke="#a78bfa" stroke-width="2.6"/><circle cx="22" cy="16" r="5" fill="none" stroke="#22d3ee" stroke-width="2.6"/><path d="M13 13.2h6M13 18.8h6" stroke="#c4b5fd" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function shellPage({ title, body, deviceName }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(title)} · Peer2Share</title>
<link rel="icon" href="${faviconDataUrl()}">
<style>${SHARE_CSS}</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <span class="brand"><span class="brand-mark">${BRAND_MARK}</span>Peer2Share</span>
    <span class="chip"><span class="dot"></span>Direct transfer${deviceName ? ` from ${escapeHtml(cleanText(deviceName, 40))}` : ''}</span>
  </header>
  ${body}
  <p class="foot">Shared directly over the local network with Peer2Share. No cloud involved.</p>
</div>
</body>
</html>`;
}

function errorPage(status, title, message) {
  return shellPage({
    title,
    body: `<main class="error-wrap"><section class="card error-card"><div class="error-code">${status}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></section></main>`,
  });
}

function fileSizeText(bytes) {
  return humanSize(bytes);
}

async function scanSourceForShare(sourcePath) {
  const stats = await fsp.lstat(sourcePath);
  if (stats.isSymbolicLink()) throw httpError(400, `"${path.basename(sourcePath)}" is a symbolic link and can't be shared.`);
  if (stats.isFile()) return { isDir: false, size: stats.size, fileCount: 1 };
  if (!stats.isDirectory()) throw httpError(400, `"${path.basename(sourcePath)}" is not a regular file or folder.`);
  let size = 0;
  let fileCount = 0;
  const walk = async (dir, depth) => {
    if (depth > 40) return;
    let children;
    try {
      children = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const child of children) {
      if (child.isSymbolicLink()) continue;
      const full = path.join(dir, child.name);
      if (child.isDirectory()) {
        await walk(full, depth + 1);
      } else if (child.isFile()) {
        try {
          const childStats = await fsp.stat(full);
          size += childStats.size;
          fileCount += 1;
        } catch {
          // File vanished while scanning; it just won't count toward the total.
        }
      }
    }
  };
  await walk(sourcePath, 0);
  return { isDir: true, size, fileCount };
}

class ShareManager {
  constructor({ getPort, getDeviceName, onChange, makeQr = true }) {
    this.getPort = getPort;
    this.getDeviceName = getDeviceName;
    this.onChange = onChange;
    this.makeQr = makeQr;
    this.shares = new Map();
    this.ended = new Map();
    this.timers = new Map();
  }

  toPublic(share) {
    return {
      id: share.id,
      token: share.token,
      url: share.url,
      name: share.name,
      items: share.items.map((item) => ({
        name: item.name,
        isDir: item.isDir,
        size: item.size,
        fileCount: item.fileCount,
      })),
      totalBytes: share.totalBytes,
      fileCount: share.fileCount,
      createdAt: share.createdAt,
      expiresAt: share.expiresAt,
      qrDataUrl: share.qrDataUrl || null,
    };
  }

  list() {
    return [...this.shares.values()]
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((share) => this.toPublic(share));
  }

  emitChange() {
    this.onChange?.(this.list());
  }

  async create({ paths, expiresInMinutes }) {
    if (!Array.isArray(paths) || paths.length === 0) throw httpError(400, 'Choose at least one file or folder to share.');
    const unique = [];
    const seen = new Set();
    for (const raw of paths) {
      if (typeof raw !== 'string' || !raw) continue;
      const resolved = path.resolve(raw);
      const key = keyName(resolved);
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(resolved);
      }
    }
    if (unique.length === 0) throw httpError(400, 'Choose at least one file or folder to share.');
    if (unique.length > MAX_SHARE_ITEMS) throw httpError(400, `You can share up to ${MAX_SHARE_ITEMS} items in one link.`);

    const usedNames = new Set();
    const items = [];
    let totalBytes = 0;
    let fileCount = 0;
    for (const sourcePath of unique) {
      const stats = await fsp.lstat(sourcePath).catch(() => null);
      if (!stats) throw httpError(400, `"${path.basename(sourcePath)}" is no longer available.`);
      if (path.parse(sourcePath).root === sourcePath) throw httpError(400, 'An entire drive can\'t be shared.');
      const scanned = await scanSourceForShare(sourcePath);
      const baseName = path.basename(sourcePath);
      let displayName = baseName;
      let counter = 2;
      while (usedNames.has(keyName(displayName))) {
        displayName = `${baseName} (${counter})`;
        counter += 1;
      }
      usedNames.add(keyName(displayName));
      items.push({ name: displayName, sourcePath, ...scanned });
      totalBytes += scanned.size;
      fileCount += scanned.fileCount;
    }

    const minutes = clampInt(expiresInMinutes, 1, 10080, 60);
    const createdAtMs = Date.now();
    const expiresAtMs = createdAtMs + minutes * 60 * 1000;
    const token = randomToken(24);
    const port = this.getPort();
    const { getPrimaryIP } = require('./net-utils.cjs');
    const url = `http://${getPrimaryIP()}:${port}/s/${token}`;
    let qrDataUrl = null;
    if (this.makeQr) {
      try {
        qrDataUrl = await QRCode.toDataURL(url, {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 240,
          color: { dark: '#0b0e16ff', light: '#ffffffff' },
        });
      } catch {
        qrDataUrl = null;
      }
    }

    const share = {
      id: randomToken(9),
      token,
      url,
      name: items.length === 1 ? items[0].name : `${items[0].name} + ${items.length - 1} more`,
      items,
      totalBytes,
      fileCount,
      createdAt: new Date(createdAtMs).toISOString(),
      createdAtMs,
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
      qrDataUrl,
    };
    this.shares.set(share.id, share);
    this.scheduleExpiry(share);
    this.emitChange();
    return this.toPublic(share);
  }

  scheduleExpiry(share) {
    const delay = Math.max(0, share.expiresAtMs - Date.now());
    const timer = setTimeout(() => {
      if (this.shares.get(share.id) !== share) return;
      this.retire(share, 'expired');
    }, Math.min(delay, 2147483600));
    timer.unref?.();
    this.timers.set(share.id, timer);
  }

  retire(share, reason) {
    const timer = this.timers.get(share.id);
    if (timer) clearTimeout(timer);
    this.timers.delete(share.id);
    if (this.shares.delete(share.id)) {
      this.rememberEnded(share.token, reason);
      this.emitChange();
    }
  }

  rememberEnded(token, reason) {
    this.ended.set(token, reason);
    while (this.ended.size > ENDED_MEMORY) {
      const first = this.ended.keys().next().value;
      this.ended.delete(first);
    }
  }

  stop(id) {
    const share = this.shares.get(id);
    if (!share) return false;
    this.retire(share, 'stopped');
    return true;
  }

  stopAll() {
    for (const share of [...this.shares.values()]) {
      const timer = this.timers.get(share.id);
      if (timer) clearTimeout(timer);
      this.timers.delete(share.id);
      this.shares.delete(share.id);
    }
  }

  getActiveByToken(token) {
    for (const share of this.shares.values()) {
      if (share.token === token) {
        if (Date.now() > share.expiresAtMs) {
          this.retire(share, 'expired');
          return null;
        }
        return share;
      }
    }
    return null;
  }

  /**
   * Handles /s/* requests. Returns true when the request was handled.
   */
  async handleRequest(req, res, url) {
    const match = /^\/s\/([A-Za-z0-9_-]{20,64})(?:\/(download))?\/?$/.exec(url.pathname);
    if (!match) return false;
    const [, token, action] = match;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return true;
    }

    const share = this.getActiveByToken(token);
    if (!share) {
      const reason = this.ended.get(token);
      if (reason === 'expired') sendHtml(res, req, 410, errorPage(410, 'This link has expired', 'Ask the person who shared it to create a new link.'));
      else if (reason) sendHtml(res, req, 410, errorPage(410, 'This link has ended', 'The person sharing these files stopped the link.'));
      else sendHtml(res, req, 404, errorPage(404, 'Link not found', 'Check that you copied the complete link, or ask for a new one.'));
      return true;
    }

    try {
      if (action === 'download') {
        await this.handleDownload(req, res, url, share);
      } else {
        await this.handlePage(req, res, url, share);
      }
    } catch (error) {
      if (!res.headersSent) {
        const status = error.status || 500;
        sendHtml(res, req, status, errorPage(status, status === 404 ? 'File not found' : 'Could not open this share', error.expose ? error.message : 'Something went wrong while reading the shared files.'));
      } else {
        res.destroy();
      }
    }
    return true;
  }

  resolveTarget(share, p) {
    if (!p) return { kind: 'root' };
    if (typeof p !== 'string' || p.length > 4096 || p.includes('\\') || p.includes('\0')) throw httpError(400, 'Invalid path.');
    const segments = p.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) throw httpError(400, 'Invalid path.');
    if (!/^\d+$/.test(segments[0])) throw httpError(400, 'Invalid path.');
    const index = Number(segments[0]);
    if (!Number.isInteger(index) || index < 0 || index >= share.items.length) throw httpError(404, 'This item is no longer part of the share.');
    const item = share.items[index];
    const rest = segments.slice(1);
    if (rest.length === 0) {
      return { kind: 'item', item, index, rest, segmented: segments, targetPath: item.sourcePath };
    }
    if (!item.isDir) throw httpError(404, 'File not found.');
    const targetPath = resolveWithin(item.sourcePath, rest.join('/'));
    if (!targetPath) throw httpError(400, 'Invalid path.');
    return { kind: 'entry', item, index, rest, segmented: segments, targetPath };
  }

  async safeResolvedTarget(resolved) {
    if (resolved.kind === 'root') return resolved;
    let itemReal;
    let targetReal;
    try {
      itemReal = await fsp.realpath(resolved.item.sourcePath);
      targetReal = await fsp.realpath(resolved.targetPath);
    } catch {
      throw httpError(404, 'This file is no longer available.');
    }
    if (!isInside(itemReal, targetReal) && targetReal !== itemReal) throw httpError(403, 'That path is outside the shared folder.');
    const stats = await fsp.stat(targetReal).catch(() => null);
    if (!stats) throw httpError(404, 'This file is no longer available.');
    return { ...resolved, targetReal, stats };
  }

  async handlePage(req, res, url, share) {
    const p = url.searchParams.get('p') || '';
    const resolved = await this.safeResolvedTarget(this.resolveTarget(share, p));
    if (resolved.kind === 'root') {
      sendHtml(res, req, 200, this.renderRootPage(share));
      return;
    }
    if (resolved.stats.isFile()) {
      const params = new URLSearchParams({ p: resolved.segmented.join('/') });
      res.writeHead(302, { Location: `/s/${share.token}/download?${params.toString()}`, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (!resolved.stats.isDirectory()) throw httpError(404, 'This item is no longer available.');
    const entries = await fsp.readdir(resolved.targetReal, { withFileTypes: true });
    const rows = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (!entry.isDirectory() && !entry.isFile()) continue;
      let size = null;
      if (entry.isFile()) {
        try {
          size = (await fsp.stat(path.join(resolved.targetReal, entry.name))).size;
        } catch {
          continue;
        }
      }
      rows.push({ name: entry.name, isDir: entry.isDirectory(), size });
    }
    rows.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    sendHtml(res, req, 200, this.renderDirectoryPage(share, resolved, rows));
  }

  renderBrandHeader(share, heading, subheading, chips) {
    return `<section class="card">
      <div class="hero-head">
        <div>
          <p class="eyebrow">Shared with you</p>
          <h1>${escapeHtml(heading)}</h1>
          ${subheading ? `<p class="sub">${escapeHtml(subheading)}</p>` : ''}
        </div>
        <span class="chip">${escapeHtml(expiresText(share.expiresAtMs))}</span>
      </div>
      ${chips || ''}`;
  }

  renderRootPage(share) {
    const deviceName = this.getDeviceName();
    const itemCount = share.items.length;
    const rows = share.items.map((item, index) => {
      const href = item.isDir
        ? `/s/${share.token}?p=${encodeURIComponent(String(index))}`
        : `/s/${share.token}/download?p=${encodeURIComponent(String(index))}`;
      const subtitle = item.isDir
        ? `Folder · ${item.fileCount.toLocaleString('en-US')} file${item.fileCount === 1 ? '' : 's'}${item.size > 0 ? ` · ${humanSize(item.size)}` : ''}`
        : humanSize(item.size);
      return `<a class="row" href="${href}">
        <span class="row-icon${item.isDir ? ' folder' : ''}">${item.isDir ? FOLDER_ICON : FILE_ICON}</span>
        <span class="row-main"><span class="row-name">${escapeHtml(item.name)}</span><span class="row-sub">${escapeHtml(subtitle)}</span></span>
        <span class="row-action">${item.isDir ? CHEVRON_ICON : DOWNLOAD_ICON}</span>
      </a>`;
    }).join('');
    const summary = `<div class="summary"><span><strong>${itemCount}</strong> item${itemCount === 1 ? '' : 's'}</span><span><strong>${share.fileCount.toLocaleString('en-US')}</strong> file${share.fileCount === 1 ? '' : 's'}</span><span><strong>${humanSize(share.totalBytes)}</strong> total</span></div>`;
    const body = `${this.renderBrandHeader(share, share.name, `${deviceName} wants to send you these files.`, summary)}
      <div class="list" style="margin-top:22px">${rows}</div>
    </section>`;
    return shellPage({ title: share.name, body, deviceName });
  }

  renderDirectoryPage(share, resolved, rows) {
    const deviceName = this.getDeviceName();
    const crumbs = [];
    crumbs.push(resolved.rest.length === 0
      ? `<span>${escapeHtml(resolved.item.name)}</span>`
      : `<a href="/s/${share.token}?p=${encodeURIComponent(String(resolved.index))}">${escapeHtml(resolved.item.name)}</a>`);
    resolved.rest.forEach((part, index) => {
      const isLast = index === resolved.rest.length - 1;
      if (isLast) crumbs.push(`<span>${escapeHtml(part)}</span>`);
      else {
        const p = [String(resolved.index), ...resolved.rest.slice(0, index + 1)].join('/');
        crumbs.push(`<a href="/s/${share.token}?p=${encodeURIComponent(p)}">${escapeHtml(part)}</a>`);
      }
    });
    const breadcrumb = `<nav class="breadcrumb" aria-label="Breadcrumb"><span class="crumb"><a href="/s/${share.token}">All files</a></span><span class="crumb">${CHEVRON_ICON}</span>${crumbs.map((crumb, index) => `${index > 0 ? `<span class="crumb">${CHEVRON_ICON}</span>` : ''}<span class="crumb">${crumb}</span>`).join('')}</nav>`;

    let listHtml;
    if (rows.length === 0) {
      listHtml = `<div class="empty">This folder is empty.</div>`;
    } else {
      listHtml = `<div class="list">${rows.map((row) => {
        const childP = [String(resolved.index), ...resolved.rest, row.name].join('/');
        const href = row.isDir
          ? `/s/${share.token}?p=${encodeURIComponent(childP)}`
          : `/s/${share.token}/download?p=${encodeURIComponent(childP)}`;
        return `<a class="row" href="${href}">
          <span class="row-icon${row.isDir ? ' folder' : ''}">${row.isDir ? FOLDER_ICON : FILE_ICON}</span>
          <span class="row-main"><span class="row-name">${escapeHtml(row.name)}</span><span class="row-sub">${row.isDir ? 'Folder' : humanSize(row.size)}</span></span>
          <span class="row-action">${row.isDir ? CHEVRON_ICON : DOWNLOAD_ICON}</span>
        </a>`;
      }).join('')}</div>`;
    }

    const body = `${this.renderBrandHeader(share, resolved.rest.length ? resolved.rest[resolved.rest.length - 1] : resolved.item.name, 'Choose a file to download.', '')}
      <div style="margin-top:22px">${breadcrumb}${listHtml}</div>
    </section>`;
    return shellPage({ title: resolved.item.name, body, deviceName });
  }

  async handleDownload(req, res, url, share) {
    const p = url.searchParams.get('p') || '';
    if (!p) throw httpError(400, 'A file must be specified.');
    const resolved = await this.safeResolvedTarget(this.resolveTarget(share, p));
    if (resolved.kind === 'root' || resolved.stats.isDirectory()) throw httpError(404, 'File not found.');
    const filePath = resolved.targetReal;
    const fileName = path.basename(resolved.targetPath);
    const size = resolved.stats.size;
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': contentDisposition(fileName),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };

    let start = 0;
    let end = size - 1;
    let status = 200;
    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      let valid = false;
      if (match && (match[1] || match[2])) {
        if (match[1] && match[2]) {
          start = Number(match[1]);
          end = Math.min(size - 1, Number(match[2]));
          valid = start <= end && start < size;
        } else if (match[1]) {
          start = Number(match[1]);
          end = size - 1;
          valid = start < size;
        } else {
          const suffix = Number(match[2]);
          if (suffix > 0) {
            start = Math.max(0, size - suffix);
            end = size - 1;
            valid = true;
          }
        }
      }
      if (!valid) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = size === 0 ? 0 : end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, { start, end });
    try {
      await pipeline(stream, res);
    } catch {
      res.destroy();
    }
  }
}

function sendHtml(res, req, status, html) {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
  });
  if (req.method === 'HEAD') res.end();
  else res.end(body);
}

module.exports = { ShareManager, humanSize, shellPage, errorPage };
