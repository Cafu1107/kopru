// Downloads the Android tools Köprü ships with (adb + scrcpy-server) from the
// official scrcpy release, checks the pinned SHA-256, and extracts them into
// src-tauri/resources/tools. Run automatically before dev/build.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

export const SCRCPY_VERSION = '5.0.1';
const ZIP = `scrcpy-win64-v${SCRCPY_VERSION}.zip`;
const ZIP_SHA256 = 'b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5';
const URL = `https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_VERSION}/${ZIP}`;
const WANTED = ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'scrcpy-server'];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src-tauri', 'resources', 'tools');
const stamp = join(outDir, 'VERSION');

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function upToDate() {
  if (!existsSync(stamp) || readFileSync(stamp, 'utf8').trim() !== SCRCPY_VERSION) return false;
  return WANTED.every((f) => existsSync(join(outDir, f)));
}

// Minimal ZIP reader (central directory + stored/deflate entries).
function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + csize);
    files.set(name, () => (method === 0 ? raw : inflateRawSync(raw)));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

async function main() {
  if (upToDate()) {
    console.log(`tools: scrcpy ${SCRCPY_VERSION} already present`);
    return;
  }
  console.log(`tools: downloading ${URL}`);
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256(buf);
  if (got !== ZIP_SHA256) throw new Error(`checksum mismatch for ${ZIP}: ${got}`);
  const files = unzip(buf);
  mkdirSync(outDir, { recursive: true });
  for (const want of WANTED) {
    const entry = [...files.keys()].find((n) => n.split('/').pop() === want);
    if (!entry) throw new Error(`${want} missing from ${ZIP}`);
    writeFileSync(join(outDir, want), files.get(entry)());
  }
  writeFileSync(stamp, `${SCRCPY_VERSION}\n`);
  console.log(`tools: extracted ${WANTED.join(', ')}`);
}

main().catch((e) => {
  console.error(`tools: ${e.message}`);
  process.exit(1);
});
