import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';

// Editors for Claude Code's own configuration: CLAUDE.md, settings (hooks, permissions), skills, subagents, MCP servers.
// Only these known locations can be read/written through the API.

export type CfgFile = { id: string; label: string; kind: 'memory' | 'settings' | 'mcp' | 'skill' | 'agent' | 'command'; scope: 'user' | 'project'; path: string; exists: boolean };

export function cfgFiles(projectPath?: string): CfgFile[] {
  const u = config.claudeConfigDir;
  const out: CfgFile[] = [];
  const add = (id: string, label: string, kind: CfgFile['kind'], scope: CfgFile['scope'], p: string) => out.push({ id, label, kind, scope, path: p, exists: fs.existsSync(p) });
  add('user:claude.md', 'CLAUDE.md', 'memory', 'user', path.join(u, 'CLAUDE.md'));
  add('user:settings', 'settings.json', 'settings', 'user', path.join(u, 'settings.json'));
  const dirs = (base: string, scope: CfgFile['scope']) => {
    for (const [sub, kind] of [['skills', 'skill'], ['agents', 'agent'], ['commands', 'command']] as const) {
      const d = path.join(base, sub);
      if (!fs.existsSync(d)) continue;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (kind === 'skill' && e.isDirectory() && fs.existsSync(path.join(d, e.name, 'SKILL.md'))) add(`${scope}:skill:${e.name}`, e.name, 'skill', scope, path.join(d, e.name, 'SKILL.md'));
        else if (kind !== 'skill' && e.isFile() && e.name.endsWith('.md')) add(`${scope}:${kind}:${e.name}`, e.name.replace(/\.md$/, ''), kind, scope, path.join(d, e.name));
      }
    }
  };
  dirs(u, 'user');
  if (projectPath) {
    add('project:claude.md', 'CLAUDE.md', 'memory', 'project', path.join(projectPath, 'CLAUDE.md'));
    add('project:settings', '.claude/settings.json', 'settings', 'project', path.join(projectPath, '.claude', 'settings.json'));
    add('project:settings.local', '.claude/settings.local.json', 'settings', 'project', path.join(projectPath, '.claude', 'settings.local.json'));
    add('project:mcp', '.mcp.json', 'mcp', 'project', path.join(projectPath, '.mcp.json'));
    dirs(path.join(projectPath, '.claude'), 'project');
  }
  return out;
}

export function newCfgPath(kind: 'skill' | 'agent' | 'command', scope: 'user' | 'project', name: string, projectPath?: string) {
  const safe = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
  if (!safe) throw new Error('bad name');
  const base = scope === 'user' ? config.claudeConfigDir : path.join(projectPath ?? '', '.claude');
  if (scope === 'project' && !projectPath) throw new Error('project required');
  if (kind === 'skill') return path.join(base, 'skills', safe, 'SKILL.md');
  return path.join(base, kind === 'agent' ? 'agents' : 'commands', `${safe}.md`);
}

export const TEMPLATES = {
  skill: (n: string) => `---\nname: ${n}\ndescription: When to use this skill, in one sentence.\n---\n\n# ${n}\n\nInstructions for Claude.\n`,
  agent: (n: string) => `---\nname: ${n}\ndescription: When Claude should hand work to this subagent.\ntools: Read, Grep, Glob, Bash\nmodel: inherit\n---\n\nYou are a specialist. Describe the role and how to report back.\n`,
  command: (n: string) => `---\ndescription: What /${n} does\n---\n\nPrompt text. Use $ARGUMENTS for the arguments.\n`,
};

export function isAllowed(p: string, projectPath?: string) {
  const r = path.resolve(p);
  const roots = [config.claudeConfigDir, ...(projectPath ? [path.join(projectPath, '.claude')] : [])];
  const files = cfgFiles(projectPath).map((f) => path.resolve(f.path));
  return files.includes(r) || roots.some((root) => r.startsWith(path.resolve(root) + path.sep) && /\.(md|json)$/.test(r));
}
