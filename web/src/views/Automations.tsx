import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Copy, Play, Plus, Trash2, Webhook as WebhookIcon, Workflow } from 'lucide-react';
import { api, qs } from '../lib/api';
import { toast, toastError, useStore } from '../lib/store';
import { navigate, useSearch } from '../lib/router';
import { ago, copy, cx, until } from '../lib/util';
import { Field, Modal, Toggle } from '../components/ui';
import { Main } from '../components/Terminal';
import { PageHead } from './common';
import { ModelOptions } from '../components/ModelOptions';

export function AutomationsView() {
  const sp = useSearch();
  const tab = (sp.get('tab') ?? 'schedules') as 'schedules' | 'workflows' | 'webhooks';
  const setTab = (t: string) => navigate(`/automations?tab=${t}`, { replace: true });
  const [modal, setModal] = useState<null | 'schedule' | 'workflow' | 'webhook'>(null);
  const [editWf, setEditWf] = useState<any>(null);
  return (
    <Main>
      <PageHead title="Automations" sub={<span className="seg">
        <button className={cx(tab === 'schedules' && 'on')} onClick={() => setTab('schedules')}><Clock size={11} /> Schedules</button>
        <button className={cx(tab === 'workflows' && 'on')} onClick={() => setTab('workflows')}><Workflow size={11} /> Workflows</button>
        <button className={cx(tab === 'webhooks' && 'on')} onClick={() => setTab('webhooks')}><WebhookIcon size={11} /> Webhooks</button>
      </span>}>
        <button className="btn sm p" onClick={() => { setEditWf(null); setModal(tab === 'schedules' ? 'schedule' : tab === 'workflows' ? 'workflow' : 'webhook'); }}><Plus size={12} /> New</button>
      </PageHead>
      <div className="page"><div className="page-in">
        {tab === 'schedules' && <Schedules />}
        {tab === 'workflows' && <Workflows onEdit={(w) => { setEditWf(w); setModal('workflow'); }} />}
        {tab === 'webhooks' && <Webhooks />}
      </div></div>
      {modal === 'schedule' && <ScheduleModal onClose={() => setModal(null)} />}
      {modal === 'workflow' && <WorkflowModal w={editWf} onClose={() => setModal(null)} />}
      {modal === 'webhook' && <WebhookModal onClose={() => setModal(null)} />}
    </Main>
  );
}

const pname = (ps: { id: string; name: string }[], id: string | null) => ps.find((p) => p.id === id)?.name ?? '—';
function useStoreProjects() { return useStore((s) => s.projects); }

function Schedules() {
  const q = useQuery({ queryKey: ['schedules'], queryFn: () => api.get<any[]>('/schedules') });
  const projects = useStoreProjects();
  if (!q.data?.length) return <div className="empty">No schedules. Run a prompt on a timer: “every 6h”, “daily 09:00”, “mon 08:30”, or a one-off date.</div>;
  return (
    <table className="tbl"><thead><tr><th /><th>Name</th><th>When</th><th>Project</th><th>Next</th><th>Last</th><th /></tr></thead><tbody>
      {q.data.map((s) => (
        <tr key={s.id}>
          <td><Toggle on={!!s.enabled} onChange={(v) => api.patch(`/schedules/${s.id}`, { enabled: v ? 1 : 0 }).catch(toastError)} /></td>
          <td title={s.prompt}>{s.name}</td><td className="mono">{s.every}</td>
          <td style={{ color: 'var(--t3)' }}>{projects.find((p) => p.id === s.project_id)?.name ?? '—'}</td>
          <td style={{ color: 'var(--t3)' }}>{s.enabled && s.next_at ? until(s.next_at) : '—'}</td>
          <td>{s.last_chat ? <a style={{ color: 'var(--acc)', cursor: 'pointer' }} onClick={() => navigate(`/c/${s.last_chat}`)}>{ago(s.last_at)}</a> : '—'}</td>
          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
            <button className="ib" title="Run now" onClick={() => api.post<{ chatId: string }>(`/schedules/${s.id}/run`).then((r) => navigate(`/c/${r.chatId}`)).catch(toastError)}><Play /></button>
            <button className="ib" title="Delete" onClick={() => api.del(`/schedules/${s.id}`).catch(toastError)}><Trash2 /></button>
          </td>
        </tr>
      ))}
    </tbody></table>
  );
}

function ScheduleModal({ onClose }: { onClose: () => void }) {
  const projects = useStoreProjects();
  const pid = useStore((s) => s.ui.projectId);
  const [f, setF] = useState({ name: '', prompt: '', every: 'daily 09:00', project_id: pid ?? '', model: '', reuse_chat: 0 });
  const prev = useQuery({ queryKey: ['sched-prev', f.every], queryFn: () => api.get<{ next: number | null }>(`/schedules/preview${qs({ every: f.every })}`), enabled: !!f.every });
  return (
    <Modal title="New schedule" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn p" disabled={!f.name || !f.prompt || !prev.data?.next} onClick={() => api.post('/schedules', { ...f, project_id: f.project_id || null, model: f.model || null }).then(onClose).catch(toastError)}>Create</button></>}>
      <Field label="Name"><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="Nightly dependency check" /></Field>
      <Field label="Prompt"><textarea className="inp" rows={4} value={f.prompt} onChange={(e) => setF({ ...f, prompt: e.target.value })} /></Field>
      <Field label="When" hint={prev.data?.next ? `Next: ${new Date(prev.data.next).toLocaleString()}` : <span style={{ color: 'var(--err)' }}>Not understood</span>}>
        <input className="inp mono" value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })} placeholder="every 30m · 6h · daily 09:00 · weekdays 08:00 · 2027-01-05 10:00" />
      </Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Field label="Project"><select className="inp" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Model"><select className="inp" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })}><option value="">Default</option><ModelOptions value={f.model || undefined} /></select></Field>
      </div>
      <label className="row-t"><Toggle on={!!f.reuse_chat} onChange={(v) => setF({ ...f, reuse_chat: v ? 1 : 0 })} /> Reuse one chat (otherwise a new chat per run)</label>
    </Modal>
  );
}

function Workflows({ onEdit }: { onEdit: (w: any) => void }) {
  const q = useQuery({ queryKey: ['workflows'], queryFn: () => api.get<{ workflows: any[]; runs: any[] }>('/workflows') });
  const chats = useStore((s) => s.chats);
  const projects = useStoreProjects();
  const wfs = q.data?.workflows ?? [];
  const start = async (w: any) => {
    const input = prompt(`Input for “${w.name}” (optional)`) ?? undefined;
    try { const r = await api.post<any>(`/workflows/${w.id}/start`, { input }); if (r?.chatId) navigate(`/c/${r.chatId}`); } catch (e) { toastError(e); }
  };
  return (
    <>
      {!wfs.length && <div className="empty">Workflows chain prompts into steps in one chat, with optional approval gates between them (e.g. Plan → approve → Implement → Test → Review).</div>}
      {wfs.map((w) => {
        const steps = JSON.parse(w.steps || '[]');
        return (
          <div key={w.id} className="panel">
            <div className="panel-h">{w.name}<small>{pname(projects, w.project_id)}</small><span style={{ flex: 1 }} />
              <button className="btn sm" onClick={() => start(w)}><Play size={12} /> Run</button>
              <button className="btn sm ghost" onClick={() => onEdit(w)}>Edit</button>
              <button className="ib" onClick={() => api.del(`/workflows/${w.id}`).catch(toastError)}><Trash2 /></button>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {steps.map((s: any, i: number) => <span key={i} style={{ display: 'contents' }}>{i > 0 && <span style={{ color: 'var(--t3)' }}>→</span>}<span className={cx('pill', s.approve && 'warn')}>{s.name}{s.approve ? ' · gate' : ''}</span></span>)}
            </div>
          </div>
        );
      })}
      {(q.data?.runs ?? []).length > 0 && (
        <div className="panel"><div className="panel-h">Recent runs</div>
          <table className="tbl"><tbody>
            {q.data!.runs.slice(0, 20).map((r) => (
              <tr key={r.id} className="click" onClick={() => r.chat_id && navigate(`/c/${r.chat_id}`)}>
                <td>{wfs.find((w) => w.id === r.workflow_id)?.name ?? '—'}</td><td style={{ color: 'var(--t3)' }}>{r.chat_id ? chats[r.chat_id]?.title : ''}</td>
                <td>step {r.step + 1}</td><td><span className={cx('pill', r.status === 'done' ? 'ok' : r.status === 'awaiting' ? 'warn' : r.status === 'failed' ? 'err' : '')}>{r.status}</span></td>
                <td style={{ textAlign: 'right' }}>{r.status === 'awaiting' && <button className="btn sm p" onClick={(e) => { e.stopPropagation(); api.post(`/workflow-runs/${r.id}/approve`, { ok: true }).catch(toastError); }}>Approve</button>}</td>
                <td style={{ color: 'var(--t3)', textAlign: 'right' }}>{ago(r.updated)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
    </>
  );
}

const WF_TEMPLATE = [
  { name: 'Plan', prompt: 'Read the relevant code and write a short plan for: {{input}}. Do not edit files yet.', approve: true },
  { name: 'Implement', prompt: 'Implement the approved plan. Keep changes focused.' },
  { name: 'Test', prompt: 'Run the project checks (typecheck, lint, tests) and fix any failures.' },
  { name: 'Review', prompt: 'Review your own diff for bugs, edge cases and leftover debug code. Fix what you find, then summarise.' },
];

function WorkflowModal({ w, onClose }: { w: any; onClose: () => void }) {
  const projects = useStoreProjects();
  const pid = useStore((s) => s.ui.projectId);
  const [name, setName] = useState(w?.name ?? '');
  const [project, setProject] = useState(w?.project_id ?? pid ?? '');
  const [steps, setSteps] = useState<any[]>(w ? JSON.parse(w.steps) : WF_TEMPLATE);
  const up = (i: number, p: any) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <Modal wide title={w ? 'Edit workflow' : 'New workflow'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn p" disabled={!name || !steps.length} onClick={() => api.post('/workflows', { id: w?.id, name, project_id: project || null, steps }).then(onClose).catch(toastError)}>Save</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
        <Field label="Name"><input className="inp" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Feature pipeline" /></Field>
        <Field label="Project"><select className="inp" value={project} onChange={(e) => setProject(e.target.value)}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      </div>
      <div className="lbl">Steps <small style={{ color: 'var(--t3)' }}>— use {'{{input}}'} for the run input</small></div>
      {steps.map((s, i) => (
        <div key={i} className="panel" style={{ padding: 10, marginBottom: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <span className="mono" style={{ color: 'var(--t3)' }}>{i + 1}</span>
            <input className="inp" style={{ flex: 1 }} value={s.name} onChange={(e) => up(i, { name: e.target.value })} />
            <label className="row-t"><Toggle on={!!s.approve} onChange={(v) => up(i, { approve: v })} /> Approve before</label>
            <button className="ib" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}><Trash2 /></button>
          </div>
          <textarea className="inp" rows={2} value={s.prompt} onChange={(e) => up(i, { prompt: e.target.value })} />
        </div>
      ))}
      <button className="btn sm" onClick={() => setSteps((s) => [...s, { name: `Step ${s.length + 1}`, prompt: '' }])}><Plus size={12} /> Add step</button>
    </Modal>
  );
}

function Webhooks() {
  const q = useQuery({ queryKey: ['webhooks'], queryFn: () => api.get<any[]>('/webhooks') });
  const projects = useStoreProjects();
  if (!q.data?.length) return <div className="empty">Webhooks let CI, GitHub, Sentry etc. start a chat: POST a payload with a bearer token, Keel wraps it as untrusted data and runs your template.</div>;
  return (
    <table className="tbl"><thead><tr><th /><th>Name</th><th>URL</th><th>Project</th><th>Calls</th><th>Last</th><th /></tr></thead><tbody>
      {q.data.map((w) => (
        <tr key={w.id}>
          <td><Toggle on={!!w.enabled} onChange={(v) => api.patch(`/webhooks/${w.id}`, { enabled: v ? 1 : 0 }).catch(toastError)} /></td>
          <td>{w.name}</td>
          <td className="mono" style={{ fontSize: 11.5 }}>{location.origin}/hook/{w.id} <button className="ib" onClick={() => copy(`${location.origin}/hook/${w.id}`)}><Copy /></button></td>
          <td style={{ color: 'var(--t3)' }}>{pname(projects, w.project_id)}</td><td>{w.calls}</td><td style={{ color: 'var(--t3)' }}>{ago(w.last_at)}</td>
          <td><button className="ib" onClick={() => api.del(`/webhooks/${w.id}`).catch(toastError)}><Trash2 /></button></td>
        </tr>
      ))}
    </tbody></table>
  );
}

function WebhookModal({ onClose }: { onClose: () => void }) {
  const projects = useStoreProjects();
  const pid = useStore((s) => s.ui.projectId);
  const wfq = useQuery({ queryKey: ['workflows'], queryFn: () => api.get<{ workflows: any[] }>('/workflows') });
  const [f, setF] = useState({ name: '', project_id: pid ?? '', template: 'Handle this event. If it is a CI failure, find the cause and fix it:\n{{payload}}', workflow_id: '' });
  const [made, setMade] = useState<{ id: string; token: string } | null>(null);
  if (made) return (
    <Modal title="Webhook created" onClose={onClose} footer={<button className="btn p" onClick={onClose}>Done</button>}>
      <div style={{ color: 'var(--warn)', fontSize: 12.5, marginBottom: 10 }}>Copy the token now — it is stored hashed and won’t be shown again.</div>
      <Field label="URL"><div className="inp mono" style={{ display: 'flex' }}>{location.origin}/hook/{made.id}<span style={{ flex: 1 }} /><button className="ib" onClick={() => copy(`${location.origin}/hook/${made.id}`)}><Copy /></button></div></Field>
      <Field label="Token"><div className="inp mono" style={{ display: 'flex', wordBreak: 'break-all' }}>{made.token}<span style={{ flex: 1 }} /><button className="ib" onClick={() => { copy(made.token); toast({ title: 'Copied', level: 'ok' }, 1200); }}><Copy /></button></div></Field>
      <pre className="out mono" style={{ fontSize: 11.5, whiteSpace: 'pre-wrap' }}>{`curl -X POST ${location.origin}/hook/${made.id} \\\n  -H "Authorization: Bearer ${made.token}" \\\n  -d '{"event":"test"}'`}</pre>
    </Modal>
  );
  return (
    <Modal title="New webhook" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn p" disabled={!f.name} onClick={() => api.post<{ id: string; token: string }>('/webhooks', { ...f, project_id: f.project_id || null, workflow_id: f.workflow_id || null }).then(setMade).catch(toastError)}>Create</button></>}>
      <Field label="Name"><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus placeholder="GitHub CI failures" /></Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Field label="Project"><select className="inp" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="Run a workflow instead"><select className="inp" value={f.workflow_id} onChange={(e) => setF({ ...f, workflow_id: e.target.value })}><option value="">No — use template</option>{(wfq.data?.workflows ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      </div>
      <Field label="Prompt template" hint="{{payload}} is replaced with the wrapped request body"><textarea className="inp mono" rows={5} value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })} /></Field>
    </Modal>
  );
}
