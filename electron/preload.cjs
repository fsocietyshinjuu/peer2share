'use strict';

const { clipboard, contextBridge, ipcRenderer, webUtils } = require('electron');

const EVENT_CHANNELS = new Set([
  'config:update',
  'devices:update',
  'history:update',
  'pair:expired',
  'pair:remove',
  'pair:request',
  'shares:update',
  'toast',
  'transfer:remove',
  'transfer:update',
]);

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('peer2share', {
  getState: () => invoke('app:getState'),

  // Picking and drag/drop helpers
  pickFiles: () => invoke('dialog:pickFiles'),
  pickFolders: () => invoke('dialog:pickFolders'),
  inspectPaths: (paths) => invoke('paths:inspect', paths),
  inspectSharePaths: (paths) => invoke('paths:inspectShare', paths),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  // Transfers
  sendFiles: (payload) => invoke('transfer:send', payload),
  cancelTransfer: (id) => invoke('transfer:cancel', id),
  clearHistory: () => invoke('history:clear'),

  // Devices and pairing
  connectManual: (input) => invoke('device:connect', input),
  pairWith: (deviceId) => invoke('pair:with', deviceId),
  respondPair: (requestId, accept) => invoke('pair:respond', requestId, accept),
  forgetDevice: (deviceId) => invoke('device:forget', deviceId),
  renameDevice: (deviceName) => invoke('device:rename', deviceName),
  announceDiscovery: () => invoke('discovery:announce'),

  // Sharing
  createShare: (payload) => invoke('share:create', payload),
  stopShare: (id) => invoke('share:stop', id),

  // Settings and shell helpers
  pickReceiveDir: () => invoke('dialog:pickReceiveDir'),
  openReceiveDir: () => invoke('app:openReceiveDir'),
  showInFolder: (targetPath) => invoke('shell:showItemInFolder', targetPath),
  openExternal: (url) => invoke('app:openExternal', url),
  setLaunchAtLogin: (enabled) => invoke('app:setLaunchAtLogin', enabled === true),
  copyText: (text) => clipboard.writeText(String(text)),

  on: (channel, callback) => {
    if (!EVENT_CHANNELS.has(channel) || typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
});
