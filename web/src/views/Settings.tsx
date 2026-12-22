import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Boxes, Camera, CircleCheck, CircleAlert, CircleDashed, Crop, Download, ExternalLink, FileCog, RefreshCw, ImagePlus, KeyRound, LogOut, Pencil, Plus, Server, Settings as Cog, Square, Stethoscope, Trash2, UserRound } from 'lucide-react';
import { api, qs } from '../lib/api';
import { applyCss, set, toast, toastError, useStore } from '../lib/store';
import { navigate, useSearch } from '../lib/router';
import { ago, comboLabel, cx, kfmt, modelName, shortPath, until, usd } from '../lib/util';
import type { Settings } from '../lib/types';
import { Ask, Confirm, Field, Meter, Popover, Toggle } from '../components/ui';
import { AddProject } from '../components/AddProject';
import { EFFORTS, MODES } from '../components/NewChat';
import { Main } from '../components/Terminal';
import { PageHead } from './common';
import { ModelOptions } from '../components/ModelOptions';
import { Avatar, AvatarCropper, AVATAR_COLORS, customPair, DEFAULT_PROFILE, initials, readFile, SHAPES, type Profile } from '../components/Avatar';

const Editor = lazy(() => import('../components/Editor').then((m) => ({ default: m.Editor })));
const TABS = [
  ['general', 'General', Cog], ['profile', 'Profile', UserRound], ['usage', 'Usage', Activity], ['projects', 'Projects', Boxes], ['claude', 'Claude config', FileCog],
  ['secrets', 'Secrets', KeyRound], ['dev', 'Dev servers', Server], ['updates', 'Updates', Download], ['doctor', 'Diagnostics', Stethoscope],
] as const;
type Tab = (typeof TABS)[number][0];

export function SettingsView() {
  const sp = useSearch();
  const raw = sp.get('tab');
  const tab = ((raw === 'settings' ? 'general' : raw) as Tab) || 'general';
  return (
    <Main>
      <PageHead title="Settings" sub={<span className="seg">{TABS.map(([k, l, I]) => <button key={k} className={cx(tab === k && 'on')} onClick={() => navigate(`/settings?tab=${k}`, { replace: true })}><I size={11} /> {l}</button>)}</span>} />
      <div className="page"><div className="page-in">
        {tab === 'usage' && <Usage />}
        {tab === 'general' && <SettingsTab />}
        {tab === 'profile' && <ProfileTab />}
        {tab === 'projects' && <Projects />}
        {tab === 'claude' && <ClaudeCfg />}
        {tab === 'secrets' && <Secrets />}
        {tab === 'dev' && <Devs />}
        {tab === 'updates' && <Updates />}
        {tab === 'doctor' && <Doctor />}
      </div></div>
    </Main>
  );
}

// ---------- updates ----------
function Updates() {
  const u = useStore((s) => s.update);
  const runs = useStore((s) => s.runs);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const running = Object.values(runs).filter((r) => r.status !== 'idle').length;
  const check = () => { setBusy(true); api.post('/update/check').then((r) => set({ update: r })).catch(toastError).finally(() => setBusy(false)); };
  const apply = () => api.post('/update/apply').then((r) => set({ update: r })).catch(toastError);
  useEffect(() => { if (u?.state === 'restarting') { const t = setTimeout(() => location.reload(), 9000); return () => clearTimeout(t); } }, [u?.state]);
  if (!u) return <div className="empty">Loading…</div>;
  const working = u.state === 'applying' || u.state === 'restarting';
  return <>
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-h"><b>Keel {u.current}</b>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button className="btn sm" disabled={busy || working || !u.enabled} onClick={check}><RefreshCw size={13} className={cx(busy && 'u-spin')} /> Check now</button>
        </span>
      </div>
      <div style={{ padding: '12px 16px 14px' }}>
        {u.available ? <div className="upd-new">
          <b>Keel {u.latest} is available</b>
          {u.publishedAt && <small> · released {new Date(u.publishedAt).toLocaleDateString()}</small>}
          {u.url && <a className="btn sm ghost" style={{ marginLeft: 'auto' }} href={u.url} target="_blank" rel="noreferrer"><ExternalLink size={12} /> Release</a>}
        </div> : <div style={{ color: 'var(--t2)' }}>{u.latest ? `You’re on the latest version${newerThanLatest(u) ? ' (newer than the latest release)' : ''}.` : u.enabled ? 'Not checked yet.' : 'Update checks are off.'}</div>}
        {u.notes && u.available && <pre className="upd-notes">{u.notes}</pre>}
        {u.available && <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <button className="btn p" disabled={working || !u.canApply.ok} onClick={() => setConfirm(true)}><Download size={13} /> {working ? (u.state === 'restarting' ? 'Restarting…' : 'Installing…') : `Install ${u.latest}`}</button>
          {u.canApply.reason && <span style={{ color: u.canApply.ok ? 'var(--t3)' : 'var(--warn)', fontSize: 12 }}>{u.canApply.reason}</span>}
        </div>}
        {u.error && <div style={{ color: 'var(--err)', fontSize: 12, marginTop: 10 }}>{u.error}</div>}
        <div className="kv" style={{ marginTop: 12 }}><span>Source</span><b><a href={`https://github.com/${u.repo}`} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>{u.repo}</a></b></div>
        <div className="kv"><span>Last checked</span><b>{u.checkedAt ? `${ago(u.checkedAt) || 'just now'} ago` : '—'} · every 6 h</b></div>
      </div>
    </div>
    {u.log.length > 0 && <div className="panel"><div className="panel-h"><b>Update log</b><span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--t3)' }}>{u.state}</span></div><pre className="upd-log">{u.log.join('\n')}</pre></div>}
    {confirm && <Confirm title={`Install Keel ${u.latest}?`} ok="Install and restart" onOk={apply} onClose={() => setConfirm(false)}
      body={<>Keel downloads {u.latest}, installs dependencies, builds, then restarts. {running > 0 ? <b style={{ color: 'var(--warn)' }}>{running} chat(s) are running and will be stopped; they resume when you send them a message.</b> : 'No chats are running.'} If the build fails, Keel rolls back and keeps running.</>} />}
  </>;
}
const newerThanLatest = (u: { current: string; latest: string | null }) => {
  const p = (v: string) => v.replace(/^v/, '').split('.').map(Number);
  if (!u.latest) return false;
  const a = p(u.current), b = p(u.latest);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

// ---------- profile ----------
const VIA: Record<string, string> = { access: 'Cloudflare Access', password: 'Password', local: 'Local (no auth)' };
function ProfileTab() {
  const s0 = useStore((s) => s.settings);
  const id = useStore((s) => s.identity);
  const p0: Profile = { ...DEFAULT_PROFILE, ...(s0?.profile ?? {}) };
  const [p, setP] = useState(p0);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<string | null>(null);
  const [avEl, setAvEl] = useState<HTMLElement | null>(null);
  const [avMenu, setAvMenu] = useState(false);
  const [drop, setDrop] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  const up = (x: Partial<Profile>) => setP({ ...p, ...x });
  const dirty = JSON.stringify(p) !== JSON.stringify(p0);
  const save = () => { setBusy(true); api.put<Settings>('/settings', { profile: p }).then((r) => { set({ settings: r }); setP({ ...DEFAULT_PROFILE, ...r.profile }); toast({ title: 'Profile saved', level: 'ok' }, 2000); }).catch(toastError).finally(() => setBusy(false)); };
  const upload = (f?: File) => {
    if (!f) return;
    if (!f.type.startsWith('image/') || f.type === 'image/svg+xml') { toastError(new Error('Pick a PNG, JPEG, WebP or GIF image')); return; }
    readFile(f).then(setCrop).catch(toastError);
  };
  const pair = customPair(p.color) ?? ['#f0abfc', '#818cf8'];
  return <>
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-h"><b>Profile</b><span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
        {dirty && <button className="btn sm" onClick={() => setP(p0)}>Discard</button>}
        <button className="btn sm p" disabled={!dirty || busy} onClick={save}>Save</button>
      </span></div>
      <div className="prof">
        <div className="prof-prev">
          <button ref={setAvEl} className={cx('av-edit', drop && 'drop')} title="Change picture"
            onClick={() => (p.avatar ? setAvMenu(true) : fileIn.current?.click())}
            onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={() => setDrop(false)}
            onDrop={(e) => { e.preventDefault(); setDrop(false); upload(e.dataTransfer.files?.[0]); }}>
            <Avatar p={p} size={88} />
            <span className="av-ov" style={{ borderRadius: SHAPES[p.shape as keyof typeof SHAPES] ?? '50%' }}><Camera size={18} />Change</span>
            <span className="av-badge"><Pencil size={11} /></span>
          </button>
          <input ref={fileIn} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          {avMenu && avEl && (
            <Popover anchor={avEl} onClose={() => setAvMenu(false)}>
              <button className="it" onClick={() => { setAvMenu(false); fileIn.current?.click(); }}><ImagePlus /> Upload photo…</button>
              <button className="it" onClick={() => { setAvMenu(false); setCrop(p.avatar); }}><Crop /> Adjust crop</button>
              <button className="it" style={{ color: 'var(--err)' }} onClick={() => { setAvMenu(false); up({ avatar: '' }); }}><Trash2 /> Remove photo</button>
            </Popover>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Avatar p={p} size={26} /><Avatar p={p} size={18} /></div>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 14 }}>
          <Field label="Display name"><input className="inp" value={p.name} maxLength={40} onChange={(e) => up({ name: e.target.value })} placeholder="Owner" /></Field>
          {!p.avatar && <>
            <Field label="Initials or emoji" hint="up to 3 characters; empty = from your name">
              <input className="inp" style={{ maxWidth: 140 }} value={p.text} placeholder={initials(p.name || 'Owner')}
                onChange={(e) => up({ text: [...e.target.value].slice(0, 3).join('') })} />
            </Field>
            <Field label="Colour">
              <span className="swatches">
                {Object.entries(AVATAR_COLORS).map(([k, g]) => <button key={k} title={k} className={cx(p.color === k && 'on')} style={{ background: g }} onClick={() => up({ color: k })} />)}
                <span className={cx('sw-custom', customPair(p.color) && 'on')} title="Custom gradient">
                  <input type="color" value={pair[0]} onChange={(e) => up({ color: `${e.target.value},${pair[1]}` })} />
                  <input type="color" value={pair[1]} onChange={(e) => up({ color: `${pair[0]},${e.target.value}` })} />
                </span>
              </span>
            </Field>
          </>}
          <Field label="Shape">
            <div className="seg">{(['circle', 'rounded', 'square'] as const).map((k) => <button key={k} className={cx(p.shape === k && 'on')} onClick={() => up({ shape: k })}>{k}</button>)}</div>
          </Field>
        </div>
      </div>
    </div>
    {crop && <AvatarCropper src={crop} shape={p.shape} onDone={(avatar) => up({ avatar })} onClose={() => setCrop(null)} />}
    <div className="panel">
      <div className="panel-h"><b>Sign-in</b></div>
      <div style={{ padding: '10px 16px 14px' }}>
        <div className="kv"><span>Signed in with</span><b>{VIA[id.via ?? ''] ?? '—'}</b></div>
        <div className="kv"><span>Email</span><b>{id.email && id.email !== 'owner' ? id.email : '—'}</b></div>
        <div className="kv"><span>Users</span><b>Single owner</b></div>
        <p style={{ color: 'var(--t3)', fontSize: 12, margin: '10px 0 0' }}>Keel has one owner. Who can reach it is decided by Cloudflare Access (and <code>KEEL_OWNER_EMAIL</code> / <code>KEEL_PASSWORD</code> in <code>/opt/keel/.env</code>).</p>
        {id.via === 'password' && <button className="btn sm" style={{ marginTop: 12 }} onClick={() => api.post('/logout').then(() => location.reload())}><LogOut size={13} /> Sign out</button>}
      </div>
    </div>
  </>;
}

// ---------- usage ----------
type URow = { input: number; output: number; cache_read: number; cache_write: number; cost: number; turns: number };
function Usage() {
  const [days, setDays] = useState(30);
  const settings = useStore((s) => s.settings);
  const u = useQuery({ queryKey: ['usage', days], queryFn: () => api.get<{ days: (URow & { day: string })[]; models: (URow & { model: string })[]; chats: { chat_id: string; title: string; cost: number; tokens: number; turns: number }[]; projects: { project_id: string; name: string; cost: number; turns: number }[]; today: number }>(`/usage${qs({ days })}`) });
  const plan = useStore((s) => s.planUsage);
  const d = u.data;
  const total = d?.days.reduce((a, r) => ({ cost: a.cost + r.cost, turns: a.turns + r.turns, tok: a.tok + r.input + r.output, cache: a.cache + r.cache_read, inp: a.inp + r.input + r.cache_read + r.cache_write }), { cost: 0, turns: 0, tok: 0, cache: 0, inp: 0 });
  const max = Math.max(0.01, ...(d?.days.map((r) => r.cost) ?? []));
  const byDay = new Map((d?.days ?? []).map((r) => [r.day, r]));
  const span = Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * 86400_000).toISOString().slice(0, 10));
  const b = settings?.budgets;
  return <>
    <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>{[7, 30, 90].map((n) => <button key={n} className={cx('chipx', days === n && 'on')} onClick={() => setDays(n)}>{n} days</button>)}</div>
    <div className="kpis">
      <div className="kpi"><small>Spend ({days}d)</small><b>{usd(total?.cost)}</b><span>API-equivalent cost</span></div>
      <div className="kpi"><small>Today</small><b>{usd(d?.today)}</b><span>{b?.dailyUsd ? `of ${usd(b.dailyUsd)} daily budget` : 'no daily budget'}</span></div>
      <div className="kpi"><small>Turns</small><b>{kfmt(total?.turns ?? 0)}</b><span>{kfmt(total?.tok ?? 0)} tokens in/out</span></div>
      <div className="kpi"><small>Cache hit</small><b>{total?.inp ? Math.round((total.cache / total.inp) * 100) : 0}%</b><span>of input served from cache</span></div>
    </div>
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-h"><b>Daily spend</b></div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 140, padding: '14px 14px 6px' }}>
        {span.map((day) => { const r = byDay.get(day); return <div key={day} title={`${day}: ${usd(r?.cost)} · ${r?.turns ?? 0} turns`} style={{ flex: 1, minWidth: 3, height: r ? `${Math.max(2, (r.cost / max) * 100)}%` : 2, background: 'linear-gradient(180deg, #a99dff, #5b4cf0)', borderRadius: '3px 3px 0 0', opacity: r ? 0.9 : 0.25 }} />; })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 14px 10px', fontSize: 11, color: 'var(--t3)' }}><span>{span[0]}</span><span>{span.at(-1)}</span></div>
    </div>
    {plan?.available && plan.windows.length > 0 && <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-h"><b>Plan limits</b><span style={{ marginLeft: 'auto', fontSize: 11 }}>{plan.plan ? `Claude ${plan.plan} · ` : ''}updated {ago(plan.at) || 'now'} ago</span></div>
      <div style={{ padding: '10px 14px' }}>{plan.windows.map((w) => <Meter key={w.key} label={w.label} value={Math.round(w.pct ?? 0)} max={100} right={`${w.limited ? 'limit reached' : `${Math.round(w.pct ?? 0)}%`}${w.resetsAt ? ` · resets ${until(w.resetsAt)}` : ''}`} />)}</div>
    </div>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
      <div className="panel"><div className="panel-h"><b>Models</b></div><table className="tbl"><thead><tr><th>Model</th><th>Turns</th><th>Out</th><th>Cost</th></tr></thead><tbody>
        {d?.models.map((m) => <tr key={m.model}><td>{modelName(m.model)}</td><td>{m.turns}</td><td>{kfmt(m.output)}</td><td>{usd(m.cost)}</td></tr>)}</tbody></table></div>
      <div className="panel"><div className="panel-h"><b>Projects</b></div><table className="tbl"><thead><tr><th>Project</th><th>Turns</th><th>Cost</th></tr></thead><tbody>
        {d?.projects.map((p) => <tr key={p.project_id ?? 'none'}><td>{p.name ?? '—'}</td><td>{p.turns}</td><td>{usd(p.cost)}</td></tr>)}</tbody></table></div>
    </div>
    <div className="panel" style={{ marginTop: 14 }}><div className="panel-h"><b>Top chats</b></div><table className="tbl"><thead><tr><th>Chat</th><th>Turns</th><th>Tokens</th><th>Cost</th></tr></thead><tbody>
      {d?.chats.map((c) => <tr key={c.chat_id} className="row-t" onClick={() => c.chat_id && navigate(`/c/${c.chat_id}`)}><td>{c.title ?? 'deleted chat'}</td><td>{c.turns}</td><td>{kfmt(c.tokens)}</td><td>{usd(c.cost)}</td></tr>)}</tbody></table></div>
  </>;
}

// ---------- settings ----------
const TOOL_INFO: Record<string, string> = {
  memory: 'remember / recall project memory', tasks: 'task list shown in the details panel', notify: 'toast + sound when done', secrets: 'ask you for secrets via a secure card',
  delegate: 'spawn sub-chats in parallel', board: 'read/update the task board', schedule: 'create scheduled prompts', files: 'show files/images inline',
};
const KEY_LABELS: Record<string, string> = { palette: 'Command palette', newChat: 'New chat', toggleSidebar: 'Toggle sidebar', toggleInspector: 'Toggle details panel', terminal: 'Toggle terminal panel', focusComposer: 'Focus composer', review: 'Open review', board: 'Open board' };

function SettingsTab() {
  const s0 = useStore((s) => s.settings);
  const [s, setS] = useState<Settings | null>(s0);
  const [rec, setRec] = useState<string | null>(null);
  useEffect(() => { if (s0 && !s) setS(s0); }, [s0]);
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      if (e.key === 'Escape') return setRec(null);
      const k = [(e.metaKey || e.ctrlKey) && (e.metaKey ? 'mod' : 'ctrl'), e.shiftKey && 'shift', e.altKey && 'alt', e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase()].filter(Boolean).join('+');
      setS((x) => x && { ...x, keybindings: { ...x.keybindings, [rec]: k } }); setRec(null);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [rec]);
  if (!s) return null;
  const up = (p: Partial<Settings>) => setS({ ...s, ...p });
  const dirty = JSON.stringify(s) !== JSON.stringify(s0);
  const save = () => api.put<Settings>('/settings', { ...s, profile: undefined }).then((r) => { set({ settings: r }); setS(r); applyCss(r.customCss); toast({ title: 'Settings saved', level: 'ok' }, 2000); }).catch(toastError);
  const modelSel = (v: string, on: (v: string) => void) => <select className="inp" value={v} onChange={(e) => on(e.target.value)}><ModelOptions value={v} /></select>;
  const num = (v: number, on: (n: number) => void, step = 1) => <input className="inp" type="number" step={step} value={v} onChange={(e) => on(Number(e.target.value))} />;
  const Sec = ({ t, children }: { t: string; children: React.ReactNode }) => <div className="panel" style={{ marginBottom: 14 }}><div className="panel-h"><b>{t}</b></div><div style={{ padding: '14px 16px' }}>{children}</div></div>;
  const g3 = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 } as const;
  const tg = (label: string, on: boolean, f: (v: boolean) => void, hint?: string) => <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0' }}><Toggle on={on} onChange={f} /><span>{label}</span>{hint && <small style={{ color: 'var(--t3)' }}>{hint}</small>}</div>;
  return <>
    <div style={{ position: 'sticky', top: 0, zIndex: 2, display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 8 }}>
      {dirty && <button className="btn" onClick={() => setS(s0)}>Discard</button>}
      <button className="btn p" disabled={!dirty} onClick={save}>Save settings</button>
    </div>
    <Sec t="Defaults">
      <div style={g3}>
        <Field label="Model" hint="list comes from Claude Code; “(latest)” follows new releases">{modelSel(s.defaultModel, (v) => up({ defaultModel: v }))}</Field>
        <Field label="Effort"><select className="inp" value={s.defaultEffort} onChange={(e) => up({ defaultEffort: e.target.value })}>{EFFORTS.map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Permission mode"><select className="inp" value={s.defaultMode} onChange={(e) => up({ defaultMode: e.target.value })}>{MODES.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}</select></Field>
        <Field label="Utility model" hint="titles, commit messages, spec breakdown">{modelSel(s.utilityModel, (v) => up({ utilityModel: v }))}</Field>
        <Field label="Review model" hint="AI code review">{modelSel(s.reviewModel, (v) => up({ reviewModel: v }))}</Field>
        <Field label="Projects root"><input className="inp mono" value={s.projectsRoot} onChange={(e) => up({ projectsRoot: e.target.value })} /></Field>
      </div>
      {tg('New chats use a git worktree by default', s.worktreeByDefault, (v) => up({ worktreeByDefault: v }))}
      {tg('Sound when a chat finishes or needs you', s.sound, (v) => up({ sound: v }))}
    </Sec>
    <Sec t="Context & sessions">
      <div style={g3}>
        <Field label="Close idle Claude after (min)" hint="it resumes on the next message">{num(s.idleCloseMin, (n) => up({ idleCloseMin: n }))}</Field>
        <Field label="Auto-compact at (% of context)">{num(s.compaction.thresholdPct, (n) => up({ compaction: { ...s.compaction, thresholdPct: n } }))}</Field>
        <Field label="Compact when idle for (min, 0 = off)">{num(s.compaction.idleCompactMin, (n) => up({ compaction: { ...s.compaction, idleCompactMin: n } }))}</Field>
        <Field label="Big paste → attachment above (KB)">{num(s.bigPasteKb, (n) => up({ bigPasteKb: n }))}</Field>
        <Field label="Goal mode max runs">{num(s.goalMaxRuns, (n) => up({ goalMaxRuns: n }))}</Field>
      </div>
      {tg('Auto-compact', s.compaction.auto, (v) => up({ compaction: { ...s.compaction, auto: v } }))}
      {tg('Memory hints', s.memoryHints, (v) => up({ memoryHints: v }), 'inject relevant memories into each turn')}
    </Sec>
    <MemoryStorageSec />
    <Sec t="Budgets">
      <div style={g3}>
        <Field label="Daily budget (USD, 0 = none)">{num(s.budgets.dailyUsd, (n) => up({ budgets: { ...s.budgets, dailyUsd: n } }), 0.5)}</Field>
        <Field label="Default per-chat cap (USD)">{num(s.budgets.chatUsd, (n) => up({ budgets: { ...s.budgets, chatUsd: n } }), 0.5)}</Field>
        <Field label="Warn at (%)">{num(s.budgets.warnPct, (n) => up({ budgets: { ...s.budgets, warnPct: n } }))}</Field>
      </div>
    </Sec>
    <Sec t="Keel tools given to the agent">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>{Object.keys(TOOL_INFO).map((k) => <div key={k}>{tg(k, s.tools[k] !== false, (v) => up({ tools: { ...s.tools, [k]: v } }), TOOL_INFO[k])}</div>)}</div>
    </Sec>
    <Sec t="System prompt">
      <Field label="Appended to Claude Code's system prompt in every chat"><textarea className="inp mono" rows={5} value={s.appendSystemPrompt} onChange={(e) => up({ appendSystemPrompt: e.target.value })} /></Field>
    </Sec>
    <Sec t="Keyboard shortcuts">
      <table className="tbl"><tbody>{Object.entries(s.keybindings).map(([k, v]) => <tr key={k}><td>{KEY_LABELS[k] ?? k}</td><td style={{ textAlign: 'right' }}>
        <button className={cx('chipx', rec === k && 'on')} onClick={() => setRec(k)}>{rec === k ? 'Press keys…' : <kbd>{comboLabel(v)}</kbd>}</button></td></tr>)}</tbody></table>
    </Sec>
    <Sec t="Custom CSS">
      <Field label="Applied after the theme. Override variables like --acc, --bg." hint={<button className="btn sm" onClick={() => applyCss(s.customCss)}>Preview</button>}>
        <textarea className="inp mono" rows={8} value={s.customCss} onChange={(e) => up({ customCss: e.target.value })} placeholder={':root { --acc: #ff7ab6; }'} />
      </Field>
    </Sec>
  </>;
}

// ---------- projects ----------
function Projects() {
  const projects = useStore((s) => s.projects);
  const home = useStore((s) => s.home);
  const qc = useQueryClient();
  const [add, setAdd] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [del, setDel] = useState<string | null>(null);
  const [ren, setRen] = useState<string | null>(null);
  const reload = () => api.get<any[]>('/projects').then((p) => set({ projects: p }));
  return <>
    <div style={{ display: 'flex', marginBottom: 10 }}><button className="btn sm p" style={{ marginLeft: 'auto' }} onClick={() => setAdd(true)}><Plus size={12} /> Add project</button></div>
    <div className="panel"><table className="tbl"><thead><tr><th>Name</th><th>Path</th><th>Opened</th><th /></tr></thead><tbody>
      {projects.map((p) => <tr key={p.id} className={cx(sel === p.id && 'on')}>
        <td><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, background: p.color ?? 'var(--acc)', marginRight: 8 }} /><b style={{ color: 'var(--t)', fontWeight: 500 }}>{p.name}</b></td>
        <td className="mono">{shortPath(p.path, home)}</td><td>{ago(p.opened)}</td>
        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <input type="color" value={p.color ?? '#8b7cff'} onChange={(e) => api.patch(`/projects/${p.id}`, { color: e.target.value }).then(reload).catch(toastError)} style={{ width: 22, height: 22, border: 0, background: 'none', verticalAlign: 'middle' }} />
          <button className="btn sm ghost" onClick={() => setRen(p.id)}>Rename</button>
          <button className="btn sm ghost" onClick={() => setSel(sel === p.id ? null : p.id)}>Actions</button>
          <button className="ib" onClick={() => setDel(p.id)}><Trash2 /></button>
        </td></tr>)}
    </tbody></table>{!projects.length && <div className="empty">No projects yet.</div>}</div>
    {sel && <ActionsEditor key={sel} id={sel} />}
    {add && <AddProject onClose={() => { setAdd(false); reload(); }} />}
    {ren && <Ask title="Rename project" initial={projects.find((p) => p.id === ren)?.name} onClose={() => setRen(null)} onOk={(v) => api.patch(`/projects/${ren}`, { name: v }).then(reload).catch(toastError)} />}
    {del && <Confirm title="Remove project?" body="Keel forgets the project and its chats. Files on disk are not touched." ok="Remove" danger onClose={() => setDel(null)} onOk={() => api.del(`/projects/${del}`).then(() => { reload(); qc.invalidateQueries(); }).catch(toastError)} />}
  </>;
}

function ActionsEditor({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['actions', id], queryFn: () => api.get<{ actions: any; detected: any; file: boolean }>(`/projects/${id}/actions`) });
  const [txt, setTxt] = useState('');
  useEffect(() => { if (q.data) setTxt(JSON.stringify(Object.keys(q.data.actions ?? {}).length ? q.data.actions : q.data.detected ?? {}, null, 2)); }, [q.data]);
  const save = () => { try { api.put(`/projects/${id}/actions`, JSON.parse(txt)).then(() => { toast({ title: 'Saved .keel/actions.json', level: 'ok' }, 2000); q.refetch(); }).catch(toastError); } catch (e) { toastError(e); } };
  return <div className="panel" style={{ marginTop: 14 }}>
    <div className="panel-h"><b>.keel/actions.json</b><span>{q.data?.file ? 'saved in repo' : 'not saved yet: showing detected commands'}</span><button className="btn sm p" style={{ marginLeft: 'auto' }} onClick={save}>Save</button></div>
    <div style={{ padding: 12 }}>
      <textarea className="inp mono" rows={12} value={txt} onChange={(e) => setTxt(e.target.value)} />
      <p style={{ color: 'var(--t3)', fontSize: 12, margin: '8px 0 0' }}><code>setup</code> runs in new worktrees, <code>dev</code> starts the dev server, <code>gates</code> (name → command) run before commits/merges, <code>actions</code> are one-click buttons.</p>
    </div>
  </div>;
}

// ---------- claude config ----------
type CfgFile = { id: string; label: string; kind: string; scope: 'user' | 'project'; path: string; exists: boolean };
function ClaudeCfg() {
  const projects = useStore((s) => s.projects);
  const pid0 = useStore((s) => s.ui.projectId);
  const home = useStore((s) => s.home);
  const [pid, setPid] = useState<string>(pid0 ?? projects[0]?.id ?? '');
  const files = useQuery({ queryKey: ['cfg', pid], queryFn: () => api.get<CfgFile[]>(`/claude/files${qs({ projectId: pid || undefined })}`) });
  const [sel, setSel] = useState<CfgFile | null>(null);
  const [content, setContent] = useState<string | null>(null);
  const [orig, setOrig] = useState('');
  const [nw, setNw] = useState<{ kind: string; scope: string } | null>(null);
  useEffect(() => { if (!sel) return; setContent(null); api.get<{ content: string }>(`/claude/file${qs({ path: sel.path, projectId: pid || undefined })}`).then((r) => { setContent(r.content); setOrig(r.content); }).catch(toastError); }, [sel?.path]);
  const save = () => sel && content !== null && api.put('/claude/file', { path: sel.path, projectId: pid || undefined, content }).then(() => { setOrig(content); files.refetch(); toast({ title: 'Saved', body: 'Running chats restart to pick it up.', level: 'ok' }, 3000); }).catch(toastError);
  const groups = ['user', 'project'] as const;
  return <>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
      <span style={{ color: 'var(--t3)' }}>Project</span>
      <select className="inp" style={{ width: 240 }} value={pid} onChange={(e) => { setPid(e.target.value); setSel(null); }}><option value="">(user scope only)</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>{['skill', 'agent', 'command'].map((k) => <button key={k} className="btn sm" onClick={() => setNw({ kind: k, scope: pid ? 'project' : 'user' })}><Plus size={12} /> {k}</button>)}</span>
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 14, minHeight: 480 }}>
      <div className="panel" style={{ overflow: 'auto' }}>
        {groups.map((g) => { const fs = (files.data ?? []).filter((f) => f.scope === g); return fs.length ? <div key={g}>
          <div className="panel-h"><b>{g === 'user' ? 'User (~/.claude)' : 'Project'}</b></div>
          {fs.map((f) => <div key={f.id} className={cx('tree-it', sel?.id === f.id && 'on')} style={{ padding: '6px 14px' }} onClick={() => setSel(f)}>
            <span style={{ color: f.exists ? 'var(--t)' : 'var(--t3)' }}>{f.label}</span><small style={{ marginLeft: 'auto', color: 'var(--t3)' }}>{f.kind}{!f.exists && ' · new'}</small></div>)}
        </div> : null; })}
      </div>
      <div className="panel" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {sel ? <>
          <div className="panel-h"><b>{sel.label}</b><span className="mono" style={{ fontSize: 11 }}>{shortPath(sel.path, home)}</span>
            <button className="btn sm p" style={{ marginLeft: 'auto' }} disabled={content === orig} onClick={save}>Save</button></div>
          <div style={{ flex: 1, minHeight: 420, display: 'flex' }}>{content === null ? <div className="empty">Loading…</div> : <Suspense fallback={null}><Editor key={sel.path} path={sel.path} value={content} onChange={setContent} onSave={save} /></Suspense>}</div>
        </> : <div className="empty" style={{ margin: 'auto' }}>CLAUDE.md, settings, MCP servers, skills, subagents and slash commands, for you and per project.</div>}
      </div>
    </div>
    {nw && <Ask title={`New ${nw.kind} (${nw.scope})`} label="Name (kebab-case)" ok="Create" onClose={() => setNw(null)}
      onOk={(name) => api.post<{ path: string }>('/claude/new', { ...nw, name, projectId: pid || undefined }).then(async (r) => { const l = await files.refetch(); setSel(l.data?.find((f) => f.path === r.path) ?? { id: r.path, label: name, kind: nw.kind, scope: nw.scope as any, path: r.path, exists: true }); }).catch(toastError)} />}
  </>;
}

// ---------- secrets ----------
type MemCfg = { store: 'local' | 'postgres'; host: string; port: number; database: string; user: string; ssl: string };
type MemStatus = { config: MemCfg; hasPassword: boolean; source: 'env' | 'settings' | 'default'; active: { kind: string; label: string }; envLabel: string | null };
type MemTest = { ok: boolean; notes?: number | null; schema?: boolean; error?: string };

/** Where memory notes live: this server's keel.db, or a Postgres database other apps can share. Saved on its own (it switches live). */
function MemoryStorageSec() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['memory-storage'], queryFn: () => api.get<MemStatus>('/memory/storage') });
  const [f, setF] = useState<MemCfg | null>(null);
  const [pw, setPw] = useState('');
  const [test, setTest] = useState<MemTest | null>(null);
  const [busy, setBusy] = useState<'' | 'test' | 'save'>('');
  useEffect(() => { if (q.data && !f) setF(q.data.config); }, [q.data, f]);
  if (!q.data || !f) return null;
  const st = q.data, env = st.source === 'env';
  const up = (p: Partial<MemCfg>) => { setF({ ...f, ...p }); setTest(null); };
  const dirty = JSON.stringify(f) !== JSON.stringify(st.config) || !!pw;
  const body = () => ({ config: f, ...(pw ? { password: pw } : {}) });
  const runTest = async () => { setBusy('test'); try { setTest(await api.post<MemTest>('/memory/storage/test', body())); } catch (e) { toastError(e); } finally { setBusy(''); } };
  const save = async () => {
    setBusy('save');
    try {
      const r = await api.put<MemStatus>('/memory/storage', body());
      qc.setQueryData(['memory-storage'], r); setF(r.config); setPw(''); setTest(null);
      void qc.invalidateQueries({ queryKey: ['memories'] });
      toast({ title: r.active.kind === 'postgres' ? `Memory now uses ${r.active.label}` : 'Memory now uses this server', level: 'ok' });
    } catch (e) { toastError(e); } finally { setBusy(''); }
  };
  const g = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 } as const;
  return (
    <div className="panel" style={{ marginBottom: 14 }}>
      <div className="panel-h"><b>Memory storage</b>
        <small style={{ marginLeft: 'auto', color: 'var(--t3)' }}>now using <span className="mono">{st.active.kind === 'postgres' ? st.active.label : 'this server (keel.db)'}</span></small>
      </div>
      <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {env && <div className="card warn" style={{ margin: 0 }}>Set by <code>KEEL_MEMORY_DB</code> in <code>.env</code> ({st.envLabel}), which takes precedence. Remove it there and restart Keel to choose storage here.</div>}
        <fieldset disabled={env} style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12, opacity: env ? 0.55 : 1 }}>
          <span className="seg" style={{ alignSelf: 'flex-start' }}>
            <button className={cx(f.store === 'local' && 'on')} onClick={() => up({ store: 'local' })}>This server</button>
            <button className={cx(f.store === 'postgres' && 'on')} onClick={() => up({ store: 'postgres' })}>Postgres database</button>
          </span>
          <small style={{ color: 'var(--t3)' }}>{f.store === 'local'
            ? 'Notes are kept in keel.db next to your chats. Nothing to set up.'
            : 'Notes go to a Postgres database, which other apps can share. Keel creates its tables if they are missing, and copies this server\'s notes in the first time it connects. Notes written there stay there if you switch back.'}</small>
          {f.store === 'postgres' && <div style={g}>
            <Field label="Host"><input className="inp mono" value={f.host} placeholder="db.example.com" onChange={(e) => up({ host: e.target.value })} /></Field>
            <Field label="Port"><input className="inp mono" type="number" value={f.port} onChange={(e) => up({ port: Number(e.target.value) })} /></Field>
            <Field label="Database"><input className="inp mono" value={f.database} placeholder="keel" onChange={(e) => up({ database: e.target.value })} /></Field>
            <Field label="User"><input className="inp mono" value={f.user} autoComplete="off" onChange={(e) => up({ user: e.target.value })} /></Field>
            <Field label="Password" hint={st.hasPassword ? 'saved, encrypted · leave blank to keep' : undefined}><input className="inp mono" type="password" autoComplete="new-password" value={pw} placeholder={st.hasPassword ? '••••••••' : ''} onChange={(e) => { setPw(e.target.value); setTest(null); }} /></Field>
            <Field label="SSL"><select className="inp" value={f.ssl} onChange={(e) => up({ ssl: e.target.value })}>
              <option value="require">require</option><option value="verify-full">verify-full</option><option value="prefer">prefer</option><option value="disable">disable</option>
            </select></Field>
          </div>}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {f.store === 'postgres' && <button className="btn" disabled={!!busy} onClick={runTest}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>}
            <button className="btn p" disabled={!dirty || !!busy} onClick={save}>{busy === 'save' ? 'Switching…' : 'Save and switch'}</button>
            {dirty && <button className="btn ghost" disabled={!!busy} onClick={() => { setF(st.config); setPw(''); setTest(null); }}>Discard</button>}
            {test && (test.ok
              ? <span style={{ color: 'var(--ok)' }}><CircleCheck size={13} style={{ verticalAlign: -2 }} /> Connected · {test.schema ? `${test.notes} notes` : 'tables will be created'}</span>
              : <span style={{ color: 'var(--err)' }}><CircleAlert size={13} style={{ verticalAlign: -2 }} /> {test.error}</span>)}
          </div>
        </fieldset>
      </div>
    </div>
  );
}

function Secrets() {
  const q = useQuery({ queryKey: ['secrets'], queryFn: () => api.get<{ name: string; note: string | null; created: number }[]>('/secrets') });
  const [f, setF] = useState<{ name: string; value: string; note: string } | null>(null);
  return <>
    <p style={{ color: 'var(--t2)', marginTop: 0 }}>Encrypted at rest. Agents can use a secret by name (it's injected into the environment of the command that asks for it) but never see the stored list's values in the UI.</p>
    <div style={{ display: 'flex', marginBottom: 10 }}><button className="btn sm p" style={{ marginLeft: 'auto' }} onClick={() => setF({ name: '', value: '', note: '' })}><Plus size={12} /> Secret</button></div>
    <div className="panel"><table className="tbl"><thead><tr><th>Name</th><th>Note</th><th>Added</th><th /></tr></thead><tbody>
      {q.data?.map((s) => <tr key={s.name}><td className="mono" style={{ color: 'var(--t)' }}>{s.name}</td><td>{s.note}</td><td>{ago(s.created)}</td>
        <td style={{ textAlign: 'right' }}><button className="btn sm ghost" onClick={() => setF({ name: s.name, value: '', note: s.note ?? '' })}>Replace</button><button className="ib" onClick={() => api.del(`/secrets/${encodeURIComponent(s.name)}`).then(() => q.refetch()).catch(toastError)}><Trash2 /></button></td></tr>)}
    </tbody></table>{!q.data?.length && <div className="empty">No secrets.</div>}</div>
    {f && <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && setF(null)}><div className="modal" style={{ width: 440, padding: 18 }}>
      <h3 style={{ margin: '0 0 12px' }}>Secret</h3>
      <Field label="Name"><input className="inp mono" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_') })} placeholder="GITHUB_TOKEN" /></Field>
      <Field label="Value"><input className="inp mono" type="password" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} autoComplete="off" /></Field>
      <Field label="Note"><input className="inp" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button className="btn" onClick={() => setF(null)}>Cancel</button>
        <button className="btn p" disabled={!f.name || !f.value} onClick={() => api.put(`/secrets/${encodeURIComponent(f.name)}`, { value: f.value, note: f.note || undefined }).then(() => { setF(null); q.refetch(); }).catch(toastError)}>Save</button></div>
    </div></div>}
  </>;
}

// ---------- dev servers ----------
function Devs() {
  const q = useQuery({ queryKey: ['dev'], queryFn: () => api.get<{ id: string; cwd: string; command: string; port: number | null; started: number; chatId: string | null; log: string }[]>('/dev'), refetchInterval: 3000 });
  const projects = useStore((s) => s.projects);
  const home = useStore((s) => s.home);
  const [open, setOpen] = useState<string | null>(null);
  return <>
    <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>{projects.map((p) => <button key={p.id} className="btn sm" onClick={() => api.post('/dev', { projectId: p.id }).then(() => q.refetch()).catch(toastError)}>▶ {p.name}</button>)}</div>
    {q.data?.map((d) => <div key={d.id} className="panel" style={{ marginBottom: 10 }}>
      <div className="panel-h"><span className="st run" /><b className="mono">{d.command}</b><span className="mono">{shortPath(d.cwd, home)}</span>
        {d.port && <a className="ag" href={`${location.protocol}//${location.hostname}:${d.port}/`} target="_blank" rel="noreferrer">:{d.port} ↗</a>}
        <span style={{ marginLeft: 'auto' }}>{ago(d.started)}</span>
        <button className="btn sm ghost" onClick={() => setOpen(open === d.id ? null : d.id)}>Log</button>
        <button className="btn sm danger" onClick={() => api.del(`/dev/${d.id}`).then(() => q.refetch()).catch(toastError)}><Square size={11} /> Stop</button></div>
      {open === d.id && <pre className="mono" style={{ margin: 0, padding: 12, maxHeight: 360, overflow: 'auto', fontSize: 11.5, color: 'var(--t2)', whiteSpace: 'pre-wrap' }}>{d.log.replace(/\x1b\[[0-9;]*m/g, '').slice(-12000) || '(no output yet)'}</pre>}
    </div>)}
    {!q.data?.length && <div className="empty">No dev servers running. Set <code>dev</code> in a project's actions, then start it here or from a chat.</div>}
  </>;
}

// ---------- doctor ----------
function Doctor() {
  const q = useQuery({ queryKey: ['doctor'], queryFn: () => api.get<{ checks: { name: string; ok: boolean | null; detail: string }[] } | { name: string; ok: boolean | null; detail: string }[]>('/doctor') });
  const version = useStore((s) => s.version);
  const checks = Array.isArray(q.data) ? q.data : q.data?.checks ?? [];
  return <>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}><span style={{ color: 'var(--t3)' }}>Keel {version}</span><button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => q.refetch()} disabled={q.isFetching}>{q.isFetching ? 'Checking…' : 'Re-run'}</button></div>
    <div className="panel">{checks.map((c) => <div key={c.name} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 14px', borderBottom: '1px solid var(--b)' }}>
      {c.ok === true ? <CircleCheck size={15} color="var(--ok)" /> : c.ok === false ? <CircleAlert size={15} color="var(--err)" /> : <CircleDashed size={15} color="var(--t3)" />}
      <span style={{ color: 'var(--t)', width: 200 }}>{c.name}</span><span style={{ color: 'var(--t2)', fontSize: 12.5 }}>{c.detail}</span></div>)}
      {q.isLoading && <div className="empty">Running checks…</div>}</div>
  </>;
}
