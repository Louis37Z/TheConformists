import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { listDirectories, pickNativeFolder } from './fsPicker.js';
import { ConformistsEngine, UserError } from './orchestrator/engine.js';
import { isTrustedRequest } from './requestGuard.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function main() {
  const app = express();
  app.disable('x-powered-by');

  // The API starts agents that can run commands, so only our own page may use
  // it: any other site open in the same browser can also reach 127.0.0.1.
  app.use((req, res, next) => {
    if (isTrustedRequest(req.headers)) return next();
    res.status(403).json({ error: '拒绝来自其他站点的请求' });
  });
  app.use(express.json({ limit: '4mb' }));

  const engine = new ConformistsEngine();
  engine.init();

  const sendSnapshot = (res: Response) => res.json(engine.getSnapshot());

  // Snapshot & Discovery
  app.get('/api/snapshot', (_req, res) => {
    sendSnapshot(res);
  });

  app.post('/api/refresh', async (_req, res) => {
    await Promise.all([engine.refreshDiscovery(), engine.refreshQuotas()]);
    sendSnapshot(res);
  });

  app.post('/api/quotas/refresh', async (_req, res) => {
    await engine.refreshQuotas();
    sendSnapshot(res);
  });

  // Projects CRUD
  app.post('/api/projects', (req, res) => {
    const body = req.body || {};
    engine.createProject({
      name: str(body.name) ?? '',
      executionMode: body.executionMode === 'cloud' ? 'cloud' : 'local',
      workspaceDir: str(body.workspaceDir),
      cloudConfig: body.cloudConfig,
      createDir: body.createDir === true,
    });
    sendSnapshot(res);
  });

  app.post('/api/projects/:id/select', (req, res) => {
    engine.selectProject(req.params.id);
    sendSnapshot(res);
  });

  app.patch('/api/projects/:id', (req, res) => {
    const body = req.body || {};
    engine.updateProject(req.params.id, {
      name: str(body.name),
      executionMode: body.executionMode,
      workspaceDir: str(body.workspaceDir),
      cloudConfig: body.cloudConfig,
      createDir: body.createDir === true,
    });
    sendSnapshot(res);
  });

  app.delete('/api/projects/:id', (req, res) => {
    engine.deleteProject(req.params.id);
    sendSnapshot(res);
  });

  // Cross-platform Workspace Picker APIs
  app.post('/api/fs/pick-folder', async (req, res) => {
    res.json(await pickNativeFolder(str(req.body?.initialDir)));
  });

  app.get('/api/fs/list-dirs', (req, res) => {
    res.json(listDirectories(str(req.query.path)));
  });

  // Settings & Agents
  app.post('/api/settings', (req, res) => {
    engine.updateSettings(req.body || {});
    sendSnapshot(res);
  });

  app.post('/api/orchestrator', (req, res) => {
    const { modelKey, name } = req.body || {};
    engine.setOrchestrator(String(modelKey ?? ''), str(name));
    sendSnapshot(res);
  });

  app.post('/api/executors', (req, res) => {
    const { modelKey, name, specialty } = req.body || {};
    engine.addExecutor(String(modelKey ?? ''), str(name), str(specialty));
    sendSnapshot(res);
  });

  app.patch('/api/executors/:id', (req, res) => {
    engine.updateExecutor(req.params.id, req.body || {});
    sendSnapshot(res);
  });

  app.delete('/api/executors/:id', (req, res) => {
    engine.removeExecutor(req.params.id);
    sendSnapshot(res);
  });

  // Chat, Dispatch, Bus & Controls. These answer once the message is accepted;
  // progress arrives over the WebSocket.
  app.post('/api/chat', (req, res) => {
    const { message, dispatch } = req.body || {};
    void engine.sendUserChat(str(message) ?? '', dispatch === true);
    sendSnapshot(res);
  });

  app.post('/api/dispatch', (req, res) => {
    void engine.triggerDispatch(str(req.body?.note));
    sendSnapshot(res);
  });

  app.post('/api/bus/send', (req, res) => {
    const { toId, content } = req.body || {};
    void engine.sendDirectBusMessage(str(toId) ?? '', str(content) ?? '');
    sendSnapshot(res);
  });

  app.post('/api/tasks/:id/retry', (req, res) => {
    void engine.retryTask(req.params.id);
    sendSnapshot(res);
  });

  app.post('/api/stop', (req, res) => {
    const agentId = str(req.body?.agentId);
    if (agentId) engine.stopAgent(agentId);
    else engine.stopProject();
    sendSnapshot(res);
  });

  app.post('/api/reset', (_req, res) => {
    engine.resetSession();
    sendSnapshot(res);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: '接口不存在' });
  });

  // Serve built frontend in production
  const distDir = path.resolve(__dirname, '../../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError) {
      res.status(400).json({ error: err.message, code: err.code });
      return;
    }
    const status = (err as { status?: number })?.status;
    if (!status || status >= 500) console.error('[api] error:', err);
    res
      .status(status ?? 500)
      .json({ error: err instanceof Error ? err.message : String(err) });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    // Browsers do not apply the same-origin policy to WebSockets.
    verifyClient: ({ req }: { req: http.IncomingMessage }) =>
      isTrustedRequest(req.headers),
  });
  const alive = new WeakSet<WebSocket>();

  wss.on('connection', (ws) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => ws.terminate());
    ws.send(JSON.stringify({ type: 'snapshot', data: engine.getSnapshot() }));
  });

  // Drop connections whose machine slept or whose tab died without closing.
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, 30_000).unref();

  engine.on('snapshot', (snapshot) => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({ type: 'snapshot', data: snapshot });
    for (const ws of wss.clients) {
      if (ws.readyState === ws.OPEN) ws.send(payload);
    }
  });

  const onServerError = (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[TheConformists] 端口 ${PORT} 已被占用，可能已经在运行：${URL_LOCAL}\n` +
          `                 如需另开一个，请设置环境变量 PORT。`
      );
      if (SHOULD_OPEN) openBrowser(URL_LOCAL);
      process.exitCode = 1;
      setTimeout(() => process.exit(1), 300);
      return;
    }
    console.error('[TheConformists] Server error:', err);
    process.exit(1);
  };
  server.on('error', onServerError);
  wss.on('error', () => {}); // ws re-emits the HTTP server's errors

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    engine.shutdown();
    // Leave the CLIs a moment to exit, including the SIGKILL fallback.
    setTimeout(() => process.exit(0), engine.hasRunningTurns() ? 1800 : 0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[TheConformists] Ready at ${URL_LOCAL}`);
    if (SHOULD_OPEN) openBrowser(URL_LOCAL);
    // Detection takes seconds, so the page is served first and fills in.
    void engine.refreshDiscovery();
    void engine.refreshQuotas();
  });
}

main();
