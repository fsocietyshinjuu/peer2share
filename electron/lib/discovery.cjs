'use strict';

const dgram = require('node:dgram');
const { DISCOVERY_PORT, getBroadcastAddresses } = require('./net-utils.cjs');
const { cleanText } = require('./util.cjs');

const MAGIC = 'peer2share-discovery';

class Discovery {
  constructor({ getSelf, onDevice, port = DISCOVERY_PORT, intervalMs = 2500, ttlMs = 11000, onError }) {
    this.getSelf = getSelf;
    this.onDevice = onDevice;
    this.port = port;
    this.intervalMs = intervalMs;
    this.ttlMs = ttlMs;
    this.onError = onError || (() => {});
    this.socket = null;
    this.announceTimer = null;
    this.bound = false;
    this.stopped = false;
  }

  start() {
    if (this.socket) return;
    this.stopped = false;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = socket;

    socket.on('error', (error) => {
      this.onError(error);
      if (!this.bound) this.stop();
    });
    socket.on('message', (buffer, rinfo) => {
      if (buffer.length > 4096) return;
      let message;
      try {
        message = JSON.parse(buffer.toString('utf8'));
      } catch {
        return;
      }
      if (!message || message.magic !== MAGIC || message.v !== 1) return;
      const self = this.getSelf();
      if (typeof message.deviceId !== 'string' || !message.deviceId || message.deviceId === self.id) return;
      const port = Number(message.port);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;
      const name = cleanText(message.name, 48);
      if (!name) return;
      this.onDevice({
        id: message.deviceId.slice(0, 64),
        name,
        platform: cleanText(message.platform, 24) || 'unknown',
        port,
        host: rinfo.address,
        lastSeen: Date.now(),
      });
    });

    socket.bind(this.port, '0.0.0.0', () => {
      if (this.stopped) return;
      this.bound = true;
      try {
        socket.setBroadcast(true);
      } catch (error) {
        this.onError(error);
      }
      this.announce();
      this.announceTimer = setInterval(() => this.announce(), this.intervalMs);
      this.announceTimer.unref?.();
    });
  }

  announce() {
    if (!this.socket || !this.bound || this.stopped) return;
    const self = this.getSelf();
    const payload = Buffer.from(JSON.stringify({
      magic: MAGIC,
      v: 1,
      deviceId: self.id,
      name: self.name,
      platform: self.platform,
      port: self.port,
    }));
    for (const address of getBroadcastAddresses()) {
      this.socket.send(payload, 0, payload.length, this.port, address, () => {});
    }
  }

  stop() {
    this.stopped = true;
    this.bound = false;
    if (this.announceTimer) {
      clearInterval(this.announceTimer);
      this.announceTimer = null;
    }
    if (this.socket) {
      const socket = this.socket;
      this.socket = null;
      try {
        socket.close();
      } catch {
        // Socket may already be closed after a bind error.
      }
    }
  }
}

module.exports = { Discovery, DISCOVERY_MAGIC: MAGIC };
