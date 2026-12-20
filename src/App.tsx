import { useMemo, useState } from 'react';
import { useConformists } from './hooks/useConformists';
import { TopBar } from './components/TopBar';
import { RosterPanel } from './components/RosterPanel';
import { ProgressCanvas } from './components/ProgressCanvas';
import { CommBus } from './components/CommBus';
import { ChatPanel } from './components/ChatPanel';
import { QuotaDrawer } from './components/QuotaDrawer';
import { StreamDrawer } from './components/StreamDrawer';
import { SettingsModal } from './components/SettingsModal';

export default function App() {
  const {
    snapshot,
    connected,
    refreshing,
    refreshAll,
    refreshQuotas,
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

  const [quotaOpen, setQuotaOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(null);

  const inspectedAgent = useMemo(() => {
    if (!snapshot || !inspectedAgentId) return null;
    if (snapshot.orchestrator?.id === inspectedAgentId) {
      return snapshot.orchestrator;
    }
    return (
      snapshot.executors.find((e) => e.id === inspectedAgentId) || null
    );
  }, [snapshot, inspectedAgentId]);

  if (!snapshot) {
    return (
      <div className="flex h-full items-center justify-center bg-[#090B10] text-xs text-slate-400">
        正在探测本地 AI CLI 与额度...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#090B10]">
      <TopBar
        snapshot={snapshot}
        connected={connected}
        refreshing={refreshing}
        onRefresh={refreshAll}
        onOpenQuotas={() => setQuotaOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onStopAll={() => stopAgent()}
      />

      <main className="flex min-h-0 flex-1 overflow-hidden">
        <RosterPanel
          snapshot={snapshot}
          onSetOrchestrator={(modelKey) => setOrchestrator(modelKey)}
          onAddExecutor={(modelKey) => addExecutor(modelKey)}
          onUpdateExecutor={updateExecutor}
          onRemoveExecutor={removeExecutor}
          onInspectAgent={setInspectedAgentId}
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
