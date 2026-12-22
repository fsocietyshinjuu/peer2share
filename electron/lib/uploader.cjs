'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { friendlyNetworkError } = require('./http-client.cjs');

/**
 * Streams one local file to a paired receiver and verifies the SHA-256 hash
 * echoed back by the receiver. Progress is reported through `onBytes`.
 */
function uploadFile({ host, port, token, deviceId, transferId, index, filePath, size, signal, onBytes }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let readStream = null;
    let sent = 0;
    const hash = crypto.createHash('sha256');

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (readStream) readStream.destroy();
      try {
        req.destroy();
      } catch {
        // Request may already be closed.
      }
      reject(error);
    };
    const onAbort = () => {
      const error = new Error('Transfer cancelled.');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      fail(error);
    };

    const req = http.request({
      host,
      port,
      method: 'PUT',
      path: `/api/v1/transfers/${encodeURIComponent(transferId)}/files/${index}`,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Device-Id': deviceId,
        'Content-Type': 'application/octet-stream',
        'Content-Length': size,
      },
    });

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req.setTimeout(60000, () => {
      const error = new Error('The connection timed out while sending the file.');
      error.code = 'ETIMEDOUT';
      fail(error);
    });
    req.on('error', (error) => {
      if (error.name === 'AbortError' || error.code === 'ABORT_ERR') {
        fail(error);
        return;
      }
      const wrapped = new Error(friendlyNetworkError(error));
      wrapped.code = error.code;
      fail(wrapped);
    });
    req.on('response', (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total <= 256 * 1024) chunks.push(chunk);
      });
      res.on('error', (error) => fail(error));
      res.on('aborted', () => fail(new Error('The connection was interrupted while the file was being saved.')));
      res.on('end', () => {
        let body = null;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          body = null;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const error = new Error(body && typeof body.error === 'string' ? body.error : `The other computer rejected the file (HTTP ${res.statusCode}).`);
          error.status = res.statusCode;
          fail(error);
          return;
        }
        if (sent !== size) {
          fail(new Error('The file changed while it was being sent.'));
          return;
        }
        const digest = hash.digest('hex');
        if (!body || body.hash !== digest) {
          fail(new Error('The file didn\'t pass its integrity check.'));
          return;
        }
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ hash: digest, size: sent });
      });
    });

    try {
      readStream = fs.createReadStream(filePath);
    } catch (error) {
      fail(error);
      return;
    }
    readStream.on('error', (error) => {
      fail(new Error(`Couldn't read "${path.basename(filePath)}": ${error.code === 'ENOENT' ? 'the file no longer exists' : error.message}`));
    });
    readStream.on('data', (chunk) => {
      if (settled) return;
      sent += chunk.length;
      if (sent > size) {
        fail(new Error('The file grew while it was being sent.'));
        return;
      }
      hash.update(chunk);
      onBytes?.(chunk.length);
    });
    readStream.on('end', () => {
      if (!settled && sent !== size) fail(new Error('The file changed while it was being sent.'));
    });
    readStream.pipe(req);
  });
}

module.exports = { uploadFile };
