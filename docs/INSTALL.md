# Installing Keel

## Requirements
- Linux (or macOS) with **Bun ≥ 1.5**, **git**, and the **Claude Code** CLI logged in as the user Keel runs as.
- Optional: `gh` (push and PRs), Chromium (preview screenshots).

## Server
```bash
sudo useradd -m keel && sudo -iu keel
curl -fsSL https://bun.sh/install | bash
npm i -g @anthropic-ai/claude-code && claude   # /login with your own account
git clone https://github.com/DevSerae/keel-app.git /opt/keel && cd /opt/keel
bun install && bun run build
cp .env.example .env && $EDITOR .env
sudo cp deploy/keel.service /etc/systemd/system/ && sudo systemctl enable --now keel
```
Data lives in `KEEL_DATA` (default `~/.keel`): `keel.db`, `secret.key` (it encrypts stored secrets, so back it up
together with the DB), and checkpoints.

## Auth
- **Cloudflare Access (recommended):** create a self-hosted app for the hostname, then set `KEEL_CF_TEAM`,
  `KEEL_CF_AUD` and `KEEL_OWNER_EMAIL`. Keel verifies the `Cf-Access-Jwt-Assertion` against the team's keys.
- **Password:** `KEEL_PASSWORD`. Sets an HttpOnly session cookie.
- **Neither:** only requests from loopback are answered.

## Memory storage
Memory notes are kept in `keel.db` by default; nothing to set up. To share them with other apps, keep them in a
Postgres database instead: **Settings › General › Memory storage**, choose *Postgres database*, fill in host, port,
database, user, password and SSL mode, then **Test connection** and **Save and switch**. The switch happens at once,
without a restart. The password is stored encrypted with the key in the data directory and is never sent back to the browser.

Keel creates its tables if they are missing and copies this server's notes in the first time it connects to a database.
Global notes are shared both ways; project notes stay with their project. Notes written to the database stay there if
you switch back to local.

You can also set `KEEL_MEMORY_DB=postgres://<user>:<password>@<host>:5432/<database>?sslmode=require` in `.env`.
It takes precedence over Settings, which then shows the storage as set by the environment.

## Webhooks
Add an Access **bypass** policy for `/hook/*`. Each webhook has its own bearer token (shown once) and a limit of 30 calls a minute.

## Updating
**In the app:** Settings › Updates checks this repo's latest GitHub release every 6 hours (and on demand).
*Install* fetches the release tag, runs `bun install` and `bun run build`, then exits so systemd
(`Restart=on-failure`, as in `deploy/keel.service`) starts the new version. If install or build fails, Keel rolls back
to the previous version and keeps running. It refuses to update a checkout with local changes.

| Variable | Default | |
|---|---|---|
| `KEEL_UPDATE_REPO` | `DevSerae/keel-app` | `owner/name` of the repo to follow (point it at your fork) |
| `KEEL_UPDATES` | `on` | `off` disables checks |

**By hand:**
```bash
cd /opt/keel && git fetch --tags && git checkout vX.Y.Z && bun install && bun run build && sudo systemctl restart keel
```
Running chats resume their Claude sessions on the next message.
