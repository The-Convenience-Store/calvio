# Contributing

Thanks for helping. This guide covers how changes get in. Everyone here follows our [Code of Conduct](CODE_OF_CONDUCT.md).

## Start with an issue

- **Bugs:** open a bug report with the steps to reproduce it.
- **Features:** open a feature request and wait for a maintainer to add the `accepted` label before you write code. We close pull requests for features nobody agreed to first.
- **Small fixes** to typos, docs or tests can go straight to a pull request.
- **Security problems** go to [SECURITY.md](SECURITY.md), never to an issue.

## Set up

[docs/README.md](docs/README.md) has the steps to run Calvio, and [ARCHITECTURE.md](ARCHITECTURE.md) shows how it fits together. You need Node.js 22.18 or later; CI uses 24. Before you open a pull request, run the same checks CI runs:

```sh
npm run typecheck && npm run check:unused && npm test && npm run build
```

If you change the slot engine in `crates/slots`, also run `cargo fmt --check`, `cargo clippy --locked --all-targets -- -D warnings -W clippy::pedantic` and `cargo test --locked` there, then `sh tools/build-slots.sh`, and commit the rebuilt `apps/server/slots/slots.wasm`. For `crates/server`, run the same three there, then `sh tools/build-server.sh`, and commit `apps/server/rust`. It also needs wasm-bindgen 0.2.131. A change in `crates/slots` needs both builds.

To stop a secret before it leaves your computer, install [gitleaks](https://github.com/gitleaks/gitleaks) and turn on our checks once:

```sh
git config core.hooksPath .githooks
```

Both checks, on commit and on push, stop if gitleaks isn't installed. The push check also refuses commits whose email isn't a GitHub noreply address. GitHub shows [how to set yours](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address).

## Pull requests

- Open it against `main`.
- One change per pull request, with a test that fails without it.
- Title it with what it achieves, in plain words. For example, "Free the held time when Zoom is down".
- Link the issue (`Closes #123`). Start with one or two sentences on what changes and why it matters, then what you checked and what you didn't. Commands and measurements go under Details.
- If a screen changed, add a light and a dark picture, with made-up people.
- Write docs and messages in plain words, the way the existing docs read.
- A maintainer listed in [CODEOWNERS](.github/CODEOWNERS) reviews it, and nothing merges without Aayush's own yes.

## Tools and generated code

You may use any tools, including AI assistants, but you are responsible for every line. Only send code you have read, run and can explain. We close without review pull requests and reports that look generated and unchecked.

## Contributor License Agreement

Before we can merge your first pull request, you sign our [Contributor License Agreement](CLA.md). A maintainer will ask you in the pull request, once.

We ask because we will also run a hosted version of Calvio. The agreement lets us use your contribution in both places. What you contribute here stays available to everyone under this repository's license.

## Licence

By contributing, you agree that your work is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) in this repository, and under the agreement above.
