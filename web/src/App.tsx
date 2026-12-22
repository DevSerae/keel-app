import { useEffect } from 'react';
import { X } from 'lucide-react';
import { getState, set, ui, useStore } from './lib/store';
import { match, navigate, usePath } from './lib/router';
import { cx, keyMatch } from './lib/util';
import { Sidebar } from './components/Sidebar';
import { Palette } from './components/Palette';
import { NewChat } from './components/NewChat';
import { MobileLayer } from './components/Mobile';
import { ClaudeLoginHost } from './components/ClaudeLogin';
import { HomeView } from './views/Home';
import { ChatView } from './views/Chat';
import { AgentsView } from './views/Agents';
import { BoardView } from './views/Board';
import { SourceView } from './views/Source';
import { FilesView } from './views/Files';
import { AutomationsView } from './views/Automations';
import { MemoryView } from './views/Memory';
import { SettingsView } from './views/Settings';
import { ShellView } from './views/Shell';
import { Login } from './views/Login';

function Route({ path }: { path: string }) {
  const c = match(path, '/c/:id');
  if (c) return <ChatView key={c.id} id={c.id!} />;
  switch (path) {
    case '/agents': return <AgentsView />;
    case '/board': return <BoardView />;
    case '/source': return <SourceView />;
    case '/files': return <FilesView />;
    case '/automations': return <AutomationsView />;
    case '/memory': return <MemoryView />;
    case '/terminal': case '/shell': return <ShellView />;
    case '/settings': case '/ops': return <SettingsView />;
    default: return <HomeView />;
  }
}

function useKeys() {
  const keys = useStore((s) => s.settings?.keybindings);
  useEffect(() => {
    if (!keys) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest('.cm-editor, .xterm');
      const hit = (k: string) => keys[k] && keyMatch(e, keys[k]!);
      const s = getState().ui;
      const chat = location.pathname.match(/^\/c\/([\w-]+)/)?.[1];
      const run = (f: () => void) => { e.preventDefault(); f(); };
      if (hit('palette')) return run(() => ui({ palette: !s.palette }));
      if (hit('newChat')) return run(() => ui({ newChat: true }));
      if (hit('toggleSidebar')) return run(() => ui({ sidebar: !s.sidebar }));
      if (hit('toggleInspector')) return run(() => ui({ inspector: !s.inspector }));
      if (hit('terminal')) return run(() => ui({ terminal: !s.terminal }));
      if (hit('review')) return run(() => navigate(chat ? `/source?chat=${chat}` : '/source'));
      if (hit('board')) return run(() => navigate('/board'));
      if (!typing && hit('focusComposer')) return run(() => window.dispatchEvent(new Event('keel:focus-composer')));
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [keys]);
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  if (!toasts.length) return null;
  const drop = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  return <div className="toasts">{toasts.map((t) => (
    <div key={t.id} className={cx('toast', t.level)} style={{ cursor: t.chatId ? 'pointer' : undefined, position: 'relative' }} onClick={() => { if (t.chatId) { navigate(`/c/${t.chatId}`); drop(t.id); } }}>
      <button className="ib" style={{ position: 'absolute', top: 6, right: 6, width: 20, height: 20 }} onClick={(e) => { e.stopPropagation(); drop(t.id); }}><X size={12} /></button>
      <b>{t.title}</b>{t.body && <span>{t.body}</span>}
    </div>))}</div>;
}

export function App() {
  const phase = useStore((s) => s.phase);
  const error = useStore((s) => s.error);
  const sidebar = useStore((s) => s.ui.sidebar);
  const inspector = useStore((s) => s.ui.inspector);
  const newChat = useStore((s) => s.ui.newChat);
  const conn = useStore((s) => s.conn);
  const path = usePath();
  useKeys();

  if (phase === 'loading') return <div className="boot"><div className="logo" /></div>;
  if (phase === 'login') return <Login />;
  if (phase === 'error') return <div className="boot"><div style={{ textAlign: 'center' }}><div className="logo" style={{ margin: '0 auto 16px' }} /><p style={{ color: 'var(--t2)' }}>{error}</p><button className="btn" onClick={() => location.reload()}>Retry</button></div></div>;

  const isChat = path.startsWith('/c/');
  return (
    <div className={cx('app', !sidebar && 'no-sb', isChat && inspector && 'with-ins')}>
      <Sidebar />
      <Route path={path} />
      <MobileLayer chat={isChat} path={path} />
      <ClaudeLoginHost />
      <Palette />
      {newChat && <NewChat onClose={() => ui({ newChat: false })} />}
      <Toasts />
      {!conn && <div className="offline">Reconnecting…</div>}
    </div>
  );
}
