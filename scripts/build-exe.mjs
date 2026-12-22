/**
 * Build single-file executables that need no Node.js on the target machine.
 *   npm run build:exe                      for this machine
 *   npm run build:exe -- win-x64 linux-x64 for the named platforms
 * Uses Node's own single-executable support, so the program runs on the same
 * runtime as `npm start`. The runtimes come from nodejs.org, checked against
 * the published checksums.
 */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, 'release', '.exe-build');
const OUT = path.join(ROOT, 'release');
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const NODE = process.version;
const DIST_URL = `https://nodejs.org/dist/${NODE}`;
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

const osName = { win32: 'win', darwin: 'darwin', linux: 'linux' }[process.platform];
const targets = process.argv.slice(2);
if (targets.length === 0) targets.push(`${osName}-${process.arch}`);
for (const t of targets) {
  if (!/^(win|linux|darwin)-(x64|arm64)$/.test(t)) {
    console.error(`Unknown target "${t}". Use win-x64, linux-x64, darwin-arm64, ...`);
    process.exit(1);
  }
  // Apple Silicon refuses to run a binary whose signature is broken, and only
  // macOS has the tool to sign it again.
  if (t.startsWith('darwin') && process.platform !== 'darwin') {
    console.error(`${t} can only be built on macOS.`);
    process.exit(1);
  }
}

const run = (file, args) => execFileSync(file, args, { cwd: ROOT, stdio: 'inherit' });

async function download(name) {
  const res = await fetch(`${DIST_URL}/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchNode(target) {
  const isWin = target.startsWith('win');
  const file = isWin ? `${target}/node.exe` : `node-${NODE}-${target}.tar.gz`;
  const sums = (await download('SHASUMS256.txt')).toString('utf8');
  const expected = sums.split('\n').map((l) => l.split(/\s+/)).find(([, n]) => n === file)?.[0];
  console.log(`[exe] Downloading Node ${NODE} for ${target}...`);
  const data = await download(file);
  if (createHash('sha256').update(data).digest('hex') !== expected) {
    throw new Error(`Checksum mismatch for ${file}`);
  }
  if (isWin) return data;
  const archive = path.join(WORK, `${target}.tar.gz`);
  fs.writeFileSync(archive, data);
  execFileSync('tar', ['-xzf', archive, '-C', WORK, `node-${NODE}-${target}/bin/node`]);
  return fs.readFileSync(path.join(WORK, `node-${NODE}-${target}/bin/node`));
}

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

console.log('[exe] Building the page and the server...');
const bin = (name) => path.join(ROOT, 'node_modules', name);
run(process.execPath, [bin('typescript/bin/tsc'), '-p', 'tsconfig.json']);
run(process.execPath, [bin('typescript/bin/tsc'), '-p', 'tsconfig.server.json', '--noEmit']);
run(process.execPath, [bin('vite/bin/vite.js'), 'build']);
await build({
  entryPoints: [path.join(ROOT, 'server/index.ts')],
  outfile: path.join(WORK, 'server.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: `node${process.versions.node.split('.')[0]}`,
  // Optional native speed-ups of ws; it works without them.
  external: ['bufferutil', 'utf-8-validate'],
  // Only used to find dist/, which the executable carries inside.
  logOverride: { 'empty-import-meta': 'silent' },
});

const dist = path.join(ROOT, 'dist');
const names = fs
  .readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.relative(dist, path.join(e.parentPath, e.name)).split(path.sep).join('/'));
fs.writeFileSync(path.join(WORK, 'index.json'), JSON.stringify(names));
fs.writeFileSync(
  path.join(WORK, 'sea.json'),
  JSON.stringify({
    main: path.join(WORK, 'server.cjs'),
    output: path.join(WORK, 'app.blob'),
    disableExperimentalSEAWarning: true,
    assets: {
      'index.json': path.join(WORK, 'index.json'),
      ...Object.fromEntries(names.map((n) => [n, path.join(dist, n)])),
    },
  })
);
run(process.execPath, ['--experimental-sea-config', path.join(WORK, 'sea.json')]);
const blob = fs.readFileSync(path.join(WORK, 'app.blob'));

for (const target of targets) {
  const out = path.join(
    OUT,
    `TheConformists-v${version}-${target}${target.startsWith('win') ? '.exe' : ''}`
  );
  fs.writeFileSync(out, await fetchNode(target), { mode: 0o755 });
  const mac = target.startsWith('darwin');
  if (mac) run('codesign', ['--remove-signature', out]);
  await inject(out, 'NODE_SEA_BLOB', blob, {
    sentinelFuse: FUSE,
    machoSegmentName: mac ? 'NODE_SEA' : undefined,
  });
  if (mac) run('codesign', ['--sign', '-', out]);
  console.log(`[exe] ${out} (${Math.round(fs.statSync(out).size / 1e6)} MB)`);
}
fs.rmSync(WORK, { recursive: true, force: true });
