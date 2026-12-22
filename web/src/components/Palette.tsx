import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bot, Brain, FileText, FolderOpen, FolderPlus, GitBranch, Kanban, LayoutGrid, MessageSquare, PanelLeft, PanelRight, Plus, Search, Settings as Cog, SquareTerminal, UserRound, Workflow } from 'lucide-react';
import { api, qs } from '../lib/api';
import { chatStatus, getState, ui, useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { ago, cx } from '../lib/util';
import { createPortal } from 'react-dom';

type Item = { id: string; group: string; label: string; hint?: string; icon: React.ComponentType<{ size?: number }>; run: () => void; dot?: string };

function score(q: string, s: string) {
  if (!q) return 1;
  const t = s.toLowerCase(), qq = q.toLowerCase();
  const i = t.indexOf(qq);
  if (i >= 0) return 100 - i;
  let j = 0, sc = 0;
  for (const ch of t) if (ch === qq[j]) { j++; sc++; if (j === qq.length) return sc; }
  return 0;
}

export function Palette() {
  const open = useStore((s) => s.ui.palette);
  if (!open) return null;
  return <PaletteInner />;
}

function PaletteInner() {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const chats = useStore((s) => s.chats);
  const runs = useStore((s) => s.runs);
  const projects = useStore((s) => s.projects);
  const projectId = useStore((s) => s.ui.projectId);
  const project = projects.find((p) => p.id === projectId);
  const close = () => ui({ palette: false });
  const listRef = useRef<HTMLDivElement>(null);

  const files = useQuery({
    queryKey: ['pal-files', project?.path, q], enabled: !!project && q.length > 1,
    queryFn: () => api.get<string[]>(`/fs/find${qs({ root: project!.path, q })}`), staleTime: 5000,
  });
  const mem = useQuery({ queryKey: ['pal-mem', q], enabled: q.length > 2, queryFn: () => api.get<any[]>(`/memories${qs({ q })}`), staleTime: 5000 });

  const items = useMemo(() => {
    const go = (to: string) => () => { navigate(to); close(); };
    const actions: Item[] = [
      { id: 'new', group: 'Actions', label: 'New chat', icon: Plus, run: () => { close(); ui({ newChat: true }); } },
      { id: 'term', group: 'Actions', label: 'Toggle terminal panel', icon: SquareTerminal, run: () => { ui({ terminal: !getState().ui.terminal }); close(); } },
      { id: 'sb', group: 'Actions', label: 'Toggle sidebar', icon: PanelLeft, run: () => { ui({ sidebar: !getState().ui.sidebar }); close(); } },
      { id: 'ins', group: 'Actions', label: 'Toggle details panel', icon: PanelRight, run: () => { ui({ inspector: !getState().ui.inspector }); close(); } },
      { id: 'g-agents', group: 'Go to', label: 'Agents', icon: Bot, run: go('/agents') },
      { id: 'g-board', group: 'Go to', label: 'Board', icon: Kanban, run: go('/board') },
      { id: 'g-source', group: 'Go to', label: 'Source control', icon: GitBranch, run: go('/source') },
      { id: 'g-files', group: 'Go to', label: 'Files', icon: FolderOpen, run: go('/files') },
      { id: 'g-auto', group: 'Go to', label: 'Automations', icon: Workflow, run: go('/automations') },
      { id: 'g-mem', group: 'Go to', label: 'Memory', icon: Brain, run: go('/memory') },
      { id: 'g-term', group: 'Go to', label: 'Terminal', icon: SquareTerminal, run: go('/terminal') },
      { id: 'g-usage', group: 'Go to', label: 'Usage', icon: Activity, run: go('/settings?tab=usage') },
      { id: 'g-set', group: 'Go to', label: 'Settings', icon: Cog, run: go('/settings') },
      { id: 'g-prof', group: 'Go to', label: 'Profile', icon: UserRound, run: go('/settings?tab=profile') },
      { id: 'p-all', group: 'Projects', label: 'All projects', icon: LayoutGrid, run: () => { ui({ projectId: null }); close(); } },
      ...projects.map((p) => ({ id: 'p-' + p.id, group: 'Projects', label: `Switch to ${p.name}`, hint: p.path, icon: FolderPlus, run: () => { ui({ projectId: p.id }); close(); } })),
    ];
    const chatItems: Item[] = Object.values(chats).filter((c) => !c.archived).sort((a, b) => b.updated - a.updated).map((c) => ({
      id: 'c-' + c.id, group: 'Chats', label: c.title, hint: ago(c.updated), icon: MessageSquare, dot: chatStatus(c, runs[c.id]), run: go(`/c/${c.id}`),
    }));
    const scored = [...actions, ...chatItems].map((i) => ({ i, s: score(q, i.label + ' ' + (i.hint ?? '')) })).filter((x) => x.s > 0);
    if (!q) return [...chatItems.slice(0, 8), ...actions.slice(0, 4), ...actions.filter((a) => a.group === 'Go to')];
    const out = scored.sort((a, b) => b.s - a.s).slice(0, 30).map((x) => x.i);
    const order = ['Chats', 'Actions', 'Go to', 'Projects'];
    out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    for (const f of (files.data ?? []).slice(0, 8)) out.push({ id: 'f-' + f, group: 'Files', label: f, icon: FileText, run: () => { navigate(`/files?open=${encodeURIComponent(project!.path + '/' + f)}`); close(); } });
    for (const m of (mem.data ?? []).slice(0, 6)) out.push({ id: 'm-' + m.id, group: 'Memory', label: m.title, hint: m.category, icon: Brain, run: () => { navigate(`/memory?id=${m.id}`); close(); } });
    return out;
  }, [q, chats, runs, projects, files.data, mem.data, project]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => { listRef.current?.querySelector('.pal-it.on')?.scrollIntoView({ block: 'nearest' }); }, [sel]);

  let lastGroup = '';
  return createPortal(
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal" style={{ width: 'min(640px, calc(100vw - 32px))' }}>
        <div className="pal-in">
          <Search size={16} color="var(--t3)" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats, actions, files, memory…"
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === 'Enter') items[sel]?.run();
            }} />
          <kbd>esc</kbd>
        </div>
        <div className="pal-list" ref={listRef}>
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? <div className="pal-g">{(lastGroup = it.group)}</div> : null;
            return (
              <div key={it.id}>
                {head}
                <div className={cx('pal-it', i === sel && 'on')} onMouseMove={() => setSel(i)} onClick={it.run}>
                  {it.dot !== undefined ? <span className={cx('st', it.dot)} style={{ margin: '0 4px' }} /> : <it.icon size={15} />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                  {it.hint && <small>{it.hint}</small>}
                </div>
              </div>
            );
          })}
          {!items.length && <div className="empty">No matches.</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
