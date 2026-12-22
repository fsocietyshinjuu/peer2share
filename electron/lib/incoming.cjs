'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const {
  cleanText,
  httpError,
  isInside,
  normalizeRelative,
  nowIso,
  pathExists,
  randomId,
  randomToken,
  resolveWithin,
  uniqueName,
} = require('./util.cjs');
const { MAX_MANIFEST_ENTRIES } = require('./file-scan.cjs');

const PART_PATTERN = /^\.peer2share-.*\.part$/;

class IncomingManager {
  constructor({ getReceiveDir, onUpdate, onComplete, onAbort }) {
    this.getReceiveDir = getReceiveDir;
    this.onUpdate = onUpdate;
    this.onComplete = onComplete;
    this.onAbort = onAbort;
    this.transfers = new Map();
  }

  async prepare({ sender, mode, manifest }) {
    if (mode !== 'copy' && mode !== 'move') throw httpError(400, 'Unknown transfer mode.');
    if (!Array.isArray(manifest) || manifest.length === 0) throw httpError(400, 'The transfer is empty.');
    if (manifest.length > MAX_MANIFEST_ENTRIES) throw httpError(413, 'The transfer contains too many items.');

    const entries = [];
    const seen = new Set();
    let totalBytes = 0;
    let filesTotal = 0;

    for (const raw of manifest) {
      if (!raw || typeof raw !== 'object') throw httpError(400, 'Invalid transfer item.');
      const relativePath = normalizeRelative(raw.relativePath);
      if (!relativePath) throw httpError(400, 'A file path in the transfer is invalid.');
      if (seen.has(relativePath)) throw httpError(400, 'The transfer contains duplicate paths.');
      seen.add(relativePath);
      const isDirectory = raw.isDirectory === true;
      const size = Number(raw.size);
      if (isDirectory) {
        entries.push({ relativePath, size: 0, isDirectory: true });
        continue;
      }
      if (!Number.isSafeInteger(size) || size < 0) throw httpError(400, 'A file size in the transfer is invalid.');
      entries.push({ relativePath, size, isDirectory: false });
      totalBytes += size;
      filesTotal += 1;
    }

    // Work out which top-level names are folders, then allocate collision-free
    // destination names atomically for this batch.
    const rootInfo = new Map();
    for (const entry of entries) {
      const [root, ...rest] = entry.relativePath.split('/');
      if (!rootInfo.has(root)) rootInfo.set(root, { isDirectory: false, hasRootEntry: false });
      const info = rootInfo.get(root);
      if (rest.length > 0) info.isDirectory = true;
      if (rest.length === 0) {
        info.hasRootEntry = true;
        if (entry.isDirectory) info.isDirectory = true;
        else if (info.isDirectory) throw httpError(400, 'The transfer has conflicting paths.');
      }
    }

    const receiveDir = await fsp.mkdir(this.getReceiveDir(), { recursive: true });
    const resolvedReceiveDir = path.resolve(receiveDir || this.getReceiveDir());
    const reserved = new Set();
    const rootMap = new Map();
    const topLevel = [];
    for (const [root, info] of rootInfo) {
      const targetRoot = await uniqueName(resolvedReceiveDir, root, info.isDirectory, reserved);
      rootMap.set(root, targetRoot);
      topLevel.push({
        sourceRoot: root,
        targetRoot,
        targetAbs: path.join(resolvedReceiveDir, targetRoot),
        isDirectory: info.isDirectory,
      });
    }

    const id = randomToken(18);
    const now = nowIso();
    const transfer = {
      id,
      senderId: sender.id,
      senderName: cleanText(sender.name, 48) || 'Unknown computer',
      mode,
      status: 'receiving',
      createdAt: now,
      updatedAt: now,
      totalBytes,
      receivedBytes: 0,
      filesTotal,
      filesDone: 0,
      currentFile: null,
      receiveDir: resolvedReceiveDir,
      topLevel,
      entries: entries.map((entry) => {
        const [root, ...rest] = entry.relativePath.split('/');
        const targetRel = [rootMap.get(root), ...rest].join('/');
        const targetAbs = resolveWithin(resolvedReceiveDir, targetRel);
        if (!targetAbs) throw httpError(400, 'A file path in the transfer is invalid.');
        return {
          relativePath: entry.relativePath,
          targetRel,
          targetAbs,
          size: entry.size,
          isDirectory: entry.isDirectory,
          received: false,
          inProgress: false,
          hash: null,
          _tmp: null,
          _uploaded: 0,
        };
      }),
    };

    if (transfer.entries.some((entry) => entry.isDirectory)) {
      // Directories are only materialised at completion, but rejecting an
      // impossible root collision now gives the sender a clear error.
      for (const top of topLevel) {
        if (!top.isDirectory && transfer.entries.some((entry) => entry.targetAbs.startsWith(`${top.targetAbs}${path.sep}`))) {
          throw httpError(400, 'The transfer has conflicting paths.');
        }
      }
    }

    this.transfers.set(id, transfer);
    this.notify(transfer, true);
    return { transferId: id, files: filesTotal, bytes: totalBytes };
  }

  get(id) {
    return this.transfers.get(id) || null;
  }

  assertOwned(id, senderId) {
    const transfer = this.transfers.get(id);
    if (!transfer) throw httpError(404, 'This transfer is no longer active.');
    if (transfer.senderId !== senderId) throw httpError(403, 'This transfer belongs to another computer.');
    return transfer;
  }

  notify(transfer, force = false) {
    const now = Date.now();
    if (!force && now - (transfer._lastEmit || 0) < 110) return false;
    transfer._lastEmit = now;
    transfer.updatedAt = nowIso();
    this.onUpdate(transfer);
    return true;
  }

  async beginUpload(id, senderId, index, contentLength) {
    const transfer = this.assertOwned(id, senderId);
    if (transfer.status !== 'receiving') throw httpError(409, 'This transfer is not accepting files.');
    if (!Number.isInteger(index) || index < 0 || index >= transfer.entries.length) throw httpError(400, 'Invalid file index.');
    const entry = transfer.entries[index];
    if (entry.isDirectory) throw httpError(400, 'Cannot upload data to a folder entry.');
    if (entry.received || entry.inProgress) throw httpError(409, 'This file has already been uploaded.');
    if (contentLength === null || contentLength === undefined || Number(contentLength) !== entry.size) {
      throw httpError(400, 'The uploaded size does not match the transfer manifest.');
    }

    try {
      await fsp.mkdir(path.dirname(entry.targetAbs), { recursive: true });
    } catch (error) {
      throw httpError(409, `Could not create the destination folder: ${error.message}`);
    }

    // If something else grabbed the exact file name since the batch started,
    // pick a fresh name rather than overwriting it.
    if (await pathExists(entry.targetAbs)) {
      const dir = path.dirname(entry.targetAbs);
      const fresh = await uniqueName(dir, path.basename(entry.targetAbs), false, null);
      entry.targetAbs = path.join(dir, fresh);
      entry.targetRel = `${path.basename(path.dirname(entry.targetAbs))}/${fresh}`;
    }

    const tempAbs = path.join(path.dirname(entry.targetAbs), `.peer2share-${id.slice(0, 10)}-${index}-${randomId(3)}.part`);
    entry.inProgress = true;
    entry._tmp = tempAbs;
    entry._uploaded = 0;
    transfer.currentFile = entry.relativePath;
    this.notify(transfer, true);
    return { transfer, entry, tempAbs };
  }

  addBytes(transfer, entry, length) {
    entry._uploaded += length;
    transfer.receivedBytes += length;
    this.notify(transfer, false);
  }

  async finishUpload(transfer, entry, hashHex) {
    if (!entry.inProgress || !entry._tmp) throw new Error('Upload state was lost.');
    if (await pathExists(entry.targetAbs)) {
      const dir = path.dirname(entry.targetAbs);
      const fresh = await uniqueName(dir, path.basename(entry.targetAbs), false, null);
      entry.targetAbs = path.join(dir, fresh);
    }
    let lastError;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await fsp.rename(entry._tmp, entry.targetAbs);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (!['EPERM', 'EACCES', 'EBUSY', 'EEXIST'].includes(error.code)) break;
        await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
      }
    }
    if (lastError) {
      // A retry may have partially moved the file; clean up either location.
      await fsp.rm(entry._tmp, { force: true }).catch(() => {});
      throw lastError;
    }
    entry._tmp = null;
    entry.inProgress = false;
    entry.received = true;
    entry.hash = hashHex;
    entry._uploaded = 0;
    transfer.filesDone += 1;
    transfer.currentFile = null;
    this.notify(transfer, true);
  }

  async failUpload(transfer, entry) {
    if (!entry || !entry.inProgress) return;
    entry.inProgress = false;
    transfer.receivedBytes = Math.max(0, transfer.receivedBytes - entry._uploaded);
    entry._uploaded = 0;
    if (entry._tmp) await fsp.rm(entry._tmp, { force: true }).catch(() => {});
    entry._tmp = null;
    transfer.currentFile = null;
    this.notify(transfer, true);
  }

  async complete(id, senderId) {
    const transfer = this.assertOwned(id, senderId);
    const missing = transfer.entries.find((entry) => !entry.isDirectory && !entry.received);
    if (missing) throw httpError(409, 'The transfer is incomplete.');

    for (const entry of transfer.entries) {
      if (!entry.isDirectory) continue;
      await fsp.mkdir(entry.targetAbs, { recursive: true }).catch((error) => {
        throw httpError(500, `Could not create folder "${entry.relativePath}": ${error.message}`);
      });
    }

    transfer.status = 'completed';
    transfer.completedAt = nowIso();
    transfer.updatedAt = transfer.completedAt;
    transfer.currentFile = null;
    this.transfers.delete(id);
    this.onComplete(transfer);
    return {
      ok: true,
      targetDir: transfer.receiveDir,
      files: transfer.filesTotal,
      bytes: transfer.totalBytes,
    };
  }

  async abort(id, senderId) {
    const transfer = this.assertOwned(id, senderId);
    await this.abortInternal(transfer, 'cancelled');
    return { ok: true };
  }

  async abortInternal(transfer, status) {
    this.transfers.delete(transfer.id);
    transfer.status = status;
    transfer.currentFile = null;
    transfer.updatedAt = nowIso();
    await this.cleanupArtifacts(transfer);
    this.onAbort(transfer, status);
  }

  async cleanupArtifacts(transfer) {
    for (const entry of transfer.entries) {
      if (entry._tmp) {
        await fsp.rm(entry._tmp, { force: true }).catch(() => {});
        entry._tmp = null;
      }
      if (entry.received) {
        await fsp.rm(entry.targetAbs, { force: true }).catch(() => {});
        entry.received = false;
      }
    }
    for (const top of transfer.topLevel) {
      if (top.isDirectory) await removeEmptyTree(top.targetAbs);
    }
  }

  async cleanupStale(maxAgeMs = 30 * 60 * 1000) {
    const now = Date.now();
    const stale = [...this.transfers.values()].filter((transfer) => now - Date.parse(transfer.updatedAt) > maxAgeMs);
    for (const transfer of stale) {
      await this.abortInternal(transfer, 'failed');
    }
  }

  async abortAll(status = 'failed') {
    for (const transfer of [...this.transfers.values()]) {
      await this.abortInternal(transfer, status).catch(() => {});
    }
  }

  /**
   * Removes abandoned ".peer2share-*.part" files left behind by an earlier
   * crash. Safe to call on startup.
   */
  async cleanupOrphanParts() {
    const root = path.resolve(this.getReceiveDir());
    let removed = 0;
    const walk = async (dir, depth) => {
      if (depth > 32) return;
      let children;
      try {
        children = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const child of children) {
        const full = path.join(dir, child.name);
        if (child.isDirectory()) {
          await walk(full, depth + 1);
        } else if (child.isFile() && PART_PATTERN.test(child.name)) {
          await fsp.rm(full, { force: true }).catch(() => {});
          removed += 1;
        }
      }
    };
    await walk(root, 0);
    return removed;
  }
}

async function removeEmptyTree(root) {
  if (!isInside(path.dirname(root), root)) return;
  let stats;
  try {
    stats = await fsp.lstat(root);
  } catch {
    return;
  }
  if (!stats.isDirectory() || stats.isSymbolicLink()) return;
  let children;
  try {
    children = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const child of children) {
    if (child.isDirectory()) await removeEmptyTree(path.join(root, child.name));
  }
  await fsp.rmdir(root).catch(() => {});
}

module.exports = { IncomingManager };
