'use strict';

const http = require('node:http');

function friendlyNetworkError(error, subject = 'The other computer') {
  if (!error) return 'The connection failed.';
  if (error.name === 'AbortError' || error.code === 'ABORT_ERR') return 'Cancelled.';
  switch (error.code) {
    case 'ECONNREFUSED':
      return `${subject} refused the connection. Make sure Peer2Share is open there.`;
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'That address couldn\'t be found. Check the IP address or computer name.';
    case 'ETIMEDOUT':
    case 'ESOCKETTIMEDOUT':
      return `${subject} didn't respond in time. Check that it's still on and connected to the same network.`;
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return `${subject} can't be reached on this network.`;
    case 'ECONNRESET':
    case 'EPIPE':
    case 'ERR_STREAM_PREMATURE_CLOSE':
      return `The connection to ${subject.toLowerCase()} was interrupted.`;
    default:
      return error.message || 'The connection failed.';
  }
}

/**
 * Small JSON-over-HTTP helper used by the pairing and transfer client.
 * Non-2xx responses reject with an Error carrying `status` and the server's
 * human-readable `error` message when one is available.
 */
function requestJson({ host, port, method = 'GET', path, headers = {}, body, timeoutMs = 10000, signal }) {
  return new Promise((resolve, reject) => {
    let payload = null;
    const requestHeaders = { Accept: 'application/json', ...headers };
    if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body), 'utf8');
      requestHeaders['Content-Type'] = 'application/json';
      requestHeaders['Content-Length'] = payload.length;
    }

    let settled = false;
    let req;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(value);
    };
    const onAbort = () => {
      const error = new Error('Cancelled.');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      try {
        req?.destroy();
      } catch {
        // Ignore destroy errors on an already-closed socket.
      }
      finish(error);
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      req = http.request({
        host,
        port,
        method,
        path,
        headers: requestHeaders,
      });
    } catch (error) {
      finish(error);
      return;
    }

    req.setTimeout(timeoutMs, () => {
      const error = new Error('Request timed out.');
      error.code = 'ETIMEDOUT';
      req.destroy(error);
      finish(error);
    });
    req.on('error', (error) => {
      finish(error.name === 'AbortError' ? error : Object.assign(new Error(friendlyNetworkError(error)), { code: error.code, cause: error }));
    });
    req.on('response', (res) => {
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total <= 1024 * 1024) chunks.push(chunk);
      });
      res.on('error', (error) => finish(error));
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          parsed = null;
        }
        if (res.statusCode >= 200 && res.statusCode < 300) {
          finish(null, parsed);
          return;
        }
        const error = new Error(parsed && typeof parsed.error === 'string' ? parsed.error : `The other computer returned an error (HTTP ${res.statusCode}).`);
        error.status = res.statusCode;
        finish(error);
      });
    });
    req.end(payload || undefined);
  });
}

module.exports = { friendlyNetworkError, requestJson };
