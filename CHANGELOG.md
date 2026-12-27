# Changelog

Notable changes to Calvio, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## Unreleased

Not yet released. Calvio has booking links, event types, Google, Outlook and CalDAV calendars, Zoom, webhooks, an embed, a desktop app and MCP tools. See the [README](README.md).

### Added

- **Text reminders.** Guests who tick the box get a short [text before the meeting](docs/texts.md), next to the email. Texts go through your own Twilio account, only in the daytime where the guest is, and stop when they reply STOP. You choose the countries and the most sent in a month.
- **Your own web address.** Put your booking pages at an address such as `book.yourname.com`. Guests book, move and cancel there, and new links and emails use it. Add two DNS records and it goes live by itself. Your dashboard and sign-in stay where they are. See [your own web address](docs/own-address.md).
- **Moving from another booking tool.** A [guide](docs/moving.md) for bringing your event types and hours across with your own AI. They arrive hidden, and Calvio never asks for your old tool's key.
- **Guest languages.** Booking pages, emails and errors can follow the language of each guest, and dates are written their way. Spanish, French, German and Portuguese are drafts. They stay off until someone who speaks them has read them, and a server can turn them on sooner with `GUEST_LANGS`. Your AI can choose the language when it books.
- **Waitlist.** Guests who find no time that suits them can leave their email. When a time opens up, one of them gets a link to book it, then the next. Turn it on for each event type.
- **Repeat bookings**, on an event type. Guests book the same time every week, every 2 weeks or every 4 weeks in one go. They see every date first, and get one email. Your AI can do it too.
- Your own logo and colours on your booking pages, in guest emails and on the website button, under **Branding** in Settings. Any colour works, by day and at night, and its shade is adjusted when text would be hard to read.
- A switch that hides the app's name from guests. Emails then come under your name.
- Choose what guests see after they book, under **After booking** on an event type. Show your own message with links, or send them to a page on your site. Nothing about the guest is passed to that page.
- **Insights**, a screen with your bookings, cancelled and declined ones, no-shows, popular times and how each event type is doing. Your AI gets the same numbers with `get_insights`, along with visits to your booking pages: how many picked a time and booked, where they came from, and how many saw no free time in the next 7 days.
- **Polls**, on the Bookings screen. Offer a group a few times, let each person say which work, then book the best one for everybody. Your AI can do it too.
- **Free the time when nobody confirms**, under **Ask guests to confirm** on an event type. It's off until you turn it on. You and the guest are both warned first, and the meeting stays unless both emails to the guest are known to have arrived.
- **Your own emails**, in Settings. Write a reminder, a follow-up or a note to yourself in your own words, and choose how long before or after a meeting it goes out. Your AI can do it too.
- **Mark as no-show**, on past bookings. It sends the no-show email you wrote and tells your webhooks with `no_show`.
- **Forms**, a new screen. Ask visitors a few questions, then send each one to the right event type, a page or a message. Their answers are filled in when they book, and you see who booked and who didn't. Your AI can do it too, and webhooks can hear about it with `form_submitted`.
- **Campaign tags** on a booking link are kept with the booking, and go to webhooks.
- **Zapier**, in Settings. Make a key, and your Zaps can start when a meeting is booked, moved or cancelled. They can look things up and make single-use links, but never book or cancel.
- **Team**, a new screen. Bring in the people you work with by invite link, and choose who manages the team. Your AI can do it too, and asks you before inviting or removing anyone.
- **Shared team links**, under Event types. Guests book one link, and it goes to whoever is free, shared out evenly, or finds a time when everyone is free. Your AI can set them up and book them too.
- **Team admins can change any team booking.** Move, cancel, approve or decline it for the host, who is told by email. If the host isn't free at a new time, another free host takes it over.
- **Suspend a team member.** An admin can stop someone's work for the team and bring them back later. Their own account, page and bookings aren't touched. Only the team's owner can suspend, remove or change another admin.
- **Activity**, for team admins. See who changed the team, its event types and its bookings, in the dashboard or with AI, and download it as a CSV.
- **Team rules.** Admins choose where the team's event types can meet, and can have guest details deleted from old team bookings. Deleting is off until an admin turns it on.
- **Bookings report**, for team admins. See how many team bookings each person hosted, and download it as a CSV.
- **Give everyone the same event type.** A team admin sets up one event type and each member gets it on their own page. The admin chooses what members can't change, and changes reach everyone at once.
- Webhooks say the team and host of a team's booking.
- **Paused event types**. On a smaller plan, extra event types are kept but take no new bookings, and you choose which stay live. They come back when your plan allows more.
- **Delete a guest's data**, under **Your data** in Settings. Find a guest by email, see what's stored, and delete it for good when they ask. Webhooks can hear about it with `guest_deleted`.
