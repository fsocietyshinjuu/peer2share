import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronRight,
  LoaderCircle,
  Monitor,
  RefreshCw,
  Send,
  Settings2,
  Share2,
} from 'lucide-react';
import type {
  AppState,
  ConfigState,
  Device,
  PendingPair,
  SelectionInspection,
  ShareDto,
  ToastMessage,
  ToastType,
  TransferDto,
  TransferMode,
  ViewId,
} from './types';
import { api, friendlyError, isTerminalStatus } from './lib/api';
import { pluralize } from './lib/format';
import type { PickedFile } from './components/FilePicker';
import Logo from './components/Logo';
import DeviceGlyph from './components/DeviceGlyph';
import Toasts from './components/Toasts';
import PairModal from './components/PairModal';
import SendView from './views/SendView';
import ShareView from './views/ShareView';
import ActivityView from './views/ActivityView';
import DevicesView from './views/DevicesView';
import SettingsView from './views/SettingsView';

const VALID_VIEWS: ViewId[] = ['send', 'share', 'activity', 'devices', 'settings'];

function initialView(): ViewId {
  const hash = window.location.hash.replace(/^#\/?/, '') as ViewId;
  return VALID_VIEWS.includes(hash) ? hash : 'send';
}

function mergeItems(current: PickedFile[], additions: PickedFile[]): PickedFile[] {
  const map = new Map(current.map((item) => [item.path, item]));
  for (const item of additions) {
    if (!map.has(item.path)) map.set(item.path, item);
  }
  return [...map.values()];
}

function toPicked(items: Array<{ path: string; name: string; isDir: boolean; size?: number | null; fileCount?: number | null }>): PickedFile[] {
  return items.map((item) => ({
    path: item.path,
    name: item.name,
    isDir: item.isDir,
    size: item.size ?? null,
    fileCount: item.fileCount ?? null,
  }));
}

let toastSequence = 0;

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [view, setView] = useState<ViewId>(initialView);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [incomingPairs, setIncomingPairs] = useState<PendingPair[]>([]);
  const [sendItems, setSendItems] = useState<PickedFile[]>([]);
  const [shareItems, setShareItems] = useState<PickedFile[]>([]);
  const toastTimers = useRef<Map<string, number>>(new Map());
  const mainRef = useRef<HTMLElement>(null);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id);
    if (timer) window.clearTimeout(timer);
    toastTimers.current.delete(id);
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const addToast = useCallback((type: ToastType, title: string, message = '') => {
    const id = `toast-${Date.now()}-${(toastSequence += 1)}`;
    setToasts((previous) => [...previous.slice(-3), { id, type, title, message }]);
    const timer = window.setTimeout(() => {
      toastTimers.current.delete(id);
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, 5200);
    toastTimers.current.set(id, timer);
  }, []);

  // Clear any pending dismiss timers when the app unmounts.
  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Subscribe to live events from the main process once.
  useEffect(() => {
    let cancelled = false;
    const subscriptions = [
      api.on('toast', (payload: { type?: ToastType; title?: string; message?: string }) => {
        addToast(payload?.type || 'info', payload?.title || 'Peer2Share', payload?.message || '');
      }),
      api.on('devices:update', (devices: Device[]) => {
        setState((previous) => (previous ? { ...previous, devices } : previous));
      }),
      api.on('shares:update', (shares: ShareDto[]) => {
        setState((previous) => (previous ? { ...previous, shares } : previous));
      }),
      api.on('config:update', (config: ConfigState) => {
        setState((previous) => (previous ? { ...previous, config } : previous));
      }),
      api.on('history:update', (history: TransferDto[]) => {
        setState((previous) => (previous ? { ...previous, history } : previous));
      }),
      api.on('transfer:update', (transfer: TransferDto) => {
        setState((previous) => {
          if (!previous) return previous;
          const terminal = isTerminalStatus(transfer.status);
          const others = previous.active.filter((item) => item.id !== transfer.id);
          const active = terminal ? others : [...others, transfer].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          let history = previous.history;
          if (terminal) {
            const exists = history.some((item) => item.id === transfer.id);
            history = exists ? history.map((item) => (item.id === transfer.id ? transfer : item)) : [transfer, ...history].slice(0, 200);
          }
          return { ...previous, active, history };
        });
      }),
      api.on('transfer:remove', (payload: { id: string }) => {
        setState((previous) => (previous ? { ...previous, active: previous.active.filter((item) => item.id !== payload.id) } : previous));
      }),
      api.on('pair:request', (request: PendingPair) => {
        setIncomingPairs((previous) => (previous.some((item) => item.requestId === request.requestId) ? previous : [...previous, request]));
      }),
      api.on('pair:expired', (payload: { requestId: string }) => {
        setIncomingPairs((previous) => previous.filter((item) => item.requestId !== payload.requestId));
      }),
      api.on('pair:remove', (payload: { requestId: string }) => {
        setIncomingPairs((previous) => previous.filter((item) => item.requestId !== payload.requestId));
      }),
    ];

    api
      .getState()
      .then((initial) => {
        if (cancelled) return;
        setState(initial);
        setIncomingPairs((previous) => {
          const merged = [...initial.pendingPairs];
          for (const item of previous) {
            if (!merged.some((pair) => pair.requestId === item.requestId)) merged.push(item);
          }
          return merged;
        });
      })
      .catch((error) => {
        if (!cancelled) setBootError(friendlyError(error));
      });

    return () => {
      cancelled = true;
      subscriptions.forEach((unsubscribe) => unsubscribe());
    };
  }, [addToast]);

  // Dropping a file outside a picker should never navigate the window.
  useEffect(() => {
    const preventFileDrop = (event: DragEvent) => {
      if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', preventFileDrop);
    window.addEventListener('drop', preventFileDrop);
    return () => {
      window.removeEventListener('dragover', preventFileDrop);
      window.removeEventListener('drop', preventFileDrop);
    };
  }, []);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [view]);

  const navigate = useCallback((next: ViewId) => {
    setView(next);
    try {
      window.history.replaceState(null, '', `#${next}`);
    } catch {
      // Hash updates are cosmetic; navigation still works without them.
    }
  }, []);

  const addSendPaths = useCallback(async (paths: string[]) => {
    try {
      const inspection: SelectionInspection = await api.inspectPaths(paths);
      if (inspection.items.length === 0) throw new Error('No files or folders were added.');
      setSendItems((previous) => mergeItems(previous, toPicked(inspection.items)));
    } catch (error) {
      addToast('error', 'Couldn\'t add items', friendlyError(error));
    }
  }, [addToast]);

  const addSharePaths = useCallback(async (paths: string[]) => {
    try {
      const inspection = await api.inspectSharePaths(paths);
      if (inspection.items.length === 0) throw new Error('No files or folders were added.');
      setShareItems((previous) => mergeItems(previous, toPicked(inspection.items)));
    } catch (error) {
      addToast('error', 'Couldn\'t add items', friendlyError(error));
    }
  }, [addToast]);

  const browse = useCallback(async (target: 'send' | 'share', kind: 'files' | 'folders') => {
    try {
      const inspection = kind === 'files' ? await api.pickFiles() : await api.pickFolders();
      if (!inspection) return;
      if (inspection.items.length === 0) throw new Error('No files or folders were added.');
      const picked = toPicked(inspection.items);
      if (target === 'send') setSendItems((previous) => mergeItems(previous, picked));
      else setShareItems((previous) => mergeItems(previous, picked));
    } catch (error) {
      addToast('error', 'Couldn\'t add items', friendlyError(error));
    }
  }, [addToast]);

  const notify = useCallback((type: ToastType, title: string, message?: string) => {
    addToast(type, title, message || '');
  }, [addToast]);

  const handleSend = async (payload: { deviceId: string; mode: TransferMode; paths: string[] }): Promise<boolean> => {
    try {
      const transfer = await api.sendFiles(payload);
      setSendItems([]);
      navigate('activity');
      void transfer;
      return true;
    } catch (error) {
      addToast('error', 'Couldn\'t start the transfer', friendlyError(error));
      return false;
    }
  };

  const handleCreateShare = async (expiresInMinutes: number): Promise<boolean> => {
    if (shareItems.length === 0) return false;
    try {
      await api.createShare({ paths: shareItems.map((item) => item.path), expiresInMinutes });
      setShareItems([]);
      addToast('success', 'Share link ready', 'Copy the link or show the QR code to someone on your network.');
      return true;
    } catch (error) {
      addToast('error', 'Couldn\'t create the link', friendlyError(error));
      return false;
    }
  };

  const handleStopShare = async (id: string) => {
    try {
      await api.stopShare(id);
      addToast('info', 'Link stopped', 'The share link no longer works.');
    } catch (error) {
      addToast('error', 'Couldn\'t stop the link', friendlyError(error));
    }
  };

  const handleCancel = async (id: string) => {
    try {
      await api.cancelTransfer(id);
    } catch (error) {
      addToast('error', 'Couldn\'t cancel the transfer', friendlyError(error));
    }
  };

  const handleClearHistory = async () => {
    await api.clearHistory();
    setState((previous) => (previous ? { ...previous, history: [] } : previous));
  };

  const handleOpenReceiveDir = async () => {
    try {
      await api.openReceiveDir();
    } catch (error) {
      addToast('error', 'Couldn\'t open the receive folder', friendlyError(error));
    }
  };

  const handleShowInFolder = async (targetPath: string) => {
    try {
      await api.showInFolder(targetPath);
    } catch (error) {
      addToast('error', 'Couldn\'t open that folder', friendlyError(error));
    }
  };

  const handlePairRespond = async (accept: boolean) => {
    const request = incomingPairs[0];
    if (!request) return;
    try {
      await api.respondPair(request.requestId, accept);
    } catch (error) {
      addToast('error', accept ? 'Couldn\'t accept the pairing' : 'Couldn\'t decline the pairing', friendlyError(error));
    } finally {
      setIncomingPairs((previous) => previous.filter((item) => item.requestId !== request.requestId));
    }
  };

  if (bootError) {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <Logo size={54} />
          <h1>Peer2Share couldn&apos;t start</h1>
          <p>{bootError}</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Try again
          </button>
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="boot-screen">
        <Logo size={58} />
        <div className="boot-loading">
          <LoaderCircle size={18} className="spin" />
          <span>Starting Peer2Share…</span>
        </div>
      </div>
    );
  }

  const activeCount = state.active.length;
  const pairedOnline = state.devices.filter((device) => device.paired && device.online).length;
  const platform = state.app.platform;

  return (
    <div className="app" data-platform={platform}>
      <header className="titlebar">
        <div className="titlebar-brand">
          <Logo size={22} />
          <span>Peer2Share</span>
        </div>
        <div className="titlebar-center">
          {activeCount > 0 ? (
            <button type="button" className="titlebar-chip titlebar-chip--active" onClick={() => navigate('activity')}>
              <span className="pulse-dot" />
              {pluralize(activeCount, 'transfer')} in progress
            </button>
          ) : (
            <span className="titlebar-chip">
              <span className="live-dot" />
              Ready on your network
            </span>
          )}
        </div>
      </header>

      <div className="app-shell">
        <aside className="sidebar">
          <nav className="sidebar-nav" aria-label="Main navigation">
            <div className="nav-group">
              <span className="nav-label">Transfer</span>
              <button type="button" className={`nav-item${view === 'send' ? ' is-active' : ''}`} onClick={() => navigate('send')} aria-current={view === 'send' ? 'page' : undefined}>
                <Send size={18} />
                <span>Send files</span>
              </button>
              <button type="button" className={`nav-item${view === 'share' ? ' is-active' : ''}`} onClick={() => navigate('share')} aria-current={view === 'share' ? 'page' : undefined}>
                <Share2 size={18} />
                <span>Share files</span>
                {state.shares.length > 0 && <span className="nav-badge">{state.shares.length}</span>}
              </button>
            </div>

            <div className="nav-group">
              <span className="nav-label">Activity</span>
              <button type="button" className={`nav-item${view === 'activity' ? ' is-active' : ''}`} onClick={() => navigate('activity')} aria-current={view === 'activity' ? 'page' : undefined}>
                <ArrowLeftRight size={18} />
                <span>Transfers</span>
                {activeCount > 0 && <span className="nav-badge nav-badge--live">{activeCount}</span>}
              </button>
            </div>

            <div className="nav-group">
              <span className="nav-label">Network</span>
              <button type="button" className={`nav-item${view === 'devices' ? ' is-active' : ''}`} onClick={() => navigate('devices')} aria-current={view === 'devices' ? 'page' : undefined}>
                <Monitor size={18} />
                <span>Devices</span>
                {pairedOnline > 0 && <span className="nav-badge nav-badge--online">{pairedOnline}</span>}
              </button>
              <button type="button" className={`nav-item${view === 'settings' ? ' is-active' : ''}`} onClick={() => navigate('settings')} aria-current={view === 'settings' ? 'page' : undefined}>
                <Settings2 size={18} />
                <span>Settings</span>
              </button>
            </div>
          </nav>

          <div className="sidebar-foot">
            <button type="button" className="sidebar-device" onClick={() => navigate('devices')} title="View this computer and nearby devices">
              <DeviceGlyph platform={platform} size="sm" tone="violet" />
              <span className="sidebar-device-text">
                <strong>{state.config.deviceName}</strong>
                <span>{state.network.address}</span>
              </span>
              <ChevronRight size={15} />
            </button>
            <div className="sidebar-version">
              <span className="live-dot" /> Local network · v{state.app.version}
            </div>
          </div>
        </aside>

        <main className="main" ref={mainRef} id="main-content">
          <div className="view-stage" key={view}>
            {view === 'send' && (
              <SendView
                devices={state.devices}
                items={sendItems}
                onBrowse={(kind) => browse('send', kind)}
                onAddPaths={addSendPaths}
                onRemove={(path) => setSendItems((previous) => previous.filter((item) => item.path !== path))}
                onClear={() => setSendItems([])}
                onSend={handleSend}
                onNavigate={navigate}
                onOpenPhoneQr={() => {}}
                onError={(message) => addToast('error', 'Couldn\'t add items', message)}
              />
            )}
            {view === 'share' && (
              <ShareView
                shares={state.shares}
                network={state.network}
                items={shareItems}
                onBrowse={(kind) => browse('share', kind)}
                onAddPaths={addSharePaths}
                onRemove={(path) => setShareItems((previous) => previous.filter((item) => item.path !== path))}
                onClear={() => setShareItems([])}
                onCreate={handleCreateShare}
                onStop={handleStopShare}
                onError={(message) => addToast('error', 'Couldn\'t add items', message)}
              />
            )}
            {view === 'activity' && (
              <ActivityView
                active={state.active}
                history={state.history}
                receiveDir={state.config.receiveDir}
                onCancel={handleCancel}
                onClearHistory={handleClearHistory}
                onOpenReceiveDir={handleOpenReceiveDir}
                onShowInFolder={handleShowInFolder}
                onGoSend={() => navigate('send')}
                onError={(message) => addToast('error', 'Something went wrong', message)}
              />
            )}
            {view === 'devices' && (
              <DevicesView
                devices={state.devices}
                config={state.config}
                network={state.network}
                mobile={state.mobile}
                platform={platform}
                notify={notify}
                onRotateMobileKey={async () => { await api.rotateMobileKey(); } }
              />
            )}
            {view === 'settings' && <SettingsView state={state} notify={notify} />}
          </div>
        </main>
      </div>

      <Toasts toasts={toasts} onDismiss={dismissToast} />

      {incomingPairs.length > 0 && (
        <PairModal
          request={incomingPairs[0]}
          waitingCount={incomingPairs.length - 1}
          localPlatform={platform}
          onRespond={handlePairRespond}
        />
      )}
    </div>
  );
}
