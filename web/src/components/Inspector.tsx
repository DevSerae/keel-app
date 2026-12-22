import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, CircleDot, History, RotateCcw, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { agentsWorking, chatStatus, toastError, ui, useStore, type Inspector as Tab } from '../lib/store';
import { linkClick } from '../lib/router';
import { ago, cx, kfmt, modelName, until, usd } from '../lib/util';
import type { Chat, FileDiff } from '../lib/types';
import { Confirm, Meter } from './ui';
import { DiffList } from './DiffView';

const TABS: [Tab, string][] = [['overview', 'Overview'], ['changes', 'Changes'], ['files', 'Git'], ['tasks', 'Tasks'], ['context', 'Context']];

export function InspectorPanel({ chat, subs, compare }: { chat: Chat; subs: Chat[]; compare: Chat[] }) {
  const tab = useStore((s) => s.ui.tab);
  return (
    <aside className="ins">
      <div className="tabs">
        {TABS.map(([k, l]) => <button key={k} className={cx(tab === k && 'on')} onClick={() => ui({ tab: k })}>{l}</button>)}
        <span style={{ flex: 1 }} />
        <button className="ib" onClick={() => ui({ inspector: false })} title="Close"><X /></button>
      </div>
      <div style={{ overflow: 'auto', flex: 1 }}>
        {tab === 'overview' && <Overview chat={chat} subs={subs} compare={compare} />}
        {tab === 'changes' && <Changes chat={chat} />}
        {tab === 'files' && <GitFiles chat={chat} />}
        {tab === 'tasks' && <Tasks chat={chat} />}
        {tab === 'context' && <Context chat={chat} />}
      </div>
    </aside>
  );
}

function Overview({ chat, subs, compare }: { chat: Chat; subs: Chat[]; compare: Chat[] }) {
  const run = useStore((s) => s.runs[chat.id]);
  const settings = useStore((s) => s.settings);
  const today = useStore((s) => s.today);
  const runs = useStore((s) => s.runs);
  const ctx = useQuery({ queryKey: ['context', chat.id], queryFn: () => api.get<any>(`/chats/${chat.id}/context`), staleTime: 30_000, enabled: !!chat.session_id });
  const plan = useStore((s) => s.planUsage);
  const cap = chat.budget_usd ?? settings?.budgets.chatUsd ?? 0;
  const daily = settings?.budgets.dailyUsd ?? 0;
  return (
    <>
      <div className="blk">
        <h4>Session</h4>
        <div className="kv"><span>Status</span><b>{run?.status ?? 'idle'}{run?.activity && run.status === 'running' ? ` · ${run.activity}` : ''}{agentsWorking(run) ? ` · ${agentsWorking(run)} ${agentsWorking(run) === 1 ? 'agent' : 'agents'} working` : ''}</b></div>
        <div className="kv"><span>Model</span><b>{modelName(chat.model)} · {chat.effort ?? 'default'}</b></div>
        <div className="kv"><span>Directory</span><b className="mono" title={chat.cwd}>{chat.cwd.split('/').slice(-2).join('/')}</b></div>
        {chat.branch && <div className="kv"><span>Branch</span><b className="mono">{chat.branch}{chat.worktree ? ' (worktree)' : ''}</b></div>}
        {chat.goal && <div className="kv"><span>Goal</span><b>{chat.goal} <small style={{ color: 'var(--t3)' }}>run {chat.goal_runs}</small></b></div>}
        {chat.last_error && <div className="kv"><span>Last error</span><b style={{ color: 'var(--err)' }}>{chat.last_error}</b></div>}
      </div>
      <div className="blk">
        <h4>Budget</h4>
        {ctx.data?.maxTokens ? <Meter label="Context" value={ctx.data.totalTokens} max={ctx.data.maxTokens} fmt={kfmt} /> : <div className="kv"><span>Context</span><b>—</b></div>}
        {cap ? <Meter label="Chat cost" value={chat.cost_usd} max={cap} fmt={(n) => usd(n)} /> : <div className="kv"><span>Chat cost</span><b>{usd(chat.cost_usd)}</b></div>}
        {daily ? <Meter label="Today" value={today} max={daily} fmt={(n) => usd(n)} /> : <div className="kv"><span>Today</span><b>{usd(today)}</b></div>}
        {plan?.available && plan.windows.map((w) => (
          <div className="kv" key={w.key}><span>{w.label}</span><b style={{ color: w.limited || (w.pct ?? 0) >= 90 ? 'var(--err)' : (w.pct ?? 0) >= 75 ? 'var(--warn)' : undefined }}>
            {w.limited ? 'limit reached' : `${Math.round(w.pct ?? 0)}%`}{w.resetsAt ? ` · resets ${until(w.resetsAt)}` : ''}</b></div>
        ))}
      </div>
      {(subs.length > 0 || compare.length > 1) && (
        <div className="blk">
          <h4>{compare.length > 1 ? 'Compare' : 'Sub-chats'}</h4>
          {[...(compare.length > 1 ? compare : []), ...subs].filter((c) => c.id !== chat.id).map((c) => (
            <a key={c.id} className="ag" href={`/c/${c.id}`} onClick={linkClick(`/c/${c.id}`)}>
              <span className={cx('st', chatStatus(c, runs[c.id]))} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</span>
              <small>{modelName(c.model)} · {usd(c.cost_usd)}</small>
            </a>
          ))}
        </div>
      )}
    </>
  );
}

function Changes({ chat }: { chat: Chat }) {
  const qc = useQueryClient();
  const [sel, setSel] = useState<number | null>(null);
  const [restore, setRestore] = useState<number | null>(null);
  const cps = useQuery({ queryKey: ['checkpoints', chat.id], queryFn: () => api.get<any[]>(`/chats/${chat.id}/checkpoints`) });
  const diff = useQuery({ queryKey: ['checkpoints', chat.id, sel], enabled: sel != null, queryFn: () => api.get<{ files: FileDiff[] }>(`/chats/${chat.id}/checkpoints/${sel}/diff`) });
  const list = cps.data ?? [];
  if (sel != null) return (
    <div className="blk">
      <div style={{ display: 'flex', gap: 6, marginBottom: 10, alignItems: 'center' }}>
        <button className="btn sm ghost" onClick={() => setSel(null)}>← All turns</button>
        <span style={{ flex: 1 }} />
        <button className="btn sm" onClick={() => setRestore(sel)}><RotateCcw size={12} /> Restore before</button>
      </div>
      <DiffList files={diff.data?.files ?? []} ctx={{ mode: 'readonly' }} />
      {restore != null && <Confirm title="Restore files?" body="Files go back to how they were before this turn. Your current state is snapshotted first, so you can undo." ok="Restore" danger
        onClose={() => setRestore(null)} onOk={() => api.post(`/chats/${chat.id}/checkpoints/${restore}/restore`).then(() => { qc.invalidateQueries({ queryKey: ['checkpoints', chat.id] }); setRestore(null); }).catch(toastError)} />}
    </div>
  );
  return (
    <div className="blk">
      <h4>Per-turn changes</h4>
      {!list.length && <div className="empty">No file changes yet.</div>}
      {list.map((c) => (
        <div key={c.id} className="file" style={{ cursor: 'pointer' }} onClick={() => setSel(c.id)}>
          <History size={13} style={{ color: 'var(--t3)', flex: 'none' }} />
          <span className="nm" title={c.prompt}>{c.prompt || 'turn'}</span>
          <span className="ct"><span className="add">+{c.added}</span> <span className="del">−{c.removed}</span> · {c.files} · {ago(c.at)}</span>
        </div>
      ))}
    </div>
  );
}

function GitFiles({ chat }: { chat: Chat }) {
  const st = useQuery({ queryKey: ['git', 'status', chat.cwd], queryFn: () => api.get<any>(`/git/status${qs({ chatId: chat.id })}`) });
  if (!st.data) return <div className="empty">Loading…</div>;
  if (!st.data.repo) return <div className="empty">Not a git repository.</div>;
  return (
    <div className="blk">
      <h4>{st.data.branch} {st.data.ahead ? `↑${st.data.ahead}` : ''} {st.data.behind ? `↓${st.data.behind}` : ''}</h4>
      {!st.data.files.length && <div className="empty">Working tree clean.</div>}
      {st.data.files.map((f: any) => (
        <div key={f.path} className="file">
          <span className={cx('m', f.work === '?' || f.index === 'A' ? 'a' : f.work === 'D' || f.index === 'D' ? 'd' : '')}>{f.index !== ' ' && f.index !== '?' ? f.index : f.work}</span>
          <span className="nm mono">{f.path}</span>
          {f.index !== ' ' && f.index !== '?' && <span className="ct">staged</span>}
        </div>
      ))}
      <a className="btn sm" style={{ marginTop: 10 }} href={`/source?chat=${chat.id}`} onClick={linkClick(`/source?chat=${chat.id}`)}>Open review</a>
    </div>
  );
}

function Tasks({ chat }: { chat: Chat }) {
  const tasks = useStore((s) => s.tasks[chat.id]) ?? [];
  if (!tasks.length) return <div className="empty">The agent hasn’t made a task list yet.</div>;
  const done = tasks.filter((t) => t.status === 'completed').length;
  return (
    <div className="blk">
      <Meter label="Progress" value={done} max={tasks.length} right={`${done}/${tasks.length}`} />
      <div style={{ marginTop: 10 }}>
        {tasks.map((t) => (
          <div key={t.id} className="file" style={{ alignItems: 'flex-start' }}>
            {t.status === 'completed' ? <CheckCircle2 size={14} color="var(--ok)" /> : t.status === 'in_progress' ? <CircleDot size={14} color="var(--acc)" /> : <Circle size={14} color="var(--t3)" />}
            <span className="nm" style={{ whiteSpace: 'normal', color: t.status === 'completed' ? 'var(--t3)' : undefined, textDecoration: t.status === 'completed' ? 'line-through' : undefined }}>{t.title}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Context({ chat }: { chat: Chat }) {
  const qc = useQueryClient();
  const ctx = useQuery({ queryKey: ['context', chat.id], queryFn: () => api.get<any>(`/chats/${chat.id}/context`), staleTime: 10_000, enabled: !!chat.session_id });
  if (!chat.session_id) return <div className="empty">Context appears after the first turn.</div>;
  const d = ctx.data;
  if (!d) return <div className="empty">Loading…</div>;
  const cats: any[] = (d.categories ?? []).filter((c: any) => c.tokens > 0);
  return (
    <div className="blk">
      <Meter label={`Context · ${modelName(d.model)}`} value={d.totalTokens} max={d.maxTokens} fmt={kfmt} />
      <div className="ctxbar">{cats.map((c) => <i key={c.name} title={`${c.name}: ${kfmt(c.tokens)}`} style={{ width: `${(c.tokens / d.maxTokens) * 100}%`, background: c.color ? `var(--cat-${c.color}, ${c.color})` : 'var(--acc)' }} />)}</div>
      {cats.map((c) => <div key={c.name} className="kv"><span>{c.name}</span><b className="mono">{kfmt(c.tokens)}</b></div>)}
      {!!d.memoryFiles?.length && <><h4 style={{ marginTop: 14 }}>Memory files</h4>{d.memoryFiles.map((m: any) => <div key={m.path} className="kv"><span className="mono" title={m.path}>{String(m.path).split('/').slice(-2).join('/')}</span><b className="mono">{kfmt(m.tokens ?? 0)}</b></div>)}</>}
      <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
        <button className="btn sm" onClick={() => api.post(`/chats/${chat.id}/compact`).then(() => qc.invalidateQueries({ queryKey: ['context', chat.id] })).catch(toastError)}>Compact now</button>
        <button className="btn sm ghost" onClick={() => ctx.refetch()}>Refresh</button>
      </div>
    </div>
  );
}
