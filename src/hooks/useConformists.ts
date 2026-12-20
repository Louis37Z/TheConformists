import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  AppSnapshot,
  CloudConfig,
  ExecutionMode,
} from '../../shared/types';

async function postJson<T = unknown>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

export function useConformists() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/snapshot');
      if (res.ok) setSnapshot(await res.json());
    } catch {
      // retry via ws
    }
  }, []);

  useEffect(() => {
    fetchSnapshot();

    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => setConnected(true);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'snapshot' && msg.data) setSnapshot(msg.data);
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        setConnected(false);
        if (!closed) timer = setTimeout(connect, 1800);
      };
      ws.onerror = () => ws.close();
    }

    connect();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [fetchSnapshot]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      setSnapshot(await postJson<AppSnapshot>('/api/refresh'));
    } finally {
      setRefreshing(false);
    }
  }, []);

  const refreshQuotas = useCallback(async () => {
    setRefreshing(true);
    try {
      setSnapshot(await postJson<AppSnapshot>('/api/quotas/refresh'));
    } finally {
      setRefreshing(false);
    }
  }, []);

  const createProject = useCallback(
    async (input: {
      name: string;
      executionMode: ExecutionMode;
      workspaceDir?: string;
      cloudConfig?: CloudConfig;
    }) => {
      const res = await postJson<{ snapshot: AppSnapshot }>(
        '/api/projects',
        input
      );
      setSnapshot(res.snapshot);
    },
    []
  );

  const selectProject = useCallback(async (id: string) => {
    setSnapshot(
      await postJson<AppSnapshot>(
        `/api/projects/${encodeURIComponent(id)}/select`
      )
    );
  }, []);

  const deleteProject = useCallback(async (id: string) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) setSnapshot(await res.json());
  }, []);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    setSnapshot(await postJson<AppSnapshot>('/api/settings', patch));
  }, []);

  const setOrchestrator = useCallback(async (modelKey: string, name?: string) => {
    setSnapshot(
      await postJson<AppSnapshot>('/api/orchestrator', { modelKey, name })
    );
  }, []);

  const addExecutor = useCallback(
    async (modelKey: string, name?: string, specialty?: string) => {
      const res = await postJson<{ snapshot: AppSnapshot }>('/api/executors', {
        modelKey,
        name,
        specialty,
      });
      setSnapshot(res.snapshot);
    },
    []
  );

  const updateExecutor = useCallback(
    async (
      id: string,
      patch: { modelKey?: string; name?: string; specialty?: string }
    ) => {
      const res = await fetch(`/api/executors/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) setSnapshot(await res.json());
    },
    []
  );

  const removeExecutor = useCallback(async (id: string) => {
    const res = await fetch(`/api/executors/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) setSnapshot(await res.json());
  }, []);

  const sendChat = useCallback(async (message: string, dispatch = false) => {
    await postJson('/api/chat', { message, dispatch });
  }, []);

  const triggerDispatch = useCallback(async (note?: string) => {
    await postJson('/api/dispatch', { note });
  }, []);

  const sendBusMessage = useCallback(async (toId: string, content: string) => {
    await postJson('/api/bus/send', { toId, content });
  }, []);

  const stopAgent = useCallback(async (agentId?: string) => {
    setSnapshot(await postJson<AppSnapshot>('/api/stop', { agentId }));
  }, []);

  const resetSession = useCallback(async () => {
    setSnapshot(await postJson<AppSnapshot>('/api/reset'));
  }, []);

  return {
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
  };
}
