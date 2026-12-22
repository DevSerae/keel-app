import { useState } from 'react';
import { GitBranch, Columns3 } from 'lucide-react';
import { api } from '../lib/api';
import { toastError, ui, useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { cx, modelName } from '../lib/util';
import { Field, Modal, Toggle } from './ui';
import { ModelOptions } from './ModelOptions';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Claude Code's permission modes, with its names, in its Shift+Tab order.
// 'default' is the SDK's name for what Claude Code calls Manual.
export const MODES = [
  { v: 'default', l: 'Manual', d: 'Asks before file edits and commands' },
  { v: 'acceptEdits', l: 'Accept edits', d: 'Edits files without asking, asks before commands' },
  { v: 'plan', l: 'Plan mode', d: 'Read-only: explores and proposes a plan for you to approve' },
  { v: 'auto', l: 'Auto mode', d: 'A safety check approves safe actions and asks or refuses risky ones' },
  { v: 'bypassPermissions', l: 'Bypass Permissions', d: 'Never asks. Only for sandboxed or fully trusted projects' },
  { v: 'dontAsk', l: "Don't Ask", d: 'Never asks: anything not already allowed is refused' },
];

export function NewChat({ onClose, initialPrompt = '' }: { onClose: () => void; initialPrompt?: string }) {
  const s = useStore((x) => x.settings)!;
  const projects = useStore((x) => x.projects);
  const models = useStore((x) => x.models);
  const pickable = models.filter((m) => !m.alias && !m.legacy);
  const defaultId = models.find((m) => m.alias && m.value === s.defaultModel)?.resolved ?? s.defaultModel;
  const cur = useStore((x) => x.ui.projectId);
  const [projectId, setProjectId] = useState<string>(cur ?? projects[0]?.id ?? '');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [model, setModel] = useState(s.defaultModel);
  const [effort, setEffort] = useState(s.defaultEffort);
  const [mode, setMode] = useState(s.defaultMode);
  const [worktree, setWorktree] = useState(s.worktreeByDefault);
  const [compare, setCompare] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setBusy(true);
    try {
      if (compare) {
        const r = await api.post<{ chats: { id: string }[] }>('/compare', { projectId: projectId || null, prompt, models: compare, worktree: true });
        navigate(`/c/${r.chats[0]!.id}`);
      } else {
        const c = await api.post('/chats', { projectId: projectId || null, prompt: prompt.trim() || undefined, model, effort, mode, worktree });
        navigate(`/c/${c.id}`);
      }
      if (projectId) ui({ projectId });
      onClose();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };

  return (
    <Modal title="New chat" onClose={onClose} wide footer={
      <>
        <span style={{ marginRight: 'auto', color: 'var(--t3)', fontSize: 12 }}>⌘↵ to start</span>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn p" disabled={busy || (!!compare && (!prompt.trim() || compare.length < 2))} onClick={go}>{compare ? `Run on ${compare.length} models` : 'Start chat'}</button>
      </>
    }>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <Field label="Project">
          <select className="inp" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project (home folder)</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Permission mode">
          <select className="inp" value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map((m) => <option key={m.v} value={m.v}>{m.l} — {m.d}</option>)}
          </select>
        </Field>
      </div>
      <Field label="What should Claude do?">
        <textarea className="inp" rows={6} autoFocus value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Describe the task. You can also leave this empty and type in the chat."
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void go(); }} />
      </Field>
      {!compare ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Field label="Model">
            <select className="inp" value={model} onChange={(e) => setModel(e.target.value)}>
              <ModelOptions value={model} />
            </select>
          </Field>
          <Field label="Effort">
            <div className="seg">{EFFORTS.map((x) => <button key={x} className={cx(effort === x && 'on')} onClick={() => setEffort(x)}>{x}</button>)}</div>
          </Field>
        </div>
      ) : (
        <Field label="Models to compare (each runs in its own worktree)">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {pickable.map((m) => <button key={m.value} className={cx('chipx')} style={compare.includes(m.value) ? { borderColor: 'var(--acc)', color: 'var(--t)' } : undefined}
              onClick={() => setCompare((c) => (c!.includes(m.value) ? c!.filter((x) => x !== m.value) : [...c!, m.value].slice(0, 6)))}>{m.displayName || modelName(m.value)}</button>)}
          </div>
        </Field>
      )}
      <div style={{ display: 'flex', gap: 18, alignItems: 'center', marginTop: 4 }}>
        {!compare && projectId && <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--t2)', fontSize: 12.5 }}><Toggle on={worktree} onChange={setWorktree} /> <GitBranch size={13} /> Own worktree + branch</label>}
        {projectId && <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--t2)', fontSize: 12.5 }}><Toggle on={!!compare} onChange={(v) => setCompare(v ? [defaultId, pickable.find((m) => m.value !== defaultId)?.value ?? defaultId] : null)} /> <Columns3 size={13} /> Compare models side by side</label>}
      </div>
    </Modal>
  );
}
