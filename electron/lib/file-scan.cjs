'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { isInside, isWindows, keyName, splitName } = require('./util.cjs');

const MAX_MANIFEST_ENTRIES = 20000;

function pathKey(value) {
  return isWindows ? value.toLowerCase() : value;
}

function dedupeRoots(inputPaths) {
  const unique = [];
  const seen = new Set();
  for (const input of inputPaths || []) {
    if (typeof input !== 'string' || input.length === 0) continue;
    const resolved = path.resolve(input);
    const key = pathKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(resolved);
  }
  // Remove nested selections when their parent folder is already selected.
  return unique.filter((candidate) => {
    const candidateKey = pathKey(candidate);
    return !unique.some((other) => {
      if (other === candidate) return false;
      const otherKey = pathKey(other);
      if (otherKey === candidateKey) return false;
      return isInside(other, candidate) && otherKey.length < candidateKey.length;
    });
  });
}

async function scanSelection(inputPaths) {
  const roots = dedupeRoots(inputPaths);
  if (roots.length === 0) throw new Error('Choose at least one file or folder.');

  const manifest = [];
  const items = [];
  const topLevels = [];
  let totalBytes = 0;
  let fileCount = 0;
  let dirCount = 0;
  const reservedRootNames = new Set();

  const pushEntry = (relativePath, size, isDirectory) => {
    manifest.push({ relativePath, size, isDirectory });
    if (manifest.length > MAX_MANIFEST_ENTRIES) {
      throw new Error(`This selection has more than ${MAX_MANIFEST_ENTRIES.toLocaleString()} items. Send it in smaller batches.`);
    }
  };

  for (const root of roots) {
    if (path.parse(root).root === root) {
      throw new Error('An entire drive can\'t be sent. Choose a folder instead.');
    }
    let stats;
    try {
      stats = await fsp.lstat(root);
    } catch {
      throw new Error(`"${path.basename(root)}" is no longer available.`);
    }
    const name = path.basename(root);
    if (stats.isSymbolicLink()) {
      throw new Error(`"${name}" is a symbolic link. Symbolic links can't be sent.`);
    }
    if (!stats.isDirectory() && !stats.isFile()) {
      throw new Error(`"${name}" is not a regular file or folder.`);
    }

    // Two different folders can share the same basename (for example
    // D:\work\docs and E:\archive\docs). Give each root a unique name in the
    // manifest so the receiver never sees duplicate paths.
    const isDirectory = stats.isDirectory();
    let manifestName = name;
    if (reservedRootNames.has(keyName(manifestName))) {
      const { base, ext } = isDirectory ? { base: name, ext: '' } : splitName(name);
      let counter = 2;
      do {
        manifestName = `${base} (${counter})${ext}`;
        counter += 1;
      } while (reservedRootNames.has(keyName(manifestName)));
    }
    reservedRootNames.add(keyName(manifestName));

    let rootBytes = 0;
    let rootFiles = 0;
    let rootDirs = 0;

    const walk = async (absolutePath, relativePath, entryStats, isRoot) => {
      if (entryStats.isSymbolicLink()) {
        throw new Error(`"${relativePath}" is a symbolic link. Symbolic links can't be sent.`);
      }
      if (entryStats.isDirectory()) {
        pushEntry(relativePath, 0, true);
        rootDirs += 1;
        dirCount += 1;
        let children;
        try {
          children = await fsp.readdir(absolutePath, { withFileTypes: true });
        } catch (error) {
          throw new Error(`Can't read folder "${relativePath}": ${error.code === 'EACCES' || error.code === 'EPERM' ? 'permission denied' : error.message}`);
        }
        children.sort((a, b) => a.name.localeCompare(b.name));
        for (const child of children) {
          const childAbs = path.join(absolutePath, child.name);
          const childRel = `${relativePath}/${child.name}`;
          let childStats;
          try {
            childStats = await fsp.lstat(childAbs);
          } catch {
            throw new Error(`"${childRel}" disappeared while it was being read.`);
          }
          await walk(childAbs, childRel, childStats, false);
        }
        return;
      }
      if (!entryStats.isFile()) {
        throw new Error(`"${relativePath}" is not a regular file.`);
      }
      pushEntry(relativePath, entryStats.size, false);
      rootBytes += entryStats.size;
      totalBytes += entryStats.size;
      rootFiles += 1;
      fileCount += 1;
      void isRoot;
    };

    await walk(root, manifestName, stats, true);
    topLevels.push({
      sourcePath: root,
      manifestRoot: manifestName,
      name,
      isDir: isDirectory,
    });
    items.push({
      path: root,
      name,
      isDir: isDirectory,
      size: rootBytes,
      fileCount: rootFiles,
      dirCount: rootDirs,
    });
  }

  return {
    items,
    roots,
    topLevels,
    manifest,
    totalBytes,
    fileCount,
    dirCount,
  };
}

module.exports = { MAX_MANIFEST_ENTRIES, dedupeRoots, scanSelection, pathKey };
