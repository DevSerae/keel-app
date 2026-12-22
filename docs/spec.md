# Keel — spec

Keel is a single-owner web workbench for building large code projects with Claude Code.
It runs the official Claude Code binary through the Claude Agent SDK, one process per chat,
and wraps it in the things that matter when a project gets big: parallel agents in their own
git worktrees, hunk-level review, a spec → task board, budgets, and automation.

## Principles

1. **Fast.** Bun server, bun:sqlite (WAL), one WebSocket, virtualized lists, lazy-loaded heavy panes
   (terminal, editor). The UI should never wait on the agent to repaint.
2. **Claude Code, done properly.** Official binary via the Agent SDK, `CLAUDE_AGENT_SDK_CLIENT_APP=keel`,
   the owner's own login only. When usage runs out, the chat waits for the reset. It never switches accounts.
3. **Review before merge.** Agents work on branches and worktrees. You accept, reject and comment on
   individual hunks, then commit, push or merge.
4. **Single owner.** Cloudflare Access in front (JWT checked against the team's keys), and/or a password.

## Stack

| Layer | Choice |
|---|---|
| Runtime | Bun ≥ 1.5 (HTTP, WebSocket, PTY via `Bun.spawn({terminal})`, SQLite) |
| API | Hono 5 on `Bun.serve` |
| Agent | `@anthropic-ai/claude-agent-sdk` (`query()` with a streaming-input inbox) |
| Web | React 19, Vite 8 (rolldown), TanStack Query, a 40-line router, windowed + `content-visibility` chat rows, Tailwind v4 |
| Panes | xterm.js, CodeMirror 6, highlight.js, react-markdown + GFM |
| Look | "Obsidian": Inter + Geist Mono, near-black surfaces, violet accent `#8b7cff` |

## Feature map

### Chats and agents
- One Claude Code process per active chat. Partial-message streaming, adaptive thinking (summarized).
- **Queue vs steer:** Enter queues the message for after the turn. Ctrl+Enter steers it into the running turn.
- Model, effort and permission mode switch live. Plan-mode approval, permission cards ("always" updates
  rules), and AskUserQuestion answered in place.
- **Rewind:** edit an earlier prompt to fork the session there. File checkpoints restore the working tree.
- **Delegation:** `@agent task`, or the `delegate` tool, starts sub-chats that report back.
- **Compare:** one prompt fans out to 2–6 models, each in its own worktree, grouped side by side.
- **/goal:** the chat keeps working until it says GOAL MET, gets blocked, or reaches the run cap.
- Big pastes (32 KB or more) become files. Quote a selection. Visual replies (```visual, sandboxed iframe, no network).
- Secret request cards: the value goes to the project `.env` or the secret store. The agent never sees it.

### Chats
- Pin, snooze (1h, 3h, tomorrow, next Monday, until reset), mark done, archive. Groups. A Working section at the top.
- Usage limit: "Resume at reset" / "Snooze until reset".
- ⌘K palette across actions, chats, files and memory.

### Code
- **Worktree per chat** (optional). Per-turn change sets come from shadow-git checkpoints.
- **Hunk-level review:** accept or reject each hunk, add inline comments, then "Send to agent".
  The review agent runs a second Claude pass over the diff.
- **Checks:** test/lint commands from `.keel/actions.json` run before commit or merge.
- Commit (message drafted by Haiku), push, and open a PR via `gh`.
- **Parallel agents + merge queue:** finished worktrees are queued, rebased onto the base branch,
  checked, then fast-forwarded. Conflicts are flagged back to the chat.
- `.keel/actions.json`: `setup`, `dev`, `cleanup` and named actions. Dev server detection, preview screenshot.
- Terminal (PTY), file browser and editor.

### Planning
- **Spec → task board:** paste or write a PRD. Claude breaks it into dependency-aware tasks
  (Task Master style). Kanban with Backlog, Ready, Running, Review and Done. Drag a task onto
  "Run" to start an agent in its own worktree. The task moves as the chat progresses.
- Per-chat task checklist tools (`task_plan`, `task_update`) and memory notes (`memory_*`).

### Automation
- Workflows: ordered prompt steps with approval stops.
- Schedules: cron-like or interval, run a prompt in a project.
- Webhooks: `POST /hook/<id>` with a Bearer token, max 30 per minute. The payload is wrapped as untrusted data.
  Put a Cloudflare Access bypass on `/hook/*`.
- Prompt links: `/?prompt=&model=&project=` prefill the composer and never auto-send.

### Settings
- Usage: tokens, cache hit rate, API-equivalent cost per day, per model and per chat. Plan-limit windows.
- Budgets: daily and per-chat USD caps (`maxBudgetUsd`) with warnings.
- Context meter per chat (`getContextUsage`), compact now, idle compaction settings.
- Editors for CLAUDE.md, hooks, skills, subagents and MCP servers (project and user scope).
- Profile (name, avatar). Self-updater from GitHub releases with rollback.
- Diagnostics (binary, login, git, gh, disk), keybindings, custom CSS, notifications (in-app + Web Push-ready).

## Out of scope
Local models, an external API for other apps, Keel-as-MCP-server, Codex/ACP, multi-user.
