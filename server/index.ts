import { spawn } from 'node:child_process';
import { startServer } from './app.js';

const PORT = Number(process.env.PORT || 4310);
const URL_LOCAL = `http://127.0.0.1:${PORT}`;
const SHOULD_OPEN =
  process.argv.includes('--open') || process.env.OPEN_BROWSER === '1';

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'win32'
      ? ['cmd.exe', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]];
  const child = spawn(command as string, args as string[], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  // Headless machines have no opener, which is reported as an event.
  child.on('error', () => console.log(`[TheConformists] Open ${url} manually`));
  child.unref();
}

try {
  const server = await startServer({ port: PORT });
  const shutdown = () => void server.close().then(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown); // the console window was closed
  console.log(`[TheConformists] Ready at ${server.url}`);
  if (SHOULD_OPEN) openBrowser(server.url);
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
    console.error(
      `[TheConformists] 端口 ${PORT} 已被占用，可能已经在运行：${URL_LOCAL}\n` +
        `                 如需另开一个，请设置环境变量 PORT。`
    );
    if (SHOULD_OPEN) openBrowser(URL_LOCAL);
  } else {
    console.error('[TheConformists] Server error:', err);
  }
  setTimeout(() => process.exit(1), 300);
}
