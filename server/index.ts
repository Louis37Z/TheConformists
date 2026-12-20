import cors from 'cors';
import express from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { listDirectories, pickNativeFolder } from './fsPicker.js';
import { ConformistsEngine } from './orchestrator/engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 4310);

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // non-fatal
  }
}

async function main() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '4mb' }));

  const engine = new ConformistsEngine();
  await engine.init();

  // Snapshot & Discovery
  app.get('/api/snapshot', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  app.post('/api/refresh', async (_req, res) => {
    await Promise.all([engine.refreshDiscovery(), engine.refreshQuotas()]);
    res.json(engine.getSnapshot());
  });

  app.post('/api/quotas/refresh', async (_req, res) => {
    await engine.refreshQuotas();
    res.json(engine.getSnapshot());
  });

  // Projects CRUD
  app.post('/api/projects', (req, res) => {
    try {
      const { name, executionMode, workspaceDir, cloudConfig } = req.body || {};
      const project = engine.createProject({
        name: String(name || ''),
        executionMode: executionMode === 'cloud' ? 'cloud' : 'local',
        workspaceDir: workspaceDir ? String(workspaceDir) : undefined,
        cloudConfig,
      });
      res.json({ project, snapshot: engine.getSnapshot() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/projects/:id/select', (req, res) => {
    try {
      engine.selectProject(req.params.id);
      res.json(engine.getSnapshot());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/projects/:id', (req, res) => {
    engine.updateProject(req.params.id, req.body || {});
    res.json(engine.getSnapshot());
  });

  app.delete('/api/projects/:id', (req, res) => {
    try {
      engine.deleteProject(req.params.id);
      res.json(engine.getSnapshot());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Cross-platform Workspace Picker APIs
  app.post('/api/fs/pick-folder', async (req, res) => {
    const initialDir = req.body?.initialDir;
    const result = await pickNativeFolder(
      typeof initialDir === 'string' ? initialDir : undefined
    );
    res.json(result);
  });

  app.get('/api/fs/list-dirs', (req, res) => {
    const dir = typeof req.query.path === 'string' ? req.query.path : undefined;
    res.json(listDirectories(dir));
  });

  // Settings & Agents
  app.post('/api/settings', async (req, res) => {
    try {
      await engine.updateSettings(req.body || {});
      res.json(engine.getSnapshot());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/orchestrator', (req, res) => {
    try {
      const { modelKey, name } = req.body || {};
      engine.setOrchestrator(modelKey, name);
      res.json(engine.getSnapshot());
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/executors', (req, res) => {
    try {
      const { modelKey, name, specialty } = req.body || {};
      const created = engine.addExecutor(modelKey, name, specialty);
      res.json({ executor: created, snapshot: engine.getSnapshot() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/executors/:id', (req, res) => {
    engine.updateExecutor(req.params.id, req.body || {});
    res.json(engine.getSnapshot());
  });

  app.delete('/api/executors/:id', (req, res) => {
    engine.removeExecutor(req.params.id);
    res.json(engine.getSnapshot());
  });

  // Chat, Dispatch, Bus & Controls
  app.post('/api/chat', (req, res) => {
    const { message, dispatch } = req.body || {};
    if (!message || typeof message !== 'string') {
      res.status(400).json({ error: 'message is required' });
      return;
    }
    engine.sendUserChat(message, Boolean(dispatch)).catch((err) => {
      console.error('[chat] error:', err);
    });
    res.json({ ok: true });
  });

  app.post('/api/dispatch', (req, res) => {
    const { note } = req.body || {};
    engine.triggerDispatch(note).catch((err) => {
      console.error('[dispatch] error:', err);
    });
    res.json({ ok: true });
  });

  app.post('/api/bus/send', (req, res) => {
    const { toId, content } = req.body || {};
    if (!toId || !content) {
      res.status(400).json({ error: 'toId and content are required' });
      return;
    }
    engine.sendDirectBusMessage(toId, content).catch((err) => {
      console.error('[bus/send] error:', err);
    });
    res.json({ ok: true });
  });

  app.post('/api/stop', (req, res) => {
    const { agentId } = req.body || {};
    if (agentId) {
      engine.stopAgent(agentId);
    } else {
      engine.stopProject();
    }
    res.json(engine.getSnapshot());
  });

  app.post('/api/reset', (_req, res) => {
    engine.resetSession();
    res.json(engine.getSnapshot());
  });

  // Serve built frontend in production
  const distDir = path.resolve(__dirname, '../../dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set<WebSocket>();

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.send(JSON.stringify({ type: 'snapshot', data: engine.getSnapshot() }));
    ws.on('close', () => clients.delete(ws));
  });

  engine.on('snapshot', (snapshot) => {
    const payload = JSON.stringify({ type: 'snapshot', data: snapshot });
    for (const ws of clients) {
      if (ws.readyState === ws.OPEN) {
        ws.send(payload);
      }
    }
  });

  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${PORT}`;
    console.log(`[TheConformists] Ready at ${url}`);
    if (process.argv.includes('--open') || process.env.OPEN_BROWSER === '1') {
      openBrowser(url);
    }
  });
}

main().catch((err) => {
  console.error('[TheConformists] Fatal startup error:', err);
  process.exit(1);
});
