<p align="center">
  <img src="apps/web/public/favicon.svg" width="96" height="96" alt="Calvio mark, an open ring and a dot">
  <br>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0--only-blue.svg" alt="AGPL-3.0-only licence"></a>
</p>

<p align="center">
  <strong>Calvio gives you one link to share. People pick a time that's free in your calendar, and it's booked.<br>
  It's free and open source. Run your own copy, and manage it on the web, in a small Mac app or through your AI assistant.</strong>
</p>

<p align="center">
  Calvio hasn't had its first release yet, so expect changes. For now, you <a href="docs/desktop.md#build-the-mac-app-yourself">build the Mac app yourself</a>.
</p>

<p align="center">
  <a href="docs/getting-started.md"><strong>Getting started</strong></a> ·
  <a href="docs/self-hosting.md"><strong>Run your own copy</strong></a> ·
  <a href="docs/README.md"><strong>Docs</strong></a>
</p>

<p align="center">
  <strong>Use it with your AI agents</strong><br>
  <a href="docs/mcp.md">Connect your AI</a>
</p>

## What you get

- Share one link, and guests book a time without making an account.
- Connect Google Calendar, Outlook, iCloud or another CalDAV calendar, so guests only see times when you're free.
- Add a Google Meet, Microsoft Teams or Zoom link to each booking, or meet in person.
- Let guests cancel by themselves, and move most bookings, from their own private link.
- Share a page with your team, run a group poll, keep a waitlist or take bookings that repeat every week.
- Let your AI assistant run your bookings through the MCP server, and cut off its access at any time.

[See everything it does](docs/README.md)

## Built with

- The server is TypeScript on Cloudflare Workers, with a D1 database.
- Open times are worked out in Rust, compiled to WebAssembly.
- The dashboard is React.
- The Mac app is Rust and Tauri. It is being rewritten in Rust with its own screens, in [`apps/mac`](apps/mac). That one isn't released yet: it builds beside today's app as "Calvio Next", so it never replaces it.

## Try it or run it for real

| | On your computer | On your own Cloudflare account |
| --- | --- | --- |
| How to start | [Run it](docs/README.md#run-it) | [Put it online](docs/self-hosting.md#deploy-to-your-own-cloudflare-account) |
| Good for | Trying it out with made-up data | Real bookings |
| Who can open it | Only you | Your guests |
| Setup | A few commands | One command puts it online. Google, Outlook, Zoom and email each need [keys of your own](docs/self-hosting.md) |

## Your data

- **Your copy, your database.** Bookings, guests and settings are kept in your own Cloudflare account, or on your computer while you try it. Guests' names and emails go only to your team and to the services you connect, such as your calendar, your email sender or your AI assistant.
- **Your calendar sign-ins are encrypted** before they're saved.
- **You can delete a guest's details.** Find what you hold by their email, see it, and delete it. The booking's time stays, without a name. Read [Guest data](docs/guest-data.md).

## Contributing

Pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and [AGENTS.md](AGENTS.md) if you use a coding agent. Contributors sign the [CLA](CLA.md) on their first pull request. Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md). To report a security problem, see [SECURITY.md](SECURITY.md).

Nothing merges into `main` without Aayush's own yes. Agents never merge without that yes: open a pull request and ask Aayush.

## Licence

Copyright (C) 2026 The Convenience Store and contributors. Calvio is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (AGPL-3.0-only). You can run it, change it and host it yourself for free. If you let others use a changed version, including over a network, you must share your changes with them under the same licence.

Third-party licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
