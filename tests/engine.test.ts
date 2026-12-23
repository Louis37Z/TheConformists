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
const limit = path.join(tmp, 'limit.txt');
process.env.FAKE_LIMIT = limit;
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
  fs.rmSync(limit, { force: true });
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

test('a used-up quota pauses tasks, and resuming finishes the run', async () => {
  fs.writeFileSync(limit, `的任务【实现登录接口】\tYou've hit your usage limit. Try again in 2 hours`);
  await engine.sendUserChat('做一个登录功能', true);
  let s = engine.getSnapshot();
  assert.equal(s.isRunning, false);
  assert.deepEqual(
    s.tasks.map((t) => t.status).sort(),
    ['done', 'done', 'paused'].slice(3 - s.tasks.length)
  );
  assert.equal(s.breakpoints.length, 1);
  const [b] = s.breakpoints;
  assert.equal(b.exact, true);
  assert.ok(Math.abs(Date.parse(b.resumeAt!) - Date.now() - 2 * 36e5) < 10_000);
  // The others are done, but the round is judged only as a whole.
  assert.ok(!calls().some((c) => /轮执行回报/.test(c.prompt)));

  engine.resumeDue(); // not due yet
  assert.equal(engine.getSnapshot().breakpoints.length, 1);

  fs.rmSync(limit);
  engine.resumeDue(Date.now() + 3 * 36e5);
  await until(() => !engine.getSnapshot().isRunning, 'the resumed run');
  s = engine.getSnapshot();
  assert.ok(s.tasks.every((t) => t.status === 'done'));
  assert.equal(s.breakpoints.length, 0);
  assert.match(s.chat.at(-1)!.content, /登录功能已完成/);
  const report = calls().filter((c) => /轮执行回报/.test(c.prompt));
  assert.equal(report.length, 1);
  assert.equal(report[0].prompt.match(/状态=完成/g)?.length, s.tasks.length);
});

test('the orchestrator pauses too: planning, and reporting', async () => {
  fs.writeFileSync(limit, '立即将方案拆解\tQuota exceeded\n');
  await engine.sendUserChat('做一个登录功能', true);
  let s = engine.getSnapshot();
  assert.equal(s.orchestrator?.status, 'paused');
  assert.equal(s.breakpoints[0].role, 'orchestrator');
  assert.equal(s.breakpoints[0].exact, false);
  assert.equal(s.tasks.length, 0);

  fs.writeFileSync(limit, '轮执行回报\tQuota exceeded\n');
  await engine.resumeBreakpoint(s.breakpoints[0].id);
  assert.ok(calls().some((c) => /\[续接\][\s\S]*做一个登录功能/.test(c.prompt)));
  s = engine.getSnapshot();
  assert.ok(s.tasks.length > 0 && s.tasks.every((t) => t.status === 'done'));
  assert.equal(s.breakpoints.length, 1);

  // Survives a restart, and another model can take over.
  engine.shutdown();
  const next = new Engine();
  next.init();
  await next.refreshDiscovery();
  assert.equal(next.getSnapshot().breakpoints.length, 1);
  fs.rmSync(limit);
  const claude = next.getSnapshot().models.find((m) => m.backend === 'claude-cli')!;
  await next.resumeBreakpoint(next.getSnapshot().breakpoints[0].id, claude.key);
  s = next.getSnapshot();
  assert.equal(calls().at(-1)!.kind, 'claude');
  assert.match(calls().at(-1)!.prompt, /第 1 轮执行回报[\s\S]*状态=完成/);
  assert.match(s.chat.at(-1)!.content, /登录功能已完成/);
  next.shutdown();
});

test('a paused agent is not asked again until it resumes', async () => {
  fs.writeFileSync(limit, '的任务【\tQuota exceeded\n');
  await engine.sendUserChat('SAME_AGENT', true);
  assert.equal(calls().filter((c) => /的任务【/.test(c.prompt)).length, 1);
  let s = engine.getSnapshot();
  assert.ok(s.tasks.every((t) => t.status === 'paused'));
  assert.equal(s.breakpoints.length, 2);
  fs.rmSync(limit);
  await engine.resumeBreakpoint(s.breakpoints[0].id); // takes both along
  s = engine.getSnapshot();
  assert.ok(s.tasks.every((t) => t.status === 'done'));
  assert.equal(s.breakpoints.length, 0);
});

test('stopping, giving up and writing on all clear a breakpoint', async () => {
  fs.writeFileSync(limit, '的任务【\tQuota exceeded\n回复|用户消息\tx');
  await engine.sendUserChat('SAME_AGENT', true);
  engine.stopProject();
  let s = engine.getSnapshot();
  assert.equal(s.breakpoints.length, 0);
  assert.ok(s.tasks.every((t) => t.status === 'cancelled'));

  await engine.retryTask(s.tasks[0].id);
  await engine.dismissBreakpoint(engine.getSnapshot().breakpoints[0].id);
  assert.equal(engine.getSnapshot().tasks[0].status, 'cancelled');
  assert.equal(engine.getSnapshot().isRunning, false);

  fs.writeFileSync(limit, '暗号\tQuota exceeded\n');
  await engine.sendUserChat('记住暗号');
  assert.equal(engine.getSnapshot().breakpoints.length, 1);
  fs.rmSync(limit);
  await engine.sendUserChat('还在吗');
  s = engine.getSnapshot();
  assert.equal(s.breakpoints.length, 0);
  assert.match(calls().at(-1)!.prompt, /还没有回复的上一条消息：记住暗号[\s\S]*还在吗/);
});

test('attachments reach the orchestrator and the executors', async () => {
  const { saveUpload } = await import('../server/uploads.js');
  const { path: _p, ...file } = {
    path: '',
    ...saveUpload(engine.getSnapshot().activeProjectId, '../../需求 说明.md', Buffer.from('字段叫 token')),
  };
  assert.equal(file.name, '需求 说明.md');
  await engine.sendUserChat('照附件做', true, [file]);
  const [first, task] = [calls()[0], calls().find((c) => /的任务【/.test(c.prompt))!];
  assert.match(first.prompt, /<file name="需求 说明.md">\n字段叫 token/);
  assert.match(task.prompt, /uploads.*需求 说明\.md/);
  assert.doesNotMatch(task.prompt, /字段叫 token/);
  assert.equal(engine.getSnapshot().chat[0].attachments?.[0].name, '需求 说明.md');
});

test('a Codex session is resumed without the flag that resume rejects', async () => {
  const codex = engine.addExecutor(
    engine.getSnapshot().models.find((m) => m.backend === 'codex')!.key
  );
  await engine.sendDirectBusMessage(codex.id, '第一条');
  await engine.sendDirectBusMessage(codex.id, '第二条');
  const last = calls().at(-1)!;
  assert.deepEqual(last.args.slice(0, 2), ['exec', 'resume']);
  assert.ok(!last.args.includes('-s'));
  assert.ok(last.args.some((a) => a.startsWith('sandbox_mode=')));
  engine.removeExecutor(codex.id);
});

test('invalid input is rejected instead of being accepted silently', () => {
  assert.throws(() => engine.sendUserChat('  '), /不能为空/);
  assert.throws(() => engine.setOrchestrator('nope'), /模型不可用/);
  assert.throws(() => engine.updateSettings({ maxCoordinationRounds: 0 }), /1 到 20/);
  const service = { id: 'svc-1', name: 'S', baseUrl: 'https://a.example/v1', apiKey: 'k', models: ['m'] };
  engine.updateSettings({ apiProviders: [service] });
  const shown = engine.getSnapshot().settings.apiProviders[0];
  assert.notEqual(shown.apiKey, 'k');
  assert.equal(engine.checkApiProvider(shown).apiKey, 'k');
  // Otherwise the stored key could be sent anywhere.
  assert.throws(() => engine.checkApiProvider({ ...shown, baseUrl: 'https://b.example/v1' }), /重新填写/);
  assert.throws(() => engine.checkApiProvider({ ...service, baseUrl: 'file:///etc' }), /http/);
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
