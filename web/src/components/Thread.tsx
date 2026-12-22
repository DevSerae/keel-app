import { memo, useMemo, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Bot, Check, Clock, Copy, CornerDownRight, GitMerge, LogIn, Pencil, RotateCcw, Sparkles, Square, Target, Workflow, Zap } from 'lucide-react';

const LIMIT_RE = /usage limit|rate limit|limit reached|hit your (\S+ )?limit|out of extra usage/i;
import { api } from '../lib/api';
import { toastError } from '../lib/store';
import { linkClick } from '../lib/router';
import { copy, cx, dur, kfmt, usd } from '../lib/util';
import type { Msg } from '../lib/types';
import { Markdown } from './Markdown';
import { MyAvatar } from './Avatar';
import { Attachments } from './Attachments';
import { openClaudeLogin, needsLogin } from './ClaudeLogin';

// ---------- row model ----------
export type ToolUse = { id: string; name: string; input: any };
export type ToolResult = { text: string; error: boolean; raw?: any };
export type Row =
  | { key: string; kind: 'user'; msg: Msg }
  | { key: string; kind: 'text'; text: string; first: boolean }
  | { key: string; kind: 'thinking'; text: string; first: boolean }
  | { key: string; kind: 'steps'; tools: ToolUse[]; first: boolean }
  | { key: string; kind: 'result'; data: any }
  | { key: string; kind: 'event'; data: any; msg: Msg };

const resultText = (c: any): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : '')).join('\n') : '');

/** Rows of the main conversation, or (with `parent`) of one sub-agent's own work. */
export function buildRows(msgs: Msg[], parent?: string) {
  const rows: Row[] = [];
  const results = new Map<string, ToolResult>();
  let firstAfterUser = true;
  for (const m of msgs) {
    if (parent ? m.data?.parent !== parent : m.data?.parent) continue; // sub-agent internals live in their own view
    if (m.type === 'prompt') { rows.push({ key: `u${m.id}`, kind: 'user', msg: m }); firstAfterUser = true; continue; }
    if (m.type === 'user') {
      for (const b of m.data.message?.content ?? []) if (b.type === 'tool_result') results.set(b.tool_use_id, { text: resultText(b.content), error: !!b.is_error, raw: m.data.result });
      continue;
    }
    if (m.type === 'assistant') {
      if (m.data.message?.model === '<synthetic>') continue; // Claude Code's own notice; the result row shows it
      (m.data.message?.content ?? []).forEach((b: any, i: number) => {
        const key = `a${m.id}-${i}`;
        if (b.type === 'text' && b.text?.trim()) { rows.push({ key, kind: 'text', text: b.text, first: firstAfterUser }); firstAfterUser = false; }
        else if (b.type === 'thinking' && b.thinking?.trim()) { rows.push({ key, kind: 'thinking', text: b.thinking, first: firstAfterUser }); firstAfterUser = false; }
        else if (b.type === 'tool_use') {
          const last = rows[rows.length - 1];
          if (last?.kind === 'steps') last.tools.push({ id: b.id, name: b.name, input: b.input });
          else { rows.push({ key, kind: 'steps', tools: [{ id: b.id, name: b.name, input: b.input }], first: firstAfterUser }); firstAfterUser = false; }
        }
      });
      continue;
    }
    if (m.type === 'result') { rows.push({ key: `r${m.id}`, kind: 'result', data: m.data }); continue; }
    if (m.type === 'event') rows.push({ key: `e${m.id}`, kind: 'event', data: m.data, msg: m });
  }
  return { rows, results };
}

// ---------- tool summary ----------
const short = (p: string) => String(p ?? '').split('/').slice(-3).join('/');
const lines = (s: string) => (s ? String(s).split('\n').length : 0);
export function toolSummary(t: ToolUse): { verb: string; arg?: string; meta?: React.ReactNode } {
  const i = t.input ?? {};
  switch (t.name) {
    case 'Bash': return { verb: 'Ran', arg: i.command };
    case 'Read': return { verb: 'Read', arg: short(i.file_path) };
    case 'Edit': return { verb: 'Edited', arg: short(i.file_path), meta: <><span className="add">+{lines(i.new_string)}</span> <span className="del">−{lines(i.old_string)}</span></> };
    case 'MultiEdit': return { verb: 'Edited', arg: short(i.file_path), meta: `${i.edits?.length ?? 0} edits` };
    case 'Write': return { verb: 'Wrote', arg: short(i.file_path), meta: <span className="add">+{lines(i.content)}</span> };
    case 'NotebookEdit': return { verb: 'Edited notebook', arg: short(i.notebook_path) };
    case 'Grep': return { verb: 'Searched', arg: i.pattern };
    case 'Glob': return { verb: 'Listed', arg: i.pattern };
    case 'WebFetch': return { verb: 'Fetched', arg: i.url };
    case 'WebSearch': return { verb: 'Searched the web', arg: i.query };
    case 'Task': case 'Agent': return { verb: 'Sub-agent', arg: i.description ?? i.subagent_type };
    case 'TodoWrite': return { verb: 'Updated todos', meta: `${i.todos?.length ?? 0}` };
    case 'AskUserQuestion': return { verb: 'Asked', arg: i.questions?.[0]?.question };
    case 'ExitPlanMode': return { verb: 'Proposed a plan' };
    case 'Skill': return { verb: 'Skill', arg: i.skill ?? i.command };
    default:
      if (t.name.startsWith('mcp__keel__')) return { verb: t.name.slice(11).replace(/_/g, ' '), arg: i.title ?? i.query ?? i.name ?? i.path ?? (i.steps ? `${i.steps.length} steps` : undefined) };
      if (t.name.startsWith('mcp__')) return { verb: t.name.split('__').slice(1).join(' · ') };
      return { verb: t.name };
  }
}

function EditDiff({ oldS, newS }: { oldS: string; newS: string }) {
  return (
    <div className="code" style={{ margin: 0 }}>
      <div className="dl" style={{ padding: '8px 0', maxHeight: 360, overflow: 'auto' }}>
        {String(oldS ?? '').split('\n').map((l, i) => <div key={'o' + i} className="rm"><span className="ln">−</span>{l}</div>)}
        {String(newS ?? '').split('\n').map((l, i) => <div key={'n' + i} className="ad"><span className="ln">+</span>{l}</div>)}
      </div>
    </div>
  );
}

const Step = memo(function Step({ t, r, live }: { t: ToolUse; r?: ToolResult; live: boolean }) {
  const [open, setOpen] = useState(false);
  const s = toolSummary(t);
  // Claude Code answers a tool cut short by Stop with this text; that's not a failure.
  const stopped = !!r?.error && /^The user doesn't want to proceed with this tool use/.test(r.text ?? '');
  // a background agent answers at once; its progress shows in the agents panel and its end as an event row
  const bg = !!r && !r.error && /^Async agent launched/.test(r.text ?? '');
  const state = r ? (stopped ? 'stop' : r.error ? 'err' : '') : live ? 'run' : '';
  const i = t.input ?? {};
  return (
    <div className="step">
      <div className="row" onClick={() => setOpen((o) => !o)}>
        <span className={cx('n', state)} />
        <b>{s.verb}</b>
        {s.arg && <code title={s.arg}>{s.arg.length > 120 ? s.arg.slice(0, 120) + '…' : s.arg}</code>}
        <em>{s.meta}{bg && <span style={{ color: 'var(--t3)' }}>started in the background</span>}{stopped ? <span style={{ color: 'var(--t3)' }}> stopped</span> : r?.error && <span className="del"> failed</span>}</em>
      </div>
      {open && (
        <div className="detail">
          {t.name === 'Edit' && <EditDiff oldS={i.old_string} newS={i.new_string} />}
          {t.name === 'MultiEdit' && (i.edits ?? []).map((e: any, k: number) => <div key={k} style={{ marginBottom: 6 }}><EditDiff oldS={e.old_string} newS={e.new_string} /></div>)}
          {t.name === 'Write' && <div className="out">{String(i.content ?? '').slice(0, 8000)}</div>}
          {t.name === 'Bash' && <div className="out">$ {i.command}{'\n'}{r?.text ?? (live ? '…' : '')}</div>}
          {t.name === 'TodoWrite' && <div className="out">{(i.todos ?? []).map((x: any) => `${x.status === 'completed' ? '✓' : x.status === 'in_progress' ? '›' : '○'} ${x.content}`).join('\n')}</div>}
          {!['Edit', 'MultiEdit', 'Write', 'Bash', 'TodoWrite'].includes(t.name) && (
            <div className="out">{JSON.stringify(i, null, 2).slice(0, 4000)}{r ? `\n\n— result —\n${r.text.slice(0, 8000)}` : ''}</div>
          )}
          {r?.error && t.name !== 'Bash' && <div className="out" style={{ color: 'var(--err)', marginTop: 6 }}>{r.text.slice(0, 3000)}</div>}
        </div>
      )}
    </div>
  );
});

function AgentEvent({ d }: { d: any }) {
  const ok = d.status === 'completed', fail = d.status === 'failed';
  const head = <><Bot size={12} /> {d.taskKind === 'local_bash' ? 'Background task' : 'Agent'} <b style={{ fontWeight: 500, color: 'var(--t1)' }}>{d.description}</b> {ok ? 'finished' : fail ? 'failed' : 'was stopped'}
    <span style={{ color: 'var(--t3)' }}> · {dur(d.duration_ms ?? 0)}{d.tool_uses ? ` · ${d.tool_uses} tool ${d.tool_uses === 1 ? 'use' : 'uses'}` : ''}</span></>;
  const color = ok ? 'var(--ok)' : fail ? 'var(--err)' : 'var(--t3)';
  if (!d.summary) return <div className="evt" style={{ color }}>{head}</div>;
  return (
    <details className="evt agent-evt" style={{ color }}>
      <summary>{head}</summary>
      <div className="agent-sum"><Markdown text={d.summary} /></div>
    </details>
  );
}

/** One sub-agent's own steps and text, for the agents panel. */
export function AgentSteps({ msgs, parent, live }: { msgs: Msg[]; parent: string; live: boolean }) {
  const { rows, results } = useMemo(() => buildRows(msgs, parent), [msgs, parent]);
  const shown = rows.filter((r) => r.kind === 'text' || r.kind === 'steps').slice(-40);
  if (!shown.length) return <div className="agent-empty">{live ? 'Starting…' : 'No steps recorded.'}</div>;
  return (
    <div className="agent-steps">
      {shown.map((r, i) => r.kind === 'text'
        ? <div key={r.key} className="agent-txt"><Markdown text={r.text} /></div>
        : r.kind === 'steps' ? <div key={r.key} className="steps">{r.tools.map((t) => <Step key={t.id} t={t} r={results.get(t.id)} live={live && i === shown.length - 1} />)}</div> : null)}
    </div>
  );
}

// ---------- rows ----------
const Gutter = ({ first }: { first: boolean }) => (first ? <div className="lg"><Sparkles size={13} /></div> : <div className="gut" />);

function UserRow({ msg, chatId, busy }: { msg: Msg; chatId: string; busy: boolean }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(msg.data.text ?? '');
  const [restore, setRestore] = useState(true);
  const save = async () => {
    try { await api.post(`/chats/${chatId}/rewind`, { messageId: msg.id, text, restoreFiles: restore }); setEdit(false); } catch (e) { toastError(e); }
  };
  return (
    <div className="u">
      <MyAvatar size={26} />
      {edit ? (
        <div style={{ flex: 1 }}>
          <textarea className="inp" rows={Math.min(14, Math.max(3, text.split('\n').length))} autoFocus value={text} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save(); if (e.key === 'Escape') setEdit(false); }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: 'var(--t2)' }}><input type="checkbox" checked={restore} onChange={(e) => setRestore(e.target.checked)} /> Restore files to this point</label>
            <span style={{ flex: 1 }} />
            <button className="btn sm" onClick={() => setEdit(false)}>Cancel</button>
            <button className="btn sm p" onClick={save}><RotateCcw size={12} /> Rewind & resend</button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--t3)', marginTop: 6 }}>Everything after this message is dropped and the session forks from just before it.</div>
        </div>
      ) : (
        <>
          <div className="bubble">
            {msg.data.steer && <span className="pill" style={{ marginRight: 6 }}><Zap size={10} /> steer</span>}
            {msg.data.text}
            {msg.data.images?.length > 0 && <Attachments chatId={chatId} items={msg.data.images} />}
          </div>
          <div className="tools">
            <button className="ib" title="Copy" onClick={() => copy(msg.data.text ?? '')}><Copy /></button>
            {msg.uuid && <button className="ib" title={busy ? 'Stop the run to edit' : 'Edit & rewind'} disabled={busy} onClick={() => setEdit(true)}><Pencil /></button>}
          </div>
        </>
      )}
    </div>
  );
}

function ResultRow({ d }: { d: any }) {
  if (d.stopped) return <div className="evt" style={{ marginLeft: 38 }}><Square size={11} /> Stopped</div>;
  if ((d.is_error || d.subtype !== 'success') && LIMIT_RE.test(String(d.result ?? ''))) {
    return <div className="evt" style={{ marginLeft: 38, color: 'var(--warn)' }}><Clock size={12} /> {String(d.result)}</div>;
  }
  if (d.is_error || d.subtype !== 'success') {
    return <div className="card" style={{ borderColor: 'rgba(248,113,113,.4)', marginLeft: 38 }}><h5 style={{ color: 'var(--err)' }}><AlertTriangle size={14} /> Run ended with an error</h5><div style={{ color: 'var(--t2)', whiteSpace: 'pre-wrap', fontSize: 12.5 }}>{String(d.result ?? d.subtype).slice(0, 2000)}</div>{needsLogin(String(d.result ?? '')) && <button className="btn p sm" style={{ marginTop: 10 }} onClick={openClaudeLogin}><LogIn size={13} /> Sign in to Claude</button>}</div>;
  }
  return (
    <div style={{ display: 'flex', gap: 10, color: 'var(--t3)', fontSize: 11.5, padding: '2px 0 14px 38px' }} className="mono">
      <span>{dur(d.duration_ms ?? 0)}</span>
      {d.num_turns > 1 && <span>{d.num_turns} turns</span>}
      {d.usage && <span>{kfmt((d.usage.input_tokens ?? 0) + (d.usage.cache_read_input_tokens ?? 0) + (d.usage.cache_creation_input_tokens ?? 0))} in · {kfmt(d.usage.output_tokens ?? 0)} out</span>}
      <button className="ib" style={{ width: 18, height: 18 }} title="Copy reply" onClick={() => copy(d.result ?? '')}><Copy size={11} /></button>
    </div>
  );
}

const IMG = /\.(png|jpe?g|gif|webp|svg|avif)$/i;
function EventRow({ d, chatId }: { d: any; chatId: string }) {
  switch (d.kind) {
    case 'show': {
      const src = `/api/fs/raw?path=${encodeURIComponent(d.path)}`;
      return (
        <div style={{ margin: '6px 0 14px 38px' }}>
          {IMG.test(d.path) ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={d.caption ?? ''} style={{ maxWidth: '100%', maxHeight: 480, borderRadius: 10, border: '1px solid var(--b)' }} /></a>
            : /\.(mp4|webm)$/i.test(d.path) ? <video src={src} controls style={{ maxWidth: '100%', borderRadius: 10 }} />
            : <a className="chipx" href={src} target="_blank" rel="noreferrer"><ArrowUpRight /> {d.path.split('/').pop()}</a>}
          {d.caption && <div style={{ fontSize: 12, color: 'var(--t3)', marginTop: 4 }}>{d.caption}</div>}
        </div>
      );
    }
    case 'delegated': return <div className="evt"><CornerDownRight size={12} /> Started sub-chat <a href={`/c/${d.chatId}`} onClick={linkClick(`/c/${d.chatId}`)} style={{ color: 'var(--t2)' }}>{d.title}</a></div>;
    case 'sub_report': return (
      <div className="card" style={{ marginLeft: 38 }}>
        <h5><CornerDownRight size={14} /> Report from <a href={`/c/${d.chatId}`} onClick={linkClick(`/c/${d.chatId}`)} style={{ color: 'var(--acc)' }}>{d.title}</a>{d.error && <span className="pill err">error</span>}</h5>
        <details><summary style={{ cursor: 'pointer', color: 'var(--t3)', fontSize: 12 }}>Show report</summary><div style={{ marginTop: 8 }}><Markdown text={d.text} /></div></details>
      </div>
    );
    case 'workflow_gate': return (
      <div className="card acc" style={{ marginLeft: 38 }}>
        <h5><Workflow size={14} /> Workflow approval</h5>
        <div style={{ color: 'var(--t2)' }}>{d.text}</div>
        <div className="acts">
          <button className="btn p sm" onClick={() => api.post(`/workflow-runs/${d.runId}/approve`, { ok: true }).catch(toastError)}><Check size={12} /> Approve</button>
          <button className="btn sm" onClick={() => api.post(`/workflow-runs/${d.runId}/approve`, { ok: false }).catch(toastError)}>Stop workflow</button>
        </div>
      </div>
    );
    case 'merge': return <div className="evt" style={{ color: d.state === 'merged' ? 'var(--ok)' : 'var(--err)' }}><GitMerge size={12} /> {d.text}{d.state === 'conflict' && <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => api.post(`/merge/${d.itemId ?? ''}/agent`).catch(toastError)}>Ask agent to fix</button>}</div>;
    case 'goal': return <div className="evt"><Target size={12} /> Goal {d.state === 'met' ? 'met' : d.state === 'blocked' ? 'blocked' : `paused after ${d.runs} runs`}</div>;
    case 'compact': return <div className="evt">Context compacted{d.meta?.pre_tokens ? ` (${Math.round(d.meta.pre_tokens / 1000)}k tokens before)` : ''}</div>;
    case 'agent': return <AgentEvent d={d} />;
    case 'limit_lifted': return <div className="evt" style={{ color: 'var(--ok)' }}><Check size={12} /> Usage limit lifted · you can continue</div>;
    default: return <div className="evt">{d.text ?? d.kind}</div>;
  }
}

export const RowView = memo(function RowView({ row, results, chatId, live, busy }: { row: Row; results: Map<string, ToolResult>; chatId: string; live: boolean; busy: boolean }) {
  switch (row.kind) {
    case 'user': return <UserRow msg={row.msg} chatId={chatId} busy={busy} />;
    case 'text': return <div className="a"><Gutter first={row.first} /><div className="bd"><Markdown text={row.text} /></div></div>;
    case 'thinking': return (
      <div className="a"><Gutter first={row.first} /><div className="bd">
        <details className="thinking"><summary>{live ? 'Thinking…' : <>Thought<span className="th-prev"> · {row.text.trim().split('\n')[0]}</span></>}</summary><div style={{ marginTop: 4 }}>{row.text}</div></details>
      </div></div>
    );
    case 'steps': return (
      <div className="a"><Gutter first={row.first} /><div className="bd"><div className="steps">
        {row.tools.map((t) => <Step key={t.id} t={t} r={results.get(t.id)} live={live} />)}
      </div></div></div>
    );
    case 'result': return <ResultRow d={row.data} />;
    case 'event': return <EventRow d={row.data} chatId={chatId} />;
  }
});

export function useRows(msgs: Msg[] | undefined) {
  return useMemo(() => buildRows(msgs ?? []), [msgs]);
}
export { usd };
