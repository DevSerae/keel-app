import { getState } from './store';

export const cx = (...a: (string | false | null | undefined | 0)[]) => a.filter(Boolean).join(' ');
export function ago(t: number | null | undefined) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export function until(t: number | null | undefined) {
  if (!t) return '';
  const s = Math.max(0, Math.round((t - Date.now()) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}
export const usd = (n: number | null | undefined, d = 2) => `$${(n ?? 0).toFixed(n && n < 0.1 && d === 2 ? 3 : d)}`;
export const kfmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
export const dur = (ms: number) => (ms < 1000 ? `${ms}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);
export const base = (p: string) => p.split('/').filter(Boolean).pop() ?? p;
export const shortPath = (p: string, home?: string) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p);
const idName = (m: string) => {
  const x = m.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/);
  return x ? `${x[1]![0]!.toUpperCase()}${x[1]!.slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : m;
};
/** Display name for a model id or alias, using the CLI's list when it knows the model. */
export const modelName = (m: string | null | undefined): string => {
  if (!m) return 'Default';
  const known = getState().models.find((x) => x.value === m);
  if (known?.alias) return `${known.resolved ? modelName(known.resolved) : known.displayName} (latest)`;
  return known && !known.alias ? known.displayName : idName(m);
};
export function copy(text: string) { return navigator.clipboard?.writeText(text); }
export function fileToAttachment(f: File): Promise<{ name: string; mediaType: string; data: string }> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res({ name: f.name, mediaType: f.type || 'application/octet-stream', data: String(r.result).split(',')[1] ?? '' });
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}
export function keyMatch(e: KeyboardEvent, combo: string) {
  const parts = combo.toLowerCase().split('+');
  const key = parts.pop()!;
  const mod = parts.includes('mod'), ctrl = parts.includes('ctrl'), shift = parts.includes('shift'), alt = parts.includes('alt');
  const isMac = navigator.platform.includes('Mac');
  const wantMeta = mod && isMac, wantCtrl = ctrl || (mod && !isMac);
  if (e.metaKey !== wantMeta || e.ctrlKey !== wantCtrl || e.shiftKey !== shift || e.altKey !== alt) return false;
  const k = e.key.toLowerCase();
  return k === key || (key === '`' && e.code === 'Backquote') || e.code.toLowerCase() === `key${key}`;
}
export const comboLabel = (c: string) => c.replace(/mod/i, navigator.platform.includes('Mac') ? '⌘' : 'Ctrl').replace(/shift/i, '⇧').replace(/ctrl/i, 'Ctrl').replace(/alt/i, 'Alt').replace(/\+/g, ' ').toUpperCase();
