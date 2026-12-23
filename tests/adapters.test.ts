import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { AppSettings } from '../shared/types.js';
import type { RunTurnParams } from '../server/adapters/base.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conformists-adapters-'));
const ws = path.join(tmp, 'ws');
fs.mkdirSync(ws);
process.env.CONFORMISTS_HOME = path.join(tmp, 'config');
process.env.HOME = path.join(tmp, 'home');

/** What the fake service answers with, one entry per request. */
let script: Array<(res: http.ServerResponse) => void> = [];
const bodies: any[] = [];
const service = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d)).on('end', () => {
    if (body) bodies.push(JSON.parse(body));
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'b' }, { id: 'models/a' }] }));
      return;
    }
    script.shift()!(res);
  });
});
const stream = (...deltas: object[]) => (res: http.ServerResponse) => {
  for (const delta of deltas) res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  res.end(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`);
};
const call = (name: string, args: object, id = 'c1') => {
  const json = JSON.stringify(args);
  return stream(
    { tool_calls: [{ index: 0, id, function: { name, arguments: json.slice(0, 5) } }] },
    { tool_calls: [{ index: 0, function: { arguments: json.slice(5) } }] }
  );
};
const fail = (status: number, body: object, headers = {}) => (res: http.ServerResponse) => {
  res.writeHead(status, headers).end(JSON.stringify(body));
};

let settings: AppSettings;
let api: typeof import('../server/adapters/api.js');
let more: typeof import('../server/adapters/more.js');
let git: typeof import('../server/git.js');

before(async () => {
  await new Promise<void>((r) => service.listen(0, '127.0.0.1', r));
  const { getDefaultSettings } = await import('../server/store.js');
  api = await import('../server/adapters/api.js');
  more = await import('../server/adapters/more.js');
  git = await import('../server/git.js');
  settings = {
    ...getDefaultSettings(),
    apiProviders: [
      {
        id: 's',
        name: 'S',
        baseUrl: `http://127.0.0.1:${(service.address() as AddressInfo).port}/v1/`,
        apiKey: 'k',
        models: ['org/m'],
      },
    ],
  };
});
after(() => {
  service.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const run = (prompt: string, extra: Partial<RunTurnParams> = {}) =>
  api.apiAdapter.runTurn({
    modelId: 's/org/m',
    prompt,
    cwd: ws,
    executionMode: 'local',
    settings,
    ...extra,
  });

test('API: replies stream in, and the conversation is remembered', async () => {
  assert.deepEqual(await api.listApiModels(settings.apiProviders[0]), ['a', 'b']);
  script = [stream({ content: '你' }, { content: '好' }), stream({ content: '嗯' })];
  let live = '';
  const first = await run('一', { onTextDelta: (d) => (live += d) });
  assert.equal(first.text, '你好');
  assert.equal(live, '你好');
  assert.equal(first.usage?.totalTokens, 13);
  bodies.length = 0;
  await run('二', { sessionId: first.sessionId });
  assert.deepEqual(bodies[0].messages.map((m: any) => m.content), ['一', '你好', '二']);
  assert.equal(bodies[0].model, 'org/m');
  assert.match((await run('三', { sessionId: 'api-gone' })).error!, /session/);
});

test('API: tools work on files, but not outside the workspace', async () => {
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'secret');
  fs.symlinkSync(tmp, path.join(ws, 'link'));
  script = [
    call('write_file', { path: 'src/a.txt', content: 'one two' }),
    call('edit_file', { path: 'src/a.txt', old_text: 'two', new_text: '$& 2' }),
    call('read_file', { path: '../secret.txt' }),
    call('read_file', { path: 'link/secret.txt' }),
    call('write_file', { path: 'link/new/x.txt', content: 'x' }),
    call('run_command', { command: 'echo out; exit 3' }),
    stream({ content: '完成' }),
  ];
  bodies.length = 0;
  const res = await run('改');
  assert.equal(res.error, undefined);
  assert.equal(fs.readFileSync(path.join(ws, 'src/a.txt'), 'utf8'), 'one $& 2');
  const results = bodies.at(-1).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content);
  for (const r of results.slice(2, 5)) assert.match(r, /工作区以外/);
  assert.match(results[5], /out[\s\S]*退出代码 3/);
  assert.ok(!fs.existsSync(path.join(tmp, 'new')));
});

test('API: in restricted mode nothing can be changed', async () => {
  script = [call('run_command', { command: 'touch bad' }), stream({ content: '好' })];
  bodies.length = 0;
  await run('改', { settings: { ...settings, permissionMode: 'safe' } });
  assert.deepEqual(
    bodies[0].tools.map((t: any) => t.function.name),
    ['list_files', 'read_file']
  );
  assert.ok(!fs.existsSync(path.join(ws, 'bad')));
});

test('API: models without tools still talk, and a quota is told from a failure', async () => {
  script = [fail(400, { error: { message: 'tools not supported' } }), stream({ content: '好' })];
  assert.equal((await run('hi')).text, '好');
  script = [fail(429, { error: { message: 'slow down' } }, { 'retry-after': '120' })];
  const limited = await run('hi');
  assert.equal(limited.limited, true);
  assert.ok(Math.abs(Date.parse(limited.limitResetsAt!) - Date.now() - 120_000) < 5000);
  script = [fail(401, { error: { message: 'bad key' } })];
  const denied = await run('hi');
  assert.equal(denied.limited, undefined);
  assert.match(denied.error!, /401.*bad key/);
});

/** A program that prints given lines; it replays what the real CLIs print. */
function program(name: string, lines: object[], after = ''): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node\nprocess.stdin.resume();\n${lines
      .map((l) => `console.log(${JSON.stringify(JSON.stringify(l))});`)
      .join('\n')}\n${after || 'process.exit(0);'}\n`,
    { mode: 0o755 }
  );
  return file;
}
const runCli = (backend: string, pathKey: string, file: string) =>
  more.moreAdapters.find((a) => a.backend === backend)!.runTurn({
    modelId: 'default',
    prompt: 'hi',
    cwd: ws,
    executionMode: 'local',
    settings: { ...settings, customPaths: { [pathKey]: file } },
  });

test('the event streams of the other CLIs are understood', async () => {
  const claudeStyle = [
    { type: 'system', subtype: 'init', session_id: 'S1' },
    { type: 'user', message: { content: [{ type: 'text', text: 'hi' }] }, session_id: 'S1' },
    { type: 'assistant', message: { content: [{ type: 'text', text: '你好' }] }, session_id: 'S1' },
    { type: 'result', is_error: false, result: '你好', session_id: 'S1', usage: { inputTokens: 11, outputTokens: 5 } },
  ];
  const openCode = [
    { type: 'step_start', sessionID: 'S1', part: {} },
    { type: 'text', sessionID: 'S1', part: { text: '你好' } },
    { type: 'step_finish', sessionID: 'S1', part: { tokens: { input: 11, output: 5 } } },
  ];
  const copilot = [
    { type: 'session.start', data: { sessionId: 'S1' } },
    { type: 'user.message', data: { content: 'hi' } },
    { type: 'assistant.message_start', data: {} },
    { type: 'assistant.message_delta', data: { deltaContent: '你' } },
    { type: 'assistant.message_delta', data: { deltaContent: '好' } },
    { type: 'assistant.message', data: { content: '你好', inputTokens: 11, outputTokens: 5 } },
  ];
  const cases: Array<[string, string, object[]]> = [
    ['qwen-code', 'qwen', claudeStyle],
    ['codebuddy', 'codebuddy', claudeStyle],
    ['grok-cli', 'grok', claudeStyle],
    ['opencode', 'opencode', openCode],
    ['kilo', 'kilo', openCode],
    ['copilot', 'copilot', copilot],
  ];
  await Promise.all(
    cases.map(async ([backend, key, events]) => {
      const res = await runCli(backend, key, program(key, events));
      assert.deepEqual(
        [backend, res.text, res.sessionId, res.usage?.totalTokens, res.error],
        [backend, '你好', 'S1', 16, undefined]
      );
    })
  );
});

test('a CLI that would sleep until its quota returns is stopped', async () => {
  const file = program(
    'sleepy',
    [{ type: 'system', subtype: 'retry', session_id: 'S1', data: { delayMs: 3_600_000 } }],
    "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"
  );
  const started = Date.now();
  const res = await runCli('qwen-code', 'qwen', file);
  assert.equal(res.limited, true);
  assert.ok(Math.abs(Date.parse(res.limitResetsAt!) - Date.now() - 3_600_000) < 10_000);
  assert.ok(Date.now() - started < 5000);
});

test('any other command can take part', async () => {
  assert.deepEqual(more.splitCommand(`"C:\\a b\\x.exe" -p 'q r' --m=1`), ['C:\\a b\\x.exe', '-p', 'q r', '--m=1']);
  const custom = more.moreAdapters.find((a) => a.backend === 'custom-cli')!;
  const mine = { ...settings, customClis: [{ id: 'c', name: 'Cat', command: 'cat -' }] };
  const res = await custom.runTurn({
    modelId: 'c',
    prompt: '第一行\n{"a":1}',
    cwd: ws,
    executionMode: 'local',
    settings: mine,
  });
  assert.equal(res.text, '第一行\n{"a":1}');
});

test('workspace changes are listed and shown', async () => {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  assert.equal((await git.listChanges(repo)).isRepo, false);
  const g = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
  g('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, '新 文件.txt'), 'a\nb\n');
  assert.deepEqual((await git.listChanges(repo)).files, [
    { path: '新 文件.txt', status: '?', added: 2, removed: 0 },
  ]);
  g('add', '.');
  g('commit', '-qm', 'x');
  fs.writeFileSync(path.join(repo, '新 文件.txt'), 'a\nc\nd\n');
  const { branch, files } = await git.listChanges(repo);
  assert.equal(branch, 'main');
  assert.deepEqual(files, [{ path: '新 文件.txt', status: 'M', added: 2, removed: 1 }]);
  assert.match((await git.fileDiff(repo, '新 文件.txt'))!, /-b\n\+c\n\+d/);
  assert.equal(await git.fileDiff(repo, '../secret.txt'), undefined);
});
