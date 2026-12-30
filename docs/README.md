# Calvio

Let people book time with you. Share a link, and guests pick a time that suits you both. It works with Google Calendar, Outlook, iCloud and other CalDAV calendars, and your own AI can run it over MCP.

- Event types with their own length, location, questions and booking limits
- Weekly hours, days off and special hours
- Busy times from Google Calendar, Outlook, iCloud and other CalDAV calendars, and bookings added to them
- Google Meet, Microsoft Teams and Zoom links made for each booking
- Guests move or cancel from a private link
- Booking emails with calendar files, and reminders before each meeting
- A dashboard on the web, and a desktop app for Mac
- Almost every action available to your AI as an MCP tool

## Docs

- [Getting started](getting-started.md) for owners
- [Your own web address](own-address.md) for your booking pages
- [Text reminders](texts.md) for guests who ask for one, through your own Twilio account
- [Moving from another booking tool](moving.md) with your own AI
- [Self-hosting](self-hosting.md), with every setting and how to deploy
- [Desktop app](desktop.md) for Mac
- [Connect your AI](mcp.md) with Claude, Codex or Cursor
- [Attendance](attendance.md), knowing your guests got the details
- [Your own emails](workflows.md) before and after meetings, in your words
- [Insights](insights.md), what the numbers count
- [Forms](routing-forms.md) that send each visitor to the right meeting
- [Teams](teams.md) with roles and invite links
- [Guest languages](languages.md), and how to add one
- [Waitlist](waitlist.md), so guests hear when a time opens up
- [Repeating bookings](repeating.md), the same time every week in one go
- [Polls](polls.md) to find a time for a group
- [Guest data](guest-data.md) you can find and delete when a guest asks
- [Zapier](zapier.md), to send meetings to thousands of other apps
- [Webhooks](webhooks.md) to tell your own tools about bookings
- [Add booking to your website](embed.md) inline, as a popup or as a floating button

## Run it

Running Calvio on your own computer is for trying it with made-up data. For real guests, put it online, as [the self-hosting guide](self-hosting.md#deploy-to-your-own-cloudflare-account) shows.

You need Git and Node.js 22.18 or later. Get the code, copy the settings file and make a random value:

```sh
git clone https://github.com/The-Convenience-Store/calvio.git
cd calvio
npm ci
cp .dev.vars.example .dev.vars
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Open `.dev.vars` and paste the value after `OWNER_TOKEN=`. Guests' links to move or cancel are made from it. Without it, repeating bookings and the waitlist stay off too.

Then set up the database, add a demo owner and start Calvio:

```sh
npm run db:migrate
npm run db:seed
npm run dev
```

On Windows, use `copy` instead of `cp`. If PowerShell says that running scripts is disabled, use the Command Prompt. If Smart App Control blocks the server, [run it in Docker](self-hosting.md#run-it-locally).

Open `http://localhost:8787`. The first visit asks for your email and a password, and makes your account. To make a test booking, open `http://localhost:8787/demo/30min` and pick a time.

## Licence

GNU Affero General Public License, version 3 only (AGPL-3.0-only). See [LICENSE](../LICENSE).
