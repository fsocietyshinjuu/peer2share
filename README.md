<div align="center">

<img src="build/icon.png" width="96" height="96" alt="Peer2Share icon" />

# Peer2Share

**Send, share, copy, and move files directly between your computers.**

No cloud. No accounts. No upload limits. Just your local network.

[![Website](https://img.shields.io/badge/website-fsocietyshinjuu.github.io%2Fpeer2share-8b7dff?style=flat-square)](https://fsocietyshinjuu.github.io/peer2share/)
[![Latest release](https://img.shields.io/github/v/release/fsocietyshinjuu/peer2share?style=flat-square&color=22d3ee)](https://github.com/fsocietyshinjuu/peer2share/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-34d399?style=flat-square)](LICENSE)
[![Build](https://img.shields.io/github/actions/workflow/status/fsocietyshinjuu/peer2share/build.yml?style=flat-square&label=build)](https://github.com/fsocietyshinjuu/peer2share/actions)

[Download](#download) · [Features](#features) · [How it works](#how-it-works) · [Security](#security-model) · [Development](#development)

</div>

![Peer2Share Send files screen](site/assets/app-send.png)

## What is Peer2Share?

Peer2Share is a free, open-source desktop app for **Windows, macOS, and Linux** that sends files straight from one computer to another over Wi-Fi or LAN. There is no relay server and nothing is uploaded to the cloud — both computers run Peer2Share and talk to each other directly.

It gives you three ways to move files:

| Mode | What it does |
| --- | --- |
| **Copy** | Sends files or folders to the other computer and keeps the originals. |
| **Move** | Sends files, verifies every SHA-256 hash, confirms the receiver committed them, and only then removes the originals. |
| **Share** | Creates a temporary link (and QR code) that anyone on your network can open in a browser to download — no app needed to receive. |

## Features

- **Direct, peer-to-peer transfers** — files stream from sender to receiver over HTTP on your local network.
- **Two-sided pairing** — a computer can't send you files until you accept its pairing request. Paired devices get their own random 256-bit tokens.
- **Verified delivery** — every file is hashed with SHA-256 as it streams and checked on arrival. Errors are surfaced, partial files are removed.
- **Safe Move** — originals are deleted only after the receiver confirms that every file arrived and was committed.
- **Collision-safe by default** — existing files are never overwritten; duplicates get ` (1)`, ` (2)`, … suffixes. Folders keep their structure.
- **Any size, any file** — drag in files or entire folders. Up to 20,000 files per transfer, no size cap beyond disk space.
- **Share links with QR** — branded responsive download pages, folder browsing, range downloads, and automatic expiry after 15 minutes, 1 hour, or 24 hours.
- **Automatic discovery** — UDP broadcast finds computers on the same network; manual IP connect handles VPNs, subnets, and stubborn routers.
- **Real-time activity** — live progress, smoothed transfer speed, ETA, cancel, and a persistent history.
- **Desktop integration** — receive folder, launch at login (Windows/macOS), native notifications, hidden title bar, single-instance lock, and a `--profile=<name>` flag for running multiple profiles side by side.
- **Private and open** — no telemetry, no accounts, no remote code. MIT licensed.

## Screenshots

| Share links | Devices |
| --- | --- |
| ![Share files screen](site/assets/app-share.png) | ![Devices screen](site/assets/app-devices.png) |
| **Transfers** | **Settings** |
| ![Transfers screen](site/assets/app-activity.png) | ![Settings screen](site/assets/app-settings.png) |

## Download

Grab the latest installer from the **[Releases page](https://github.com/fsocietyshinjuu/peer2share/releases/latest)**.

| Platform | File | Notes |
| --- | --- | --- |
| Windows (64-bit) | `Peer2Share-Setup-<version>.exe` | NSIS installer, per-user, choose install folder |
| macOS (Intel & Apple silicon) | `Peer2Share-<version>-mac-<arch>.dmg` / `.zip` | Unsigned local build — right-click → Open the first time |
| Linux (64-bit) | `Peer2Share-<version>-linux-x86_64.AppImage` / `.deb` | AppImage is portable; `.deb` for Debian/Ubuntu |

Packages are built automatically on GitHub Actions (Windows, macOS, and Linux runners) whenever a `v*` tag is pushed.

> **Firewall note:** the first time you send or share, your OS may ask to allow Peer2Share on private networks. Allow it for the network you trust. Peer2Share listens on TCP `47800` (auto-increments if busy) and discovers peers with UDP broadcast on `47801`.

## How it works

1. **Install and open Peer2Share on both computers.** They should be on the same Wi-Fi or LAN.
2. **Pair them once.** On computer A open **Devices**, find computer B in **Nearby**, and select **Pair**. On computer B accept the pairing request. Both sides now hold a random bearer token for each other.
3. **Send, share, copy, or move.**
   - **Send files**: drop files or folders, pick the paired computer, choose **Copy** or **Move**, and press send.
   - **Share files**: drop files or folders, choose an expiry, and create a link. Copy it, show the QR code, or open it in a browser.
4. **Watch it arrive.** The receiver saves files to its receive folder (default `Downloads/Peer2Share`, configurable in Settings). Every file is verified against its SHA-256 hash. Transfers and history are listed under **Transfers**.

If automatic discovery doesn't see the other computer, open **Devices** on the receiving machine and enter the address shown under **Your address** (for example `192.168.1.42:47800`) in **Connect by address**.

### Where do received files go?

By default: `Downloads/Peer2Share` on Windows/macOS/Linux. Change it in **Settings → Receive folder**. A completed incoming transfer shows a **Show in folder** action in **Transfers**.

## Security model

Peer2Share is built for trusted local networks. In short:

- Pairing requires explicit approval on the receiving computer; requests expire after 60 seconds.
- Device tokens are 256-bit random values compared with timing-safe equality.
- Transfer, info, and pairing endpoints all require a valid token; unpaired clients are rejected.
- Uploads land in `.peer2share-*.part` temp files and are only finalised after hash verification.
- Destination paths are generated by the receiver from sanitised names; sender-supplied paths can't escape the receive folder.
- Share links use 160-bit random tokens, expire automatically, serve a strict CSP with no scripts, and escape all file names.
- The renderer is sandboxed from Node (`contextIsolation: true`, `nodeIntegration: false`), navigation is blocked, and external links open in the browser.

Read [SECURITY.md](SECURITY.md) for the full model, including the share-link trust boundary (anyone with the link on your network can download until it expires or is stopped).

## Development

Requirements: **Node.js 20+** (22 recommended), npm 10+, and the usual Electron build tools. Tested with Electron 45, React 19, TypeScript 5.9, Vite 8.

```bash
npm install          # install dependencies
npm run dev          # Vite dev server + Electron with hot reload
npm run typecheck    # TypeScript checks
npm test             # integration tests (pairing, copy/move, collisions, share links, auth)
npm run build        # production renderer bundle → dist/
npm start            # build then launch Electron
npm run icons        # regenerate icons from the vector source
```

### Packaging

```bash
npm run dist         # Windows NSIS installer  → release/
npm run dist:mac     # macOS dmg + zip         → release/ (run on macOS)
npm run dist:linux   # Linux AppImage + deb    → release/
```

Packaging config lives in [`electron-builder.yml`](electron-builder.yml). App icons are generated into `build/` by `npm run icons`.

### Running local verification

The integration suite (`tests/core.test.cjs`) starts multiple in-process core instances on loopback ports and exercises real HTTP transfers:

- pairing with approval, decline, and unpaired-client rejection
- a copy transfer with folders, unicode names, empty folders, and binary data
- collision handling for existing files and duplicate top-level folder names
- a move transfer that deletes originals only after verification
- share link pages, folder browsing, range downloads, and revoking links
- path-traversal and unique-name utilities

### Demo mode

Launch two instances on one machine for manual testing:

```bash
npx electron . --profile=alice
npx electron . --profile=bob
```

Each profile gets its own data directory, device identity, port, and receive folder.

## Project structure

```
electron/
  main.cjs              Electron main process, window, IPC, notifications
  preload.cjs           contextBridge API exposed to the renderer
  lib/
    core.cjs            Peer2ShareCore orchestrator (state, pairing, transfers, settings)
    server.cjs          HTTP API, bearer auth, upload streaming, share delegation
    incoming.cjs        Incoming transfer manager, temp files, hash verification
    uploader.cjs        Streaming uploader with progress, hashing, cancellation
    discovery.cjs       UDP broadcast discovery
    shares.cjs          Share link manager, QR codes, download pages, expiry
    file-scan.cjs       Recursive scanner for files and folders
    transfer-dto.cjs    Public transfer shape with smoothed speed and ETA
    http-client.cjs     JSON/HTTP helpers with friendly network errors
    net-utils.cjs       IPv4 and broadcast helpers
    util.cjs            Path safety, atomic JSON, unique names, escaping
src/
  App.tsx               Shell, routing, event wiring, toasts, pairing modal
  views/                Send, Share, Transfers, Devices, Settings
  components/           File picker, pairing modal, toasts, empty states, glyphs
  lib/                  Formatters and typed IPC wrappers
  styles.css            Dark aurora design system
site/                   GitHub Pages landing page (static HTML/CSS/JS)
scripts/                Dev runner, icon generator
tests/                  Node test runner integration tests
.github/workflows/      CI build, release publishing, GitHub Pages deployment
```

## Landing page

The marketing site lives in [`site/`](site/) and is deployed to GitHub Pages by [`.github/workflows/pages.yml`](.github/workflows/pages.yml):

**https://fsocietyshinjuu.github.io/peer2share/**

It is plain HTML, CSS, and JavaScript with self-hosted fonts — no build step and no external CDNs.

## Contributing

Issues and pull requests are welcome. Please run `npm run typecheck && npm test && npm run build` before opening a PR, and keep the security properties described in [SECURITY.md](SECURITY.md) intact.

## License

[MIT](LICENSE) © 2026 Shinjuu
