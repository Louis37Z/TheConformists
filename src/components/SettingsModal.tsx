import { useState } from 'react';
import { CheckCircle2, Globe, X, XCircle } from 'lucide-react';
import type { AppSettings, AppSnapshot } from '../../shared/types';
import { PROVIDER_META } from '../lib/theme';

interface SettingsModalProps {
  open: boolean;
  snapshot: AppSnapshot;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  open,
  snapshot,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [workspaceDir, setWorkspaceDir] = useState(
    snapshot.settings.workspaceDir
  );
  const [permissionMode, setPermissionMode] = useState<'auto' | 'safe'>(
    snapshot.settings.permissionMode
  );
  const [maxRounds, setMaxRounds] = useState(
    snapshot.settings.maxCoordinationRounds
  );
  const [deepseekApiKey, setDeepseekApiKey] = useState(
    snapshot.settings.deepseekApiKey || ''
  );
  const [deepseekProfile, setDeepseekProfile] = useState(
    snapshot.settings.deepseekProfile || 'headless'
  );
  const [customPaths, setCustomPaths] = useState({
    agy: snapshot.settings.customPaths.agy || '',
    codex: snapshot.settings.customPaths.codex || '',
    dsh: snapshot.settings.customPaths.dsh || '',
    claude: snapshot.settings.customPaths.claude || '',
    gemini: snapshot.settings.customPaths.gemini || '',
  });
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        workspaceDir: workspaceDir.trim(),
        permissionMode,
        maxCoordinationRounds: Number(maxRounds) || 6,
        deepseekApiKey: deepseekApiKey.trim(),
        deepseekProfile: deepseekProfile.trim() || 'headless',
        customPaths,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[86vh] w-full max-w-[600px] flex-col rounded-2xl border border-[#252D40] bg-[#0D1018] shadow-2xl">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#1E2433] px-5">
          <span className="text-sm font-semibold text-slate-100">
            本地 CLI 与工作区配置
          </span>
          <button
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Workspace & Execution Mode */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-slate-400">工作区路径</label>
              <input
                value={workspaceDir}
                onChange={(e) => setWorkspaceDir(e.target.value)}
                className="w-full rounded-lg border border-[#242C3F] bg-[#0A0D14] px-3 py-1.5 font-mono text-slate-200 outline-none focus:border-blue-500/70"
              />
            </div>

            <div>
              <label className="mb-1 block text-slate-400">执行权限</label>
              <select
                value={permissionMode}
                onChange={(e) =>
                  setPermissionMode(e.target.value as 'auto' | 'safe')
                }
                className="w-full rounded-lg border border-[#242C3F] bg-[#0A0D14] px-3 py-1.5 text-slate-200 outline-none"
              >
                <option value="auto">自动执行（读写工作区）</option>
                <option value="safe">安全模式（只读/需确认）</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-slate-400">自动统筹轮次上限</label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxRounds}
                onChange={(e) => setMaxRounds(Number(e.target.value))}
                className="w-full rounded-lg border border-[#242C3F] bg-[#0A0D14] px-3 py-1.5 font-mono text-slate-200 outline-none"
              />
            </div>
          </div>

          {/* Provider Detection Matrix */}
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              CLI 探测状态
            </div>
            <div className="space-y-1.5">
              {snapshot.providers.map((p) => {
                const pMeta = PROVIDER_META[p.provider];
                return (
                  <div
                    key={p.backend}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#1E2536] bg-[#111521] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {p.installed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                        )}
                        <span className="font-medium text-slate-200">
                          {p.label}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0 text-[10px] ${pMeta.badge}`}
                        >
                          {p.modelCount} 模型
                        </span>
                      </div>
                      {(p.binaryPath || p.note) && (
                        <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-slate-500">
                          {p.binaryPath || p.note}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* DeepSeek Credentials */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-slate-400">
                DeepSeek API Key (可选)
              </label>
              <input
                type="password"
                value={deepseekApiKey}
                onChange={(e) => setDeepseekApiKey(e.target.value)}
                placeholder="留空则使用环境变量 DEEPSEEK_API_KEY"
                className="w-full rounded-lg border border-[#242C3F] bg-[#0A0D14] px-3 py-1.5 font-mono text-slate-200 outline-none focus:border-blue-500/70"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-400">DSH Profile</label>
              <input
                value={deepseekProfile}
                onChange={(e) => setDeepseekProfile(e.target.value)}
                placeholder="headless"
                className="w-full rounded-lg border border-[#242C3F] bg-[#0A0D14] px-3 py-1.5 font-mono text-slate-200 outline-none focus:border-blue-500/70"
              />
            </div>
          </div>

          {/* Custom Binary Paths */}
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              自定义 CLI 路径（留空自动探测）
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(['agy', 'codex', 'dsh', 'claude', 'gemini'] as const).map(
                (key) => (
                  <div key={key}>
                    <label className="mb-0.5 block font-mono text-[10px] uppercase text-slate-500">
                      {key}
                    </label>
                    <input
                      value={customPaths[key]}
                      onChange={(e) =>
                        setCustomPaths((prev) => ({
                          ...prev,
                          [key]: e.target.value,
                        }))
                      }
                      placeholder={`自动探测 ${key}`}
                      className="w-full rounded-md border border-[#242C3F] bg-[#0A0D14] px-2.5 py-1 font-mono text-[11px] text-slate-200 outline-none focus:border-blue-500/70"
                    />
                  </div>
                )
              )}
            </div>
          </div>

          {/* Gemini Web Task Mode Mounted Folders */}
          {snapshot.geminiWebMountedDirs.length > 0 && (
            <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-300">
                <Globe className="h-3.5 w-3.5" />
                <span>Gemini 网页版任务模式已挂载目录</span>
              </div>
              <div className="mt-1 space-y-0.5 font-mono text-[11px] text-slate-300">
                {snapshot.geminiWebMountedDirs.map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#1E2433] px-5 py-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-[#252E42] px-3.5 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存并刷新'}
          </button>
        </div>
      </div>
    </div>
  );
}
