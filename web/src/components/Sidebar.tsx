import { useMemo, useState, type MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bell, Bot, Check, ChevronDown, Clock, FolderGit2, FolderOpen, GitBranch, Kanban, LayoutGrid, MessageSquare, MoreHorizontal, Pin, Plus, Search, Settings as Cog,
  Sparkles, Trash2, Archive, Pencil, Workflow, Brain, FolderPlus, X, SquareTerminal,
} from 'lucide-react';
import { api } from '../lib/api';
import { agentsWorking, chatStatus, set, toastError, ui, useStore } from '../lib/store';
import { linkClick, navigate, usePath } from '../lib/router';
import { ago, comboLabel, cx } from '../lib/util';
import type { Chat, Notification } from '../lib/types';
import { Ask, Confirm, Popover } from './ui';
import { AddProject } from './AddProject';
import { UsageMeter } from './UsageMeter';
import { Avatar } from './Avatar';

// `more`: on small screens these sit behind a "More" toggle so the chat list keeps its room.
const NAV = [
  { to: '/', label: 'Chats', icon: MessageSquare },
  { to: '/agents', label: 'Agents', icon: Bot },
  { to: '/board', label: 'Board', icon: Kanban },
  { to: '/source', label: 'Source control', icon: GitBranch },
  { to: '/files', label: 'Files', icon: FolderOpen, more: true },
  { to: '/automations', label: 'Automations', icon: Workflow, more: true },
  { to: '/memory', label: 'Memory', icon: Brain, more: true },
  { to: '/terminal', label: 'Terminal', icon: SquareTerminal, more: true },
  { to: '/settings', label: 'Settings', icon: Cog, more: true },
];
const MORE_KEY = 'keel:nav-more';

export function Sidebar() {
  const path = usePath();
  const chats = useStore((s) => s.chats);
  const runs = useStore((s) => s.runs);
  const projects = useStore((s) => s.projects);
  const groups = useStore((s) => s.groups);
  const projectId = useStore((s) => s.ui.projectId);
  const keys = useStore((s) => s.settings?.keybindings);
  const unread = useStore((s) => s.unread);
  const conn = useStore((s) => s.conn);
  const version = useStore((s) => s.version);
  const profile = useStore((s) => s.settings?.profile);
  const update = useStore((s) => s.update);
  const project = projects.find((p) => p.id === projectId) ?? null;
  const [wsEl, setWsEl] = useState<HTMLElement | null>(null);
  const [bellEl, setBellEl] = useState<HTMLElement | null>(null);
  const [adding, setAdding] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [more, setMore] = useState(() => localStorage.getItem(MORE_KEY) === '1');
  const toggleMore = () => setMore((m) => { localStorage.setItem(MORE_KEY, m ? '0' : '1'); return !m; });

  const { pinned, active, earlier, subsOf, grouped } = useMemo(() => {
    const now = Date.now();
    const all = Object.values(chats).filter((c) => !c.archived && (!projectId || c.project_id === projectId) && !(c.snoozed_until && c.snoozed_until > now));
    const subsOf = new Map<string, Chat[]>();
    for (const c of all) if (c.parent_id) subsOf.set(c.parent_id, [...(subsOf.get(c.parent_id) ?? []), c]);
    const top = all.filter((c) => !c.parent_id || !chats[c.parent_id]).sort((a, b) => b.updated - a.updated);
    const isActive = (c: Chat) => { const st = chatStatus(c, runs[c.id]); return st === 'run' || st === 'wait' || st === 'lim'; };
    const grouped = new Map<string, Chat[]>();
    const pinned: Chat[] = [], active: Chat[] = [], earlier: Chat[] = [];
    for (const c of top) {
      if (c.pinned) pinned.push(c);
      else if (isActive(c) || c.unread) active.push(c);
      else if (c.group_id && groups.some((g) => g.id === c.group_id)) grouped.set(c.group_id, [...(grouped.get(c.group_id) ?? []), c]);
      else earlier.push(c);
    }
    return { pinned, active, earlier, subsOf, grouped };
  }, [chats, runs, projectId, groups]);

  const navTo = (to: string) => (e: MouseEvent) => { linkClick(to)(e); if (innerWidth < 900) ui({ sidebar: false }); };
  const chatRow = (c: Chat, sub = false): React.ReactNode => (
    <div key={c.id}>
      <ThreadRow chat={c} on={path === `/c/${c.id}`} sub={sub} onNav={navTo(`/c/${c.id}`)} />
      {(subsOf.get(c.id) ?? []).map((s) => chatRow(s, true))}
    </div>
  );

  return (
    <aside className="sb">
      <div className="ws" ref={setWsEl} onClick={() => setWsOpen((o) => !o)}>
        <div className="logo"><Sparkles size={12} /></div>
        <b style={{ fontWeight: 600, minWidth: 0, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{project?.name ?? 'Keel'}</b>
        <ChevronDown size={14} color="var(--t3)" />
        <button className="ib sb-x" title="Close" aria-label="Close sidebar" onClick={(e) => { e.stopPropagation(); ui({ sidebar: false }); }}><X size={18} /></button>
      </div>
      {wsOpen && (
        <Popover anchor={wsEl} onClose={() => setWsOpen(false)}>
          <button className={cx('it', !projectId && 'on')} onClick={() => { ui({ projectId: null }); setWsOpen(false); }}><LayoutGrid /> All projects</button>
          <hr />
          {projects.map((p) => (
            <button key={p.id} className={cx('it', p.id === projectId && 'on')} onClick={() => { ui({ projectId: p.id }); void api.patch(`/projects/${p.id}`, {}); setWsOpen(false); }}>
              <span style={{ width: 8, height: 8, borderRadius: 3, background: p.color ?? 'var(--acc)' }} /> {p.name}
              {p.id === projectId && <Check style={{ marginLeft: 'auto' }} />}
            </button>
          ))}
          <hr />
          <button className="it" onClick={() => { setWsOpen(false); setAdding(true); }}><FolderPlus /> Add project…</button>
          <button className="it" onClick={() => { setWsOpen(false); navigate('/settings?tab=projects'); }}><FolderGit2 /> Manage projects</button>
        </Popover>
      )}

      <button className="search" onClick={() => ui({ palette: true })}>
        <Search size={14} /> <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>Search or jump to…</span> <kbd>{comboLabel(keys?.palette ?? 'mod+k')}</kbd>
      </button>

      <nav className="nav">
        <button onClick={() => ui({ newChat: true })} style={{ color: 'var(--t)' }}>
          <Plus /> New chat <em>{comboLabel(keys?.newChat ?? 'mod+shift+o')}</em>
        </button>
        {NAV.map((n) => (
          <a key={n.to} href={n.to} className={cx(path === n.to && 'on', n.more && !more && path !== n.to && 'nav-x')} onClick={navTo(n.to)}>
            <n.icon /> {n.label}
            {n.to === '/agents' && <em>{Object.values(runs).filter((r) => r.status === 'running' || r.status === 'waiting' || agentsWorking(r)).length || ''}</em>}
          </a>
        ))}
        <button className="nav-tog" aria-expanded={more} onClick={toggleMore}>
          <ChevronDown style={{ transform: more ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }} /> {more ? 'Less' : 'More'}
          {!more && <em>{NAV.filter((n) => n.more && n.to !== path).map((n) => n.label).join(', ')}</em>}
        </button>
      </nav>

      <div className="sb-list">
        {pinned.length > 0 && <><div className="sec">Pinned</div>{pinned.map((c) => chatRow(c))}</>}
        {active.length > 0 && <><div className="sec">Active</div>{active.map((c) => chatRow(c))}</>}
        {groups.filter((g) => grouped.get(g.id)?.length).map((g) => (
          <div key={g.id}><div className="sec"><span style={{ color: g.color ?? undefined }}>{g.name}</span></div>{grouped.get(g.id)!.map((c) => chatRow(c))}</div>
        ))}
        <div className="sec">Earlier <button title="New chat" onClick={() => ui({ newChat: true })}><Plus size={13} /></button></div>
        {(showAll ? earlier : earlier.slice(0, 40)).map((c) => chatRow(c))}
        {earlier.length > 40 && !showAll && <button className="th" style={{ color: 'var(--t3)', width: '100%' }} onClick={() => setShowAll(true)}>Show {earlier.length - 40} more</button>}
        {!pinned.length && !active.length && !earlier.length && <div style={{ color: 'var(--t3)', fontSize: 12, padding: '4px 8px' }}>No chats yet.</div>}
      </div>

      <UsageMeter />
      <div className="me">
        <a className="me-who" href="/settings?tab=profile" title="Edit profile" onClick={navTo('/settings?tab=profile')}>
        <Avatar p={profile} size={26} />
        <div style={{ lineHeight: 1.25, minWidth: 0 }}>
          <div className="me-name">{profile?.name || 'Owner'}</div>
          <small style={{ color: 'var(--t3)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <span className={cx('st', conn ? 'ok' : 'err')} style={{ width: 6, height: 6 }} /> Keel {version}{update?.available && <b className="upd-dot" title={`Keel ${update.latest} is available`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); navTo('/settings?tab=updates')(e); }}>· update</b>}
          </small>
        </div>
        </a>
        <div style={{ marginLeft: 'auto', display: 'flex' }}>
          <button ref={setBellEl} className="ib" title="Notifications" style={{ position: 'relative' }} onClick={() => setBellOpen((o) => !o)}>
            <Bell />{unread > 0 && <span style={{ position: 'absolute', top: 4, right: 4, width: 7, height: 7, borderRadius: 9, background: 'var(--acc)' }} />}
          </button>
          <a className="ib" href="/settings" title="Settings" onClick={navTo('/settings')}><Cog /></a>
        </div>
      </div>
      {bellOpen && bellEl && <Notifications anchor={bellEl} onClose={() => setBellOpen(false)} />}
      {adding && <AddProject onClose={() => setAdding(false)} />}
    </aside>
  );

}

function Notifications({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const { data = [] } = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notification[]>('/notifications') });
  return (
    <Popover anchor={anchor} onClose={onClose} up>
      <div style={{ width: 340, maxHeight: 420, overflow: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '6px 10px', fontSize: 12, color: 'var(--t3)' }}>
          Notifications
          <button className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => { void api.post('/notifications/read', {}); set({ unread: 0 }); }}>Mark all read</button>
        </div>
        {data.length === 0 && <div className="empty" style={{ padding: 20 }}>Nothing yet.</div>}
        {data.map((n) => (
          <button key={n.id} className="it" style={{ alignItems: 'flex-start', opacity: n.read ? 0.6 : 1 }} onClick={() => {
            void api.post('/notifications/read', { id: n.id }); set((s) => ({ unread: Math.max(0, s.unread - (n.read ? 0 : 1)) }));
            if (n.chat_id) navigate(`/c/${n.chat_id}`); onClose();
          }}>
            <span className={cx('st', n.level === 'error' ? 'err' : n.level === 'warn' ? 'wait' : n.level === 'ok' ? 'ok' : 'unread')} style={{ marginTop: 6 }} />
            <span style={{ minWidth: 0, flex: 1 }}>
              <span style={{ color: 'var(--t)', display: 'block' }}>{n.title}</span>
              {n.body && <span style={{ fontSize: 12, color: 'var(--t3)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.body}</span>}
            </span>
            <small>{ago(n.at)}</small>
          </button>
        ))}
      </div>
    </Popover>
  );
}

function ThreadRow({ chat, on, sub, onNav }: { chat: Chat; on: boolean; sub: boolean; onNav: (e: MouseEvent) => void }) {
  const run = useStore((s) => s.runs[chat.id]);
  const groups = useStore((s) => s.groups);
  const st = chatStatus(chat, run);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [rename, setRename] = useState(false);
  const [del, setDel] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const p = (b: Partial<Chat>) => api.patch(`/chats/${chat.id}`, b).catch(toastError);
  const close = () => setMenu(null);
  return (
    <>
      <a href={`/c/${chat.id}`} className={cx('th', on && 'on', sub && 'sub')} onClick={onNav} onContextMenu={(e) => { e.preventDefault(); setMenu(e.currentTarget); }} title={chat.title}>
        <span className={cx('st', st)} />
        <span className="tt">{chat.title}</span>
        {chat.kind === 'task' && <Kanban size={11} color="var(--t3)" />}
        {chat.worktree ? <GitBranch size={11} color="var(--t3)" /> : null}
        <small className="when">{st === 'run' ? '' : ago(chat.updated)}</small>
        <button className="ib" style={{ width: 18, height: 18, marginRight: -4 }} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(e.currentTarget.parentElement); }}><MoreHorizontal size={13} /></button>
      </a>
      {menu && (
        <Popover anchor={menu} onClose={close} align="right">
          <button className="it" onClick={() => { void p({ pinned: chat.pinned ? 0 : 1 }); close(); }}><Pin /> {chat.pinned ? 'Unpin' : 'Pin'}</button>
          <button className="it" onClick={() => { setRename(true); close(); }}><Pencil /> Rename</button>
          <button className="it" onClick={() => { void p({ snoozed_until: Date.now() + 3600_000 }); close(); }}><Clock /> Snooze 1 hour</button>
          <button className="it" onClick={() => { const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0); void p({ snoozed_until: t.getTime() }); close(); }}><Clock /> Snooze until tomorrow 9:00</button>
          <button className="it" onClick={() => { void p({ settled: chat.settled ? 0 : 1, unread: 0 }); close(); }}><Check /> {chat.settled ? 'Mark as not done' : 'Mark as done'}</button>
          <hr />
          {groups.map((g) => <button key={g.id} className={cx('it', chat.group_id === g.id && 'on')} onClick={() => { void p({ group_id: chat.group_id === g.id ? null : g.id }); close(); }}><span style={{ width: 8, height: 8, borderRadius: 3, background: g.color ?? 'var(--t3)' }} /> {g.name}</button>)}
          <button className="it" onClick={() => { setNewGroup(true); close(); }}><Plus /> New group…</button>
          <hr />
          <button className="it" onClick={() => { void p({ archived: 1 }); close(); }}><Archive /> Archive</button>
          <button className="it" style={{ color: 'var(--err)' }} onClick={() => { setDel(true); close(); }}><Trash2 /> Delete</button>
        </Popover>
      )}
      {rename && <Ask title="Rename chat" initial={chat.title} onOk={(v) => p({ title: v })} onClose={() => setRename(false)} />}
      {newGroup && <Ask title="New group" placeholder="Group name" ok="Create" onOk={async (v) => { const g = await api.post<{ id: string }>('/groups', { name: v }); void p({ group_id: g.id }); }} onClose={() => setNewGroup(false)} />}
      {del && <Confirm title={`Delete "${chat.title}"?`} body={chat.worktree ? 'The chat, its sub-chats and its worktree are removed. The branch is kept.' : 'The chat and its sub-chats are removed. Files are not touched.'} ok="Delete" danger
        onOk={() => { void api.del(`/chats/${chat.id}`).catch(toastError); if (location.pathname === `/c/${chat.id}`) navigate('/'); }} onClose={() => setDel(false)} />}
    </>
  );
}
