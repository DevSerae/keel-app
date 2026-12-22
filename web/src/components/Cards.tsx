import { useState } from 'react';
import { Check, HelpCircle, KeyRound, ListChecks, ShieldAlert, X } from 'lucide-react';
import { api } from '../lib/api';
import { toastError, useStore } from '../lib/store';
import { cx } from '../lib/util';
import type { Pending } from '../lib/types';
import { Markdown } from './Markdown';

const resolve = (chatId: string, id: string, decision: any) => api.post(`/chats/${chatId}/resolve`, { id, decision }).catch(toastError);

function preview(p: Pending) {
  const i = p.input ?? {};
  if (p.toolName === 'Bash') return `$ ${i.command}`;
  if (i.file_path) return `${i.file_path}${i.old_string != null ? `\n\n- ${String(i.old_string).slice(0, 600)}\n+ ${String(i.new_string).slice(0, 600)}` : i.content ? `\n\n${String(i.content).slice(0, 1200)}` : ''}`;
  if (i.url) return i.url;
  return JSON.stringify(i, null, 2).slice(0, 1500);
}

function PermissionCard({ chatId, p }: { chatId: string; p: Pending }) {
  const [deny, setDeny] = useState<string | null>(null);
  return (
    <div className="card warn">
      <h5><ShieldAlert size={14} /> {p.title ?? `Allow ${p.toolName}?`}</h5>
      {p.description && <div style={{ color: 'var(--t2)', fontSize: 12.5, marginBottom: 6 }}>{p.description}</div>}
      <div className="out mono" style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: 'var(--bg)', border: '1px solid var(--b)', borderRadius: 8, padding: 10, maxHeight: 260, overflow: 'auto' }}>{preview(p)}</div>
      {deny !== null ? (
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <input className="inp" autoFocus placeholder="Tell Claude what to do instead (optional)" value={deny} onChange={(e) => setDeny(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && resolve(chatId, p.id, { behavior: 'deny', message: deny || undefined })} />
          <button className="btn danger sm" onClick={() => resolve(chatId, p.id, { behavior: 'deny', message: deny || undefined })}>Deny</button>
        </div>
      ) : (
        <div className="acts">
          <button className="btn p sm" onClick={() => resolve(chatId, p.id, { behavior: 'allow' })}><Check size={12} /> Allow <kbd>↵</kbd></button>
          {!!p.suggestions?.length && <button className="btn sm" onClick={() => resolve(chatId, p.id, { behavior: 'allow', always: true })}>Always allow</button>}
          <button className="btn sm ghost" onClick={() => setDeny('')}><X size={12} /> Deny</button>
        </div>
      )}
    </div>
  );
}

function QuestionCard({ chatId, p }: { chatId: string; p: Pending }) {
  const qs: any[] = p.input?.questions ?? [];
  const [ans, setAns] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const pick = (q: any, label: string) => setAns((a) => {
    const cur = a[q.question] ?? [];
    return { ...a, [q.question]: q.multiSelect ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : [label] };
  });
  const submit = () => {
    const answers: Record<string, string> = {};
    for (const q of qs) {
      const v = [...(ans[q.question] ?? [])];
      if (other[q.question]?.trim()) v.push(other[q.question]!.trim());
      answers[q.question] = v.join(', ');
    }
    resolve(chatId, p.id, { behavior: 'allow', answers });
  };
  const ready = qs.every((q) => (ans[q.question]?.length ?? 0) > 0 || other[q.question]?.trim());
  return (
    <div className="card acc">
      <h5><HelpCircle size={14} /> Claude has {qs.length > 1 ? `${qs.length} questions` : 'a question'}</h5>
      {qs.map((q) => (
        <div key={q.question} style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 500, marginBottom: 6 }}>{q.header && <span className="pill" style={{ marginRight: 6 }}>{q.header}</span>}{q.question}</div>
          <div style={{ display: 'grid', gap: 6 }}>
            {(q.options ?? []).map((o: any) => {
              const on = ans[q.question]?.includes(o.label);
              return (
                <button key={o.label} className={cx('opt', on && 'on')} onClick={() => pick(q, o.label)}>
                  <span className={cx('box', q.multiSelect && 'sq')}>{on && <Check size={10} />}</span>
                  <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}</span>
                </button>
              );
            })}
            <input className="inp" placeholder="Other…" value={other[q.question] ?? ''} onChange={(e) => setOther((o) => ({ ...o, [q.question]: e.target.value }))} />
          </div>
        </div>
      ))}
      <div className="acts">
        <button className="btn p sm" disabled={!ready} onClick={submit}>Submit answers</button>
        <button className="btn sm ghost" onClick={() => resolve(chatId, p.id, { behavior: 'deny', message: 'The user skipped these questions. Use your best judgment.' })}>Skip</button>
      </div>
    </div>
  );
}

function PlanCard({ chatId, p }: { chatId: string; p: Pending }) {
  const [fb, setFb] = useState<string | null>(null);
  return (
    <div className="card acc">
      <h5><ListChecks size={14} /> Plan ready for review</h5>
      <div style={{ maxHeight: 460, overflow: 'auto', background: 'var(--bg)', border: '1px solid var(--b)', borderRadius: 8, padding: '6px 14px' }}><Markdown text={p.input?.plan ?? ''} /></div>
      {fb !== null ? (
        <div style={{ marginTop: 10 }}>
          <textarea className="inp" rows={3} autoFocus placeholder="What should change in the plan?" value={fb} onChange={(e) => setFb(e.target.value)} />
          <div className="acts"><button className="btn sm p" onClick={() => resolve(chatId, p.id, { behavior: 'deny', message: fb || 'Keep planning.' })}>Send feedback</button><button className="btn sm ghost" onClick={() => setFb(null)}>Cancel</button></div>
        </div>
      ) : (
        <div className="acts">
          <button className="btn p sm" onClick={() => resolve(chatId, p.id, { behavior: 'allow', mode: 'acceptEdits' })}><Check size={12} /> Approve · Accept edits</button>
          <button className="btn sm" onClick={() => resolve(chatId, p.id, { behavior: 'allow', mode: 'auto' })}>Approve · Auto mode</button>
          <button className="btn sm" onClick={() => resolve(chatId, p.id, { behavior: 'allow', mode: 'default' })}>Approve · Manual</button>
          <button className="btn sm ghost" onClick={() => setFb('')}>Keep planning</button>
        </div>
      )}
    </div>
  );
}

function SecretCard({ id, name, reason, target }: { id: string; name: string; reason: string; target: string }) {
  const [v, setV] = useState('');
  const send = (value: string | null) => api.post(`/secret-requests/${id}`, { value }).catch(toastError);
  return (
    <div className="card warn">
      <h5><KeyRound size={14} /> Secret requested: <code>{name}</code></h5>
      <div style={{ color: 'var(--t2)', fontSize: 12.5 }}>{reason}</div>
      <div style={{ color: 'var(--t3)', fontSize: 11.5, margin: '4px 0 8px' }}>{target === 'env' ? 'Written to the project .env — never shown to the model.' : 'Stored in Keel’s secret store — never shown to the model.'}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input className="inp mono" type="password" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && v && send(v)} placeholder="Paste value" />
        <button className="btn p sm" disabled={!v} onClick={() => send(v)}>Save</button>
        <button className="btn sm ghost" onClick={() => send(null)}>Decline</button>
      </div>
    </div>
  );
}

export function PendingCards({ chatId }: { chatId: string }) {
  const pending = useStore((s) => s.runs[chatId]?.pending) ?? [];
  const secrets = useStore((s) => s.secrets).filter((x) => x.chatId === chatId);
  return (
    <>
      {pending.map((p) => p.kind === 'question' ? <QuestionCard key={p.id} chatId={chatId} p={p} /> : p.kind === 'plan' ? <PlanCard key={p.id} chatId={chatId} p={p} /> : <PermissionCard key={p.id} chatId={chatId} p={p} />)}
      {secrets.map((s) => <SecretCard key={s.id} {...s} />)}
    </>
  );
}
