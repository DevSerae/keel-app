import { useSyncExternalStore } from 'react';

// Minimal path router (History API). Routes are matched in components with match().
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
window.addEventListener('popstate', emit);

export function navigate(to: string, o: { replace?: boolean } = {}) {
  if (to === location.pathname + location.search) return;
  if (o.replace) history.replaceState(null, '', to); else history.pushState(null, '', to);
  emit();
}
export function usePath() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => location.pathname);
}
export function match(path: string, pattern: string): Record<string, string> | null {
  const a = path.split('/').filter(Boolean), b = pattern.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < b.length; i++) {
    if (b[i]!.startsWith(':')) out[b[i]!.slice(1)] = decodeURIComponent(a[i]!);
    else if (a[i] !== b[i]) return null;
  }
  return out;
}
/** <a> click handler that routes in-app (keeps ctrl/cmd-click = new tab). */
export function linkClick(to: string) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault(); navigate(to);
  };
}
export function useSearch() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => location.search);
  return new URLSearchParams(s);
}
