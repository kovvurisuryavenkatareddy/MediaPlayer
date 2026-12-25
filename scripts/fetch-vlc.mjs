// Downloads the official VLC build, verifies its SHA-256, and keeps only what libVLC needs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const version = '3.0.24';
const name = `vlc-${version}-win64.zip`;
const url = `https://download.videolan.org/pub/videolan/vlc/${version}/win64/${name}`;
const out = resolve(import.meta.dirname, '..', 'vendor', 'vlc');

if (existsSync(join(out, 'libvlc.dll'))) { console.log('libVLC already present'); process.exit(0); }

const get = async (u) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const expected = (await get(`${url}.sha256`)).toString().trim().split(/\s+/)[0].toLowerCase();
const zip = await get(url);
const actual = createHash('sha256').update(zip).digest('hex');
if (actual !== expected) throw new Error(`Checksum mismatch: ${actual} != ${expected}`);
console.log('SHA-256 verified', actual);

const tmp = mkdtempSync(join(tmpdir(), 'vlc-'));
try {
  writeFileSync(join(tmp, name), zip);
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', name], { cwd: tmp });
  const src = join(tmp, `vlc-${version}`);
  mkdirSync(out, { recursive: true });
  for (const f of ['libvlc.dll', 'libvlccore.dll', 'COPYING.txt', 'AUTHORS.txt']) cpSync(join(src, f), join(out, f));
  cpSync(join(src, 'plugins'), join(out, 'plugins'), { recursive: true });
  for (const d of ['gui', 'lua', 'control']) rmSync(join(out, 'plugins', d), { recursive: true, force: true });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log('libVLC ready in', out);
