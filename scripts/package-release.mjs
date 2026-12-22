import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version || '0.2.0';
const RELEASE_DIR = path.join(ROOT, 'release');
const STAGE_NAME = `TheConformists-v${VERSION}-portable`;
const STAGE_DIR = path.join(RELEASE_DIR, STAGE_NAME);

console.log(`[package] Building production artifacts for v${VERSION}...`);
execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });

console.log('[package] Preparing portable stage directory...');
fs.rmSync(STAGE_DIR, { recursive: true, force: true });
fs.mkdirSync(STAGE_DIR, { recursive: true });

// Copy built frontend & backend
fs.cpSync(path.join(ROOT, 'dist'), path.join(STAGE_DIR, 'dist'), {
  recursive: true,
});
fs.cpSync(path.join(ROOT, 'dist-server'), path.join(STAGE_DIR, 'dist-server'), {
  recursive: true,
});

// Create minimal runtime-only package.json (100% pure JS deps -> runs on Windows, macOS & Linux)
const runtimePkg = {
  name: pkg.name,
  version: VERSION,
  private: true,
  type: 'module',
  scripts: {
    start: 'node dist-server/server/index.js --open',
  },
  dependencies: {
    'cross-spawn': pkg.dependencies['cross-spawn'],
    express: pkg.dependencies.express,
    ws: pkg.dependencies.ws,
  },
};
fs.writeFileSync(
  path.join(STAGE_DIR, 'package.json'),
  JSON.stringify(runtimePkg, null, 2) + '\n',
  'utf8'
);

console.log('[package] Installing cross-platform pure-JS production dependencies...');
execSync('npm install --omit=dev --no-audit --no-fund', {
  cwd: STAGE_DIR,
  stdio: 'inherit',
});

// Cross-platform launchers
const startWindows = `@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  where fnm >nul 2>nul
  if not errorlevel 1 (
    for /f "tokens=*" %%i in ('fnm env --use-on-cd --shell cmd') do %%i
  )
)
where node >nul 2>nul
if errorlevel 1 (
  echo [TheConformists] Node.js ^>= 18 is required. Download from https://nodejs.org/
  pause
  exit /b 1
)
node dist-server/server/index.js --open
pause
`;

const startMacos = `#!/bin/bash
set -e
cd "$(dirname "$0")"

# Ensure Homebrew / nvm / fnm / Volta / local bins are available when double-clicked from Finder
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.volta/bin:$HOME/.npm-global/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  source "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 || true
fi
if command -v fnm >/dev/null 2>&1; then
  eval "$(fnm env --shell bash)" >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[TheConformists] Node.js >= 18 is required. Install via https://nodejs.org/ or 'brew install node'."
  read -p "Press Enter to close..."
  exit 1
fi

echo "Starting TheConformists..."
exec node dist-server/server/index.js --open
`;

const startLinux = `#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
export PATH="/usr/local/bin:$HOME/.local/bin:$HOME/.volta/bin:$HOME/.npm-global/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "[TheConformists] Node.js >= 18 is required."
  exit 1
fi
exec node dist-server/server/index.js --open
`;

const portableReadme = `# TheConformists v${VERSION} (跨平台便携版)

无需 \`npm install\` 或构建，解压即用（仅需本机已安装 Node.js >= 18）。

## 启动方式

- **Windows**：双击 \`start-windows.bat\`
- **macOS**：双击 \`start-macos.command\`（如系统首次提示未验证开发者，右键 -> 打开，或在终端运行 \`chmod +x start-macos.command && ./start-macos.command\`）
- **Linux**：运行 \`chmod +x start-linux.sh && ./start-linux.sh\`
- **任意系统终端**：运行 \`node dist-server/server/index.js --open\`

启动后会自动打开浏览器访问 \`http://127.0.0.1:4310\`，并自动探测本机已安装的 \`agy\`、\`codex\`、\`claude\`、\`gemini\`、\`dsh\` CLI 与额度。
`;

fs.writeFileSync(path.join(STAGE_DIR, 'start-windows.bat'), startWindows.replace(/\n/g, '\r\n'), 'utf8');
fs.writeFileSync(path.join(STAGE_DIR, 'start-macos.command'), startMacos, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(STAGE_DIR, 'start-linux.sh'), startLinux, { encoding: 'utf8', mode: 0o755 });
fs.writeFileSync(path.join(STAGE_DIR, 'README.md'), portableReadme, 'utf8');

// Produce .zip and .tar.gz archives
const zipPath = path.join(RELEASE_DIR, `${STAGE_NAME}.zip`);
const tgzPath = path.join(RELEASE_DIR, `${STAGE_NAME}.tar.gz`);
fs.rmSync(zipPath, { force: true });
fs.rmSync(tgzPath, { force: true });

if (process.platform === 'win32') {
  console.log('[package] Creating .zip archive...');
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${STAGE_DIR}' -DestinationPath '${zipPath}' -Force"`,
    { stdio: 'inherit' }
  );
  console.log('[package] Creating .tar.gz archive (macOS/Linux friendly)...');
  execSync(`tar -czf "${tgzPath}" -C "${RELEASE_DIR}" "${STAGE_NAME}"`, {
    stdio: 'inherit',
  });
} else {
  execSync(`zip -rq "${zipPath}" "${STAGE_NAME}"`, { cwd: RELEASE_DIR, stdio: 'inherit' });
  execSync(`tar -czf "${tgzPath}" -C "${RELEASE_DIR}" "${STAGE_NAME}"`, {
    stdio: 'inherit',
  });
}

console.log(`[package] Done!`);
console.log(`  Folder: ${STAGE_DIR}`);
console.log(`  ZIP:    ${zipPath}`);
console.log(`  TAR.GZ: ${tgzPath}`);
