import { useState } from 'react';
import { CheckCircle2, X, XCircle } from 'lucide-react';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[85vh] w-full max-w-[560px] flex-col rounded-xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
          <span className="text-sm font-semibold text-[var(--text)]">设置</span>
          <button
            onClick={onClose}
            className="rounded p-1 text-[var(--text-3)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--text-2)]">执行权限</label>
              <select
                value={permissionMode}
                onChange={(e) =>
                  setPermissionMode(e.target.value as 'auto' | 'safe')
                }
                className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 text-[var(--text)] outline-none"
              >
                <option value="auto">自动执行</option>
                <option value="safe">只读安全</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[var(--text-2)]">自动统筹轮次</label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxRounds}
                onChange={(e) => setMaxRounds(Number(e.target.value))}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[var(--text)] outline-none"
              />
            </div>
          </div>

          {/* CLI Detection */}
          <div>
            <div className="mb-1.5 text-[11px] font-semibold text-[var(--text-3)]">
              CLI 状态 ({snapshot.platform})
            </div>
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
              {snapshot.providers.map((p) => {
                const pMeta = PROVIDER_META[p.provider];
                return (
                  <div
                    key={p.backend}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {p.installed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" />
                        )}
                        <span className="font-medium text-[var(--text)]">
                          {p.label}
                        </span>
                        <span className={`rounded px-1.5 py-0 text-[10px] ${pMeta.pill}`}>
                          {p.modelCount}
                        </span>
                      </div>
                      {(p.binaryPath || p.note) && (
                        <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-[var(--text-3)]">
                          {p.binaryPath || p.note}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--text-2)]">
                DeepSeek API Key
              </label>
              <input
                type="password"
                value={deepseekApiKey}
                onChange={(e) => setDeepseekApiKey(e.target.value)}
                placeholder="环境变量或填写"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[var(--text)] outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--text-2)]">
                DSH Profile
              </label>
              <input
                value={deepseekProfile}
                onChange={(e) => setDeepseekProfile(e.target.value)}
                placeholder="headless"
                className="w-full rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1.5 font-mono text-[var(--text)] outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[11px] font-semibold text-[var(--text-3)]">
              自定义 CLI 路径
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['agy', 'codex', 'dsh', 'claude', 'gemini'] as const).map(
                (key) => (
                  <div key={key}>
                    <label className="mb-0.5 block font-mono text-[10px] uppercase text-[var(--text-3)]">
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
                      placeholder="自动探测"
                      className="w-full rounded border border-[var(--border)] bg-[var(--inset)] px-2 py-1 font-mono text-[11px] text-[var(--text)] outline-none"
                    />
                  </div>
                )
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-4 py-2.5">
          <button
            onClick={onClose}
            className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-2)] hover:text-[var(--text)]"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
