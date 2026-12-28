# What travels with Calvio's Mac app

Calvio is AGPL-3.0-only. The app ships the repository's `LICENSE`, this file, the two font
licences and the list of every crate compiled into it.

| What | Where it comes from | Licence | What travels |
| --- | --- | --- | --- |
| GPUI and the Zed crates it needs | [zed-industries/zed](https://github.com/zed-industries/zed), revision `053d91c` | Apache-2.0, Copyright 2022-2025 Zed Industries, Inc. | The Apache-2.0 text and any NOTICE file |
| Screen parts in `ui` | Copied from another app by the same owner | AGPL-3.0-only | Nothing more |
| Inter Tight | [rsms/inter-tight](https://github.com/rsms/inter-tight) | SIL OFL 1.1, Copyright 2022 The Inter Project Authors | The OFL text |
| Newsreader | [productiontype/Newsreader](https://github.com/productiontype/Newsreader) | SIL OFL 1.1, Copyright 2020 The Newsreader Project Authors | The OFL text |
| Time zone rules in `chrono-tz` | IANA time zone database | Public domain, with the crate's `tz/LICENSE` | That file |

Icons: the shapes in `ui/src/parts.rs` are Lucide's (ISC, and MIT for the ones from Feather). Their notice is in
the repository's `THIRD_PARTY_NOTICES.md`, which the app ships too.

## The other crates

`package.sh` writes `THIRD-PARTY-LICENSES.txt` into the app from the app's own `Cargo.lock`
(`licences.py`, local files only): every crate, then each licence and NOTICE file.

Before the app is given to anyone:

- read that file once for a licence that asks for more than its text.
