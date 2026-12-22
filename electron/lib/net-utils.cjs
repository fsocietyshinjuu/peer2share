'use strict';

const os = require('node:os');

const DISCOVERY_PORT = 47801;
const DEFAULT_PORT = 47800;

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0);
}

function intToIpv4(int) {
  return [24, 16, 8, 0].map((shift) => (int >>> shift) & 255).join('.');
}

function ipScore(ip) {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const second = Number(ip.split('.')[1]);
  if (ip.startsWith('172.') && second >= 16 && second <= 31) return 2;
  if (ip.startsWith('169.254.')) return 6;
  if (ip.startsWith('100.')) return 5;
  return 3;
}

function getLocalIPv4s() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (!addresses.includes(entry.address)) addresses.push(entry.address);
    }
  }
  return addresses.sort((a, b) => ipScore(a) - ipScore(b) || a.localeCompare(b));
}

function getPrimaryIP() {
  return getLocalIPv4s()[0] || '127.0.0.1';
}

function getBroadcastAddresses() {
  const result = new Set(['255.255.255.255']);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const ipInt = ipv4ToInt(entry.address);
      const maskInt = ipv4ToInt(entry.netmask);
      if (ipInt === null || maskInt === null) continue;
      const broadcast = (ipInt | (~maskInt >>> 0)) >>> 0;
      if (broadcast !== ipInt && broadcast !== 0) result.add(intToIpv4(broadcast));
    }
  }
  return [...result];
}

/**
 * Accepts "192.168.1.20", "192.168.1.20:47800",
 * "http://192.168.1.20:47800/" or a LAN hostname.
 */
function parseHostPort(input, defaultPort = DEFAULT_PORT) {
  if (typeof input !== 'string') throw new Error('Enter the other computer\'s address.');
  let value = input.trim();
  if (!value) throw new Error('Enter the other computer\'s address.');
  value = value.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (/[/\\@?#\s]/.test(value)) throw new Error('Enter an address like 192.168.1.20:47800');

  let host = value;
  let port = defaultPort;
  if (value.startsWith('[')) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(value);
    if (!match) throw new Error('Enter an address like 192.168.1.20:47800');
    host = match[1];
    if (match[2]) port = Number(match[2]);
  } else {
    const parts = value.split(':');
    if (parts.length > 2) throw new Error('Enter an address like 192.168.1.20:47800');
    host = parts[0];
    if (parts[1] !== undefined) {
      if (!/^\d+$/.test(parts[1])) throw new Error('The port must be a number.');
      port = Number(parts[1]);
    }
  }
  host = host.trim();
  if (!host || host.length > 253 || !/^[a-zA-Z0-9.\-:[\]]+$/.test(host)) {
    throw new Error('Enter an address like 192.168.1.20:47800');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The port must be between 1 and 65535.');
  return { host, port };
}

function formatAddress(host, port) {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}

module.exports = {
  DEFAULT_PORT,
  DISCOVERY_PORT,
  formatAddress,
  getBroadcastAddresses,
  getLocalIPv4s,
  getPrimaryIP,
  ipScore,
  ipv4ToInt,
  intToIpv4,
  parseHostPort,
};
