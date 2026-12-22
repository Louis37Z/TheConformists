import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import type { ConformistsEngine } from '../server/orchestrator/engine.js';

// The engine reads these at import time, so they are set before it is loaded.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conformists-test-'));
const configDir = path.join(tmp, 'config');
const workspace = path.join(tmp, '工作区');
const bin = path.join(tmp, 'bin');
const log = path.join(tmp, 'calls.jsonl');
process.env.HOME = path.join(tmp, 'home');
process.env.CONFORMISTS_HOME = configDir;
process.env.FAKE_CLI_LOG = log;
process.env.FAKE_CLI_DELAY = '2';
for (const d of [configDir, workspace, bin, process.env.HOME]) {
  fs.mkdirSync(d, { recursive: true });
}
const fixture = path.resolve(import.meta.dirname, 'fixtures/fake-cli.mjs');
for (const name of ['agy', 'codex', 'claude']) {
  fs.symlinkSync(fixture, path.join(bin, name));
}
fs.writeFileSync(
  path.join(configDir, 'config.json'),
  JSON.stringify({
    workspaceDir: workspace,
    customPaths: {
      agy: path.join(bin, 'agy'),
      codex: path.join(bin, 'codex'),
      claude: path.join(bin, 'claude'),
    },
  })
);

interface Call {
  kind: string;
  args: string[];
  prompt: string;
  at: number;
}
const calls = (): Call[] =>
  fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 400; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out waiting for ${what}`);
};

let Engine: typeof ConformistsEngine;
let engine: ConformistsEngine;

before(async () => {
  Engine = (await import('../server/orchestrator/engine.js')).ConformistsEngine;
  engine = new Engine();
  engine.init();
  await engine.refreshDiscovery();
});
beforeEach(() => {
  process.env.FAKE_CLI_DELAY = '2';
  engine.updateSettings({ autoOrchestrate: true, maxCoordinationRounds: 6 });
  engine.resetSession();
  fs.rmSync(log, { force: true });
});
after(() => {
  engine.shutdown();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a team is set up once the CLIs are detected', () => {
  const s = engine.getSnapshot();
  assert.equal(s.orchestrator?.modelId, 'gemini-orchestrator');
  assert.ok(s.executors.length >= 2);
});

test('plan, dispatch, report, and finish', async () => {
  await engine.sendUserChat('做一个登录功能', true);
  const s = engine.getSnapshot();
  assert.equal(s.isRunning, false);
  assert.ok(s.tasks.length >= 2);
  assert.ok(s.tasks.every((t) => t.status === 'done'));
  assert.ok(s.tasks.every((t) => t.instruction.includes('a[b[0]]')));
  assert.match(s.chat.at(-1)!.content, /登录功能已完成/);
  assert.ok(s.chat.every((m) => !m.content.includes('[[')));
  assert.equal(s.orchestrator?.liveText, undefined);
});

test('two tasks for one agent run one after the other', async () => {
  process.env.FAKE_CLI_DELAY = '15';
  await engine.sendUserChat('SAME_AGENT', true);
  const s = engine.getSnapshot();
  assert.equal(s.tasks.length, 2);
  assert.equal(s.tasks[0].assigneeId, s.tasks[1].assigneeId);
  assert.ok(s.tasks.every((t) => t.status === 'done'));
  const runs = calls().filter((c) => /的任务【/.test(c.prompt));
  assert.equal(runs.length, 2);
  // The second starts only after the first has streamed its whole reply.
  assert.ok(runs[1].at - runs[0].at > 100, `${runs[1].at - runs[0].at}ms apart`);
});

test('stopping ends the whole run and nothing starts afterwards', async () => {
  process.env.FAKE_CLI_DELAY = '40';
  const run = engine.sendUserChat('做一个登录功能', true);
  await until(
    () => engine.getSnapshot().executors.some((e) => e.status === 'running'),
    'an executor to start'
  );
  engine.stopProject();
  let s = engine.getSnapshot();
  assert.equal(s.isRunning, false);
  assert.ok(s.tasks.every((t) => t.status === 'cancelled'));

  await run;
  const count = calls().length;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(calls().length, count);
  s = engine.getSnapshot();
  assert.ok(s.executors.every((e) => e.status === 'idle'), 'stopped is not an error');
  assert.ok(!calls().some((c) => /轮执行回报/.test(c.prompt)));
});

test('a stopped task can be retried', async () => {
  process.env.FAKE_CLI_DELAY = '40';
  const run = engine.sendUserChat('SAME_AGENT', true);
  await until(() => engine.getSnapshot().tasks.some((t) => t.status === 'running'), 'a task');
  engine.stopProject();
  await run;
  process.env.FAKE_CLI_DELAY = '1';
  const { id } = engine.getSnapshot().tasks[0];
  await engine.retryTask(id);
  assert.equal(engine.getSnapshot().tasks.find((t) => t.id === id)?.status, 'done');
  assert.throws(() => engine.retryTask(id), /只能重试/);
});

test('with auto-advance off, results reach the orchestrator with the next message', async () => {
  engine.updateSettings({ autoOrchestrate: false });
  await engine.sendUserChat('做一个登录功能', true);
  assert.ok(!calls().some((c) => /轮执行回报/.test(c.prompt)));
  await engine.sendUserChat('现在怎么样了');
  assert.match(calls().at(-1)!.prompt, /上次沟通之后的任务结果/);
  await engine.sendUserChat('谢谢');
  assert.doesNotMatch(calls().at(-1)!.prompt, /上次沟通之后的任务结果/);
});

test('changing the orchestrator model keeps the conversation', async () => {
  await engine.sendUserChat('记住暗号是蓝鲸');
  const claude = engine.getSnapshot().models.find((m) => m.backend === 'claude-cli')!;
  const original = engine.getSnapshot().orchestrator!.modelKey;
  engine.setOrchestrator(claude.key);
  await engine.sendUserChat('继续');
  const last = calls().at(-1)!;
  assert.equal(last.kind, 'claude');
  assert.match(last.prompt, /此前对话[\s\S]*蓝鲸/);
  assert.ok(!last.args.some((a) => a.includes('继续')), 'prompt goes over stdin');
  engine.setOrchestrator(original);
});

test('a failing model is reported and leaves nothing running', async () => {
  await engine.sendUserChat('ECHO_FAIL');
  const s = engine.getSnapshot();
  assert.equal(s.isRunning, false);
  assert.equal(s.orchestrator?.status, 'error');
  assert.match(s.chat.at(-1)!.content, /simulated failure/);
});

test('invalid input is rejected instead of being accepted silently', () => {
  assert.throws(() => engine.sendUserChat('  '), /不能为空/);
  assert.throws(() => engine.setOrchestrator('nope'), /模型不可用/);
  assert.throws(() => engine.updateSettings({ maxCoordinationRounds: 0 }), /1 到 20/);
  assert.throws(
    () => engine.createProject({ name: 'x', executionMode: 'local', workspaceDir: path.join(tmp, 'missing') }),
    (e: Error & { code?: string }) => e.code === 'DIR_MISSING'
  );
});

test('a restart keeps projects, even while detection is still running', async () => {
  engine.createProject({ name: '第二个', executionMode: 'local', workspaceDir: workspace });
  engine.shutdown();
  const file = path.join(configDir, 'projects.json');
  const names = () => JSON.parse(fs.readFileSync(file, 'utf8')).projects.map((p: { name: string }) => p.name);
  const before = names();
  assert.equal(before.length, 2);

  const next = new Engine();
  next.init();
  const discovery = next.refreshDiscovery();
  await new Promise((r) => setTimeout(r, 1200)); // longer than the save delay
  assert.deepEqual(names(), before);
  await discovery;
  next.shutdown();
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o077, 0, 'readable by the owner only');
  }
});

test('an unreadable projects file is set aside, not overwritten', () => {
  const file = path.join(configDir, 'projects.json');
  fs.writeFileSync(file, '{ broken');
  const next = new Engine();
  next.init();
  next.shutdown();
  const backup = fs.readdirSync(configDir).find((f) => f.startsWith('projects.json.corrupt-'));
  assert.ok(backup);
  assert.equal(fs.readFileSync(path.join(configDir, backup), 'utf8'), '{ broken');
});
