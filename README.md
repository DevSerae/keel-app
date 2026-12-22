# Keel

A single-owner web workbench for building large code projects with **Claude Code**.
Keel runs the official Claude Code binary through the Claude Agent SDK, one process per chat,
and adds what you need once a project gets big: parallel agents in worktrees, hunk-level review,
a spec → task board, budgets, workflows and schedules. It uses the Obsidian look.

**Stack:** Bun · Hono · bun:sqlite (WAL) · React 19 · Vite 8 · Tailwind v4 · xterm.js · CodeMirror 6

![A chat in Keel: tool steps, the agent's summary, and the per-turn diff in the side panel](docs/screenshots/chat.webp)

## Features

| Area | What you get |
|---|---|
| **Chats** | Streaming replies with thinking, tool steps and diffs. **Enter queues** a message, **Ctrl+Enter steers** the running turn, **Esc** interrupts. Model, effort and mode switch live, with all six Claude Code permission modes (Manual, Accept edits, Plan, Auto, Bypass Permissions, Don't Ask). Permission, question, plan-approval and secret cards appear in place. Edit an earlier prompt to **rewind** (optionally restoring files). Pin, snooze, mark done, archive, groups, ⌘K palette. Images you send stay viewable. |
| **Agents** | Optional **git worktree per chat**. **Compare** sends one prompt to 2–6 models side by side. **Delegate** starts sub-chats that report back. **/goal** keeps a chat working until it's done. A live run list and a **merge queue** (rebase → checks → fast-forward, with conflicts sent back to the agent). |
| **Review** | **Hunk-level** accept, reject or unstage. Inline comments are sent to the agent in one batch. An AI review pass. **Checks** (test/lint) run before commit and merge. Commit messages are drafted by the utility model. Push, and open PRs via `gh`. Per-turn **checkpoints** can be restored at any time. |
| **Board** | Write or paste a spec, and Claude breaks it into dependency-aware tasks (Task Master style). Kanban: Backlog → Ready → Running → Review → Done. **Run** starts an agent in its own worktree, and the card follows the chat. |
| **Code** | Terminal page and a PTY terminal panel (Ctrl+\`), file tree, grep, CodeMirror editor with conflict-safe saves, markdown preview. `.keel/actions.json` defines setup, dev, cleanup, gates and one-click actions. Dev servers, plus preview screenshots via Chromium. |
| **Memory** | Project and global notes (decision, convention, gotcha…) that agents read and write with tools, with search, links and a graph view. Relevant notes are hinted into each turn. Stored in `keel.db`, or in a shared Postgres database you pick in Settings. |
| **Automation** | **Workflows** (prompt steps with approval stops), **schedules** ("every 6h", "daily 09:00", "mon 08:30"), and **webhooks** (`POST /hook/<id>`, bearer token; payloads are wrapped as untrusted data). Prompt links: `/?prompt=…&project=…` prefill the composer and never auto-send. |
| **Settings** | Profile, usage (cost per day, model, project and chat, plus cache hit rate), live plan-limit meter (5-hour / weekly), daily and per-chat **budgets**, context meter with **compact now**, editors for CLAUDE.md, settings, MCP, skills, agents and commands, encrypted secrets, Diagnostics, rebindable keys, custom CSS, and a built-in **updater** (checks GitHub releases, installs with rollback). |

## Screenshots

| | |
|---|---|
| ![Plan approval card with Accept edits, Auto mode and Manual](docs/screenshots/plan.webp) | ![Source control with hunk-level accept and reject](docs/screenshots/source.webp) |
| **Plan mode:** review the plan, then approve into the mode you want. | **Source control:** accept or reject each hunk, then commit, push or open a PR. |
| ![Terminal page running git and tests](docs/screenshots/terminal.webp) | ![Usage page with spend per day, model and project, and plan limits](docs/screenshots/usage.webp) |
| **Terminal:** real PTY shells, per project. | **Usage:** spend, cache hit rate and live plan limits. |

<p align="center">
  <img src="docs/screenshots/modes.webp" width="62%" alt="Permission mode menu with Claude Code's six modes" />
  &nbsp;
  <img src="docs/screenshots/mobile.webp" width="24%" alt="Keel on a phone" />
</p>

<sub>Screenshots are from a demo instance with a sample project. Plan-usage figures are illustrative.</sub>

The model list comes live from your Claude Code CLI, and "Latest Opus/Sonnet/Haiku" defaults follow new releases.

Keel never switches Claude accounts. When a plan limit is hit, the chat waits for the reset
(or you snooze it until then). It always uses the owner's own `claude` login.

## Run it

```bash
curl -fsSL https://bun.sh/install | bash          # Bun ≥ 1.5
npm i -g @anthropic-ai/claude-code && claude      # log in once (/login)
git clone https://github.com/DevSerae/keel-app.git keel && cd keel
bun install && bun run build
KEEL_PASSWORD=change-me bun run start             # http://localhost:8077
```

Dev: `bun run dev` (API on :8077, Vite on :5177 with proxy). For a typecheck, run `bun run typecheck`.

See [docs/INSTALL.md](docs/INSTALL.md) for Cloudflare Access, systemd and webhooks.
[docs/spec.md](docs/spec.md) has the design and [docs/roadmap.md](docs/roadmap.md) the phases.

## License

[MIT](LICENSE)
