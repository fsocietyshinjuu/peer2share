'use strict';

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'declined']);

function isTerminal(status) {
  return TERMINAL_STATUSES.has(status);
}

/**
 * Updates the smoothed transfer speed and ETA on the raw internal object.
 * Extracted so incoming and outgoing transfers behave identically.
 */
function updateSpeed(raw) {
  const now = Date.now();
  if (!raw._speedInfo) {
    raw._speedInfo = { lastTime: now, lastBytes: raw.transferredBytes || 0, bps: 0 };
  }
  const info = raw._speedInfo;
  const elapsed = (now - info.lastTime) / 1000;
  if (elapsed >= 0.35) {
    const delta = (raw.transferredBytes || 0) - info.lastBytes;
    const instant = Math.max(0, delta / elapsed);
    info.bps = info.bps > 0 ? info.bps * 0.62 + instant * 0.38 : instant;
    info.lastTime = now;
    info.lastBytes = raw.transferredBytes || 0;
  }
  raw.speedBps = Math.round(info.bps);
  if (raw.totalBytes > 0) {
    const remaining = Math.max(0, raw.totalBytes - (raw.transferredBytes || 0));
    raw.etaSeconds = raw.speedBps > 0 && remaining > 0 ? Math.ceil(remaining / raw.speedBps) : remaining === 0 ? 0 : null;
  } else {
    raw.etaSeconds = 0;
  }
  return raw;
}

function pickDefined(target, source, keys) {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) target[key] = source[key];
  }
}

function toPublicTransfer(raw) {
  if (!isTerminal(raw.status)) updateSpeed(raw);
  else {
    raw.speedBps = 0;
    raw.etaSeconds = 0;
  }
  const dto = {};
  pickDefined(dto, raw, [
    'id',
    'direction',
    'mode',
    'peerId',
    'peerName',
    'status',
    'totalBytes',
    'transferredBytes',
    'filesTotal',
    'filesDone',
    'currentFile',
    'createdAt',
    'updatedAt',
    'completedAt',
    'targetDir',
    'error',
    'warning',
  ]);
  dto.speedBps = raw.speedBps || 0;
  dto.etaSeconds = raw.etaSeconds;
  return dto;
}

module.exports = { TERMINAL_STATUSES, isTerminal, toPublicTransfer, updateSpeed };
