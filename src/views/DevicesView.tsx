import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Cable,
  CheckCircle2,
  Copy,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Unlink,
  Wifi,
} from 'lucide-react';
import type { ConfigState, Device, MobileInfo, NetworkState, ToastType } from '../types';
import DeviceGlyph from '../components/DeviceGlyph';
import EmptyState from '../components/EmptyState';
import { PhoneConnect } from '../components/PhoneConnect';
import { platformLabel, pluralize } from '../lib/format';

interface DevicesViewProps {
  devices: Device[];
  config: ConfigState;
  network: NetworkState;
  mobile: MobileInfo;
  platform: string;
  notify: (type: ToastType, title: string, message?: string) => void;
  onRotateMobileKey: () => Promise<void>;
}

export default function DevicesView({
  devices,
  config,
  network,
  mobile,
  platform,
  notify,
  onRotateMobileKey,
}: DevicesViewProps) {
  const [manualInput, setManualInput] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [pendingPairId, setPendingPairId] = useState<string | null>(null);
  const [forgettingId, setForgettingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);

  const phones = devices.filter((device) => device.kind === 'mobile');
  const paired = devices.filter((device) => device.paired && device.kind !== 'mobile');
  const nearby = devices.filter((device) => !device.paired && device.kind !== 'mobile');
  const pendingDevice = pendingPairId ? devices.find((device) => device.id === pendingPairId) : null;

  useEffect(() => {
    if (pendingPairId && devices.some((device) => device.id === pendingPairId && device.paired)) {
      setPendingPairId(null);
    }
  }, [devices, pendingPairId]);

  const handleConnect = async (event: FormEvent) => {
    event.preventDefault();
    const value = manualInput.trim();
    if (!value || connecting) return;
    setConnecting(true);
    try {
      const device = await window.peer2share.connectManual(value);
      setManualInput('');
      notify(
        'success',
        device.paired ? `Connected to ${device.name}` : `Found ${device.name}`,
        device.paired ? 'The connection details were updated.' : 'Select Pair next to the computer to connect with it.',
      );
    } catch (error) {
      notify('error', 'Could not connect', error instanceof Error ? error.message : 'Check the address and try again.');
    } finally {
      setConnecting(false);
    }
  };

  const handlePair = async (device: Device) => {
    if (pendingPairId) return;
    setPendingPairId(device.id);
    try {
      await window.peer2share.pairWith(device.id);
    } catch (error) {
      notify('error', 'Pairing didn\'t complete', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setPendingPairId(null);
    }
  };

  const handleForget = async (device: Device) => {
    if (forgettingId) return;
    const isPhone = device.kind === 'mobile';
    setForgettingId(device.id);
    try {
      await window.peer2share.forgetDevice(device.id);
      if (isPhone) {
        notify('info', 'Phone disconnected', `${device.name} was disconnected and needs a new QR scan to reconnect.`);
      } else {
        notify('info', 'Computer removed', `${device.name} is no longer paired with this computer.`);
      }
    } catch (error) {
      notify(
        'error',
        isPhone ? 'Could not disconnect phone' : 'Could not remove computer',
        error instanceof Error ? error.message : 'Try again.',
      );
    } finally {
      setForgettingId(null);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await window.peer2share.announceDiscovery();
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      const onlineNearby = nearby.filter((device) => device.online).length;
      if (onlineNearby === 0) {
        notify('info', 'Search complete', 'No new computers found yet. Make sure Peer2Share is open on the other computer.');
      } else {
        notify('info', 'Search complete', `${pluralize(onlineNearby, 'nearby computer')} found.`);
      }
    } catch (error) {
      notify('error', 'Search failed', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopyAddress = () => {
    try {
      window.peer2share.copyText(network.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify('error', 'Could not copy', 'Select the address and copy it manually.');
    }
  };

  return (
    <div className="view view--devices">
      <header className="view-header view-header--row">
        <div>
          <span className="eyebrow">Network</span>
          <h1>Devices</h1>
          <p>Pair with other computers on your network, or connect an Android phone or iPhone with the QR code. Once connected, you can send files both ways.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={handleRefresh} disabled={refreshing || !network.discoveryEnabled}>
          {refreshing ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}
          {refreshing ? 'Searching…' : 'Refresh'}
        </button>
      </header>

      <div className="devices-top-grid">
        <section className="local-device-card" aria-labelledby="this-computer-heading">
          <div className="local-device-top">
            <DeviceGlyph platform={platform} size="lg" tone="cyan" />
            <div>
              <span className="eyebrow">This computer</span>
              <h2 id="this-computer-heading">{config.deviceName}</h2>
              <p>Other computers see this name when they look for you.</p>
            </div>
          </div>
          <div className="local-device-address">
            <div>
              <span className="label">Your address</span>
              <code>{network.address}</code>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyAddress}>
              {copied ? <CheckCircle2 size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="local-device-foot">
            {network.addresses.length > 1
              ? `Also reachable at ${network.addresses.slice(1).join(', ')}:${network.port}`
              : 'Share this address with someone if they can\'t find you automatically.'}
          </p>
        </section>

        <section className="panel manual-connect" aria-labelledby="manual-connect-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Can&apos;t see it?</span>
              <h2 id="manual-connect-heading">Connect by address</h2>
            </div>
            <span className="panel-icon" aria-hidden="true">
              <Cable size={19} />
            </span>
          </div>
          <p className="panel-desc">
            Enter the IP address shown on the other computer&apos;s Devices page. Works across Wi-Fi, Ethernet, and VPNs.
          </p>
          <form className="manual-form" onSubmit={handleConnect}>
            <input
              type="text"
              value={manualInput}
              onChange={(event) => setManualInput(event.target.value)}
              placeholder="192.168.1.42 or 192.168.1.42:47800"
              aria-label="Other computer's address"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              disabled={connecting}
            />
            <button type="submit" className="btn btn-primary" disabled={!manualInput.trim() || connecting}>
              {connecting ? <LoaderCircle size={16} className="spin" /> : <Wifi size={16} />}
              {connecting ? 'Connecting…' : 'Connect'}
            </button>
          </form>
          <p className="field-hint">The port is optional unless the other computer shows a different one.</p>
        </section>
      </div>

      {pendingDevice && (
        <div className="pair-wait-banner" role="status">
          <LoaderCircle size={17} className="spin" />
          <div>
            <strong>Waiting for {pendingDevice.name} to approve…</strong>
            <span>A pairing request is showing on the other computer. Ask them to select Accept.</span>
          </div>
        </div>
      )}

      <section className="section-block" aria-labelledby="phones-heading">
        <div className="section-head">
          <h2 id="phones-heading">
            Phones &amp; tablets {phones.length > 0 && <span className="count-badge">{phones.length}</span>}
          </h2>
          <span className="searching-indicator">
            <span className="pulse-dot" /> Detected automatically on your network
          </span>
        </div>
        <div className="panel phone-panel">
          <PhoneConnect mobile={mobile} phones={phones} onForget={handleForget} onRotate={onRotateMobileKey} />
        </div>
      </section>

      <section className="section-block" aria-labelledby="paired-heading">
        <div className="section-head">
          <h2 id="paired-heading">
            Paired computers {paired.length > 0 && <span className="count-badge">{paired.length}</span>}
          </h2>
        </div>
        {paired.length === 0 ? (
          <div className="inline-empty">
            <ShieldCheck size={20} />
            <div>
              <strong>No paired computers yet</strong>
              <span>Pair with a computer below, and it will appear here for quick transfers.</span>
            </div>
          </div>
        ) : (
          <div className="device-list">
            {paired.map((device) => (
              <article key={device.id} className="device-card">
                <DeviceGlyph platform={device.platform} tone={device.online ? 'violet' : 'plain'} />
                <div className="device-card-info">
                  <h3>{device.name}</h3>
                  <p>
                    {platformLabel(device.platform)} · {device.host}:{device.port}
                  </p>
                </div>
                <span className={`device-status${device.online ? ' is-online' : ''}`}>
                  <span className="device-status-dot" />
                  {device.online ? 'Online' : 'Offline'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-danger-quiet"
                  onClick={() => handleForget(device)}
                  disabled={forgettingId === device.id || pendingPairId !== null}
                  title="Remove pairing"
                >
                  {forgettingId === device.id ? <LoaderCircle size={14} className="spin" /> : <Unlink size={14} />}
                  Forget
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="section-block" aria-labelledby="nearby-heading">
        <div className="section-head">
          <h2 id="nearby-heading">
            Nearby {nearby.length > 0 && <span className="count-badge">{nearby.length}</span>}
          </h2>
          <span className="searching-indicator">
            <span className="pulse-dot" /> Looking for computers on your network
          </span>
        </div>
        {nearby.length === 0 ? (
          <EmptyState
            icon={Wifi}
            title="No other computers found yet"
            description="Open Peer2Share on the other computer and make sure both are on the same Wi-Fi or LAN. If it still doesn't appear, connect using its address above."
            compact
          />
        ) : (
          <div className="device-list">
            {nearby.map((device) => {
              const waiting = pendingPairId === device.id;
              return (
                <article key={device.id} className="device-card device-card--nearby">
                  <DeviceGlyph platform={device.platform} tone="cyan" />
                  <div className="device-card-info">
                    <h3>{device.name}</h3>
                    <p>
                      {platformLabel(device.platform)} · {device.host}:{device.port}
                    </p>
                  </div>
                  <span className="device-status is-online">
                    <span className="device-status-dot" /> Available
                  </span>
                  <button
                    type="button"
                    className={`btn btn-sm ${waiting ? 'btn-secondary' : 'btn-primary'}`}
                    onClick={() => handlePair(device)}
                    disabled={pendingPairId !== null}
                  >
                    {waiting ? <LoaderCircle size={14} className="spin" /> : <ShieldCheck size={14} />}
                    {waiting ? 'Waiting…' : 'Pair'}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <div className="info-banner">
        <ShieldCheck size={19} />
        <div>
          <strong>Pairing always takes two approvals</strong>
          <span>A computer can only send files to you after you accept its request. Phones connect only with a fresh QR scan from this computer, and you can disconnect any device at any time.</span>
        </div>
      </div>
    </div>
  );
}
