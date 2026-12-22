/// <reference types="vite/client" />

export type ViewId = 'send' | 'share' | 'activity' | 'devices' | 'settings';
export type TransferMode = 'copy' | 'move';
export type ToastType = 'success' | 'error' | 'info' | 'warning';

export type TransferStatus =
  | 'preparing'
  | 'transferring'
  | 'completing'
  | 'cancelling'
  | 'receiving'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'declined'
  | 'waiting';

export type DeviceKind = 'computer' | 'mobile';

export interface Device {
  id: string;
  name: string;
  platform: string;
  host: string;
  port: number;
  paired: boolean;
  online: boolean;
  lastSeen: number | null;
  kind?: DeviceKind;
}

export interface MobileInfo {
  baseUrl: string;
  qrDataUrl: string | null;
  localOnly: boolean;
}

export interface TransferDto {
  id: string;
  direction: 'out' | 'in';
  mode: TransferMode;
  peerId: string;
  peerName: string;
  status: TransferStatus;
  totalBytes: number;
  transferredBytes: number;
  filesTotal: number;
  filesDone: number;
  currentFile?: string;
  speedBps: number;
  etaSeconds: number | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  targetDir?: string;
  error?: string;
  warning?: string;
}

export interface SelectionItem {
  path: string;
  name: string;
  isDir: boolean;
  size: number;
  fileCount: number;
  dirCount?: number;
}

export interface SelectionInspection {
  items: SelectionItem[];
  totalBytes: number;
  fileCount: number;
  dirCount: number;
}

export interface ShareInspection {
  items: Array<{
    path: string;
    name: string;
    isDir: boolean;
    size: number | null;
    fileCount: number | null;
  }>;
}

export interface ShareItem {
  name: string;
  isDir: boolean;
  size: number;
  fileCount: number;
}

export interface ShareDto {
  id: string;
  token: string;
  url: string;
  name: string;
  items: ShareItem[];
  totalBytes: number;
  fileCount: number;
  createdAt: string;
  expiresAt: string;
  qrDataUrl: string | null;
}

export interface PendingPair {
  requestId: string;
  device: {
    id: string;
    name: string;
    platform: string;
    host: string;
    port: number;
  };
  expiresAt: string;
}

export interface ConfigState {
  deviceId: string;
  deviceName: string;
  receiveDir: string;
  launchAtLogin: boolean;
  preferredPort: number;
}

export interface NetworkState {
  port: number;
  discoveryPort: number;
  primaryIP: string;
  addresses: string[];
  address: string;
  shareBase: string;
  discoveryEnabled: boolean;
}

export interface AppState {
  config: ConfigState;
  network: NetworkState;
  devices: Device[];
  active: TransferDto[];
  history: TransferDto[];
  shares: ShareDto[];
  pendingPairs: PendingPair[];
  app: {
    name: string;
    version: string;
    platform: string;
  };
  mobile: MobileInfo;
}

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  message: string;
}

export interface SendPayload {
  deviceId: string;
  mode: TransferMode;
  paths: string[];
}

export interface Peer2ShareApi {
  getState(): Promise<AppState>;
  pickFiles(): Promise<SelectionInspection | null>;
  pickFolders(): Promise<SelectionInspection | null>;
  inspectPaths(paths: string[]): Promise<SelectionInspection>;
  inspectSharePaths(paths: string[]): Promise<ShareInspection>;
  getPathForFile(file: File): string;
  sendFiles(payload: SendPayload): Promise<TransferDto>;
  cancelTransfer(id: string): Promise<{ ok: boolean }>;
  clearHistory(): Promise<{ ok: boolean }>;
  connectManual(input: string): Promise<Device>;
  pairWith(deviceId: string): Promise<Device>;
  respondPair(requestId: string, accept: boolean): Promise<{ ok: boolean }>;
  forgetDevice(deviceId: string): Promise<{ ok: boolean; name: string }>;
  renameDevice(deviceName: string): Promise<ConfigState>;
  announceDiscovery(): Promise<{ ok: boolean }>;
  createShare(payload: { paths: string[]; expiresInMinutes: number }): Promise<ShareDto>;
  stopShare(id: string): Promise<{ ok: boolean }>;
  pickReceiveDir(): Promise<ConfigState | null>;
  openReceiveDir(): Promise<{ ok: boolean }>;
  showInFolder(targetPath: string): Promise<{ ok: boolean }>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  setLaunchAtLogin(enabled: boolean): Promise<ConfigState>;
  copyText(text: string): void;
  rotateMobileKey(): Promise<MobileInfo>;
  on(channel: string, callback: (payload: any) => void): () => void;
}

declare global {
  interface Window {
    peer2share: Peer2ShareApi;
  }
}
