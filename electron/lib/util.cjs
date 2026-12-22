'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const isWindows = process.platform === 'win32';

function nowIso() {
  return new Date().toISOString();
}

function randomId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  error.expose = true;
  return error;
}

function normalizeRelative(input) {
  if (typeof input !== 'string') return null;
  let rel = input.replace(/\\/g, '/');
  if (!rel || rel.length > 2048 || rel.includes('\0')) return null;
  if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) return null;
  const parts = rel.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.length > 64) return null;
  if (parts.some((part) => part === '..')) return null;
  return parts.join('/');
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveWithin(root, relative) {
  const normalized = normalizeRelative(relative);
  if (!normalized) return null;
  const target = path.resolve(root, ...normalized.split('/'));
  if (!isInside(root, target)) return null;
  return target;
}

function splitName(name) {
  const ext = path.extname(name);
  if (!ext || ext === name) return { base: name, ext: '' };
  return { base: name.slice(0, -ext.length), ext };
}

function keyName(value) {
  return isWindows ? value.toLowerCase() : value;
}

async function pathExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns a file/folder name that does not collide with the target directory
 * or with names already reserved during the same planning pass.
 */
async function uniqueName(dir, name, isDirectory, reserved) {
  const exists = async (candidate) => {
    if (reserved && reserved.has(keyName(candidate))) return true;
    return pathExists(path.join(dir, candidate));
  };
  if (!(await exists(name))) {
    reserved?.add(keyName(name));
    return name;
  }
  const { base: rawBase, ext } = isDirectory ? { base: name, ext: '' } : splitName(name);
  // Recognise an existing "name (2).ext" suffix so repeated collisions count
  // up cleanly: "docs (1)" -> "docs (2)" instead of "docs (1) (1)".
  let base = rawBase;
  let startIndex = 1;
  const numbered = /^(.*) \((\d+)\)$/.exec(rawBase);
  if (numbered && Number(numbered[2]) >= 1) {
    base = numbered[1];
    startIndex = Number(numbered[2]) + 1;
  }
  for (let index = startIndex; index < 100000; index += 1) {
    const candidate = `${base} (${index})${ext}`;
    if (!(await exists(candidate))) {
      reserved?.add(keyName(candidate));
      return candidate;
    }
  }
  throw httpError(507, 'Could not find an available file name');
}

async function atomicWriteJson(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomId(4)}.tmp`;
  await fsp.writeFile(temp, JSON.stringify(data, null, 2), 'utf8');
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await fsp.rename(temp, file);
      return;
    } catch (error) {
      lastError = error;
      if (error.code !== 'EPERM' && error.code !== 'EACCES' && error.code !== 'EBUSY') break;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  await fsp.rm(temp, { force: true }).catch(() => {});
  throw lastError;
}

function readJsonSync(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function contentDisposition(fileName) {
  const fallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function cleanText(value, maxLength = 80) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLength);
}

function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} second${totalSeconds === 1 ? '' : 's'}`;
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function errorMessage(error, fallback = 'Something went wrong') {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  const message = error.message || fallback;
  return message.replace(/^Error:\s*/, '');
}

module.exports = {
  atomicWriteJson,
  clampInt,
  cleanText,
  contentDisposition,
  errorMessage,
  escapeHtml,
  formatDuration,
  httpError,
  isInside,
  isWindows,
  keyName,
  normalizeRelative,
  nowIso,
  pathExists,
  randomId,
  randomToken,
  readJsonSync,
  resolveWithin,
  safeEqual,
  splitName,
  uniqueName,
};
