import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { ModelOption } from '../../shared/types';
import type { MemberInput } from '../hooks/useConformists';
import { ModelPicker } from './ModelPicker';
import { Button, Dialog, Field, FormError, IconButton } from './ui';

type Member = Required<MemberInput> & { key: number };

const SCENES: Array<{ label: string; members: Array<[name: string, persona: string]> }> = [
  { label: '自由讨论', members: [['', ''], ['', ''], ['', '']] },
  {
    label: '辩论',
    members: [
      ['正方', '坚定支持论题，用事实和例子论证'],
      ['反方', '坚定反对论题，专挑对方论证的漏洞'],
      ['主持人', '控制节奏，追问双方回避的问题，适时小结分歧'],
    ],
  },
  {
    label: '方案评审',
    members: [
      ['架构师', '关心结构、边界和长期维护成本'],
      ['挑刺的', '专找边界情况、故障和安全问题'],
      ['产品', '站在用户角度，关心是否真的解决问题、能否更简单'],
    ],
  },
  {
    label: '头脑风暴',
    members: [
      ['脑洞', '提出大胆、少见的点子，不急着考虑可行性'],
      ['务实派', '把点子变成能落地的做法，指出代价'],
      ['连接者', '把不同人的点子组合起来，联想到别的领域'],
    ],
  },
];

export function NewRoomDialog({
  models,
  onCreate,
  onClose,
}: {
  models: ModelOption[];
  onCreate: (input: { title: string; members: MemberInput[]; maxTurns: number }) => Promise<unknown>;
  onClose: () => void;
}) {
  // Different vendors first: a room of one model mostly agrees with itself.
  const [ranked] = useState(() => {
    const usable = models.filter((m) => m.backend !== 'gemini-web');
    const first = usable.filter((m, i) => usable.findIndex((x) => x.provider === m.provider) === i);
    return [...first, ...usable.filter((m) => !first.includes(m))];
  });
  const modelAt = (i: number) => ranked[i % Math.max(ranked.length, 1)]?.key ?? '';
  const [scene, setScene] = useState(0);
  const [title, setTitle] = useState('');
  const [maxTurns, setMaxTurns] = useState('20');
  const [members, setMembers] = useState<Member[]>(() =>
    SCENES[0].members.map(([name, specialty], i) => ({ key: i, modelKey: modelAt(i), name, specialty }))
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const patch = (key: number, change: Partial<Member>) =>
    setMembers(members.map((m) => (m.key === key ? { ...m, ...change } : m)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onCreate({
        title,
        maxTurns: Number(maxTurns),
        members: members.map(({ key: _key, ...m }) => m),
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <Dialog
      title="新建聊天室"
      width={620}
      onClose={onClose}
      footer={
        <>
          <div className="min-w-0 flex-1">
            <FormError>{error}</FormError>
          </div>
          <Button onClick={onClose}>取消</Button>
          <Button type="submit" form="new-room" tone="primary" disabled={saving || members.length < 2}>
            创建
          </Button>
        </>
      }
    >
      <form id="new-room" onSubmit={submit} className="space-y-5 p-4">
        <div role="radiogroup" aria-label="场景" className="flex flex-wrap gap-2">
          {SCENES.map((s, i) => (
            <button
              key={s.label}
              type="button"
              role="radio"
              aria-checked={scene === i}
              onClick={() => {
                setScene(i);
                // Keep the models already chosen; only the roles change.
                setMembers(
                  s.members.map(([name, specialty], n) => ({
                    key: members[n]?.key ?? Date.now() + n,
                    modelKey: members[n]?.modelKey ?? modelAt(n),
                    name,
                    specialty,
                  }))
                );
              }}
              className={`h-8 rounded-lg border px-3 text-sm transition ${
                scene === i
                  ? 'border-ink bg-raised font-medium'
                  : 'border-line text-ink-2 hover:border-line-strong'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-ink-2">成员</legend>
          <ul className="space-y-2">
            {members.map((m, i) => (
              <li key={m.key} className="rounded-xl border border-line p-2.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <ModelPicker
                      models={models}
                      value={m.modelKey}
                      onChange={(modelKey) => patch(m.key, { modelKey })}
                    />
                  </div>
                  <input
                    aria-label={`成员 ${i + 1} 的名字`}
                    value={m.name}
                    maxLength={20}
                    placeholder="名字（默认用模型名）"
                    onChange={(e) => patch(m.key, { name: e.target.value })}
                    className="field !w-[38%]"
                  />
                  <IconButton
                    label={`移除成员 ${i + 1}`}
                    disabled={members.length <= 2}
                    onClick={() => setMembers(members.filter((x) => x !== m))}
                  >
                    <X className="h-3.5 w-3.5" />
                  </IconButton>
                </div>
                <input
                  aria-label={`成员 ${i + 1} 的角色设定`}
                  value={m.specialty}
                  maxLength={300}
                  placeholder="角色设定（可选），例如：说话直接的资深后端"
                  onChange={(e) => patch(m.key, { specialty: e.target.value })}
                  className="field mt-2"
                />
              </li>
            ))}
          </ul>
          {members.length < 8 && (
            <Button
              tone="ghost"
              className="mt-2"
              onClick={() =>
                setMembers([
                  ...members,
                  { key: Date.now(), modelKey: modelAt(members.length), name: '', specialty: '' },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              添加成员
            </Button>
          )}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="名称" hint="留空则用第一句话">
            <input
              className="field"
              value={title}
              maxLength={40}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="连续聊几条后停下" hint="防止没人看着时一直消耗额度">
            <input
              type="number"
              min={1}
              max={200}
              required
              className="field"
              value={maxTurns}
              onChange={(e) => setMaxTurns(e.target.value)}
            />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}
