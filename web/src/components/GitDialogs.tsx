import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { GitPullRequest, Sparkles } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { toast, toastError } from '../lib/store';
import { Field, Modal, Toggle } from './ui';

type Target = { chatId?: string; projectId?: string | null; cwd?: string };

export function CommitDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState('');
  const [gen, setGen] = useState(false);
  const [all, setAll] = useState(true);
  const [gates, setGates] = useState(!!target.projectId);
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState<any[] | null>(null);
  const generate = async () => {
    setGen(true);
    try { setMsg((await api.post<{ message: string }>('/git/commit-message', target)).message); } catch (e) { toastError(e); } finally { setGen(false); }
  };
  useEffect(() => { void generate(); }, []);
  const commit = async () => {
    setBusy(true); setFails(null);
    try {
      await api.post('/git/commit', { ...target, message: msg, all, gates: gates && !!target.projectId, projectId: target.projectId ?? undefined });
      if (push) await api.post('/git/push', target);
      toast({ title: push ? 'Committed & pushed' : 'Committed', level: 'ok' });
      qc.invalidateQueries({ queryKey: ['git'] }); qc.invalidateQueries({ queryKey: ['checkpoints'] });
      onClose();
    } catch (e) {
      if (e instanceof ApiError && (e.data as any)?.gates) setFails((e.data as any).gates.filter((g: any) => !g.ok));
      else toastError(e);
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Commit changes" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn p" disabled={!msg.trim() || busy} onClick={commit}>{busy ? 'Working…' : push ? 'Commit & push' : 'Commit'}</button>
    </>}>
      <Field label="Message" hint={<button className="btn sm ghost" disabled={gen} onClick={generate}><Sparkles size={12} /> {gen ? 'Writing…' : 'Regenerate'}</button>}>
        <textarea className="inp mono" rows={6} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={gen ? 'Generating from the diff…' : 'Commit message'} />
      </Field>
      <div style={{ display: 'grid', gap: 10, marginTop: 6 }}>
        <label className="row-t"><Toggle on={all} onChange={setAll} /> Stage all changes (otherwise only accepted hunks)</label>
        {target.projectId && <label className="row-t"><Toggle on={gates} onChange={setGates} /> Run checks first (lint / typecheck / test)</label>}
        <label className="row-t"><Toggle on={push} onChange={setPush} /> Push after commit</label>
      </div>
      {fails && (
        <div className="card" style={{ borderColor: 'rgba(248,113,113,.4)', marginTop: 12 }}>
          <h5 style={{ color: 'var(--err)' }}>Checks failed</h5>
          {fails.map((g) => <details key={g.name}><summary className="mono" style={{ cursor: 'pointer' }}>{g.name}: {g.command}</summary><pre className="out" style={{ maxHeight: 200, overflow: 'auto' }}>{g.output}</pre></details>)}
        </div>
      )}
    </Modal>
  );
}

export function PrDialog({ target, title0, onClose }: { target: Target; title0?: string; onClose: () => void }) {
  const [title, setTitle] = useState(title0 ?? '');
  const [body, setBody] = useState('');
  const [base, setBase] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      await api.post('/git/push', target).catch(() => {});
      const r = await api.post<{ url: string }>('/git/pr', { ...target, title, body, base: base || undefined });
      toast({ title: 'Pull request opened', body: r.url, level: 'ok' });
      window.open(r.url, '_blank');
      onClose();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={<><GitPullRequest size={15} /> Open pull request</>} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn p" disabled={!title.trim() || busy} onClick={open}>{busy ? 'Opening…' : 'Push & open PR'}</button>
    </>}>
      <Field label="Title"><input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
      <Field label="Description"><textarea className="inp" rows={6} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What changed and why" /></Field>
      <Field label="Base branch" hint="Leave empty for the repo default"><input className="inp mono" value={base} onChange={(e) => setBase(e.target.value)} /></Field>
    </Modal>
  );
}
