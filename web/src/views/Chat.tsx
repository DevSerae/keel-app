import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ChevronDown, ChevronRight, Clock, GitCommitHorizontal, GitMerge, GitPullRequest, MoreHorizontal, PanelLeft, PanelRight, ScanSearch, Square, Target, Wallet } from 'lucide-react';
import { api } from '../lib/api';
import { loadChat, loadOlder, toast, toastError, ui, useStore } from '../lib/store';
import { linkClick, navigate } from '../lib/router';
import { cx, dur, modelName, until, usd } from '../lib/util';
import type { Chat as ChatT } from '../lib/types';
import { AgentSteps, RowView, useRows } from '../components/Thread';
import { PendingCards } from '../components/Cards';
import { Composer } from '../components/Composer';
import { UsageChip } from '../components/UsageMeter';
import { InspectorPanel } from '../components/Inspector';
import { CommitDialog, PrDialog } from '../components/GitDialogs';
import { Ask, MenuButton } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { Main } from '../components/Terminal';

const WINDOW = 200;

function Streaming({ chatId }: { chatId: string }) {
  const st = useStore((s) => s.streams[chatId]);
  const run = useStore((s) => s.runs[chatId]);
  // Claude Code only learns of a plan limit on its next model call; a step already running carries on until it's done.
  const limitHit = useStore((s) => !!s.planUsage?.available && s.planUsage.windows.some((w) => w.limited || (w.pct ?? 0) >= 100));
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  if (!run || run.status === 'idle') return null;
  const live = (st?.blocks ?? []).slice(st?.persisted ?? 0).filter(Boolean);
  return (
    <>
      {live.map((b, i) => b.type === 'text' && b.text ? (
        <div className="a" key={i}><div className="gut" /><div className="bd"><Markdown text={b.text} /></div></div>
      ) : b.type === 'thinking' && b.text ? (
        <div className="a" key={i}><div className="gut" /><div className="bd"><div className="thinking" style={{ maxHeight: 120, overflow: 'hidden', maskImage: 'linear-gradient(to top, transparent, #000 40%)' }}>{b.text.slice(-600)}</div></div></div>
      ) : null)}
      {run.status === 'limited' ? (
        <div className="working" style={{ color: 'var(--warn)' }}><Clock size={13} /> Usage limit reached{run.resetAt ? ` · resets ${until(run.resetAt)}` : ''}
          <button className="btn sm" onClick={() => api.post(`/chats/${chatId}/resume-at-reset`).then(() => toast({ title: 'Will resume at reset', level: 'ok' })).catch(toastError)}>Resume at reset</button></div>
      ) : run.status === 'waiting' ? (
        <div className="working" style={{ color: 'var(--warn)' }}>Waiting for you</div>
      ) : (
        <>
          <div className="working"><span className="spin" />{run.activity || 'Working'} · {dur(Date.now() - run.since)}<span style={{ color: 'var(--t3)' }}> · esc to interrupt</span></div>
          {limitHit && <div className="working" style={{ color: 'var(--warn)', paddingTop: 0, alignItems: 'flex-start' }}><Clock size={13} style={{ flex: 'none', marginTop: 3 }} /> Your plan limit is reached. The step in progress finishes, then this chat waits for the reset. Stop now if you'd rather not wait.</div>}
        </>
      )}
    </>
  );
}

const secs = (ms: number) => { const t = Math.max(0, Math.round(ms / 1000)); return t < 60 ? `${t}s` : `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s`; };

/** Agents this chat launched, live: background ones keep working after Claude's turn ends, so show them until they're done. */
function AgentsPanel({ chatId }: { chatId: string }) {
  const agents = useStore((s) => s.runs[chatId]?.agents);
  const msgs = useStore((s) => s.msgs[chatId]);
  const mainBusy = useStore((s) => { const r = s.runs[chatId]; return !!r && r.status !== 'idle'; });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [, tick] = useState(0);
  const working = (agents ?? []).filter((a) => a.status === 'running').length;
  const noun = (agents ?? []).every((a) => a.kind === 'local_bash') ? ['background task', 'background tasks'] : ['agent', 'agents'];
  useEffect(() => { if (!working) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [working]);
  if (!working || !agents) return null;
  const list = [...agents].sort((a, b) => a.started - b.started);
  const stop = (id?: string) => api.post(id ? `/chats/${chatId}/agents/${id}/stop` : `/chats/${chatId}/agents/stop`).catch(toastError);
  return (
    <div className="agents">
      <div className="agents-h">
        <span className="spin" />
        <b>{working} {working === 1 ? noun[0] : noun[1]} working</b>
        <span className="agents-note">{mainBusy ? '' : `In the background · Claude picks up when ${working === 1 ? 'it finishes' : 'they finish'}`}</span>
        {working > 1 && <button className="btn sm ghost" onClick={() => stop()}><Square size={9} fill="currentColor" /> Stop all</button>}
      </div>
      {list.map((a) => {
        const run = a.status === 'running';
        const isOpen = !!open[a.id];
        return (
          <div key={a.id} className={cx('agent', a.status)}>
            <div className="agent-row" onClick={() => a.toolUseId && setOpen((o) => ({ ...o, [a.id]: !o[a.id] }))}>
              {a.toolUseId ? (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : <span style={{ width: 13 }} />}
              <span className={cx('agent-dot', a.status)} />
              <span className="agent-d" title={a.description}>{a.description}</span>
              {a.kind === 'local_bash' ? <span className="agent-t">shell</span> : a.agentType && a.agentType !== 'general-purpose' && <span className="agent-t">{a.agentType}</span>}
              <span className="agent-m">
                {run ? secs(Date.now() - a.started) : a.status === 'completed' ? 'done' : a.status}
                {a.toolUses > 0 && ` · ${a.toolUses} ${a.toolUses === 1 ? 'step' : 'steps'}`}
              </span>
              {run && <button className="btn sm ghost agent-x" title="Stop" onClick={(e) => { e.stopPropagation(); void stop(a.id); }}><Square size={9} fill="currentColor" /></button>}
            </div>
            {run && (a.summary || a.now) && <div className="agent-s">{a.summary || a.now}</div>}
            {isOpen && a.toolUseId && <AgentSteps msgs={msgs ?? []} parent={a.toolUseId} live={run} />}
          </div>
        );
      })}
    </div>
  );
}

export function ChatView({ id }: { id: string }) {
  const chat = useStore((s) => s.chats[id]) as ChatT | undefined;
  const msgs = useStore((s) => s.msgs[id]);
  const more = useStore((s) => s.more[id]);
  const run = useStore((s) => s.runs[id]);
  const stream = useStore((s) => s.streams[id]);
  const inspector = useStore((s) => s.ui.inspector);
  const sidebar = useStore((s) => s.ui.sidebar);
  const projects = useStore((s) => s.projects);
  const [extra, setExtra] = useState<{ subs: ChatT[]; compare: ChatT[] }>({ subs: [], compare: [] });
  const [err, setErr] = useState<string | null>(null);
  const [limit, setLimit] = useState(WINDOW);
  const [dialog, setDialog] = useState<null | 'commit' | 'pr' | 'goal' | 'budget' | 'rename'>(null);
  const feed = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [showDown, setShowDown] = useState(false);
  const prevH = useRef<number | null>(null);

  useEffect(() => {
    setErr(null); setLimit(WINDOW); pinned.current = true;
    loadChat(id).then((d) => setExtra({ subs: d.subs ?? [], compare: d.compare ?? [] })).catch((e) => setErr(e.message));
  }, [id]);

  const { rows, results } = useRows(msgs);
  const busy = !!run && run.status !== 'idle';
  const shown = rows.length > limit ? rows.slice(rows.length - limit) : rows;

  const toBottom = useCallback((smooth = false) => { const f = feed.current; if (f) f.scrollTo({ top: f.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); }, []);
  // Following the bottom: only the user's own scrolling (wheel/touch/keys/scrollbar) unpins.
  // Layout changes (streaming text, the composer growing, rows measuring themselves) never do;
  // while pinned they just re-stick. Mixing the two made the feed jitter while typing during a run.
  const intent = useRef(0);
  const userScroll = () => { intent.current = Date.now() + 400; };
  useLayoutEffect(() => {
    const f = feed.current; if (!f) return;
    if (prevH.current != null) { f.scrollTop += f.scrollHeight - prevH.current; prevH.current = null; return; }
    if (pinned.current) f.scrollTop = f.scrollHeight;
  }, [msgs, run?.pending?.length, run?.status]);
  useEffect(() => { requestAnimationFrame(() => toBottom()); }, [id, !!msgs, toBottom]);
  const col = useRef<HTMLDivElement>(null);
  const hasChat = !!chat;
  useEffect(() => {
    const f = feed.current, c = col.current; if (!f || !c) return;
    const ro = new ResizeObserver(() => { if (pinned.current && prevH.current == null) f.scrollTop = f.scrollHeight; });
    ro.observe(c); ro.observe(f);
    return () => ro.disconnect();
  }, [id, hasChat]);

  const onScroll = () => {
    const f = feed.current!;
    const dist = f.scrollHeight - f.scrollTop - f.clientHeight;
    if (dist < 40) pinned.current = true;
    else if (Date.now() < intent.current) pinned.current = false;
    else if (pinned.current) f.scrollTop = f.scrollHeight;
    setShowDown(!pinned.current && dist >= 80);
    if (f.scrollTop < 200) {
      if (rows.length > limit) { prevH.current = f.scrollHeight; setLimit((l) => l + WINDOW); }
      else if (more && prevH.current == null) { prevH.current = f.scrollHeight; void loadOlder(id); }
    }
  };

  if (err) return <Main><div className="empty" style={{ margin: 'auto' }}>{err}</div></Main>;
  if (!chat) return <Main><div className="empty" style={{ margin: 'auto' }}>Loading…</div></Main>;
  const project = projects.find((p) => p.id === chat.project_id);
  const patch = (p: Partial<ChatT>) => api.patch(`/chats/${id}`, p).catch(toastError);
  const target = { chatId: id, projectId: chat.project_id };

  return (
    <>
      <Main>
        <header className="hd">
          {!sidebar && <button className="ib" onClick={() => ui({ sidebar: true })}><PanelLeft /></button>}
          <div className="crumb">
            {project && <span className="m-hide"><a href="/" onClick={(e) => { e.preventDefault(); ui({ projectId: project.id }); navigate('/'); }} style={{ color: 'inherit' }}>{project.name}</a> / </span>}
            {chat.parent_id && <><a href={`/c/${chat.parent_id}`} onClick={linkClick(`/c/${chat.parent_id}`)} style={{ color: 'inherit' }}>parent</a> / </>}
            <b onDoubleClick={() => setDialog('rename')}>{chat.title}</b>
          </div>
          {run?.status === 'running' && <span className="pill" title="Running"><span className="d" /><span className="pill-t">running</span></span>}
          {run?.status === 'waiting' && <span className="pill warn" title="Needs you"><span className="d" /><span className="pill-t">needs you</span></span>}
          {run?.status === 'limited' && <span className="pill warn" title="Waiting for the plan limit to reset"><span className="d" /><span className="pill-t">limited</span></span>}
          {chat.goal && <span className="pill" title={chat.goal}><Target size={10} /> goal</span>}
          <UsageChip />
          <div className="r">
            <span className="mono m-hide" style={{ color: 'var(--t3)', fontSize: 12 }} title="Chat cost (API-equivalent)">{usd(chat.cost_usd)}{chat.budget_usd ? ` / ${usd(chat.budget_usd, 0)}` : ''}</span>
            <a className="btn sm ghost m-hide" href={`/source?chat=${id}`} onClick={linkClick(`/source?chat=${id}`)} title="Review changes"><ScanSearch size={13} /> Review</a>
            <button className="btn sm ghost m-hide" onClick={() => setDialog('commit')} title="Commit"><GitCommitHorizontal size={13} /> Commit</button>
            {chat.worktree ? <button className="btn sm ghost m-hide" title="Queue merge into base branch" onClick={() => api.post(`/chats/${id}/merge`).then(() => toast({ title: 'Queued for merge', level: 'ok' })).catch(toastError)}><GitMerge size={13} /> Merge</button> : null}
            <button className="ib m-hide" title="Open PR" onClick={() => setDialog('pr')}><GitPullRequest /></button>
            <MenuButton className="ib" label={<MoreHorizontal />} align="right" title="More">
              {(close) => <>
                <a className="it m-only" href={`/source?chat=${id}`} onClick={(e) => { linkClick(`/source?chat=${id}`)(e); close(); }}><ScanSearch size={14} /> Review changes</a>
                <div className="it m-only" onClick={() => { setDialog('commit'); close(); }}><GitCommitHorizontal size={14} /> Commit…</div>
                {!!chat.worktree && <div className="it m-only" onClick={() => { api.post(`/chats/${id}/merge`).then(() => toast({ title: 'Queued for merge', level: 'ok' })).catch(toastError); close(); }}><GitMerge size={14} /> Queue merge</div>}
                <div className="it m-only" onClick={() => { setDialog('pr'); close(); }}><GitPullRequest size={14} /> Open PR…</div>
                <div className="it m-only" style={{ color: 'var(--t3)', cursor: 'default' }}>Chat cost {usd(chat.cost_usd)}{chat.budget_usd ? ` / ${usd(chat.budget_usd, 0)}` : ''}</div>
                <hr className="m-only" />
                <div className="it" onClick={() => { setDialog('goal'); close(); }}><Target size={14} /> {chat.goal ? 'Change goal' : 'Set goal…'}</div>
                {chat.goal && <div className="it" onClick={() => { patch({ goal: null }); close(); }}>Clear goal</div>}
                <div className="it" onClick={() => { setDialog('budget'); close(); }}><Wallet size={14} /> Budget…</div>
                <div className="it" onClick={() => { api.post(`/chats/${id}/compact`).catch(toastError); close(); }}>Compact context</div>
                <div className="it" onClick={() => { api.post(`/chats/${id}/review`).then((r: any) => toast({ title: r.found ? `Review found ${r.found} issue(s)` : 'Review: no issues', level: r.found ? 'warn' : 'ok' })).catch(toastError); close(); }}>AI review of changes</div>
                <div className="it" onClick={() => { setDialog('rename'); close(); }}>Rename</div>
                <div className="it" onClick={() => { patch({ pinned: chat.pinned ? 0 : 1 }); close(); }}>{chat.pinned ? 'Unpin' : 'Pin'}</div>
                <div className="it" onClick={() => { api.post(`/chats/${id}/stop`).catch(toastError); close(); }}>Stop session</div>
                <div className="it" onClick={() => { patch({ archived: 1 }); navigate('/'); close(); }}>Archive</div>
              </>}
            </MenuButton>
            <button className="ib" title="Details panel" onClick={() => ui({ inspector: !inspector })}><PanelRight /></button>
          </div>
        </header>
        <div className="feed" ref={feed} onScroll={onScroll} onWheel={userScroll} onTouchMove={userScroll} onPointerDown={userScroll}
          onKeyDown={(e) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) userScroll(); }}>
          <div className="col" ref={col} style={{ paddingTop: 22, paddingBottom: 30 }}>
            {(more || rows.length > limit) && <div className="evt" style={{ justifyContent: 'center' }}>Scroll up for earlier messages</div>}
            {!rows.length && !busy && <div className="empty" style={{ marginTop: '18vh' }}>Start by describing what to build. <br /><span style={{ color: 'var(--t3)' }}>{modelName(chat.model)} · {chat.cwd}</span></div>}
            {shown.map((r, i) => <div className="rowv" key={r.key}><RowView row={r} results={results} chatId={id} live={busy && i >= shown.length - 3} busy={busy} /></div>)}
            <Streaming chatId={id} />
            <AgentsPanel chatId={id} />
            <PendingCards chatId={id} />
          </div>
        </div>
        {showDown && <button className="btn sm" style={{ position: 'absolute', bottom: 130, left: '50%', transform: 'translateX(-50%)', borderRadius: 20, zIndex: 5 }} onClick={() => { pinned.current = true; toBottom(true); }}><ArrowDown size={13} /> Latest</button>}
        <Composer chat={chat} />
      </Main>
      {inspector && <InspectorPanel chat={chat} subs={extra.subs} compare={extra.compare} />}
      {dialog === 'commit' && <CommitDialog target={target} onClose={() => setDialog(null)} />}
      {dialog === 'pr' && <PrDialog target={target} title0={chat.title} onClose={() => setDialog(null)} />}
      {dialog === 'goal' && <Ask title="Goal" label="Keel keeps running turns until the agent reports this is met (or the run cap)." initial={chat.goal ?? ''} multiline ok="Set goal"
        onOk={(v) => api.post(`/chats/${id}/goal`, { goal: v || null }).catch(toastError)} onClose={() => setDialog(null)} />}
      {dialog === 'budget' && <Ask title="Chat budget (USD)" label="The run stops when this chat’s API-equivalent cost passes the cap. Empty = default." initial={chat.budget_usd != null ? String(chat.budget_usd) : ''} ok="Save"
        onOk={(v) => patch({ budget_usd: v ? Number(v) : null })} onClose={() => setDialog(null)} />}
      {dialog === 'rename' && <Ask title="Rename chat" initial={chat.title} onOk={(v) => v && patch({ title: v })} onClose={() => setDialog(null)} />}
    </>
  );
}

