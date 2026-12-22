import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  BookOpen,
  Bug,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Github,
  Info,
  LoaderCircle,
  Network,
  Rocket,
  Save,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import type { AppState, ToastType } from '../types';
import Logo from '../components/Logo';
import { platformLabel } from '../lib/format';

const REPOSITORY_URL = 'https://github.com/fsocietyshinjuu/peer2share';

interface SettingsViewProps {
  state: AppState;
  notify: (type: ToastType, title: string, message?: string) => void;
}

export default function SettingsView({ state, notify }: SettingsViewProps) {
  const { config, network, app } = state;
  const [name, setName] = useState(config.deviceName);
  const [savingName, setSavingName] = useState(false);
  const [changingFolder, setChangingFolder] = useState(false);
  const [togglingLaunch, setTogglingLaunch] = useState(false);
  const [openingFolder, setOpeningFolder] = useState(false);

  useEffect(() => {
    setName(config.deviceName);
  }, [config.deviceName]);

  const trimmedName = name.trim();
  const nameChanged = trimmedName.length > 0 && trimmedName !== config.deviceName;

  const handleSaveName = async (event: FormEvent) => {
    event.preventDefault();
    if (!nameChanged || savingName) return;
    setSavingName(true);
    try {
      await window.peer2share.renameDevice(trimmedName);
      notify('success', 'Computer renamed', `Other computers will now see “${trimmedName}”.`);
    } catch (error) {
      notify('error', 'Could not rename computer', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setSavingName(false);
    }
  };

  const handleChangeFolder = async () => {
    setChangingFolder(true);
    try {
      const result = await window.peer2share.pickReceiveDir();
      if (result) notify('success', 'Receive folder updated', result.receiveDir);
    } catch (error) {
      notify('error', 'Could not change folder', error instanceof Error ? error.message : 'Choose another folder and try again.');
    } finally {
      setChangingFolder(false);
    }
  };

  const handleOpenFolder = async () => {
    setOpeningFolder(true);
    try {
      await window.peer2share.openReceiveDir();
    } catch (error) {
      notify('error', 'Could not open folder', error instanceof Error ? error.message : 'The folder may have been moved.');
    } finally {
      setOpeningFolder(false);
    }
  };

  const handleLaunchToggle = async () => {
    if (togglingLaunch) return;
    setTogglingLaunch(true);
    try {
      const updated = await window.peer2share.setLaunchAtLogin(!config.launchAtLogin);
      notify('info', updated.launchAtLogin ? 'Launch at login on' : 'Launch at login off', updated.launchAtLogin ? 'Peer2Share will start when you sign in.' : 'Peer2Share will only start when you open it.');
    } catch (error) {
      notify('error', 'Could not update setting', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setTogglingLaunch(false);
    }
  };

  const openLink = (url: string) => {
    window.peer2share.openExternal(url).catch((error) => notify('error', 'Could not open link', error instanceof Error ? error.message : 'Try again.'));
  };

  const loginItemSupported = app.platform === 'win32' || app.platform === 'darwin';

  return (
    <div className="view view--settings">
      <header className="view-header">
        <div>
          <span className="eyebrow">Preferences</span>
          <h1>Settings</h1>
          <p>Make Peer2Share yours. Changes apply immediately and are saved on this computer.</p>
        </div>
      </header>

      <div className="settings-grid">
        <section className="panel settings-card" aria-labelledby="settings-device-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Identity</span>
              <h2 id="settings-device-heading">This computer</h2>
            </div>
            <span className="panel-icon" aria-hidden="true">
              <Info size={18} />
            </span>
          </div>
          <form onSubmit={handleSaveName} className="settings-form">
            <label htmlFor="device-name">Computer name</label>
            <div className="input-row">
              <input
                id="device-name"
                type="text"
                value={name}
                maxLength={40}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Alex's Laptop"
                autoComplete="off"
                spellCheck={false}
                disabled={savingName}
              />
              <button type="submit" className="btn btn-primary" disabled={!nameChanged || savingName}>
                {savingName ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
                Save
              </button>
            </div>
            <p className="field-hint">This name is shown to other computers when they discover you and in pairing requests.</p>
          </form>
        </section>

        <section className="panel settings-card" aria-labelledby="settings-folder-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Storage</span>
              <h2 id="settings-folder-heading">Receive folder</h2>
            </div>
            <span className="panel-icon" aria-hidden="true">
              <FolderOpen size={18} />
            </span>
          </div>
          <p className="panel-desc">Files and folders sent to this computer by paired devices are saved here.</p>
          <div className="folder-path" title={config.receiveDir}>
            <FolderOpen size={16} />
            <code>{config.receiveDir}</code>
          </div>
          <div className="button-row">
            <button type="button" className="btn btn-secondary" onClick={handleChangeFolder} disabled={changingFolder}>
              {changingFolder ? <LoaderCircle size={16} className="spin" /> : <FolderOpen size={16} />}
              Change folder
            </button>
            <button type="button" className="btn btn-ghost" onClick={handleOpenFolder} disabled={openingFolder}>
              {openingFolder ? <LoaderCircle size={16} className="spin" /> : <ExternalLink size={16} />}
              Open folder
            </button>
          </div>
          <p className="field-hint">Existing files are never overwritten. New files with a matching name get a “(1)” suffix.</p>
        </section>

        <section className="panel settings-card" aria-labelledby="settings-behavior-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">App behavior</span>
              <h2 id="settings-behavior-heading">Startup</h2>
            </div>
            <span className="panel-icon" aria-hidden="true">
              <Settings2 size={18} />
            </span>
          </div>
          <div className="toggle-row">
            <div>
              <strong>Launch at login</strong>
              <span>Start Peer2Share automatically when you sign in to this computer.</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.launchAtLogin}
              aria-label="Launch at login"
              className={`switch${config.launchAtLogin ? ' is-on' : ''}`}
              onClick={handleLaunchToggle}
              disabled={togglingLaunch || !loginItemSupported}
              title={loginItemSupported ? undefined : 'Not available on this platform'}
            >
              <span className="switch-thumb" />
            </button>
          </div>
          {!loginItemSupported && <p className="field-hint">Automatic startup is available on Windows and macOS. On Linux, add Peer2Share to your desktop environment&apos;s startup apps.</p>}
          {app.platform === 'win32' && !import.meta.env.DEV && (
            <p className="field-hint">You can also manage startup apps in Windows Settings.</p>
          )}
          {import.meta.env.DEV && loginItemSupported && (
            <p className="field-hint">Launch at login is saved here; Windows and macOS register the app when installed from a release build.</p>
          )}
        </section>

        <section className="panel settings-card" aria-labelledby="settings-network-heading">
          <div className="panel-head">
            <div>
              <span className="eyebrow">Connectivity</span>
              <h2 id="settings-network-heading">Network</h2>
            </div>
            <span className="panel-icon" aria-hidden="true">
              <Network size={18} />
            </span>
          </div>
          <dl className="network-list">
            <div>
              <dt>Your address</dt>
              <dd>
                <code>{network.address}</code>
              </dd>
            </div>
            <div>
              <dt>Transfer port</dt>
              <dd>{network.port}</dd>
            </div>
            <div>
              <dt>Local addresses</dt>
              <dd>{network.addresses.length > 0 ? network.addresses.join(', ') : 'No network connection detected'}</dd>
            </div>
            <div>
              <dt>Platform</dt>
              <dd>{platformLabel(app.platform)}</dd>
            </div>
          </dl>
          <p className="field-hint">Peer2Share finds other computers on the same Wi-Fi or LAN automatically. Discovery is off only when disabled by your network; connect by address in Devices if needed.</p>
        </section>

        <section className="panel about-card" aria-labelledby="settings-about-heading">
          <div className="about-main">
            <Logo size={46} />
            <div>
              <span className="eyebrow">About</span>
              <h2 id="settings-about-heading">Peer2Share <span className="version-chip">v{app.version}</span></h2>
              <p>Send, share, copy, and move files directly between your computers. No cloud, no accounts, no upload limits.</p>
            </div>
          </div>
          <div className="about-points">
            <span>
              <ShieldCheck size={15} /> Pairing requires approval on both computers
            </span>
            <span>
              <CheckCircle2 size={15} /> Every transfer is verified with SHA-256
            </span>
            <span>
              <Rocket size={15} /> Built with Electron and open source under MIT
            </span>
          </div>
          <div className="button-row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openLink(REPOSITORY_URL)}>
              <Github size={15} /> GitHub repository
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openLink(`${REPOSITORY_URL}/releases`)}>
              <Rocket size={15} /> Releases
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openLink(`${REPOSITORY_URL}/issues`)}>
              <Bug size={15} /> Report an issue
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openLink(`${REPOSITORY_URL}#readme`)}>
              <BookOpen size={15} /> Documentation
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
