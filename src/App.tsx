import { useCallback, useEffect, useRef, useState } from 'react';
import type { Breakpoint, ProjectSummary, ThreadView } from '../shared/types';
import { ActivityPanel } from './components/ActivityPanel';
import { AddAgentDialog, AgentDrawer } from './components/AgentDrawer';
import { ChatPanel } from './components/ChatPanel';
import { NewRoomDialog } from './components/NewRoomDialog';
import { ProjectDialog } from './components/ProjectDialog';
import { QuotaDrawer } from './components/QuotaDrawer';
import { ModeBar, Rail, type Mode } from './components/Rail';
import { SettingsDialog } from './components/SettingsDialog';
import { Sidebar } from './components/Sidebar';
import { TeamPanel } from './components/TeamPanel';
import { ThreadPanel } from './components/ThreadPanel';
import { TopBar } from './components/TopBar';
import {
  Button,
  Dialog,
  Splitter,
  StatusIcon,
  Toasts,
  type Toast,
} from './components/ui';
import { useStoredNumber } from './hooks/ui';
import { useConformists } from './hooks/useConformists';

type Overlay =
  | { kind: 'menu' }
  | { kind: 'quota' }
  | { kind: 'settings' }
  | { kind: 'project'; project?: ProjectSummary }
  | { kind: 'agent'; id: string }
  | { kind: 'add-executor' }
  | { kind: 'add-member'; thread: string }
  | { kind: 'new-room' }
  | {
      kind: 'confirm';
      title: string;
      body: string;
      action: string;
      run: () => Promise<unknown>;
      done?: string;
    };

type View = 'chat' | 'team' | 'activity';
const VIEWS: Array<[View, string]> = [
  ['chat', '统筹'],
  ['team', '成员'],
  ['activity', '动态'],
];

function useMode(): [Mode, (mode: Mode) => void] {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      const saved = localStorage.getItem('theconformists-mode');
      return saved === 'direct' || saved === 'room' ? saved : 'team';
    } catch {
      return 'team';
    }
  });
  return [
    mode,
    (next) => {
      setMode(next);
      try {
        localStorage.setItem('theconformists-mode', next);
      } catch {
        // private mode
      }
    },
  ];
}

function useTheme() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
  );
  useEffect(() => window.desktop?.setTheme(theme), [theme]);
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    // Without this every element fades at its own pace and the switch smears.
    root.dataset.switching = '';
    root.dataset.theme = next;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => delete root.dataset.switching)
    );
    setTheme(next);
    try {
      // Stored only on an explicit choice; until then the system decides.
      localStorage.setItem('theconformists-theme', next);
    } catch {
      // private mode
    }
  };
  return { theme, toggle };
}

function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);
  const notify = useCallback((text: string, error = false) => {
    const id = nextId.current++;
    setToasts((prev) => [...prev.slice(-2), { id, text, error }]);
    setTimeout(
      () => setToasts((prev) => prev.filter((t) => t.id !== id)),
      error ? 6000 : 2500
    );
  }, []);
  return { toasts, notify };
}

export default function App() {
  const { snapshot, connected, refreshing, api } = useConformists();
  const { theme, toggle: toggleTheme } = useTheme();
  const { toasts, notify } = useToasts();
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [mode, setMode] = useMode();
  const [view, setView] = useState<View>('chat');
  const [sideWidth, setSideWidth] = useStoredNumber('theconformists-side', 400);
  const [activityHeight, setActivityHeight] = useStoredNumber(
    'theconformists-activity',
    360
  );
  const close = () => setOverlay(null);

  /** Run an action and report a failure. Resolves to whether it worked. */
  const attempt = async (action: Promise<unknown>, done?: string) => {
    try {
      await action;
      if (done) notify(done);
      return true;
    } catch (err) {
      notify((err as Error).message, true);
      return false;
    }
  };

  const running = snapshot?.isRunning;
  const projectName = snapshot?.activeProject?.name;
  useEffect(() => {
    document.title = `${running ? '运行中 · ' : ''}${
      projectName ? `${projectName} · ` : ''
    }TheConformists`;
  }, [running, projectName]);

  // A file dropped beside a conversation would otherwise replace the page.
  useEffect(() => {
    const ignore = (e: DragEvent) => {
      if (!e.defaultPrevented && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      e.preventDefault();
    };
    window.addEventListener('dragover', ignore);
    window.addEventListener('drop', ignore);
    return () => {
      window.removeEventListener('dragover', ignore);
      window.removeEventListener('drop', ignore);
    };
  }, []);

  if (!snapshot) {
    return (
      <div className="titlebar flex h-full items-center justify-center gap-2 text-ink-2">
        <StatusIcon status="running" />
        正在启动…
      </div>
    );
  }

  const { orchestrator, executors, models, activeProject } = snapshot;
  const agents = [...(orchestrator ? [orchestrator] : []), ...executors];
  const everyone = [...agents, ...snapshot.threads.flatMap((t) => t.members)];
  const inspected =
    overlay?.kind === 'agent' ? everyone.find((a) => a.id === overlay.id) : undefined;
  const home = snapshot.threads.find((t) => t.members.some((m) => m.id === inspected?.id));

  const openAgent = (id: string) => setOverlay({ kind: 'agent', id });
  const addExecutor = () => setOverlay({ kind: 'add-executor' });
  const editProject = (project: ProjectSummary) =>
    setOverlay({ kind: 'project', project });
  const retryTask = (id: string) => void attempt(api.retryTask(id));
  const refreshAll = () => void attempt(api.refreshAll());
  const openSettings = () => setOverlay({ kind: 'settings' });
  const breakpointActions = {
    onResume: (id: string, modelKey?: string) => void attempt(api.resumeBreakpoint(id, modelKey)),
    onDismiss: (id: string) => void attempt(api.dismissBreakpoint(id)),
  };

  const openConversation = (next: Mode, thread?: string) => {
    close();
    setMode(next);
    if (next === 'team') setView('chat');
    if (thread && next !== 'team' && snapshot.activeThreads[next] !== thread) {
      void attempt(api.selectThread(thread));
    }
  };
  const openBreakpoint = async (b: Breakpoint) => {
    close();
    if (b.projectId !== snapshot.activeProjectId && !(await attempt(api.selectProject(b.projectId)))) {
      return;
    }
    setMode(b.threadKind ?? 'team');
    setView('chat');
    if (b.threadId) void attempt(api.selectThread(b.threadId));
  };
  const newChat = (modelKey?: string) => {
    // Unless told otherwise, with the model of the chat it is opened from.
    const open = snapshot.threads.find((t) => t.id === snapshot.activeThreads.direct);
    const known = [modelKey, open?.members[0].modelKey, orchestrator?.modelKey, models[0]?.key];
    const key = known.find((k) => models.some((m) => m.key === k));
    if (!key) return notify('还没有可用的模型', true);
    void attempt(api.createThread({ kind: 'direct', members: [{ modelKey: key }] }));
  };
  const closeThread = (t: ThreadView) => {
    if (t.messages.length === 0) return void attempt(api.removeThread(t.id));
    setOverlay({
      kind: 'confirm',
      title: `删除「${t.title || (t.kind === 'room' ? '聊天室' : '对话')}」？`,
      body: `聊天记录会一并删除，无法恢复。${t.isRunning ? '正在进行的回复会被中止。' : ''}`,
      action: '删除',
      run: () => api.removeThread(t.id),
    });
  };

  const sidebar = (
    <Sidebar
      snapshot={snapshot}
      onSelect={(id) => {
        close();
        if (id !== snapshot.activeProjectId) void attempt(api.selectProject(id));
      }}
      onNew={() => setOverlay({ kind: 'project' })}
      onEdit={editProject}
      onDelete={(p) =>
        setOverlay({
          kind: 'confirm',
          title: `删除项目「${p.name}」？`,
          body: `对话、任务和通信记录会一并删除，无法恢复。${
            p.executionMode === 'local' ? '工作目录里的文件不受影响。' : ''
          }${p.isRunning ? '正在运行的 AI 会被中止。' : ''}`,
          action: '删除',
          run: () => api.deleteProject(p.id),
          done: '项目已删除',
        })
      }
      mode={mode}
      onOpenConversation={openConversation}
      onOpenBreakpoint={(b) => void openBreakpoint(b)}
    />
  );

  return (
    <div className="flex h-full">
      <Rail
        snapshot={snapshot}
        mode={mode}
        theme={theme}
        onMode={setMode}
        onToggleTheme={toggleTheme}
        onOpenSettings={openSettings}
      />
      <div className="hidden w-60 shrink-0 border-r border-line lg:block">{sidebar}</div>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          snapshot={snapshot}
          theme={theme}
          onOpenMenu={() => setOverlay({ kind: 'menu' })}
          onEditProject={() => activeProject && editProject(activeProject)}
          onToggleTheme={toggleTheme}
          onOpenQuotas={() => setOverlay({ kind: 'quota' })}
          onOpenSettings={openSettings}
          onStopAll={() => void attempt(api.stop(), '已全部中止')}
        />

        {!connected && (
          <div
            role="alert"
            className="flex shrink-0 items-center gap-2 bg-danger/10 px-4 py-1.5 text-xs text-danger"
          >
            <StatusIcon status="error" />
            与本地服务的连接已断开，正在重连。下面显示的可能不是最新状态。
          </div>
        )}

        {mode !== 'team' ? (
          <main className="min-h-0 flex-1">
            <ThreadPanel
              key={mode}
              kind={mode}
              snapshot={snapshot}
              onCreate={mode === 'room' ? () => setOverlay({ kind: 'new-room' }) : newChat}
              onSelect={(id) => void attempt(api.selectThread(id))}
              onClose={closeThread}
              onUpdate={(id, patch) => void attempt(api.updateThread(id, patch))}
              onSend={(id, text, files) => attempt(api.sendToThread(id, text, files))}
              onStart={(id) => void attempt(api.startRoom(id))}
              onStop={(id) => void attempt(api.stopThread(id))}
              onModel={(thread, member, modelKey) =>
                void attempt(api.updateMember(thread, member, { modelKey }))
              }
              onOpenMember={openAgent}
              onAddMember={(thread) => setOverlay({ kind: 'add-member', thread })}
              onOpenSettings={openSettings}
              {...breakpointActions}
            />
          </main>
        ) : (
          <main className="flex min-h-0 flex-1 max-md:flex-col">
            <div
              role="group"
              aria-label="视图"
              className="flex shrink-0 gap-1 border-b border-line bg-panel p-1.5 md:hidden"
            >
              {VIEWS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                  className={`h-8 flex-1 rounded-lg text-sm ${
                    view === key ? 'bg-hover font-semibold text-ink' : 'text-ink-3'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={`min-h-0 min-w-0 flex-1 ${view === 'chat' ? '' : 'max-md:hidden'}`}>
              <ChatPanel
                snapshot={snapshot}
                onSend={(text, dispatch, files) => attempt(api.sendChat(text, dispatch, files))}
                onDispatch={() => attempt(api.triggerDispatch())}
                onStop={(id) => void attempt(api.stop(id))}
                onRetryTask={retryTask}
                onToggleAuto={(autoOrchestrate) =>
                  void attempt(api.updateSettings({ autoOrchestrate }))
                }
                onReset={() =>
                  setOverlay({
                    kind: 'confirm',
                    title: '开始新会话？',
                    body: '当前项目的对话、任务和通信记录会被清空，各 AI 也会忘记之前的内容。团队配置保留。',
                    action: '清空并开始',
                    run: api.resetSession,
                  })
                }
                onRefresh={refreshAll}
                onOpenAgent={openAgent}
                onAddExecutor={addExecutor}
                onModel={(key) => void attempt(api.setOrchestrator(key))}
                onOpenSettings={openSettings}
                {...breakpointActions}
              />
            </div>

            <div className="hidden md:flex">
              <Splitter
                axis="x"
                label="调整右侧面板宽度"
                value={sideWidth}
                min={320}
                max={640}
                onChange={setSideWidth}
              />
            </div>

            <aside
              className={`flex min-h-0 flex-col max-md:!w-full max-md:flex-1 md:max-w-[46%] md:shrink-0 ${
                view === 'chat' ? 'max-md:hidden' : ''
              }`}
              style={{ width: sideWidth }}
            >
              <div className={`min-h-0 flex-1 ${view === 'activity' ? 'max-md:hidden' : ''}`}>
                <TeamPanel
                  snapshot={snapshot}
                  onOpenAgent={openAgent}
                  onStopAgent={(id) => void attempt(api.stop(id))}
                  onAddExecutor={addExecutor}
                />
              </div>
              <div className="hidden md:block">
                <Splitter
                  axis="y"
                  label="调整动态面板高度"
                  value={activityHeight}
                  min={160}
                  max={720}
                  onChange={setActivityHeight}
                />
              </div>
              <div
                className={`min-h-0 max-md:!h-auto max-md:flex-1 md:max-h-[65%] md:shrink-0 ${
                  view === 'team' ? 'max-md:hidden' : ''
                }`}
                style={{ height: activityHeight }}
              >
                <ActivityPanel
                  snapshot={snapshot}
                  onSendBus={(to, content) => attempt(api.sendBusMessage(to, content))}
                  onRetryTask={retryTask}
                />
              </div>
            </aside>
          </main>
        )}
        <ModeBar snapshot={snapshot} mode={mode} onMode={setMode} />
      </div>

      {overlay?.kind === 'menu' && (
        <Dialog title="项目" side width={300} onClose={close}>
          <div className="min-h-0 flex-1">{sidebar}</div>
        </Dialog>
      )}
      {overlay?.kind === 'project' && (
        <ProjectDialog
          project={overlay.project}
          defaultWorkspaceDir={snapshot.settings.workspaceDir}
          geminiMountedDirs={snapshot.geminiWebMountedDirs}
          onSubmit={(input) =>
            overlay.project
              ? api.updateProject(overlay.project.id, input)
              : api.createProject(input)
          }
          onClose={close}
        />
      )}
      {overlay?.kind === 'quota' && (
        <QuotaDrawer
          quotas={snapshot.quotas}
          refreshing={refreshing}
          onRefresh={() => void attempt(api.refreshQuotas())}
          onClose={close}
        />
      )}
      {overlay?.kind === 'settings' && (
        <SettingsDialog
          snapshot={snapshot}
          onSave={async (patch) => {
            await api.updateSettings(patch);
            notify('设置已保存');
          }}
          onRefresh={refreshAll}
          onClose={close}
        />
      )}
      {overlay?.kind === 'add-executor' && (
        <AddAgentDialog
          role="executor"
          models={models}
          usedKeys={agents.map((a) => a.modelKey)}
          onAdd={(a) => api.addExecutor(a.modelKey, a.name, a.specialty)}
          onClose={close}
        />
      )}
      {overlay?.kind === 'add-member' && (
        <AddAgentDialog
          role="member"
          models={models}
          usedKeys={
            snapshot.threads.find((t) => t.id === overlay.thread)?.members.map((m) => m.modelKey) ?? []
          }
          onAdd={(a) => api.addMember(overlay.thread, a)}
          onClose={close}
        />
      )}
      {overlay?.kind === 'new-room' && (
        <NewRoomDialog
          models={models}
          onCreate={(input) => api.createThread({ kind: 'room', ...input })}
          onClose={close}
        />
      )}
      {inspected && (
        <AgentDrawer
          key={inspected.id}
          agent={inspected}
          models={models}
          onStop={() => void attempt(api.stop(inspected.id))}
          onSave={async (patch) => {
            if (home) {
              await api.updateMember(home.id, inspected.id, patch);
            } else if (inspected.role === 'orchestrator') {
              await api.setOrchestrator(patch.modelKey, patch.name);
            } else {
              await api.updateExecutor(inspected.id, patch);
            }
            notify('已保存');
          }}
          onRemove={
            home
              ? home.kind === 'room' && home.members.length > 2
                ? () => {
                    close();
                    void attempt(api.removeMember(home.id, inspected.id));
                  }
                : undefined
              : inspected.role === 'executor'
              ? () =>
                  setOverlay({
                    kind: 'confirm',
                    title: `移除「${inspected.name}」？`,
                    body: '它的输出记录会一并删除，已完成的任务结果保留。如果正在运行，会先中止。',
                    action: '移除',
                    run: () => api.removeExecutor(inspected.id),
                    done: '已移除',
                  })
              : undefined
          }
          onClose={close}
        />
      )}
      {overlay?.kind === 'confirm' && (
        <Dialog
          title={overlay.title}
          width={420}
          onClose={close}
          footer={
            <>
              <Button onClick={close}>取消</Button>
              <Button
                tone="danger"
                onClick={async () => {
                  close();
                  await attempt(overlay.run(), overlay.done);
                }}
              >
                {overlay.action}
              </Button>
            </>
          }
        >
          <p className="p-4 text-ink-2">{overlay.body}</p>
        </Dialog>
      )}
      <Toasts items={toasts} />
    </div>
  );
}
