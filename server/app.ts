import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Attachment } from '../shared/types.js';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { listDirectories, pickNativeFolder } from './fsPicker.js';
import { ConformistsEngine, UserError } from './orchestrator/engine.js';
import { fileDiff, listChanges } from './git.js';
import { listApiModels } from './adapters/api.js';
import { isTrustedRequest } from './requestGuard.js';
import { findUpload, MAX_UPLOAD_BYTES, saveUpload } from './uploads.js';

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
  const json = express.json({ limit: '4mb' });
  // An upload may itself be a JSON file and must arrive untouched.
  app.use((req, res, next) =>
    req.path === '/api/uploads' ? next() : json(req, res, next)
  );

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

  /** Model names a service offers, before it is saved. */
  app.post('/api/api-models', async (req, res) => {
    const provider = engine.checkApiProvider(req.body || {});
    try {
      res.json({ models: await listApiModels(provider) });
    } catch (err) {
      const cause = (err as { cause?: Error }).cause?.message;
      throw new UserError(
        `获取模型列表失败：${(err as Error).message}${cause ? `（${cause}）` : ''}`
      );
    }
  });

  // Files dropped into a conversation. The body is the file itself.
  app.post(
    '/api/uploads',
    express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES }),
    (req, res) => {
      const name = str(req.query.name) ?? 'file';
      const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res.json(saveUpload(engine.getActiveProject().id, name, data));
    }
  );

  app.get('/api/uploads/:project/:id', (req, res) => {
    const file = findUpload(req.params.project, req.params.id);
    if (!file) {
      res.status(404).json({ error: '附件不存在' });
      return;
    }
    // Shown only as an image; anything else, such as HTML, is just downloaded.
    if (file.mime.startsWith('image/')) res.type(file.mime);
    else res.attachment(file.name).type('application/octet-stream');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Security-Policy', "default-src 'none'; sandbox");
    res.sendFile(file.path, { dotfiles: 'allow' });
  });

  const attachments = (value: unknown): Attachment[] =>
    (Array.isArray(value) ? value : []).slice(0, 20).flatMap((id) => {
      const file = findUpload(engine.getActiveProject().id, String(id));
      if (!file) return [];
      const { path: _path, ...attachment } = file;
      return [attachment];
    });

  // Uncommitted changes in the workspace
  app.get('/api/changes', async (_req, res) => {
    const project = engine.getActiveProject();
    res.json(
      project.executionMode === 'local' && fs.existsSync(project.workspaceDir)
        ? await listChanges(project.workspaceDir)
        : { isRepo: false, files: [] }
    );
  });

  app.get('/api/changes/diff', async (req, res) => {
    const diff = await fileDiff(engine.getActiveProject().workspaceDir, str(req.query.path) ?? '');
    if (diff === undefined) throw new UserError('这个文件现在没有改动');
    res.json({ diff });
  });

  // Direct chats and chat rooms
  const threads = engine.threads;

  app.post('/api/threads', (req, res) => {
    const body = req.body || {};
    threads.create({
      kind: body.kind === 'room' ? 'room' : 'direct',
      title: str(body.title),
      members: Array.isArray(body.members) ? body.members : [],
      maxTurns: body.maxTurns,
    });
    sendSnapshot(res);
  });

  app.patch('/api/threads/:id', (req, res) => {
    threads.update(req.params.id, req.body || {});
    sendSnapshot(res);
  });

  app.delete('/api/threads/:id', (req, res) => {
    threads.remove(req.params.id);
    sendSnapshot(res);
  });

  app.post('/api/threads/:id/select', (req, res) => {
    threads.select(req.params.id);
    sendSnapshot(res);
  });

  app.post('/api/threads/:id/messages', (req, res) => {
    const { message, attachments: files } = req.body || {};
    void threads.send(req.params.id, str(message) ?? '', attachments(files));
    sendSnapshot(res);
  });

  app.post('/api/threads/:id/start', (req, res) => {
    void threads.start(req.params.id);
    sendSnapshot(res);
  });

  app.post('/api/threads/:id/stop', (req, res) => {
    threads.stop(req.params.id);
    sendSnapshot(res);
  });

  app.post('/api/threads/:id/members', (req, res) => {
    threads.addMember(req.params.id, req.body || {});
    sendSnapshot(res);
  });

  app.patch('/api/threads/:id/members/:member', (req, res) => {
    threads.updateMember(req.params.id, req.params.member, req.body || {});
    sendSnapshot(res);
  });

  app.delete('/api/threads/:id/members/:member', (req, res) => {
    threads.removeMember(req.params.id, req.params.member);
    sendSnapshot(res);
  });

  // Work paused for lack of quota
  app.post('/api/breakpoints/:id/resume', (req, res) => {
    void engine.resumeBreakpoint(req.params.id, str(req.body?.modelKey));
    sendSnapshot(res);
  });

  app.post('/api/breakpoints/:id/dismiss', (req, res) => {
    void engine.dismissBreakpoint(req.params.id);
    sendSnapshot(res);
  });

  // Chat, Dispatch, Bus & Controls. These answer once the message is accepted;
  // progress arrives over the WebSocket.
  app.post('/api/chat', (req, res) => {
    const { message, dispatch, attachments: files } = req.body || {};
    void engine.sendUserChat(str(message) ?? '', dispatch === true, attachments(files));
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
