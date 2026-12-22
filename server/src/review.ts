import { db, now, uid } from './db';
import { bus } from './bus';
import { oneShot } from './llm';
import { getSettings } from './settings';
import { diff } from './git';
import { sendToChat } from './runs';

// Inline review comments on a chat's diff → "Send to agent". Plus a separate review pass and Haiku commit messages.

export type Comment = { id: string; chat_id: string; file: string; line: number | null; hunk: string | null; body: string; status: string; at: number };
export const listComments = (chatId: string) => db.query("SELECT * FROM review_comments WHERE chat_id = ? AND status != 'deleted' ORDER BY at").all(chatId) as Comment[];
export function addComment(chatId: string, c: { file: string; line?: number | null; hunk?: string | null; body: string }) {
  const id = uid();
  db.query('INSERT INTO review_comments (id, chat_id, file, line, hunk, body, at) VALUES (?,?,?,?,?,?,?)').run(id, chatId, c.file, c.line ?? null, c.hunk ?? null, c.body, now());
  bus.emit({ t: 'comments', chatId });
  return id;
}
export function deleteComment(id: string) { db.query("UPDATE review_comments SET status = 'deleted' WHERE id = ?").run(id); bus.emit({ t: 'comments' }); }

export function sendComments(chatId: string) {
  const open = listComments(chatId).filter((c) => c.status === 'open');
  if (!open.length) return 0;
  const text = `Review comments on your changes. Address each one, then summarise what you changed:\n\n${open.map((c, i) =>
    `${i + 1}. ${c.file}${c.line ? `:${c.line}` : ''}\n${c.hunk ? '```diff\n' + c.hunk.split('\n').slice(0, 12).join('\n') + '\n```\n' : ''}${c.body}`).join('\n\n')}`;
  db.query(`UPDATE review_comments SET status = 'sent' WHERE chat_id = ? AND status = 'open'`).run(chatId);
  bus.emit({ t: 'comments', chatId });
  sendToChat(chatId, text);
  return open.length;
}

export async function commitMessage(cwd: string) {
  let d = await diff(cwd, true);
  if (!d.trim()) d = await diff(cwd, false);
  if (!d.trim()) throw new Error('Nothing to commit.');
  const msg = await oneShot(`Write a git commit message for this diff. First line: imperative summary under 70 characters. Then a blank line and 1-4 short bullet points if useful. Output only the message.\n\n${d.slice(0, 60_000)}`, { model: getSettings().utilityModel, timeoutMs: 60_000 });
  return msg.replace(/^```\w*\n?|```$/g, '').trim();
}

/** A separate read-only Claude pass over the diff. Findings come back as inline comments. */
export async function reviewDiff(chatId: string, cwd: string) {
  const d = (await diff(cwd, true)) + (await diff(cwd, false));
  if (!d.trim()) throw new Error('No changes to review.');
  const out = await oneShot(`Review this diff from the repository in the current directory. Read surrounding code as needed (read-only).
Report only real problems: bugs, regressions, security issues, missing error handling, broken edge cases. No style nits.
Return ONLY a JSON array: [{"file": "path", "line": <new-file line number or null>, "body": "problem + concrete fix"}]. Empty array if nothing is wrong.

${d.slice(0, 100_000)}`, { model: getSettings().reviewModel, cwd, tools: ['Read', 'Grep', 'Glob'], timeoutMs: 600_000, system: 'You are a meticulous senior code reviewer. Output only valid JSON.' });
  const json = out.slice(out.indexOf('['), out.lastIndexOf(']') + 1) || '[]';
  const items = JSON.parse(json) as { file: string; line: number | null; body: string }[];
  for (const it of items) addComment(chatId, { file: it.file, line: it.line, body: `🔎 ${it.body}` });
  return items.length;
}
