'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { httpError } = require('./util.cjs');

const MAX_JSON_BYTES = 4 * 1024 * 1024;

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) throw httpError(415, 'Expected an application/json request body.');
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) throw httpError(413, 'Request body is too large.');
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_JSON_BYTES) throw httpError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
    return value;
  } catch {
    throw httpError(400, 'The request body is not valid JSON.');
  }
}

function bearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i.exec(header.trim());
  return match ? match[1] : null;
}

class PeerServer {
  constructor({ getInfo, authenticate, pair, incoming, shares, onError }) {
    this.getInfo = getInfo;
    this.authenticate = authenticate;
    this.pair = pair;
    this.incoming = incoming;
    this.shares = shares;
    this.onError = onError || (() => {});
    this.server = null;
    this.port = null;
  }

  async listen(preferredPort = 47800, host = '0.0.0.0', attempts = 25) {
    if (this.server) return this.port;
    const ports = preferredPort === 0 ? [0] : Array.from({ length: attempts }, (_, index) => preferredPort + index);
    let lastError;
    for (const candidate of ports) {
      try {
        const server = http.createServer((req, res) => {
          this.handle(req, res).catch((error) => {
            this.onError(error);
            if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error.' });
            else res.destroy();
          });
        });
        server.requestTimeout = 0; // Large files may legitimately take a long time.
        server.headersTimeout = 60000;
        server.keepAliveTimeout = 5000;
        server.on('clientError', (error, socket) => {
          if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
          else socket.destroy();
        });
        await new Promise((resolve, reject) => {
          const onError = (error) => {
            server.removeListener('listening', onListening);
            reject(error);
          };
          const onListening = () => {
            server.removeListener('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen({ port: candidate, host, exclusive: true });
        });
        server.on('error', (error) => this.onError(error));
        this.server = server;
        this.port = server.address().port;
        return this.port;
      } catch (error) {
        lastError = error;
        if (error.code !== 'EADDRINUSE' && error.code !== 'EACCES') break;
      }
    }
    throw lastError || new Error('Could not start the local transfer server.');
  }

  async stop() {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  auth(req) {
    const deviceId = req.headers['x-device-id'];
    const token = bearerToken(req);
    if (typeof deviceId !== 'string' || !deviceId || !token) return null;
    return this.authenticate(deviceId, token);
  }

  requireAuth(req) {
    const device = this.auth(req);
    if (!device) throw httpError(401, 'This computer is not paired, or the pairing was removed. Pair the computers again.');
    return device;
  }

  async handle(req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://peer2share.local');
    } catch {
      sendJson(res, 400, { error: 'Bad request.' });
      return;
    }

    try {
      if (url.pathname.startsWith('/s/')) {
        const handled = await this.shares.handleRequest(req, res, url);
        if (!handled) sendJson(res, 404, { error: 'Not found.' });
        return;
      }

      // ---- Public discovery + pairing API ----
      if (url.pathname === '/api/v1/info' && req.method === 'GET') {
        sendJson(res, 200, this.getInfo());
        return;
      }

      if (url.pathname === '/api/v1/pair' && req.method === 'POST') {
        const payload = await readJsonBody(req);
        const remoteAddress = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
        const result = await this.pair.create(payload, remoteAddress);
        sendJson(res, 202, result);
        return;
      }

      const pairPoll = /^\/api\/v1\/pair\/([A-Za-z0-9_-]{16,64})$/.exec(url.pathname);
      if (pairPoll && req.method === 'GET') {
        const secret = url.searchParams.get('secret') || '';
        sendJson(res, 200, this.pair.poll(pairPoll[1], secret));
        return;
      }

      // ---- Everything below requires a paired-device bearer token ----
      const createTransfer = url.pathname === '/api/v1/transfers' && req.method === 'POST';
      const uploadFile = /^\/api\/v1\/transfers\/([A-Za-z0-9_-]{16,64})\/files\/(\d+)$/.exec(url.pathname);
      const completeTransfer = /^\/api\/v1\/transfers\/([A-Za-z0-9_-]{16,64})\/complete$/.exec(url.pathname);
      const abortTransfer = /^\/api\/v1\/transfers\/([A-Za-z0-9_-]{16,64})\/abort$/.exec(url.pathname);

      if (createTransfer) {
        const device = this.requireAuth(req);
        const payload = await readJsonBody(req);
        const result = await this.incoming.prepare({ sender: device, mode: payload.mode, manifest: payload.manifest });
        sendJson(res, 201, result);
        return;
      }

      if (uploadFile && req.method === 'PUT') {
        const device = this.requireAuth(req);
        await this.handleUpload(req, res, device, uploadFile[1], Number(uploadFile[2]));
        return;
      }

      if (completeTransfer && req.method === 'POST') {
        const device = this.requireAuth(req);
        const result = await this.incoming.complete(completeTransfer[1], device.id);
        sendJson(res, 200, result);
        return;
      }

      if (abortTransfer && req.method === 'POST') {
        const device = this.requireAuth(req);
        const result = await this.incoming.abort(abortTransfer[1], device.id);
        sendJson(res, 200, result);
        return;
      }

      if (url.pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Not found.' });
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (error) {
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
      if (status >= 500) this.onError(error);
      const message = error.expose && status < 500 ? error.message : status === 500 ? 'Internal server error.' : error.message;
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.destroy();
    }
  }

  async handleUpload(req, res, device, transferId, index) {
    const declaredHeader = req.headers['content-length'];
    if (declaredHeader === undefined) throw httpError(411, 'Content-Length is required.');
    if (!/^\d+$/.test(String(declaredHeader))) throw httpError(400, 'Invalid Content-Length.');
    const contentLength = Number(declaredHeader);
    if (!Number.isSafeInteger(contentLength)) throw httpError(400, 'Invalid Content-Length.');

    const incoming = this.incoming;
    const { transfer, entry, tempAbs } = await incoming.beginUpload(transferId, device.id, index, contentLength);
    const hash = crypto.createHash('sha256');
    let fileBytes = 0;
    const meterStream = new Transform({
      transform(chunk, encoding, callback) {
        try {
          hash.update(chunk);
          fileBytes += chunk.length;
          incoming.addBytes(transfer, entry, chunk.length);
          callback(null, chunk);
        } catch (error) {
          callback(error);
        }
      },
    });

    try {
      await pipeline(req, meterStream, fs.createWriteStream(tempAbs, { flags: 'w' }));
      if (fileBytes !== entry.size) {
        throw httpError(400, 'The uploaded file size did not match the manifest.');
      }
      const digest = hash.digest('hex');
      await incoming.finishUpload(transfer, entry, digest);
      if (!res.headersSent && !res.destroyed) sendJson(res, 200, { ok: true, hash: digest, size: fileBytes });
    } catch (error) {
      await incoming.failUpload(transfer, entry).catch(() => {});
      if (error && error.expose) throw error;
      if (error && error.code === 'ERR_STREAM_PREMATURE_CLOSE') throw httpError(400, 'The upload was interrupted.');
      throw httpError(500, 'Could not save the uploaded file.');
    }
  }
}

module.exports = { PeerServer, readJsonBody, sendJson };
