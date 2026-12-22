import { useState, useSyncExternalStore } from 'react';
import { ExternalLink, LogIn } from 'lucide-react';
import { api } from '../lib/api';
import { toast } from '../lib/store';
import { Modal } from './ui';

// Sign the server's Claude Code CLI in from the browser. The sign-in page opens in a new tab;
// claude.ai shows a code there, which gets pasted back here and handed to the waiting `claude auth login`.
type S = { open: boolean; url: string | null; error: string | null; win: Window | null };
let s: S = { open: false, url: null, error: null, win: null };
const subs = new Set<() => void>();
const put = (p: Partial<S>) => { s = { ...s, ...p }; subs.forEach((f) => f()); };

/** Call from a click/submit handler: the tab is opened synchronously so popup blockers allow it. */
export function openClaudeLogin() {
  if (s.open) return;
  let win: Window | null = null;
  try { win = window.open('about:blank', '_blank'); } catch { /* blocked */ }
  put({ open: true, url: null, error: null, win });
  api.post<{ url: string }>('/claude-login/start')
    .then(({ url }) => { put({ url }); if (win && !win.closed) win.location.href = url; })
    .catch((e) => { try { win?.close(); } catch { /* */ } put({ error: e instanceof Error ? e.message : String(e) }); });
}

export const needsLogin = (text: string | undefined) => !!text && /not logged in|please run \/login|invalid api key|oauth token (has )?expired|authentication_error/i.test(text);

export function ClaudeLoginHost() {
  const st = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => s);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  if (!st.open) return null;
  const close = () => { if (!busy) { void api.post('/claude-login/cancel').catch(() => {}); setCode(''); put({ open: false, url: null, error: null, win: null }); } };
  const submit = async () => {
    if (!code.trim()) return;
    setBusy(true);
    try {
      const r = await api.post<{ ok: boolean; message: string; email?: string }>('/claude-login/code', { code: code.trim() });
      if (r.ok) { toast({ title: 'Claude signed in', body: r.email, level: 'ok' }); setBusy(false); setCode(''); put({ open: false, url: null, error: null, win: null }); return; }
      put({ error: r.message });
    } catch (e) { put({ error: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const retry = () => { setCode(''); put({ open: false }); openClaudeLogin(); };
  return (
    <Modal title={<><LogIn size={15} /> Sign in to Claude</>} onClose={close}
      footer={<>
        <button className="btn" onClick={close} disabled={busy}>Cancel</button>
        {st.error && <button className="btn" onClick={retry} disabled={busy}>Start over</button>}
        <button className="btn p" onClick={submit} disabled={busy || !code.trim() || !st.url}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </>}>
      <ol style={{ margin: '0 0 14px', paddingLeft: 18, color: 'var(--t2)', lineHeight: 1.7 }}>
        <li>Sign in with your Claude account on the page that opened{st.url ? <> (<a href={st.url} target="_blank" rel="noreferrer">open it again <ExternalLink size={11} /></a>)</> : ' …'}</li>
        <li>Copy the code it shows and paste it below.</li>
      </ol>
      <input className="inp mono" autoFocus placeholder="Paste the code" value={code} disabled={busy}
        autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
        onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} style={{ width: '100%' }} />
      {st.error && <div style={{ color: 'var(--err)', fontSize: 12.5, marginTop: 10, whiteSpace: 'pre-wrap' }}>{st.error}</div>}
    </Modal>
  );
}
