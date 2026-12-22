'use strict';

const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Discovery } = require('./discovery.cjs');
const { scanSelection, dedupeRoots } = require('./file-scan.cjs');
const { requestJson, friendlyNetworkError } = require('./http-client.cjs');
const { IncomingManager } = require('./incoming.cjs');
const {
  DEFAULT_PORT,
  DISCOVERY_PORT,
  formatAddress,
  getLocalIPv4s,
  getPrimaryIP,
  parseHostPort,
} = require('./net-utils.cjs');
const { PeerServer } = require('./server.cjs');
const { ShareManager } = require('./shares.cjs');
const { isTerminal, toPublicTransfer } = require('./transfer-dto.cjs');
const { uploadFile } = require('./uploader.cjs');
const {
  atomicWriteJson,
  clampInt,
  cleanText,
  errorMessage,
  httpError,
  nowIso,
  randomId,
  randomToken,
  readJsonSync,
  safeEqual,
} = require('./util.cjs');

const APP_PROTOCOL = 1;
const DEVICE_TTL_MS = 12000;
const PAIR_REQUEST_TTL_MS = 60000;
const PAIR_RESOLVED_KEEP_MS = 5 * 60 * 1000;
const HISTORY_LIMIT = 200;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePlatform(value) {
  const text = String(value || '').toLowerCase();
  if (text.includes('win')) return 'win32';
  if (text.includes('mac') || text.includes('darwin')) return 'darwin';
  if (text.includes('linux')) return 'linux';
  return 'unknown';
}

function defaultDeviceName() {
  const host = os.hostname().replace(/\.local$/i, '').trim();
  return cleanText(host, 40) || `Peer2Share ${process.platform === 'win32' ? 'PC' : 'Computer'}`;
}

class Peer2ShareCore {
  constructor(options) {
    this.dataDir = options.dataDir;
    this.defaultReceiveDir = options.receiveDir;
    this.version = options.version || '0.0.0';
    this.platform = options.platform || process.platform;
    this.preferredPort = options.port || DEFAULT_PORT;
    this.useDiscovery = options.discovery !== false;
    this.discoveryPort = options.discoveryPort || DISCOVERY_PORT;
    this.emitEvent = options.emit || (() => {});
    this.onNotify = options.notifyNative || null;
    this.logError = options.logError || ((error) => console.error('[peer2share]', error));

    this.configFile = path.join(this.dataDir, 'config.json');
    this.historyFile = path.join(this.dataDir, 'history.json');

    this.config = null;
    this.history = [];
    this.active = new Map();
    this.outgoingTasks = new Set();
    this.peers = new Map();
    this.pendingPairs = new Map();
    this.outgoingPairings = new Set();

    this.incoming = null;
    this.shares = null;
    this.server = null;
    this.discovery = null;
    this.port = null;
    this.started = false;
    this.shuttingDown = false;
    this.timers = [];

    this.loadConfig();
    this.loadHistory();
  }

  // ---------------------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------------------

  loadConfig() {
    const raw = readJsonSync(this.configFile, {});
    const config = {
      deviceId: typeof raw.deviceId === 'string' && DEVICE_ID_PATTERN.test(raw.deviceId) ? raw.deviceId : randomId(16),
      deviceName: cleanText(raw.deviceName, 40) || defaultDeviceName(),
      receiveDir: typeof raw.receiveDir === 'string' && raw.receiveDir.trim() ? path.resolve(raw.receiveDir) : path.resolve(this.defaultReceiveDir),
      port: clampInt(raw.port, 1024, 65535, this.preferredPort),
      launchAtLogin: raw.launchAtLogin === true,
      paired: {},
    };
    if (raw.paired && typeof raw.paired === 'object' && !Array.isArray(raw.paired)) {
      for (const [id, entry] of Object.entries(raw.paired)) {
        if (!DEVICE_ID_PATTERN.test(id) || !entry || typeof entry !== 'object') continue;
        if (id === config.deviceId) continue;
        const token = typeof entry.token === 'string' ? entry.token : '';
        const host = typeof entry.host === 'string' ? entry.host : '';
        const port = Number(entry.port);
        if (!token || token.length > 256 || !host || !Number.isInteger(port) || port < 1 || port > 65535) continue;
        config.paired[id] = {
          id,
          name: cleanText(entry.name, 48) || 'Paired computer',
          platform: normalizePlatform(entry.platform),
          host,
          port,
          token,
          pairedAt: typeof entry.pairedAt === 'string' ? entry.pairedAt : nowIso(),
          lastSeenAt: typeof entry.lastSeenAt === 'string' ? entry.lastSeenAt : null,
        };
      }
    }
    this.config = config;
  }

  loadHistory() {
    const raw = readJsonSync(this.historyFile, []);
    if (!Array.isArray(raw)) {
      this.history = [];
      return;
    }
    const now = nowIso();
    this.history = raw
      .filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && (item.direction === 'out' || item.direction === 'in') && isTerminal(item.status))
      .slice(0, HISTORY_LIMIT)
      .map((item) => ({
        id: item.id,
        direction: item.direction,
        mode: item.mode === 'move' ? 'move' : 'copy',
        peerId: typeof item.peerId === 'string' ? item.peerId : '',
        peerName: cleanText(item.peerName, 48) || 'Unknown computer',
        status: item.status,
        totalBytes: Number.isFinite(item.totalBytes) ? Math.max(0, item.totalBytes) : 0,
        transferredBytes: Number.isFinite(item.transferredBytes) ? Math.max(0, item.transferredBytes) : 0,
        filesTotal: Number.isFinite(item.filesTotal) ? Math.max(0, item.filesTotal) : 0,
        filesDone: Number.isFinite(item.filesDone) ? Math.max(0, item.filesDone) : 0,
        speedBps: 0,
        etaSeconds: null,
        createdAt: item.createdAt || now,
        updatedAt: item.updatedAt || item.completedAt || now,
        completedAt: item.completedAt || item.updatedAt || now,
        ...(item.targetDir ? { targetDir: item.targetDir } : {}),
        ...(item.error ? { error: String(item.error) } : {}),
        ...(item.warning ? { warning: String(item.warning) } : {}),
      }));
  }

  async saveConfig() {
    try {
      await atomicWriteJson(this.configFile, this.config);
    } catch (error) {
      this.logError(error);
    }
  }

  async saveHistory() {
    try {
      await atomicWriteJson(this.historyFile, this.history);
    } catch (error) {
      this.logError(error);
    }
  }

  // ---------------------------------------------------------------------------
  // State for the renderer
  // ---------------------------------------------------------------------------

  getSelf() {
    return {
      id: this.config.deviceId,
      name: this.config.deviceName,
      platform: this.platform,
      port: this.port || this.config.port,
    };
  }

  publicConfig() {
    return {
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      receiveDir: this.config.receiveDir,
      launchAtLogin: this.config.launchAtLogin,
      preferredPort: this.config.port,
    };
  }

  networkInfo() {
    const port = this.port || this.config.port;
    const primaryIP = getPrimaryIP();
    return {
      port,
      discoveryPort: this.discoveryPort,
      primaryIP,
      addresses: getLocalIPv4s(),
      address: `${primaryIP}:${port}`,
      shareBase: `http://${primaryIP}:${port}`,
      discoveryEnabled: this.useDiscovery,
    };
  }

  getDevices() {
    const now = Date.now();
    const devices = [];
    const pairedIds = new Set();
    for (const paired of Object.values(this.config.paired)) {
      pairedIds.add(paired.id);
      const peer = this.peers.get(paired.id);
      const online = Boolean(peer && now - peer.lastSeen <= DEVICE_TTL_MS);
      devices.push({
        id: paired.id,
        name: peer?.name || paired.name,
        platform: peer?.platform || paired.platform,
        host: peer?.host || paired.host,
        port: peer?.port || paired.port,
        paired: true,
        online,
        lastSeen: peer?.lastSeen || (paired.lastSeenAt ? Date.parse(paired.lastSeenAt) : null),
      });
    }
    for (const peer of this.peers.values()) {
      if (pairedIds.has(peer.id) || now - peer.lastSeen > DEVICE_TTL_MS) continue;
      devices.push({
        id: peer.id,
        name: peer.name,
        platform: peer.platform,
        host: peer.host,
        port: peer.port,
        paired: false,
        online: true,
        lastSeen: peer.lastSeen,
      });
    }
    devices.sort((a, b) => Number(b.paired) - Number(a.paired) || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    return devices;
  }

  publicActiveList() {
    const list = [];
    for (const raw of this.active.values()) {
      if (raw._kind === 'in') list.push(raw.dto);
      else list.push(toPublicTransfer(raw));
    }
    return list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  pendingPairList() {
    const now = Date.now();
    return [...this.pendingPairs.values()]
      .filter((request) => request.status === 'pending' && request.expiresAtMs > now)
      .map((request) => ({ requestId: request.id, device: { ...request.device }, expiresAt: new Date(request.expiresAtMs).toISOString() }));
  }

  getState() {
    return {
      config: this.publicConfig(),
      network: this.networkInfo(),
      devices: this.getDevices(),
      active: this.publicActiveList(),
      history: [...this.history],
      shares: this.shares ? this.shares.list() : [],
      pendingPairs: this.pendingPairList(),
      app: {
        name: 'Peer2Share',
        version: this.version,
        platform: this.platform,
      },
    };
  }

  emit(channel, payload) {
    try {
      this.emitEvent(channel, payload);
    } catch (error) {
      this.logError(error);
    }
  }

  toast(type, title, message) {
    const payload = { type, title, message };
    this.emit('toast', payload);
    try {
      this.onNotify?.(payload);
    } catch {
      // Native notifications are best-effort.
    }
  }

  emitDevices() {
    this.emit('devices:update', this.getDevices());
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async start() {
    if (this.started) return;
    await fsp.mkdir(this.config.receiveDir, { recursive: true });
    await this.saveConfig();

    this.incoming = new IncomingManager({
      getReceiveDir: () => this.config.receiveDir,
      onUpdate: (transfer) => this.handleIncomingUpdate(transfer),
      onComplete: (transfer) => this.handleIncomingComplete(transfer),
      onAbort: (transfer, status) => this.handleIncomingAbort(transfer, status),
    });

    this.shares = new ShareManager({
      getPort: () => this.port || this.config.port,
      getDeviceName: () => this.config.deviceName,
      onChange: (list) => this.emit('shares:update', list),
    });

    this.server = new PeerServer({
      getInfo: () => ({
        app: 'Peer2Share',
        protocol: APP_PROTOCOL,
        version: this.version,
        deviceId: this.config.deviceId,
        name: this.config.deviceName,
        platform: this.platform,
        port: this.port,
      }),
      authenticate: (deviceId, token) => this.authenticateDevice(deviceId, token),
      pair: {
        create: (payload, remoteAddress) => this.createPairRequest(payload, remoteAddress),
        poll: (requestId, secret) => this.pollPairRequest(requestId, secret),
      },
      incoming: this.incoming,
      shares: this.shares,
      onError: (error) => this.logError(error),
    });

    this.port = await this.server.listen(this.config.port, '0.0.0.0', 25);
    this.started = true;
    this.shuttingDown = false;

    await this.incoming.cleanupOrphanParts().catch(() => {});

    if (this.useDiscovery) {
      this.discovery = new Discovery({
        getSelf: () => this.getSelf(),
        onDevice: (device) => this.handleDiscovery(device),
        port: this.discoveryPort,
        onError: (error) => {
          if (error && error.code !== 'EADDRINUSE') this.logError(error);
        },
      });
      this.discovery.start();
    }

    const pruneTimer = setInterval(() => this.prunePeers(), 2000);
    pruneTimer.unref?.();
    const pairTimer = setInterval(() => this.expirePairRequests(), 1000);
    pairTimer.unref?.();
    const staleTimer = setInterval(() => this.incoming?.cleanupStale().catch(() => {}), 60000);
    staleTimer.unref?.();
    this.timers = [pruneTimer, pairTimer, staleTimer];
  }

  async stop() {
    if (!this.started && !this.server) return;
    this.shuttingDown = true;
    this.started = false;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const request of this.pendingPairs.values()) {
      if (request._timer) clearTimeout(request._timer);
      if (request._cleanupTimer) clearTimeout(request._cleanupTimer);
    }
    this.pendingPairs.clear();

    const tasks = [];
    for (const raw of this.active.values()) {
      if (raw._kind === 'in') continue;
      if (!isTerminal(raw.status)) {
        raw._cancelRequested = true;
        try {
          raw._controller.abort();
        } catch {
          // Ignore abort errors during shutdown.
        }
        if (raw._task) tasks.push(raw._task);
      }
    }
    if (tasks.length > 0) {
      await Promise.race([Promise.allSettled(tasks), sleep(1500)]);
    }

    this.discovery?.stop();
    this.discovery = null;
    this.shares?.stopAll();
    const incoming = this.incoming;
    this.incoming = null;
    if (incoming) await incoming.abortAll('failed').catch(() => {});
    const server = this.server;
    this.server = null;
    if (server) await server.stop().catch(() => {});
    this.port = null;
    this.active.clear();
    // Leave shuttingDown set so late callbacks from aborted uploads stay
    // silent. start() resets it if the core is ever started again.
  }

  // ---------------------------------------------------------------------------
  // Discovery + pairing
  // ---------------------------------------------------------------------------

  handleDiscovery(device) {
    if (!device || !DEVICE_ID_PATTERN.test(device.id) || device.id === this.config.deviceId) return;
    const now = Date.now();
    const existing = this.peers.get(device.id);
    this.peers.set(device.id, { ...existing, ...device, lastSeen: now });
    const paired = this.config.paired[device.id];
    if (paired) {
      let changed = false;
      if (paired.host !== device.host) {
        paired.host = device.host;
        changed = true;
      }
      if (paired.port !== device.port) {
        paired.port = device.port;
        changed = true;
      }
      if (device.name && paired.name !== device.name) {
        paired.name = device.name;
        changed = true;
      }
      if (device.platform && paired.platform !== device.platform) {
        paired.platform = device.platform;
        changed = true;
      }
      paired.lastSeenAt = new Date(now).toISOString();
      if (changed) this.saveConfig().catch(() => {});
    }
    this.emitDevices();
  }

  prunePeers() {
    const now = Date.now();
    let changed = false;
    for (const [id, peer] of this.peers) {
      if (now - peer.lastSeen > DEVICE_TTL_MS) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) this.emitDevices();
  }

  validatePairPayload(payload) {
    if (!payload || typeof payload !== 'object') throw httpError(400, 'Invalid pairing request.');
    const id = payload.deviceId;
    if (typeof id !== 'string' || !DEVICE_ID_PATTERN.test(id)) throw httpError(400, 'Invalid device id.');
    if (id === this.config.deviceId) throw httpError(400, 'A computer cannot pair with itself.');
    const name = cleanText(payload.name, 48);
    if (!name) throw httpError(400, 'The computer name is missing.');
    const port = clampInt(payload.port, 1, 65535, 0);
    if (!port) throw httpError(400, 'The computer port is missing.');
    return { id, name, platform: normalizePlatform(payload.platform), port };
  }

  createPairRequest(payload, remoteAddress) {
    const deviceInfo = this.validatePairPayload(payload);
    this.expirePairRequests();
    let pendingCount = 0;
    for (const request of this.pendingPairs.values()) {
      if (request.status !== 'pending') continue;
      if (request.device.id === deviceInfo.id) {
        // The same computer asking again replaces its earlier request.
        this.clearPairTimer(request);
        request.status = 'expired';
      } else {
        pendingCount += 1;
      }
    }
    if (pendingCount >= 15) throw httpError(429, 'Too many pairing requests are waiting. Try again in a minute.');

    const host = String(remoteAddress || '').replace(/^::ffff:/, '');
    if (!host) throw httpError(400, 'Could not determine the requesting computer\'s address.');
    const now = Date.now();
    const id = randomToken(12);
    const secret = randomToken(24);
    const hostForConnect = host;
    const request = {
      id,
      secret,
      device: { ...deviceInfo, host: hostForConnect },
      status: 'pending',
      createdAtMs: now,
      expiresAtMs: now + PAIR_REQUEST_TTL_MS,
      token: null,
      _timer: null,
      _cleanupTimer: null,
    };
    request._timer = setTimeout(() => {
      if (request.status === 'pending') {
        request.status = 'expired';
        this.emit('pair:expired', { requestId: request.id });
      }
    }, PAIR_REQUEST_TTL_MS);
    request._timer.unref?.();
    this.pendingPairs.set(id, request);
    const dto = { requestId: id, device: { ...request.device }, expiresAt: new Date(request.expiresAtMs).toISOString() };
    this.emit('pair:request', dto);
    return { requestId: id, pollSecret: secret };
  }

  clearPairTimer(request) {
    if (request._timer) {
      clearTimeout(request._timer);
      request._timer = null;
    }
  }

  expirePairRequests() {
    const now = Date.now();
    for (const request of this.pendingPairs.values()) {
      if (request.status === 'pending' && request.expiresAtMs <= now) {
        this.clearPairTimer(request);
        request.status = 'expired';
        this.emit('pair:expired', { requestId: request.id });
      }
    }
    for (const [id, request] of this.pendingPairs) {
      if (request.status !== 'pending' && now - request.expiresAtMs > PAIR_RESOLVED_KEEP_MS) {
        this.pendingPairs.delete(id);
      }
    }
  }

  pollPairRequest(requestId, secret) {
    const request = this.pendingPairs.get(requestId);
    if (!request || typeof secret !== 'string' || !safeEqual(secret, request.secret)) {
      throw httpError(404, 'Pairing request not found.');
    }
    if (request.status === 'pending' && Date.now() > request.expiresAtMs) {
      this.clearPairTimer(request);
      request.status = 'expired';
      this.emit('pair:expired', { requestId: request.id });
    }
    if (request.status === 'accepted') {
      return {
        status: 'accepted',
        token: request.token,
        device: {
          id: request.device.id,
          name: this.config.deviceName,
          platform: this.platform,
          port: this.port,
        },
      };
    }
    return { status: request.status === 'pending' ? 'pending' : request.status === 'declined' ? 'declined' : 'expired' };
  }

  async respondPair(requestId, accept) {
    const request = this.pendingPairs.get(requestId);
    if (!request || request.status !== 'pending' || Date.now() > request.expiresAtMs) {
      throw new Error('This pairing request is no longer active.');
    }
    this.clearPairTimer(request);
    if (!accept) {
      request.status = 'declined';
      this.schedulePairCleanup(request);
      this.emit('pair:remove', { requestId });
      return { ok: true };
    }

    const token = randomToken(32);
    const now = nowIso();
    const device = request.device;
    this.config.paired[device.id] = {
      id: device.id,
      name: device.name,
      platform: device.platform,
      host: device.host,
      port: device.port,
      token,
      pairedAt: now,
      lastSeenAt: now,
    };
    await this.saveConfig();
    request.status = 'accepted';
    request.token = token;
    request.resolvedAt = Date.now();
    this.schedulePairCleanup(request);
    this.peers.set(device.id, {
      id: device.id,
      name: device.name,
      platform: device.platform,
      host: device.host,
      port: device.port,
      lastSeen: Date.now(),
    });
    this.emit('pair:remove', { requestId });
    this.emitDevices();
    this.toast('success', 'Computer paired', `${device.name} can now send files to this computer.`);
    return { ok: true };
  }

  schedulePairCleanup(request) {
    if (request._cleanupTimer) clearTimeout(request._cleanupTimer);
    request._cleanupTimer = setTimeout(() => {
      if (this.pendingPairs.get(request.id) === request) this.pendingPairs.delete(request.id);
    }, PAIR_RESOLVED_KEEP_MS);
    request._cleanupTimer.unref?.();
  }

  authenticateDevice(deviceId, token) {
    if (typeof deviceId !== 'string' || typeof token !== 'string') return null;
    const paired = this.config.paired[deviceId];
    if (!paired || !safeEqual(token, paired.token)) return null;
    paired.lastSeenAt = nowIso();
    return { id: paired.id, name: this.config.paired[deviceId].name, platform: paired.platform };
  }

  async pairWith(deviceId) {
    const device = this.getDevices().find((entry) => entry.id === deviceId);
    if (!device) throw new Error('That computer is no longer nearby. Ask them to open Peer2Share and try again.');
    if (device.paired) return device;
    if (!device.online) throw new Error(`${device.name} is offline. Make sure Peer2Share is open on that computer.`);
    if (this.outgoingPairings.has(deviceId)) throw new Error('A pairing request is already waiting for approval on that computer.');

    this.outgoingPairings.add(deviceId);
    try {
      const created = await requestJson({
        host: device.host,
        port: device.port,
        method: 'POST',
        path: '/api/v1/pair',
        timeoutMs: 8000,
        body: {
          deviceId: this.config.deviceId,
          name: this.config.deviceName,
          platform: this.platform,
          port: this.port,
        },
      });
      if (!created || typeof created.requestId !== 'string' || typeof created.pollSecret !== 'string') {
        throw new Error('That computer sent an unexpected pairing response.');
      }

      const deadline = Date.now() + PAIR_REQUEST_TTL_MS + 8000;
      let networkErrors = 0;
      while (Date.now() < deadline) {
        if (this.shuttingDown) throw new Error('Cancelled.');
        await sleep(900);
        let poll;
        try {
          poll = await requestJson({
            host: device.host,
            port: device.port,
            method: 'GET',
            path: `/api/v1/pair/${encodeURIComponent(created.requestId)}?secret=${encodeURIComponent(created.pollSecret)}`,
            timeoutMs: 5000,
          });
          networkErrors = 0;
        } catch (error) {
          if (error.status === 404) throw new Error('The pairing request expired or was cancelled. Try again.');
          networkErrors += 1;
          if (networkErrors >= 4) throw new Error(friendlyNetworkError(error.cause || error, device.name));
          continue;
        }
        const status = poll?.status;
        if (status === 'accepted') {
          if (typeof poll.token !== 'string' || !poll.token) throw new Error('The pairing response was missing a key.');
          const now = nowIso();
          this.config.paired[device.id] = {
            id: device.id,
            name: cleanText(poll.device?.name, 48) || device.name,
            platform: normalizePlatform(poll.device?.platform || device.platform),
            host: device.host,
            port: device.port,
            token: poll.token,
            pairedAt: now,
            lastSeenAt: now,
          };
          await this.saveConfig();
          this.emitDevices();
          this.toast('success', 'Computer paired', `You can now send files to ${this.config.paired[device.id].name}.`);
          return this.getDevices().find((entry) => entry.id === device.id);
        }
        if (status === 'declined') throw new Error(`${device.name} declined the pairing request.`);
        if (status === 'expired') throw new Error('The pairing request expired. Try again.');
      }
      throw new Error('The pairing request timed out. Ask the other person to accept it, then try again.');
    } catch (error) {
      if (error.status >= 500) throw new Error(errorMessage(error, 'The other computer could not start pairing.'));
      throw error;
    } finally {
      this.outgoingPairings.delete(deviceId);
    }
  }

  async connectManual(input) {
    let parsed;
    try {
      parsed = parseHostPort(input, this.config.preferredPort || DEFAULT_PORT);
    } catch (error) {
      throw new Error(error.message);
    }
    let info;
    try {
      info = await requestJson({ host: parsed.host, port: parsed.port, path: '/api/v1/info', timeoutMs: 5000 });
    } catch (error) {
      throw new Error(friendlyNetworkError(error.cause || error, 'That computer'));
    }
    if (!info || info.app !== 'Peer2Share' || info.protocol !== APP_PROTOCOL || typeof info.deviceId !== 'string' || !DEVICE_ID_PATTERN.test(info.deviceId)) {
      throw new Error('Peer2Share wasn\'t found at that address.');
    }
    if (info.deviceId === this.config.deviceId) throw new Error('That address belongs to this computer.');
    const devicePort = Number(info.port);
    const device = {
      id: info.deviceId,
      name: cleanText(info.name, 48) || 'Peer2Share computer',
      platform: normalizePlatform(info.platform),
      host: parsed.host,
      port: Number.isInteger(devicePort) && devicePort >= 1 && devicePort <= 65535 ? devicePort : parsed.port,
      lastSeen: Date.now(),
    };
    this.peers.set(device.id, device);
    const paired = this.config.paired[device.id];
    if (paired) {
      paired.host = device.host;
      paired.port = device.port;
      paired.name = device.name;
      paired.platform = device.platform;
      await this.saveConfig();
    }
    this.emitDevices();
    return this.getDevices().find((entry) => entry.id === device.id);
  }

  async forgetDevice(deviceId) {
    if (!deviceId || !this.config.paired[deviceId]) throw new Error('That computer is not paired.');
    const name = this.config.paired[deviceId].name;
    delete this.config.paired[deviceId];
    await this.saveConfig();
    this.emitDevices();
    return { ok: true, name };
  }

  async updateSettings({ deviceName }) {
    const name = cleanText(deviceName, 40);
    if (!name) throw new Error('Enter a name for this computer.');
    this.config.deviceName = name;
    await this.saveConfig();
    this.discovery?.announce();
    this.emitDevices();
    const config = this.publicConfig();
    this.emit('config:update', config);
    return config;
  }

  async setLaunchAtLogin(enabled) {
    this.config.launchAtLogin = enabled === true;
    await this.saveConfig();
    const config = this.publicConfig();
    this.emit('config:update', config);
    return config;
  }

  async setReceiveDir(dir) {
    if (typeof dir !== 'string' || !dir.trim()) throw new Error('Choose a folder.');
    const resolved = path.resolve(dir);
    try {
      await fsp.mkdir(resolved, { recursive: true });
    } catch (error) {
      throw new Error(`That folder can't be used: ${error.message}`);
    }
    this.config.receiveDir = resolved;
    await this.saveConfig();
    const config = this.publicConfig();
    this.emit('config:update', config);
    return config;
  }

  async clearHistory() {
    this.history = [];
    await this.saveHistory();
    this.emit('history:update', []);
    return { ok: true };
  }

  /**
   * Used by the renderer to preview a dropped/picked selection without
   * building the full manifest twice.
   */
  async inspectPaths(paths) {
    const selection = await scanSelection(paths);
    return {
      items: selection.items,
      totalBytes: selection.totalBytes,
      fileCount: selection.fileCount,
      dirCount: selection.dirCount,
    };
  }

  async inspectSharePaths(paths) {
    const unique = dedupeRoots(paths).slice(0, 65);
    const items = [];
    for (const sourcePath of unique) {
      try {
        const stats = await fsp.lstat(sourcePath);
        const isDir = stats.isDirectory();
        items.push({
          path: sourcePath,
          name: path.basename(sourcePath),
          isDir,
          size: isDir ? null : stats.size,
          fileCount: isDir ? null : 1,
        });
      } catch {
        // Ignore paths that disappeared between drop and inspection.
      }
    }
    return { items };
  }

  // ---------------------------------------------------------------------------
  // Sharing
  // ---------------------------------------------------------------------------

  async createShare({ paths, expiresInMinutes }) {
    if (!this.shares) throw new Error('The sharing service is not running.');
    return this.shares.create({ paths, expiresInMinutes });
  }

  async stopShare(id) {
    if (!this.shares) return false;
    const stopped = this.shares.stop(id);
    if (!stopped) throw new Error('That share link has already ended.');
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // Incoming transfer callbacks
  // ---------------------------------------------------------------------------

  incomingPublic(transfer) {
    const raw = {
      id: transfer.id,
      direction: 'in',
      mode: transfer.mode,
      peerId: transfer.senderId,
      peerName: transfer.senderName,
      status: transfer.status,
      totalBytes: transfer.totalBytes,
      transferredBytes: transfer.receivedBytes,
      filesTotal: transfer.filesTotal,
      filesDone: transfer.filesDone,
      currentFile: transfer.currentFile || undefined,
      createdAt: transfer.createdAt,
      updatedAt: transfer.updatedAt,
      completedAt: transfer.completedAt,
      targetDir: transfer.receiveDir,
      _speedInfo: transfer._speedInfo,
    };
    const dto = toPublicTransfer(raw);
    transfer._speedInfo = raw._speedInfo;
    return dto;
  }

  handleIncomingUpdate(transfer) {
    if (this.shuttingDown) return;
    const dto = this.incomingPublic(transfer);
    this.active.set(dto.id, { _kind: 'in', dto });
    this.emit('transfer:update', dto);
  }

  handleIncomingComplete(transfer) {
    const dto = this.incomingPublic(transfer);
    this.active.delete(transfer.id);
    if (this.shuttingDown) return;
    dto.status = 'completed';
    dto.completedAt = transfer.completedAt || nowIso();
    this.history.unshift(dto);
    if (this.history.length > HISTORY_LIMIT) this.history.length = HISTORY_LIMIT;
    this.emit('transfer:update', dto);
    this.saveHistory();
    const label = dto.mode === 'move' ? 'moved here' : 'received';
    this.toast('success', 'Files received', `${this.filesLabel(dto.filesTotal)} ${label} from ${dto.peerName}.`);
  }

  handleIncomingAbort(transfer, status) {
    this.active.delete(transfer.id);
    if (this.shuttingDown) return;
    this.emit('transfer:remove', { id: transfer.id });
    void status;
  }

  filesLabel(count) {
    return `${count.toLocaleString('en-US')} file${count === 1 ? '' : 's'}`;
  }

  // ---------------------------------------------------------------------------
  // Outgoing transfer
  // ---------------------------------------------------------------------------

  async sendFiles({ deviceId, mode, paths }) {
    if (mode !== 'copy' && mode !== 'move') throw new Error('Choose whether to copy or move the files.');
    const paired = this.config.paired[deviceId];
    if (!paired) throw new Error('Pair this computer with the destination first.');
    const live = this.peers.get(deviceId);
    const device = {
      id: deviceId,
      name: live?.name || paired.name,
      host: live?.host || paired.host,
      port: live?.port || paired.port,
      token: paired.token,
    };

    const selection = await scanSelection(paths);

    const raw = {
      _kind: 'out',
      id: randomToken(12),
      direction: 'out',
      mode,
      peerId: device.id,
      peerName: device.name,
      status: 'preparing',
      totalBytes: selection.totalBytes,
      transferredBytes: 0,
      filesTotal: selection.fileCount,
      filesDone: 0,
      currentFile: null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      targetDir: null,
      error: undefined,
      warning: undefined,
      _controller: new AbortController(),
      _cancelRequested: false,
      _lastEmit: 0,
      _task: null,
    };
    this.active.set(raw.id, raw);
    this.emitOutgoing(raw, true);

    const task = this.runOutgoing(raw, device, selection);
    raw._task = task;
    this.outgoingTasks.add(task);
    task
      .catch((error) => this.logError(error))
      .finally(() => this.outgoingTasks.delete(task));
    return toPublicTransfer(raw);
  }

  emitOutgoing(raw, force = false) {
    if (raw._finished) return;
    const now = Date.now();
    if (!force && now - (raw._lastEmit || 0) < 110) return;
    raw._lastEmit = now;
    raw.updatedAt = nowIso();
    this.emit('transfer:update', toPublicTransfer(raw));
  }

  async runOutgoing(raw, device, selection) {
    const controller = raw._controller;
    const ownId = this.config.deviceId;
    const authHeaders = () => ({
      Authorization: `Bearer ${device.token}`,
      'X-Device-Id': ownId,
    });
    let transferId = null;
    let progress = 0;

    try {
      if (raw._cancelRequested) {
        const cancelled = new Error('Transfer cancelled.');
        cancelled.code = 'ABORT_ERR';
        throw cancelled;
      }

      const created = await requestJson({
        host: device.host,
        port: device.port,
        method: 'POST',
        path: '/api/v1/transfers',
        headers: authHeaders(),
        body: { mode: raw.mode, manifest: selection.manifest },
        timeoutMs: 20000,
      });
      if (!created || typeof created.transferId !== 'string') throw new Error('The other computer sent an unexpected response.');
      transferId = created.transferId;

      if (raw._cancelRequested) {
        const cancelled = new Error('Transfer cancelled.');
        cancelled.code = 'ABORT_ERR';
        throw cancelled;
      }

      raw.status = 'transferring';
      this.emitOutgoing(raw, true);

      const rootMap = new Map(selection.topLevels.map((top) => [top.manifestRoot, top.sourcePath]));
      for (let index = 0; index < selection.manifest.length; index += 1) {
        const entry = selection.manifest[index];
        if (entry.isDirectory) continue;
        if (raw._cancelRequested) {
          const cancelled = new Error('Transfer cancelled.');
          cancelled.code = 'ABORT_ERR';
          throw cancelled;
        }
        const [rootName, ...rest] = entry.relativePath.split('/');
        const rootPath = rootMap.get(rootName);
        if (!rootPath) throw new Error(`Could not locate "${entry.relativePath}" on this computer.`);
        const filePath = rest.length ? path.join(rootPath, ...rest) : rootPath;

        raw.currentFile = entry.relativePath;
        raw._fileStartBytes = progress;
        this.emitOutgoing(raw, true);

        await uploadFile({
          host: device.host,
          port: device.port,
          token: device.token,
          deviceId: ownId,
          transferId,
          index,
          filePath,
          size: entry.size,
          signal: controller.signal,
          onBytes: (delta) => {
            progress = raw._fileStartBytes + delta;
            raw.transferredBytes = progress;
            this.emitOutgoing(raw, false);
          },
        });

        progress = raw._fileStartBytes + entry.size;
        raw.transferredBytes = progress;
        raw.filesDone += 1;
        this.emitOutgoing(raw, true);
      }

      raw.status = 'completing';
      raw.currentFile = null;
      this.emitOutgoing(raw, true);

      const completed = await requestJson({
        host: device.host,
        port: device.port,
        method: 'POST',
        path: `/api/v1/transfers/${encodeURIComponent(transferId)}/complete`,
        headers: authHeaders(),
        timeoutMs: 30000,
      });
      raw.targetDir = completed?.targetDir || null;

      if (raw.mode === 'move') {
        const warnings = [];
        for (const top of selection.topLevels) {
          try {
            await fsp.rm(top.sourcePath, { recursive: true, force: true });
          } catch (error) {
            warnings.push(`${path.basename(top.sourcePath)}: ${errorMessage(error)}`);
          }
        }
        if (warnings.length > 0) {
          raw.warning = `Files were delivered, but some originals could not be removed (${warnings.join('; ')}).`;
        }
      }

      raw.status = 'completed';
      raw.transferredBytes = raw.totalBytes;
      raw.filesDone = raw.filesTotal;
      raw.completedAt = nowIso();
      await this.finishOutgoing(raw);
    } catch (error) {
      if (transferId) {
        try {
          await requestJson({
            host: device.host,
            port: device.port,
            method: 'POST',
            path: `/api/v1/transfers/${encodeURIComponent(transferId)}/abort`,
            headers: authHeaders(),
            timeoutMs: 5000,
          });
        } catch {
          // The receiver may already have completed, timed out, or gone away.
        }
      }
      const cancelled = raw._cancelRequested || error?.name === 'AbortError' || error?.code === 'ABORT_ERR' || error?.code === 'ABORTED' || error?.message === 'Transfer cancelled.';
      if (cancelled) {
        raw.status = 'cancelled';
        raw.error = undefined;
      } else {
        raw.status = 'failed';
        raw.error = errorMessage(error, 'The transfer failed.');
      }
      raw.currentFile = null;
      raw.completedAt = nowIso();
      await this.finishOutgoing(raw);
    }
  }

  async finishOutgoing(raw) {
    if (raw._finished) return;
    raw._finished = true;
    raw.updatedAt = nowIso();
    const dto = toPublicTransfer(raw);
    this.active.delete(raw.id);
    if (this.shuttingDown) return;

    this.history.unshift(dto);
    if (this.history.length > HISTORY_LIMIT) this.history.length = HISTORY_LIMIT;
    await this.saveHistory();
    this.emit('transfer:update', dto);

    if (dto.status === 'completed') {
      if (dto.warning) this.toast('warning', 'Transfer finished with a warning', dto.warning);
      else this.toast('success', dto.mode === 'move' ? 'Files moved' : 'Files sent', `${this.filesLabel(dto.filesTotal)} to ${dto.peerName}.`);
    } else if (dto.status === 'cancelled') {
      this.toast('info', 'Transfer cancelled', `The transfer to ${dto.peerName} was cancelled.`);
    } else {
      this.toast('error', 'Transfer failed', dto.error || `Couldn't send files to ${dto.peerName}.`);
    }
  }

  cancelTransfer(id) {
    const raw = this.active.get(id);
    if (!raw || raw._kind === 'in') throw new Error('Only an outgoing transfer can be cancelled.');
    if (raw._finished || isTerminal(raw.status)) throw new Error('This transfer has already finished.');
    if (raw.status === 'completing') throw new Error('This transfer is already finishing up.');
    if (raw.status === 'cancelling') return { ok: true };
    raw._cancelRequested = true;
    raw.status = 'cancelling';
    this.emitOutgoing(raw, true);
    try {
      raw._controller.abort();
    } catch {
      // Ignore — the running task will notice the flag.
    }
    return { ok: true };
  }
}

module.exports = { Peer2ShareCore, APP_PROTOCOL, DEVICE_TTL_MS };
