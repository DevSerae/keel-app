// Sign the Claude Code CLI in from the web UI: run `claude auth login`, hand its sign-in URL to the browser,
// then feed the code the user pastes back into the waiting process.
import { claudeEnv } from './runs';

type Proc = ReturnType<typeof Bun.spawn>;
let cur: { proc: Proc; out: string; url: string | null; done: Promise<number>; started: number } | null = null;

const URL_RE = /https:\/\/\S+\/oauth\/authorize\S*/;
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

async function pump(stream: ReadableStream<Uint8Array> | null, onText: (t: string) => void) {
  if (!stream) return;
  const dec = new TextDecoder();
  for await (const chunk of stream as any) onText(dec.decode(chunk as Uint8Array, { stream: true }));
}

export async function status(): Promise<{ loggedIn: boolean; email?: string; method?: string }> {
  const p = Bun.spawn(['claude', 'auth', 'status'], { env: claudeEnv(), stdout: 'pipe', stderr: 'pipe' });
  const out = await new Response(p.stdout).text();
  await p.exited;
  try { const j = JSON.parse(out); return { loggedIn: !!j.loggedIn, email: j.email ?? j.account?.email, method: j.authMethod }; }
  catch { return { loggedIn: false }; }
}

export function cancel() { try { cur?.proc.kill(); } catch { /* gone */ } cur = null; }

/** Start a fresh login; resolves with the URL to open. */
export async function start(): Promise<{ url: string }> {
  cancel();
  const proc = Bun.spawn(['claude', 'auth', 'login', '--claudeai'], {
    env: claudeEnv({ BROWSER: 'true' }), // no browser on the server: just print the URL
    stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  });
  const me = { proc, out: '', url: null as string | null, done: proc.exited, started: Date.now() };
  cur = me;
  const onText = (t: string) => { me.out += strip(t); me.url ??= me.out.match(URL_RE)?.[0] ?? null; };
  void pump(proc.stdout as ReadableStream<Uint8Array>, onText);
  void pump(proc.stderr as ReadableStream<Uint8Array>, onText);
  setTimeout(() => { if (cur === me) cancel(); }, 10 * 60_000); // abandoned logins don't linger
  for (let i = 0; i < 150 && !me.url; i++) {
    if (proc.exitCode !== null) break;
    await Bun.sleep(100);
  }
  if (!me.url) { cancel(); throw new Error(me.out.trim().slice(-300) || 'claude auth login printed no sign-in URL'); }
  return { url: me.url };
}

/** Send the pasted code; resolves once the CLI has finished. */
export async function finish(code: string): Promise<{ ok: boolean; message: string; email?: string }> {
  const me = cur;
  if (!me) throw new Error('No sign-in in progress. Start again.');
  const before = me.out.length;
  const sink = me.proc.stdin as import('bun').FileSink;
  sink.write(code.trim() + '\n');
  await sink.flush();
  const exited = await Promise.race([me.done.then(() => true), Bun.sleep(30_000).then(() => false)]);
  const tail = me.out.slice(before).trim();
  if (!exited) { cancel(); return { ok: false, message: tail || 'Timed out waiting for the CLI.' }; }
  if (cur === me) cur = null;
  const st = await status();
  return st.loggedIn ? { ok: true, message: 'Signed in', email: st.email } : { ok: false, message: tail.split('\n').filter(Boolean).slice(-2).join(' ') || 'Sign-in failed' };
}
