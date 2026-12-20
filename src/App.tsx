import { useEffect, useMemo, useState } from 'react';
import { useConformists } from './hooks/useConformists';
import { TopBar } from './components/TopBar';
import { RosterPanel } from './components/RosterPanel';
import { ProgressCanvas } from './components/ProgressCanvas';
import { CommBus } from './components/CommBus';
import { ChatPanel } from './components/ChatPanel';
import { QuotaDrawer } from './components/QuotaDrawer';
import { StreamDrawer } from './components/StreamDrawer';
import { SettingsModal } from './components/SettingsModal';
import { NewProjectModal } from './components/NewProjectModal';

function getInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem('theconformists-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  } catch {
    // ignore
  }
  return 'dark';
}

export default function App() {
  const {
    snapshot,
    connected,
    refreshing,
    refreshAll,
    refreshQuotas,
    createProject,
    selectProject,
    deleteProject,
    updateSettings,
    setOrchestrator,
    addExecutor,
    updateExecutor,
    removeExecutor,
    sendChat,
    triggerDispatch,
    sendBusMessage,
    stopAgent,
    resetSession,
  } = useConformists();

  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const [quotaOpen, setQuotaOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('theconformists-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const inspectedAgent = useMemo(() => {
    if (!snapshot || !inspectedAgentId) return null;
    if (snapshot.orchestrator?.id === inspectedAgentId) {
      return snapshot.orchestrator;
    }
    return snapshot.executors.find((e) => e.id === inspectedAgentId) || null;
  }, [snapshot, inspectedAgentId]);

  if (!snapshot) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg)] text-xs text-[var(--text-3)]">
        加载中...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--bg)]">
      <TopBar
        snapshot={snapshot}
        connected={connected}
        refreshing={refreshing}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onRefresh={refreshAll}
        onOpenQuotas={() => setQuotaOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onStopAll={() => stopAgent()}
      />

      <main className="flex min-h-0 flex-1 overflow-hidden">
        <RosterPanel
          snapshot={snapshot}
          onSelectProject={selectProject}
          onDeleteProject={deleteProject}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onSetOrchestrator={(modelKey) => setOrchestrator(modelKey)}
          onAddExecutor={(modelKey) => addExecutor(modelKey)}
          onUpdateExecutor={updateExecutor}
          onRemoveExecutor={removeExecutor}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <ProgressCanvas
            snapshot={snapshot}
            onInspectAgent={setInspectedAgentId}
            onStopAgent={(id) => stopAgent(id)}
          />
          <CommBus snapshot={snapshot} onSendBus={sendBusMessage} />
        </div>

        <ChatPanel
          snapshot={snapshot}
          onSendChat={sendChat}
          onDispatch={() => triggerDispatch()}
          onToggleAuto={(autoOrchestrate) =>
            updateSettings({ autoOrchestrate })
          }
          onReset={resetSession}
        />
      </main>

      <NewProjectModal
        open={newProjectOpen}
        defaultWorkspaceDir={snapshot.settings.workspaceDir}
        geminiMountedDirs={snapshot.geminiWebMountedDirs}
        onCreate={createProject}
        onClose={() => setNewProjectOpen(false)}
      />

      <QuotaDrawer
        open={quotaOpen}
        quotas={snapshot.quotas}
        refreshing={refreshing}
        onRefresh={refreshQuotas}
        onClose={() => setQuotaOpen(false)}
      />

      <StreamDrawer
        agent={inspectedAgent}
        onStop={(id) => stopAgent(id)}
        onClose={() => setInspectedAgentId(null)}
      />

      <SettingsModal
        open={settingsOpen}
        snapshot={snapshot}
        onSave={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}
