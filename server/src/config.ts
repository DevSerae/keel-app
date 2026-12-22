import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const env = process.env;
const dataDir = env.KEEL_DATA ?? path.join(os.homedir(), '.keel');
fs.mkdirSync(dataDir, { recursive: true });

export const config = {
  version: '1.0.2',
  port: Number(env.KEEL_PORT ?? 8077),
  host: env.KEEL_HOST ?? '0.0.0.0',
  dataDir,
  dbPath: path.join(dataDir, 'keel.db'),
  webDist: env.KEEL_WEB ?? path.resolve(import.meta.dir, '../../web/dist'),
  /** Cloudflare Access: team domain (e.g. acme.cloudflareaccess.com) + application AUD tag. */
  cfTeam: env.KEEL_CF_TEAM ?? '',
  cfAud: env.KEEL_CF_AUD ?? '',
  /** Only this e-mail may sign in through Cloudflare Access (empty = any identity Access lets through). */
  ownerEmail: (env.KEEL_OWNER_EMAIL ?? '').toLowerCase(),
  /** Optional password login (on its own, or as a second factor behind Access). */
  password: env.KEEL_PASSWORD ?? '',
  /** Base URL used in links (notifications, webhooks). */
  publicUrl: env.KEEL_PUBLIC_URL ?? '',
  defaultProjectsRoot: env.KEEL_PROJECTS ?? path.join(os.homedir(), 'projects'),
  claudeConfigDir: env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'),
};

export const authConfigured = () => Boolean((config.cfTeam && config.cfAud) || config.password);
