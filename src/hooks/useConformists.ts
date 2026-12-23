import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppSettings,
  AppSnapshot,
  CloudConfig,
  ExecutionMode,
  ThreadKind,
} from '../../shared/types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

export interface ProjectInput {
  name: string;
  executionMode: ExecutionMode;
  workspaceDir?: string;
  cloudConfig?: CloudConfig;
  /** Create the directory if it does not exist yet */
  createDir?: boolean;
}

export interface MemberInput {
  modelKey: string;
  name?: string;
  specialty?: string;
}

export async function request<T>(
  method: string,
  url: string,
  body?: unknown
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('连接不上本地服务，请确认它还在运行');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(
      data?.error || `请求失败（${res.status}）`,
      data?.code
    );
  }
  return data as T;
}

export type Api = ReturnType<typeof useConformists>['api'];

export function useConformists() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // HTTP answers and WebSocket pushes race; never go back to an older state.
  const apply = useCallback((next: AppSnapshot) => {
    setSnapshot((prev) => (prev && prev.rev > next.rev ? prev : next));
  }, []);

  useEffect(() => {
    let closed = false;
    let attempt = 0;
    let ws: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
      };
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'snapshot') apply(msg.data);
      };
      ws.onclose = () => {
        if (closed) return;
        setConnected(false);
        timer = setTimeout(connect, Math.min(8000, 500 * 2 ** attempt++));
      };
    }

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [apply]);

  const api = useMemo(() => {
    const id = encodeURIComponent;
    const send = async (method: string, url: string, body?: unknown) => {
      const next = await request<AppSnapshot>(method, url, body);
      apply(next);
      return next;
    };
    const refresh = async (url: string) => {
      setRefreshing(true);
      try {
        await send('POST', url);
      } finally {
        setRefreshing(false);
      }
    };

    return {
      refreshAll: () => refresh('/api/refresh'),
      refreshQuotas: () => refresh('/api/quotas/refresh'),
      createProject: (input: ProjectInput) =>
        send('POST', '/api/projects', input),
      updateProject: (projectId: string, patch: Partial<ProjectInput>) =>
        send('PATCH', `/api/projects/${id(projectId)}`, patch),
      selectProject: (projectId: string) =>
        send('POST', `/api/projects/${id(projectId)}/select`),
      deleteProject: (projectId: string) =>
        send('DELETE', `/api/projects/${id(projectId)}`),
      updateSettings: (patch: Partial<AppSettings>) =>
        send('POST', '/api/settings', patch),
      setOrchestrator: (modelKey: string, name?: string) =>
        send('POST', '/api/orchestrator', { modelKey, name }),
      addExecutor: (modelKey: string, name?: string, specialty?: string) =>
        send('POST', '/api/executors', { modelKey, name, specialty }),
      updateExecutor: (
        agentId: string,
        patch: { modelKey?: string; name?: string; specialty?: string }
      ) => send('PATCH', `/api/executors/${id(agentId)}`, patch),
      removeExecutor: (agentId: string) =>
        send('DELETE', `/api/executors/${id(agentId)}`),
      sendChat: (message: string, dispatch = false, attachments: string[] = []) =>
        send('POST', '/api/chat', { message, dispatch, attachments }),
      triggerDispatch: () => send('POST', '/api/dispatch', {}),
      sendBusMessage: (toId: string, content: string) =>
        send('POST', '/api/bus/send', { toId, content }),
      retryTask: (taskId: string) =>
        send('POST', `/api/tasks/${id(taskId)}/retry`),
      stop: (agentId?: string) => send('POST', '/api/stop', { agentId }),
      resetSession: () => send('POST', '/api/reset'),

      createThread: (input: {
        kind: ThreadKind;
        title?: string;
        members: MemberInput[];
        maxTurns?: number;
      }) => send('POST', '/api/threads', input),
      updateThread: (thread: string, patch: { title?: string; maxTurns?: number }) =>
        send('PATCH', `/api/threads/${id(thread)}`, patch),
      removeThread: (thread: string) => send('DELETE', `/api/threads/${id(thread)}`),
      selectThread: (thread: string) => send('POST', `/api/threads/${id(thread)}/select`),
      sendToThread: (thread: string, message: string, attachments: string[] = []) =>
        send('POST', `/api/threads/${id(thread)}/messages`, { message, attachments }),
      startRoom: (thread: string) => send('POST', `/api/threads/${id(thread)}/start`),
      stopThread: (thread: string) => send('POST', `/api/threads/${id(thread)}/stop`),
      addMember: (thread: string, member: MemberInput) =>
        send('POST', `/api/threads/${id(thread)}/members`, member),
      updateMember: (thread: string, member: string, patch: Partial<MemberInput>) =>
        send('PATCH', `/api/threads/${id(thread)}/members/${id(member)}`, patch),
      removeMember: (thread: string, member: string) =>
        send('DELETE', `/api/threads/${id(thread)}/members/${id(member)}`),

      resumeBreakpoint: (breakpoint: string, modelKey?: string) =>
        send('POST', `/api/breakpoints/${id(breakpoint)}/resume`, { modelKey }),
      dismissBreakpoint: (breakpoint: string) =>
        send('POST', `/api/breakpoints/${id(breakpoint)}/dismiss`),
    };
  }, [apply]);

  return { snapshot, connected, refreshing, api };
}
