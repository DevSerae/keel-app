import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpFromLine, GitCommitHorizontal, GitPullRequest, MessageSquare, RefreshCw, ScanSearch } from 'lucide-react';
import { api, qs } from '../lib/api';
import { toast, toastError, useStore } from '../lib/store';
import { navigate, useSearch } from '../lib/router';
import { ago, cx } from '../lib/util';
import type { FileDiff } from '../lib/types';
import { DiffList } from '../components/DiffView';
import { CommitDialog, PrDialog } from '../components/GitDialogs';
import { Main } from '../components/Terminal';
import { NeedProject, PageHead, useProject } from './common';

export function SourceView() {
  const sp = useSearch();
  const chatId = sp.get('chat');
  const chat = useStore((s) => (chatId ? s.chats[chatId] : undefined));
  const project = useProject();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'changes' | 'log'>('changes');
  const [dlg, setDlg] = useState<null | 'commit' | 'pr'>(null);
  const [reviewing, setReviewing] = useState(false);
  const target = chatId ? { chatId } : project ? { projectId: project.id } : null;
  const key = chatId ?? project?.id;
  const st = useQuery({ queryKey: ['git', 'status', key], enabled: !!target, queryFn: () => api.get<any>(`/git/status${qs(target!)}`) });
  const diff = useQuery({ queryKey: ['git', 'diff', key], enabled: !!target && st.data?.repo, queryFn: () => api.get<{ unstaged: FileDiff[]; staged: FileDiff[] }>(`/git/diff${qs(target!)}`) });
  const log = useQuery({ queryKey: ['git', 'log', key], enabled: !!target && tab === 'log', queryFn: () => api.get<any[]>(`/git/log${qs(target!)}`) });
  const comments = useQuery({ queryKey: ['comments', chatId], enabled: !!chatId, queryFn: () => api.get<any[]>(`/chats/${chatId}/comments`) });
  if (!target) return <Main><PageHead title="Source control" /><NeedProject what="changes" /></Main>;
  const refresh = () => { qc.invalidateQueries({ queryKey: ['git'] }); qc.invalidateQueries({ queryKey: ['comments'] }); };
  const openComments = (comments.data ?? []).filter((c) => c.status === 'open');
  const ctxBase = { chatId: chatId ?? undefined, cwd: chatId ? undefined : project?.path, onChanged: refresh, comments: comments.data };
  const s = st.data;

  return (
    <Main>
      <PageHead title="Source control" sub={chat ? <a onClick={() => navigate(`/c/${chat.id}`)} style={{ cursor: 'pointer' }}>· {chat.title}</a> : null}>
        {s?.repo && <span className="mono" style={{ color: 'var(--t3)', fontSize: 12 }}>{s.branch}{s.ahead ? ` ↑${s.ahead}` : ''}{s.behind ? ` ↓${s.behind}` : ''}</span>}
        <button className="ib" title="Refresh" onClick={refresh}><RefreshCw /></button>
        {chatId && <button className="btn sm ghost" disabled={reviewing} onClick={() => { setReviewing(true); api.post<{ found: number }>(`/chats/${chatId}/review`).then((r) => { toast({ title: r.found ? `AI review left ${r.found} comment(s)` : 'AI review: looks good', level: r.found ? 'warn' : 'ok' }); refresh(); }).catch(toastError).finally(() => setReviewing(false)); }}><ScanSearch size={13} /> {reviewing ? 'Reviewing…' : 'AI review'}</button>}
        {chatId && openComments.length > 0 && <button className="btn sm acc" onClick={() => api.post<{ sent: number }>(`/chats/${chatId}/comments/send`).then((r) => { toast({ title: `Sent ${r.sent} comment(s) to the agent`, level: 'ok' }); navigate(`/c/${chatId}`); }).catch(toastError)}><MessageSquare size={13} /> Send {openComments.length} to agent</button>}
        <button className="btn sm ghost" onClick={() => api.post('/git/push', target).then(() => toast({ title: 'Pushed', level: 'ok' })).catch(toastError)}><ArrowUpFromLine size={13} /> Push</button>
        <button className="btn sm ghost" onClick={() => setDlg('pr')}><GitPullRequest size={13} /> PR</button>
        <button className="btn sm p" onClick={() => setDlg('commit')}><GitCommitHorizontal size={13} /> Commit</button>
      </PageHead>
      <div className="page"><div className="page-in" style={{ maxWidth: 1100 }}>
        {s && !s.repo ? <div className="empty">Not a git repository.</div> : <>
          <div className="seg" style={{ marginBottom: 14 }}>
            <button className={cx(tab === 'changes' && 'on')} onClick={() => setTab('changes')}>Changes <small>{s?.files.length ?? 0}</small></button>
            <button className={cx(tab === 'log' && 'on')} onClick={() => setTab('log')}>History</button>
          </div>
          {tab === 'changes' ? <>
            <div className="panel-h" style={{ padding: '0 0 8px' }}>Unstaged <small>accept a hunk to stage it, reject to discard it</small></div>
            <DiffList files={diff.data?.unstaged ?? []} ctx={{ ...ctxBase, mode: 'unstaged' }} />
            {(diff.data?.staged.length ?? 0) > 0 && <>
              <div className="panel-h" style={{ padding: '18px 0 8px' }}>Staged</div>
              <DiffList files={diff.data!.staged} ctx={{ ...ctxBase, mode: 'staged' }} />
            </>}
            {(s?.files ?? []).filter((f: any) => f.work === '?').length > 0 && (
              <div className="panel" style={{ marginTop: 14 }}>
                <div className="panel-h">Untracked</div>
                {s.files.filter((f: any) => f.work === '?').map((f: any) => (
                  <div key={f.path} className="file"><span className="m a">?</span><span className="nm mono">{f.path}</span>
                    <button className="btn sm ghost" onClick={() => api.post('/git/stage', { ...target, file: f.path, on: true }).then(refresh).catch(toastError)}>Stage</button></div>
                ))}
              </div>
            )}
          </> : (
            <table className="tbl"><tbody>
              {(log.data ?? []).map((c) => (
                <tr key={c.sha}><td className="mono" style={{ color: 'var(--acc)', width: 70 }}>{c.short}</td><td>{c.subject}{c.refs && <span className="pill" style={{ marginLeft: 6 }}>{c.refs}</span>}</td><td style={{ color: 'var(--t3)' }}>{c.author}</td><td style={{ color: 'var(--t3)', textAlign: 'right', whiteSpace: 'nowrap' }}>{ago(c.at)}</td></tr>
              ))}
            </tbody></table>
          )}
        </>}
      </div></div>
      {dlg === 'commit' && <CommitDialog target={{ ...target, projectId: chat?.project_id ?? project?.id }} onClose={() => setDlg(null)} />}
      {dlg === 'pr' && <PrDialog target={target} title0={chat?.title} onClose={() => setDlg(null)} />}
    </Main>
  );
}
