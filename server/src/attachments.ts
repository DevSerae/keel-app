import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { uid } from './db';
import type { Attachment } from './runs';

// Images/PDFs sent with a prompt are kept on disk so the chat can show them again.
// <dataDir>/attachments/<chatId>/<id>.<ext>; removed with the chat.

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf' };
const ID = /^[\w-]{1,64}$/;
const root = path.join(config.dataDir, 'attachments');
const dir = (chatId: string) => path.join(root, chatId);

export type StoredAttachment = { name: string; mediaType: string; id?: string };

/** Store what we can; anything unsupported is recorded by name only (as before). */
export function storeAttachments(chatId: string, list?: Attachment[]): StoredAttachment[] | undefined {
  if (!list?.length) return undefined;
  return list.map((a) => {
    const ext = EXT[a.mediaType];
    if (!ext || !ID.test(chatId) || !a.data) return { name: a.name, mediaType: a.mediaType };
    try {
      fs.mkdirSync(dir(chatId), { recursive: true });
      const id = `${uid()}.${ext}`;
      fs.writeFileSync(path.join(dir(chatId), id), Buffer.from(a.data, 'base64'));
      return { name: a.name, mediaType: a.mediaType, id };
    } catch (e) {
      console.error('[attachments] store failed:', e instanceof Error ? e.message : e);
      return { name: a.name, mediaType: a.mediaType };
    }
  });
}

export function attachmentResponse(chatId: string, id: string): Response | null {
  if (!ID.test(chatId) || !/^[\w-]{1,64}\.(png|jpg|webp|gif|pdf)$/.test(id)) return null;
  const p = path.join(dir(chatId), id);
  if (!fs.existsSync(p)) return null;
  const type = Object.entries(EXT).find(([, e]) => id.endsWith('.' + e))![0];
  return new Response(Bun.file(p), {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function deleteAttachments(chatId: string) {
  if (ID.test(chatId)) fs.rmSync(dir(chatId), { recursive: true, force: true });
}
