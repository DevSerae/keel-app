import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Play, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { toast, toastError, useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { cx } from '../lib/util';
import type { BoardTask } from '../lib/types';
import { Field, Modal, Toggle } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { Main } from '../components/Terminal';
import { NeedProject, PageHead, useProject } from './common';

const COLS = [['backlog', 'Backlog'], ['ready', 'Ready'], ['running', 'Running'], ['review', 'Review'], ['done', 'Done']] as const;
const PRI: Record<string, string> = { high: 'err', medium: 'warn', low: '' };

export function BoardView() {
  const p = useProject();
  const [tab, setTab] = useState<'board' | 'specs'>('board');
  const [edit, setEdit] = useState<BoardTask | 'new' | null>(null);
  const [spec, setSpec] = useState<any | 'new' | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const chats = useStore((s) => s.chats);
  const q = useQuery({ queryKey: ['board', p?.id], enabled: !!p, queryFn: () => api.get<{ tasks: BoardTask[]; specs: any[] }>(`/projects/${p!.id}/board`) });
  if (!p) return <Main><PageHead title="Board" /><NeedProject what="task board" /></Main>;
  const tasks = q.data?.tasks ?? [];
  const specs = q.data?.specs ?? [];
  const byNum = new Map(tasks.map((t) => [t.num, t]));
  const blocked = (t: BoardTask) => (JSON.parse(t.deps || '[]') as number[]).some((n) => byNum.get(n) && byNum.get(n)!.status !== 'done');
  const move = (id: string, status: string) => api.patch(`/board/${id}`, { status }).catch(toastError);
  const run = (t: BoardTask) => api.post<any>(`/board/${t.id}/run`, { worktree: true }).then((c) => { toast({ title: `Started #${t.num}`, level: 'ok' }); if (c?.id) navigate(`/c/${c.id}`); }).catch(toastError);
  const nextReady = tasks.find((t) => t.status === 'ready' && !blocked(t));

  return (
    <Main>
      <PageHead title="Board" sub={<span className="seg" style={{ display: 'inline-flex' }}>
        <button className={cx(tab === 'board' && 'on')} onClick={() => setTab('board')}>Tasks <small>{tasks.length}</small></button>
        <button className={cx(tab === 'specs' && 'on')} onClick={() => setTab('specs')}>Specs <small>{specs.length}</small></button>
      </span>}>
        {nextReady && <button className="btn sm" onClick={() => run(nextReady)} title="Run the next unblocked ready task"><Play size={12} /> Next: #{nextReady.num}</button>}
        {tab === 'board' ? <button className="btn sm p" onClick={() => setEdit('new')}><Plus size={12} /> Task</button> : <button className="btn sm p" onClick={() => setSpec('new')}><Plus size={12} /> Spec</button>}
      </PageHead>
      {tab === 'board' ? (
        <div className="kan">
          {COLS.map(([k, label]) => {
            const col = tasks.filter((t) => t.status === k);
            return (
              <div key={k} className={cx('kcol', over === k && 'drop')} onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)}
                onDrop={() => { if (drag) void move(drag, k); setDrag(null); setOver(null); }}>
                <div className="panel-h" style={{ padding: '4px 4px 8px' }}>{label} <small>{col.length}</small></div>
                {col.map((t) => (
                  <div key={t.id} className={cx('kcard', blocked(t) && 'blocked')} draggable onDragStart={() => setDrag(t.id)} onClick={() => setEdit(t)}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                      <span className="mono" style={{ color: 'var(--t3)', fontSize: 11 }}>#{t.num}</span>
                      {t.priority !== 'medium' && <span className={cx('pill', PRI[t.priority])}>{t.priority}</span>}
                      {blocked(t) && <span className="pill">blocked</span>}
                      <span style={{ flex: 1 }} />
                      {(k === 'ready' || k === 'backlog') && !blocked(t) && <button className="ib" title="Run in a worktree" onClick={(e) => { e.stopPropagation(); void run(t); }}><Play /></button>}
                    </div>
                    <div style={{ fontSize: 13 }}>{t.title}</div>
                    {t.chat_id && chats[t.chat_id] && <a className="mono" style={{ fontSize: 11, color: 'var(--acc)' }} onClick={(e) => { e.stopPropagation(); navigate(`/c/${t.chat_id}`); }}>→ {chats[t.chat_id]!.title}</a>}
                    {JSON.parse(t.deps || '[]').length > 0 && <div className="mono" style={{ fontSize: 11, color: 'var(--t3)', marginTop: 4 }}>deps {JSON.parse(t.deps).map((n: number) => '#' + n).join(' ')}</div>}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="page"><div className="page-in">
          {!specs.length && <div className="empty">Write a spec (PRD) and let Keel break it into dependency-ordered tasks.</div>}
          {specs.map((s) => (
            <div key={s.id} className="panel" style={{ cursor: 'pointer' }} onClick={() => setSpec(s)}>
              <div className="panel-h"><FileText size={14} /> {s.title}<span style={{ flex: 1 }} /><small>{tasks.filter((t) => t.spec_id === s.id).length} tasks</small></div>
              <div style={{ color: 'var(--t2)', fontSize: 12.5, maxHeight: 60, overflow: 'hidden' }}>{s.body.slice(0, 300)}</div>
            </div>
          ))}
        </div></div>
      )}
      {edit && <TaskModal projectId={p.id} t={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onRun={run} />}
      {spec && <SpecModal projectId={p.id} s={spec === 'new' ? null : spec} onClose={() => setSpec(null)} onDone={() => { setSpec(null); setTab('board'); }} />}
    </Main>
  );
}

function TaskModal({ projectId, t, onClose, onRun }: { projectId: string; t: BoardTask | null; onClose: () => void; onRun: (t: BoardTask) => void }) {
  const [f, setF] = useState({ title: t?.title ?? '', description: t?.description ?? '', details: t?.details ?? '', test_strategy: t?.test_strategy ?? '', priority: t?.priority ?? 'medium', status: t?.status ?? 'backlog', deps: (JSON.parse(t?.deps || '[]') as number[]).join(', ') });
  const deps = f.deps.split(/[\s,#]+/).map(Number).filter(Boolean);
  const save = async () => {
    try {
      if (t) await api.patch(`/board/${t.id}`, { ...f, deps });
      else await api.post(`/projects/${projectId}/board`, { tasks: [{ title: f.title, description: f.description, details: f.details, testStrategy: f.test_strategy, priority: f.priority, deps }] });
      onClose();
    } catch (e) { toastError(e); }
  };
  return (
    <Modal wide title={t ? `#${t.num} ${t.title}` : 'New task'} onClose={onClose} footer={<>
      {t && <button className="btn danger" onClick={() => api.del(`/board/${t.id}`).then(onClose).catch(toastError)}><Trash2 size={13} /> Delete</button>}
      <span style={{ flex: 1 }} />
      {t && <button className="btn" onClick={() => { onRun(t); onClose(); }}><Play size={13} /> Run</button>}
      <button className="btn p" disabled={!f.title.trim()} onClick={save}>Save</button>
    </>}>
      <Field label="Title"><input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
        <Field label="Status"><select className="inp" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{COLS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Priority"><select className="inp" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['high', 'medium', 'low'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Depends on"><input className="inp mono" value={f.deps} onChange={(e) => setF({ ...f, deps: e.target.value })} placeholder="1, 3" /></Field>
      </div>
      <Field label="Description"><textarea className="inp" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <Field label="Implementation details"><textarea className="inp" rows={5} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></Field>
      <Field label="Test strategy"><textarea className="inp" rows={2} value={f.test_strategy} onChange={(e) => setF({ ...f, test_strategy: e.target.value })} /></Field>
    </Modal>
  );
}

function SpecModal({ projectId, s, onClose, onDone }: { projectId: string; s: any | null; onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState(s?.title ?? '');
  const [body, setBody] = useState(s?.body ?? '');
  const [preview, setPreview] = useState(!!s);
  const [max, setMax] = useState(12);
  const [research, setResearch] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => (await api.post<{ id: string }>(`/projects/${projectId}/specs`, { id: s?.id, title, body })).id;
  const breakdown = async () => {
    setBusy(true);
    try {
      const id = await save();
      const r = await api.post<any>(`/specs/${id}/breakdown`, { maxTasks: max, research });
      toast({ title: `Created ${Array.isArray(r) ? r.length : r?.count ?? ''} tasks`, level: 'ok' });
      onDone();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={s ? s.title : 'New spec'} onClose={onClose} footer={<>
      {s && <button className="btn danger" onClick={() => api.del(`/specs/${s.id}`).then(onClose).catch(toastError)}><Trash2 size={13} /></button>}
      <label className="row-t" style={{ marginRight: 'auto' }}>Max tasks <input className="inp" type="number" style={{ width: 64 }} value={max} onChange={(e) => setMax(Number(e.target.value))} /> <Toggle on={research} onChange={setResearch} /> Research first</label>
      <button className="btn" onClick={() => save().then(onClose).catch(toastError)}>Save</button>
      <button className="btn p" disabled={!title.trim() || !body.trim() || busy} onClick={breakdown}><Sparkles size={13} /> {busy ? 'Breaking down…' : 'Break into tasks'}</button>
    </>}>
      <Field label="Title"><input className="inp" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Billing v2" /></Field>
      <Field label="Spec" hint={<button className="btn sm ghost" onClick={() => setPreview((x) => !x)}>{preview ? 'Edit' : 'Preview'}</button>}>
        {preview ? <div className="panel" style={{ maxHeight: '50vh', overflow: 'auto' }}><Markdown text={body} /></div>
          : <textarea className="inp mono" rows={16} value={body} onChange={(e) => setBody(e.target.value)} placeholder={'# Goal\n…\n\n## Requirements\n- …\n\n## Out of scope\n…'} />}
      </Field>
    </Modal>
  );
}
