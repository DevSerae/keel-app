import { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Bot, FolderOpen, GitBranch, PanelLeft, Search, Sparkles } from 'lucide-react';
import { openClaudeLogin } from '../components/ClaudeLogin';
import { api } from '../lib/api';
import { chatStatus, toastError, ui, useStore } from '../lib/store';
import { linkClick, navigate } from '../lib/router';
import { ago, cx, modelName, usd } from '../lib/util';
import { Toggle } from '../components/ui';
import { Main } from '../components/Terminal';

export function HomeView() {
  const chats = useStore((s) => s.chats);
  const runs = useStore((s) => s.runs);
  const projects = useStore((s) => s.projects);
  const projectId = useStore((s) => s.ui.projectId);
  const settings = useStore((s) => s.settings);
  const sidebar = useStore((s) => s.ui.sidebar);
  const today = useStore((s) => s.today);
  const [q, setQ] = useState('');
  const [prompt, setPrompt] = useState('');
  const [wt, setWt] = useState(settings?.worktreeByDefault ?? false);
  const [busy, setBusy] = useState(false);
  const project = projects.find((p) => p.id === projectId);
  // Prompt links: /?prompt=…&project=<id or name> prefill the composer. They never auto-send.
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    const p = sp.get('prompt'), pr = sp.get('project');
    if (!p && !pr) return;
    if (p) setPrompt(p);
    const hit = pr && projects.find((x) => x.id === pr || x.name.toLowerCase() === pr.toLowerCase());
    if (hit) ui({ projectId: hit.id });
    history.replaceState(null, '', '/');
  }, []);

  const list = useMemo(() => Object.values(chats)
    .filter((c) => !c.archived && !c.parent_id && (!projectId || c.project_id === projectId) && (!q || c.title.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.updated - a.updated).slice(0, 80), [chats, projectId, q]);
  const running = Object.values(runs).filter((r) => r.status !== 'idle').length;

  const start = async () => {
    if (!prompt.trim()) return;
    if (prompt.trim() === '/login') { setPrompt(''); openClaudeLogin(); return; }
    setBusy(true);
    try {
      const c = await api.post<{ id: string }>('/chats', { projectId: projectId ?? undefined, prompt: prompt.trim(), worktree: wt });
      setPrompt(''); navigate(`/c/${c.id}`);
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };

  return (
    <Main>
      <header className="hd">
        {!sidebar && <button className="ib" onClick={() => ui({ sidebar: true })}><PanelLeft /></button>}
        <div className="crumb"><b>{project?.name ?? 'All projects'}</b>{project && <span className="mono" style={{ marginLeft: 8, fontSize: 12 }}>{project.path}</span>}</div>
        <div className="r">
          {running > 0 && <a className="pill" href="/agents" onClick={linkClick('/agents')}><span className="d" />{running} running</a>}
          <span className="mono" style={{ color: 'var(--t3)', fontSize: 12 }}>{usd(today)} today</span>
        </div>
      </header>
      <div className="feed">
        <div className="col" style={{ paddingTop: '9vh', maxWidth: 820 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
            <div className="logo" style={{ width: 34, height: 34, borderRadius: 10 }}><Sparkles size={18} /></div>
            <div><div style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-.02em' }}>What are we building?</div>
              <div style={{ color: 'var(--t3)', fontSize: 13 }}>{project ? `In ${project.name}` : 'Pick a project in the sidebar, or start a chat without one'} · {modelName(settings?.defaultModel)}</div></div>
          </div>
          <div className="composer" style={{ marginBottom: 28 }}>
            <textarea rows={4} value={prompt} autoFocus placeholder="Describe a feature, a bug, or a whole project… (↵ to start)" onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void start(); } }} />
            <div className="bar">
              {project && <span className="chipx"><FolderOpen />{project.name}</span>}
              {project && <label className="chipx" style={{ cursor: 'pointer' }}><GitBranch />worktree <Toggle on={wt} onChange={setWt} /></label>}
              <button className="chipx" onClick={() => ui({ newChat: true })}><Bot />More options…</button>
              <button className="send" disabled={!prompt.trim() || busy} onClick={start}><ArrowUp /></button>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <div className="sec" style={{ margin: 0, flex: 1 }}>Chats</div>
            <div className="search" style={{ width: 240, margin: 0 }}><Search size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter…" style={{ background: 'none', border: 0, outline: 0, color: 'var(--t)', width: '100%' }} /></div>
          </div>
          <table className="tbl">
            <tbody>
              {list.map((c) => {
                const p = projects.find((x) => x.id === c.project_id);
                return (
                  <tr key={c.id} className="click" onClick={() => navigate(`/c/${c.id}`)}>
                    <td style={{ width: 18 }}><span className={cx('st', chatStatus(c, runs[c.id]))} /></td>
                    <td style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.title}</td>
                    <td style={{ color: 'var(--t3)' }}>{!projectId && p?.name}</td>
                    <td className="mono" style={{ color: 'var(--t3)', fontSize: 11.5 }}>{c.branch ?? ''}</td>
                    <td className="mono" style={{ color: 'var(--t3)', fontSize: 11.5, textAlign: 'right' }}>{usd(c.cost_usd)}</td>
                    <td style={{ color: 'var(--t3)', textAlign: 'right', whiteSpace: 'nowrap' }}>{ago(c.updated)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!list.length && <div className="empty">No chats yet.</div>}
        </div>
      </div>
    </Main>
  );
}
