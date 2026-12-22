import { query } from '@anthropic-ai/claude-agent-sdk';
import { getSettings } from './settings';
import { claudeEnv } from './runs';

/** A single tool-less Claude turn on the owner's own login (titles, commit messages, spec breakdown, review). */
export async function oneShot(prompt: string, o: { model?: string; system?: string; cwd?: string; timeoutMs?: number; tools?: string[] } = {}): Promise<string> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 120_000);
  try {
    const q = query({
      prompt,
      options: {
        model: o.model ?? getSettings().utilityModel,
        cwd: o.cwd,
        abortController: ac,
        maxTurns: o.tools?.length ? 30 : 1,
        tools: o.tools ?? [],
        allowedTools: o.tools ?? [],
        permissionMode: 'dontAsk',
        systemPrompt: o.system ?? 'You are a concise assistant. Answer with exactly what is asked and nothing else.',
        settingSources: [],
        persistSession: false,
        env: claudeEnv(),
      } as any,
    });
    let out = '';
    for await (const m of q) {
      if (m.type === 'result') out = m.subtype === 'success' ? m.result : out;
    }
    return out.trim();
  } finally { clearTimeout(timer); }
}

export async function makeTitle(text: string) {
  try {
    const t = await oneShot(`Write a 3-6 word title for a coding chat that starts with this message. No quotes, no trailing period.\n\n<message>\n${text.slice(0, 2000)}\n</message>`, { timeoutMs: 45_000 });
    return t.replace(/^["'#\s]+|["'.\s]+$/g, '').slice(0, 80) || null;
  } catch { return null; }
}
