import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { listDirectories, pickNativeFolder } from './fsPicker.js';
import { ConformistsEngine, UserError } from './orchestrator/engine.js';
import { isTrustedRequest } from './requestGuard.js';

const DIST_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist'
);

export interface RunningServer {
  url: string;
  engine: ConformistsEngine;
  /** Stop every CLI and save. Resolves once they have had time to exit. */
  close(): Promise<void>;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Start the API and the page on 127.0.0.1. Rejects if the port is taken. */
export function startServer(options: {
  port: number;
  /** The folder dialog to use instead of the one opened through a shell. */
  pickFolder?: typeof pickNativeFolder;
}): Promise<RunningServer> {
  const pickFolder = options.pickFolder ?? pickNativeFolder;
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
    res.json(await pickFolder(str(req.body?.initialDir)));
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
  if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile('index.html', { root: DIST_DIR });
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

  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= new Promise((resolve) => {
      const busy = engine.hasRunningTurns();
      engine.shutdown();
      // Leave the CLIs a moment to exit, including the SIGKILL fallback.
      setTimeout(resolve, busy ? 1800 : 0);
    }));

  return new Promise((resolve, reject) => {
    wss.on('error', () => {}); // ws re-emits the HTTP server's errors
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', reject);
      server.on('error', (err) => console.error('[server] error:', err));
      // Only now, so a second copy that found the port taken wrote nothing.
      engine.init();
      const { port } = server.address() as AddressInfo;
      resolve({ url: `http://127.0.0.1:${port}`, engine, close });
      // Detection takes seconds, so the page is served first and fills in.
      void engine.refreshDiscovery();
      void engine.refreshQuotas();
    });
  });
}
