/** Run a command, capture output. Never through a shell: args are passed as-is. */
export async function run(cmd: string[], o: { cwd?: string; env?: Record<string, string>; timeout?: number; input?: string; max?: number } = {}) {
  const p = Bun.spawn(cmd, {
    cwd: o.cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...o.env } as Record<string, string>,
    stdin: o.input !== undefined ? new TextEncoder().encode(o.input) : 'ignore', stdout: 'pipe', stderr: 'pipe',
  });
  const timer = setTimeout(() => p.kill(), o.timeout ?? 60_000);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer);
  const max = o.max ?? 8 * 1024 * 1024;
  return { code, out: out.length > max ? out.slice(0, max) : out, err };
}

export async function must(cmd: string[], o: Parameters<typeof run>[1] = {}) {
  const r = await run(cmd, o);
  if (r.code !== 0) throw new Error((r.err || r.out || `${cmd[0]} exited ${r.code}`).trim().slice(0, 600));
  return r.out;
}

/** Run a shell command line (for user-defined actions/gates from .keel/actions.json). */
export const shell = (line: string, o: Parameters<typeof run>[1] = {}) => run(['bash', '-lc', line], { timeout: 600_000, ...o });
