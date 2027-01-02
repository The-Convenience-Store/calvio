# Working on Calvio

For AI coding agents and people alike. `ARCHITECTURE.md` explains how it works, and `CONTRIBUTING.md` how changes get in.

## Install and run

You need Node.js 22.18 or later; CI uses 24.

```sh
git clone https://github.com/The-Convenience-Store/calvio.git
cd calvio
npm ci
cp .dev.vars.example .dev.vars
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Put the value it prints after `OWNER_TOKEN=` in `.dev.vars`, before you start the server.

```sh
npm run db:migrate
npm run db:seed
npm run dev
```

On Windows, use `copy` instead of `cp`. If PowerShell says that running scripts is disabled, use the Command Prompt.

Open `http://localhost:8787`.

## Check

CI runs these. Run them before you open a pull request, from the repo root.

```sh
npm run typecheck && npm run check:unused && npm test && npm run build
```

- **Changed `crates/slots`?** In that folder run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings -W clippy::pedantic` and `cargo test --locked`. Then, from the repo root, run `sh tools/build-slots.sh` and commit `apps/server/slots/slots.wasm`. CI rebuilds it and fails if the bytes differ. `crates/server` uses it too, so build that as well.
- **Changed `crates/server`?** In that folder run the same three commands. Then, from the repo root, run `sh tools/build-server.sh`, which needs wasm-bindgen 0.2.131, and commit `apps/server/rust`. CI checks it the same way.
- **Changed `apps/desktop/src-tauri` or `apps/desktop/page`?** In `apps/desktop/src-tauri` run the same `cargo clippy` and `cargo test` commands.
- **Changed `apps/mac`?** Run what [docs/desktop.md](docs/desktop.md#the-new-mac-app) lists. CI doesn't check it yet.
- **Changed a `Cargo.lock`?** From the repo root run `cargo audit --file` with its path.
- **`check:unused` failed?** It is the repo guard, in `tools/repo-guard`. It fails on files, exports, packages, settings, tables and styles that nothing uses. A real exception goes in `tools/repo-guard/unused-allow.txt` with its reason.

## Where things live

- `apps/server`: the Worker, with its tests. `apps/server/index.ts` has the routes, `apps/server/bookings/booking.ts` the booking rules, `apps/server/assistant/mcp.ts` and the `tools-*.ts` files beside it the tools.
- `apps/web`: the dashboard. `crates/slots`: the slot engine. `crates/server`: the server areas written in Rust, called through `apps/server/rust/engine.ts`. `apps/desktop/src-tauri` and `apps/desktop/page`: the desktop app. `apps/mac`: the Mac app being rewritten in Rust with its own screens, not released yet, built as "Calvio Next" so it never replaces today's app. `apps/zapier`: the Zapier app.
- `apps/server/migrations`: the database, in numbered files. `docs`: the guides people read.

## House rules

- **One place for each action.** The dashboard, the API and MCP call the same function. A new dashboard action is a tool in one of the `apps/server/assistant/tools-*.ts` files. If it affects someone else or can't be undone, it asks first with `confirm`, and `docs/mcp.md` says so.
- **No database triggers**, because D1 counts a trigger's writes as part of yours, and the code reads that count to know whether a booking landed. **Every new table** is listed in `TABLES` in `apps/server/account/erase.ts`, or a test fails. If it holds an owner's data, `apps/server/account/account.ts` exports and deletes it too.
- **Words guests see** go through `say` in `apps/server/pages/words.ts`, with the English in `apps/server/pages/words/en.ts` and a translation in every other file there.
- **Tests sit beside the code**, as `apps/server/name.test.ts`. They run on Node's own test runner.
- **Never commit secrets or real people's data**, in code, tests, fixtures, screenshots or logs. Use made-up names, `example.com` addresses and phone numbers kept for fiction, such as `+1 415 555 0123`. Where a test needs a real mail provider's domain, keep the part before the @ too short to be anyone's.

## Pull requests

- Features need an issue with the `accepted` label first. Small fixes to typos, docs or tests don't.
- Open it against `main`. One change each, with a test that fails without it, titled with what it achieves in plain words.
- Link the issue, and follow the pull request template. Say what you didn't check. Update the docs if behaviour changed.
- You are responsible for every line, whatever wrote it. Send only code you have read, run and can explain.
