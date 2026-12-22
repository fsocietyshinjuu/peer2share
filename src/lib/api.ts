import type { Peer2ShareApi, TransferDto, TransferStatus } from '../types';

export const api: Peer2ShareApi = window.peer2share;

const TERMINAL: TransferStatus[] = ['completed', 'failed', 'cancelled', 'declined'];

export function isTerminalStatus(status: TransferStatus): boolean {
  return TERMINAL.includes(status);
}

export function isActiveTransfer(transfer: TransferDto): boolean {
  return !isTerminalStatus(transfer.status);
}

/** Electron prefixes rejected invoke errors with the channel name. */
export function friendlyError(error: unknown): string {
  let message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'Something went wrong.';
  message = message.replace(/^Error invoking remote method '[^']+':\s*/i, '');
  message = message.replace(/^(Error|UnhandledPromiseRejection):\s*/i, '');
  return message.trim() || 'Something went wrong.';
}
