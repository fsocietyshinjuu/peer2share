'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { Peer2ShareCore } = require('../electron/lib/core.cjs');
const { normalizeRelative, uniqueName } = require('../electron/lib/util.cjs');

const tempRoot = path.join(os.tmpdir(), `peer2share-test-${crypto.randomBytes(6).toString('hex')}`);
const peers = [];

function makePeer(name) {
  const dataDir = path.join(tempRoot, `${name}-data`);
  const receiveDir = path.join(tempRoot, `${name}-received`);
  const events = [];
  const core = new Peer2ShareCore({
    dataDir,
    receiveDir,
    version: '1.0.0-test',
    port: 0,
    discovery: false,
    emit: (channel, payload) => events.push({ channel, payload }),
    logError: (error) => {
      // Tests intentionally trigger some network errors; surface unexpected ones.
      if (!['ECONNREFUSED', 'ECONNRESET'].includes(error?.code)) console.error(`[${name}]`, error);
    },
  });
  core.config.deviceName = name;
  core.testEvents = events;
  peers.push(core);
  return core;
}

async function waitUntil(predicate, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

async function waitForHistory(core, id, timeoutMs = 20000) {
  return waitUntil(() => core.history.find((entry) => entry.id === id), `history entry ${id}`, timeoutMs);
}

async function pairPeers(a, b) {
  const found = await a.connectManual(`127.0.0.1:${b.port}`);
  assert.equal(found.paired, false);
  const pairPromise = a.pairWith(found.id);
  const request = await waitUntil(() => b.pendingPairList()[0], 'incoming pairing request');
  assert.equal(request.device.id, a.config.deviceId);
  await b.respondPair(request.requestId, true);
  const paired = await pairPromise;
  assert.equal(paired.paired, true);
  return paired;
}

before(async () => {
  await fs.mkdir(tempRoot, { recursive: true });
});

after(async () => {
  for (const core of peers) {
    await core.stop().catch(() => {});
  }
  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
});

test('path helpers reject traversal and pick collision-free names', async () => {
  assert.equal(normalizeRelative('folder/file.txt'), 'folder/file.txt');
  assert.equal(normalizeRelative('folder\\file.txt'), 'folder/file.txt');
  assert.equal(normalizeRelative('../secret.txt'), null);
  assert.equal(normalizeRelative('/etc/passwd'), null);
  assert.equal(normalizeRelative('C:\\Windows\\system.ini'), null);
  assert.equal(normalizeRelative('a/../../b'), null);
  assert.equal(normalizeRelative(''), null);

  const dir = path.join(tempRoot, 'unique-test');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'report.pdf'), 'one');
  const reserved = new Set();
  assert.equal(await uniqueName(dir, 'report.pdf', false, reserved), 'report (1).pdf');
  assert.equal(await uniqueName(dir, 'report.pdf', false, reserved), 'report (2).pdf');
  await fs.mkdir(path.join(dir, 'docs'));
  assert.equal(await uniqueName(dir, 'docs', true, reserved), 'docs (1)');
});

test('pairing, copy, collision handling, move, and duplicate root names', async () => {
  const a = makePeer('alice');
  const b = makePeer('bob');
  await a.start();
  await b.start();
  assert.ok(a.port > 0 && b.port > 0 && a.port !== b.port);

  const paired = await pairPeers(a, b);
  assert.equal(paired.name, 'bob');
  assert.ok(a.config.paired[b.config.deviceId].token.length > 20);
  assert.ok(b.config.paired[a.config.deviceId].token.length > 20);

  const source = path.join(tempRoot, 'source');
  const docs = path.join(source, 'docs');
  const leftDocs = path.join(source, 'left', 'docs');
  const rightDocs = path.join(source, 'right', 'docs');
  await fs.mkdir(path.join(docs, 'sub'), { recursive: true });
  await fs.mkdir(leftDocs, { recursive: true });
  await fs.mkdir(rightDocs, { recursive: true });
  await fs.mkdir(path.join(source, 'empty-dir'), { recursive: true });
  const binary = crypto.randomBytes(350 * 1024 + 17);
  await fs.writeFile(path.join(docs, 'readme.txt'), 'hello from alice\n');
  await fs.writeFile(path.join(docs, 'sub', 'data.bin'), binary);
  await fs.writeFile(path.join(docs, 'notes — unicode ✓.txt'), 'unicode name');
  await fs.writeFile(path.join(source, 'solo.txt'), 'standalone file');
  await fs.writeFile(path.join(leftDocs, 'a.txt'), 'left docs');
  await fs.writeFile(path.join(rightDocs, 'b.txt'), 'right docs');

  const transfer = await a.sendFiles({
    deviceId: b.config.deviceId,
    mode: 'copy',
    paths: [docs, path.join(source, 'solo.txt'), path.join(source, 'empty-dir')],
  });
  assert.equal(transfer.direction, 'out');
  const doneA = await waitForHistory(a, transfer.id);
  assert.equal(doneA.status, 'completed', doneA.error);
  assert.equal(doneA.filesTotal, 4);
  const doneB = await waitUntil(() => b.history.find((entry) => entry.direction === 'in' && entry.peerId === a.config.deviceId), 'incoming history entry');
  assert.equal(doneB.status, 'completed');

  const received = b.config.receiveDir;
  assert.equal(await fs.readFile(path.join(received, 'docs', 'readme.txt'), 'utf8'), 'hello from alice\n');
  assert.deepEqual(await fs.readFile(path.join(received, 'docs', 'sub', 'data.bin')), binary);
  assert.equal(await fs.readFile(path.join(received, 'docs', 'notes — unicode ✓.txt'), 'utf8'), 'unicode name');
  assert.equal(await fs.readFile(path.join(received, 'solo.txt'), 'utf8'), 'standalone file');
  assert.ok((await fs.stat(path.join(received, 'empty-dir'))).isDirectory());
  // Copy keeps the originals.
  assert.equal(await fs.readFile(path.join(source, 'solo.txt'), 'utf8'), 'standalone file');
  // No partial upload files remain.
  const leftovers = (await fs.readdir(received)).filter((name) => name.includes('.part'));
  assert.deepEqual(leftovers, []);

  // Second copy collides with existing names and must not overwrite them.
  await fs.writeFile(path.join(source, 'solo.txt'), 'new solo contents');
  const second = await a.sendFiles({ deviceId: b.config.deviceId, mode: 'copy', paths: [path.join(source, 'solo.txt'), docs] });
  const secondDone = await waitForHistory(a, second.id);
  assert.equal(secondDone.status, 'completed', secondDone.error);
  assert.equal(await fs.readFile(path.join(received, 'solo.txt'), 'utf8'), 'standalone file');
  assert.equal(await fs.readFile(path.join(received, 'solo (1).txt'), 'utf8'), 'new solo contents');
  assert.ok((await fs.stat(path.join(received, 'docs (1)', 'readme.txt'))).isFile());

  // Two selected folders with the same basename get distinct destination names.
  const duplicates = await a.sendFiles({ deviceId: b.config.deviceId, mode: 'copy', paths: [leftDocs, rightDocs] });
  const duplicatesDone = await waitForHistory(a, duplicates.id);
  assert.equal(duplicatesDone.status, 'completed', duplicatesDone.error);
  assert.equal(await fs.readFile(path.join(received, 'docs (2)', 'a.txt'), 'utf8'), 'left docs');
  assert.equal(await fs.readFile(path.join(received, 'docs (3)', 'b.txt'), 'utf8'), 'right docs');

  // Move verifies the upload, then removes the original.
  const moveDir = path.join(source, 'to-move');
  await fs.mkdir(path.join(moveDir, 'nested'), { recursive: true });
  await fs.writeFile(path.join(moveDir, 'nested', 'moved.txt'), 'moved payload');
  const move = await a.sendFiles({ deviceId: b.config.deviceId, mode: 'move', paths: [moveDir] });
  const moveDone = await waitForHistory(a, move.id);
  assert.equal(moveDone.status, 'completed', moveDone.error);
  assert.equal(moveDone.mode, 'move');
  assert.equal(await fs.readFile(path.join(received, 'to-move', 'nested', 'moved.txt'), 'utf8'), 'moved payload');
  await assert.rejects(fs.stat(moveDir), /ENOENT/);
  const receiveRecord = await waitUntil(() => b.history.find((entry) => entry.direction === 'in' && entry.completedAt === moveDone.completedAt) || b.history.find((entry) => entry.direction === 'in' && entry.mode === 'move'), 'move receive record');
  assert.equal(receiveRecord.mode, 'move');
  assert.equal(receiveRecord.direction, 'in');

  // Both peers produced UI events for the first transfer.
  assert.ok(a.testEvents.some((event) => event.channel === 'transfer:update' && event.payload.id === transfer.id && event.payload.status === 'transferring'));
  assert.ok(b.testEvents.some((event) => event.channel === 'transfer:update' && event.payload.direction === 'in' && event.payload.peerId === a.config.deviceId && event.payload.status === 'receiving'));
});

test('declined pairing and sending to an unpaired computer fail cleanly', async () => {
  const c = makePeer('carol');
  const d = makePeer('dave');
  await c.start();
  await d.start();
  const found = await c.connectManual(`127.0.0.1:${d.port}`);
  const pending = c.pairWith(found.id);
  const request = await waitUntil(() => d.pendingPairList()[0], 'pairing request for decline');
  await d.respondPair(request.requestId, false);
  await assert.rejects(pending, /declined/);
  assert.equal(c.config.paired[d.config.deviceId], undefined);

  const sourceFile = path.join(tempRoot, 'unpaired.txt');
  await fs.writeFile(sourceFile, 'nope');
  await assert.rejects(
    c.sendFiles({ deviceId: d.config.deviceId, mode: 'copy', paths: [sourceFile] }),
    /Pair this computer/,
  );
  assert.equal(d.history.length, 0);
});

test('share links serve pages, downloads, folders, and stop cleanly', async () => {
  const s = makePeer('sharer');
  await s.start();
  const sharedDir = path.join(tempRoot, 'shared-folder');
  await fs.mkdir(path.join(sharedDir, 'nested'), { recursive: true });
  await fs.writeFile(path.join(sharedDir, 'top.txt'), 'top level');
  await fs.writeFile(path.join(sharedDir, 'nested', 'deep.txt'), 'deep file');
  const single = path.join(tempRoot, 'single share.txt');
  await fs.writeFile(single, 'single file body');

  const share = await s.createShare({ paths: [single, sharedDir], expiresInMinutes: 60 });
  assert.match(share.url, /^http:\/\/.+\/s\/[A-Za-z0-9_-]{20,}$/);
  assert.ok(share.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(share.fileCount, 3);
  assert.equal(s.shares.list().length, 1);

  const base = `http://127.0.0.1:${s.port}`;
  const root = await fetch(`${base}/s/${share.token}`);
  assert.equal(root.status, 200);
  assert.match(root.headers.get('content-type'), /text\/html/);
  let html = await root.text();
  assert.match(html, /Shared with you/);
  assert.match(html, /single share\.txt/);
  assert.match(html, /shared-folder/);
  assert.doesNotMatch(html, /<script/);

  // Download a single shared file (index 0).
  const singleRes = await fetch(`${base}/s/${share.token}/download?p=0`);
  assert.equal(singleRes.status, 200);
  assert.equal(await singleRes.text(), 'single file body');
  assert.match(singleRes.headers.get('content-disposition'), /attachment/);

  // Browse the shared folder (index 1) and download a nested file.
  const folder = await fetch(`${base}/s/${share.token}?p=1`);
  assert.equal(folder.status, 200);
  html = await folder.text();
  assert.match(html, /top\.txt/);
  assert.match(html, /nested/);
  assert.doesNotMatch(html, /single share\.txt/);

  const deep = await fetch(`${base}/s/${share.token}/download?p=${encodeURIComponent('1/nested/deep.txt')}`);
  assert.equal(deep.status, 200);
  assert.equal(await deep.text(), 'deep file');

  // Range requests work for resumable downloads.
  const partial = await fetch(`${base}/s/${share.token}/download?p=${encodeURIComponent('1/top.txt')}`, { headers: { Range: 'bytes=4-7' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 4-7/9');
  assert.equal(await partial.text(), 'leve');

  // Traversal attempts and unknown tokens are rejected.
  const traversal = await fetch(`${base}/s/${share.token}/download?p=${encodeURIComponent('1/../../single.txt')}`);
  assert.equal(traversal.status, 400);
  const badToken = await fetch(`${base}/s/${'A'.repeat(32)}`);
  assert.equal(badToken.status, 404);

  await s.stopShare(share.id);
  assert.equal(s.shares.list().length, 0);
  const stopped = await fetch(`${base}/s/${share.token}`);
  assert.equal(stopped.status, 410);
  assert.match(await stopped.text(), /link has ended/);
});

test('unpaired clients are refused at the transfer endpoint', async () => {
  const e = makePeer('eve');
  const f = makePeer('frank');
  await e.start();
  await f.start();
  const response = await fetch(`http://127.0.0.1:${f.port}/api/v1/transfers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-a-real-token', 'X-Device-Id': e.config.deviceId },
    body: JSON.stringify({ mode: 'copy', manifest: [{ relativePath: 'x.txt', size: 1, isDirectory: false }] }),
  });
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.match(body.error, /not paired/i);
});
