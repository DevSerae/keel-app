import { query, type Query } from '@anthropic-ai/claude-agent-sdk';

// A short-lived Claude Code process for control requests that need no conversation
// (model list, plan usage). It never receives a prompt, so it makes no model call.

async function* idle(signal: AbortSignal): AsyncGenerator<never> {
  await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
}

export async function withCli<T>(fn: (q: Query) => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const q = query({
    prompt: idle(ac.signal) as AsyncIterable<any>,
    options: { abortController: ac, settingSources: [], persistSession: false, env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'keel' } } as any,
  });
  try {
    return await Promise.race([
      fn(q),
      new Promise<never>((_, rej) => ac.signal.addEventListener('abort', () => rej(new Error('Claude Code did not answer in time')), { once: true })),
    ]);
  } finally {
    clearTimeout(timer);
    ac.abort();
    try { q.close?.(); } catch { /* already gone */ }
  }
}
