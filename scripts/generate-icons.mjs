// Generates every icon Peer2Share ships with from a single vector source.
// Run with: npm run icons
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.join(here, '..', 'build');
const iconsDir = path.join(buildDir, 'icons');

const SIZES = [16, 24, 32, 48, 64, 96, 128, 256, 512, 1024];

// The mark: two linked rings (one violet, one cyan) on a deep rounded tile.
const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#151b33"/>
      <stop offset="0.55" stop-color="#0b1020"/>
      <stop offset="1" stop-color="#070a14"/>
    </linearGradient>
    <linearGradient id="violet" x1="0.1" y1="0.1" x2="0.9" y2="0.9">
      <stop offset="0" stop-color="#c4b5fd"/>
      <stop offset="0.45" stop-color="#8b7dff"/>
      <stop offset="1" stop-color="#6a5bff"/>
    </linearGradient>
    <linearGradient id="cyan" x1="0.1" y1="0.1" x2="0.9" y2="0.9">
      <stop offset="0" stop-color="#a5f3fc"/>
      <stop offset="0.5" stop-color="#22d3ee"/>
      <stop offset="1" stop-color="#0ea5c6"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.2" r="0.75">
      <stop offset="0" stop-color="#8b7dff" stop-opacity="0.42"/>
      <stop offset="0.55" stop-color="#22d3ee" stop-opacity="0.1"/>
      <stop offset="1" stop-color="#080b13" stop-opacity="0"/>
    </radialGradient>
    <filter id="soft" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="26"/>
    </filter>
  </defs>

  <rect width="1024" height="1024" rx="228" fill="url(#tile)"/>
  <rect width="1024" height="1024" rx="228" fill="url(#glow)"/>
  <rect x="10" y="10" width="1004" height="1004" rx="220" fill="none" stroke="#ffffff" stroke-opacity="0.07" stroke-width="4"/>

  <g filter="url(#soft)" opacity="0.6">
    <circle cx="400" cy="520" r="170" fill="none" stroke="#8b7dff" stroke-width="70"/>
    <circle cx="624" cy="520" r="170" fill="none" stroke="#22d3ee" stroke-width="70"/>
  </g>

  <circle cx="400" cy="520" r="178" fill="none" stroke="url(#violet)" stroke-width="64"/>
  <circle cx="624" cy="520" r="178" fill="none" stroke="url(#cyan)" stroke-width="64" stroke-opacity="0.95"/>

  <path d="M488 486h48M488 554h48" stroke="#e9e6ff" stroke-width="30" stroke-linecap="round" opacity="0.92"/>

  <circle cx="400" cy="342" r="24" fill="#c4b5fd"/>
  <circle cx="624" cy="698" r="24" fill="#7fe7f7"/>
</svg>`;

const source = Buffer.from(svg);

async function png(size) {
  return sharp(source, { density: Math.max(72, Math.round((size / 1024) * 600)) })
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/** Build a PNG-compressed ICO container (supported by Windows Vista and later). */
function buildIco(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const directory = Buffer.alloc(16 * count);
  let offset = 6 + 16 * count;
  images.forEach(({ size, data }, index) => {
    const entry = index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, entry);
    directory.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    directory.writeUInt8(0, entry + 2);
    directory.writeUInt8(0, entry + 3);
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(data.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });

  return Buffer.concat([header, directory, ...images.map((image) => image.data)]);
}

/** Build an ICNS container from PNG payloads (valid on macOS 10.7+). */
function buildIcns(images) {
  const typeFor = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' };
  const chunks = images
    .filter((image) => typeFor[image.size])
    .map((image) => {
      const header = Buffer.alloc(8);
      header.write(typeFor[image.size], 0, 4, 'ascii');
      header.writeUInt32BE(image.data.length + 8, 4);
      return Buffer.concat([header, image.data]);
    });
  const total = 8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(total, 4);
  return Buffer.concat([header, ...chunks]);
}

const rendered = [];
for (const size of SIZES) {
  rendered.push({ size, data: await png(size) });
}

await mkdir(buildDir, { recursive: true });
await mkdir(iconsDir, { recursive: true });

for (const { size, data } of rendered) {
  await writeFile(path.join(iconsDir, `${size}x${size}.png`), data);
}

const master = rendered.find((image) => image.size === 1024);
await writeFile(path.join(buildDir, 'icon.png'), master.data);
await writeFile(path.join(buildDir, 'icon.ico'), buildIco(rendered.filter((image) => image.size <= 256)));
await writeFile(path.join(buildDir, 'icon.icns'), buildIcns(rendered));

console.log(`Wrote build/icon.png, build/icon.ico, build/icon.icns and ${SIZES.length} Linux icons.`);
