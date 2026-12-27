# Connect your AI

Almost everything you can do in the dashboard, your own AI assistant can do too, over MCP. Ask it to set your hours, create an event type, or find a time and book someone in. It can't make tokens, connect accounts for you or change how you sign in.

The server is at `/mcp` on your booking address, for example `https://your-booking-address/mcp`. It uses Streamable HTTP and signs in with a token sent as a bearer token.

Make a token in **Settings > AI agents**. Give each agent its own, so you can revoke one without touching the others. The token is shown once.

Keep the token out of files you share. The setups below read it from an environment variable called `CALVIO_ACCESS`. Set it where your AI app can see it, for example in your shell profile:

```sh
export CALVIO_ACCESS="your token"
```

## Claude Code

```sh
claude mcp add --transport http calvio https://your-booking-address/mcp --header "Authorization: Bearer $CALVIO_ACCESS"
```

To share the setup with a project without the key, add a `.mcp.json` to the project:

```json
{
  "mcpServers": {
    "calvio": {
      "type": "http",
      "url": "https://your-booking-address/mcp",
      "headers": { "Authorization": "Bearer ${CALVIO_ACCESS}" }
    }
  }
}
```

The Claude desktop and web apps add servers as connectors, which sign in through a browser. This server doesn't offer that sign-in yet, so use Claude Code for now.

## Codex

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.calvio]
url = "https://your-booking-address/mcp"
bearer_token_env_var = "CALVIO_ACCESS"
```

## Cursor

Add this to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in a project:

```json
{
  "mcpServers": {
    "calvio": {
      "url": "https://your-booking-address/mcp",
      "headers": { "Authorization": "Bearer ${env:CALVIO_ACCESS}" }
    }
  }
}
```

Cursor reads the variable from its own environment. If you start Cursor from the dock or Start menu, it may not see variables set only in your shell profile.

## Moving from another tool

Your AI can bring your event types and hours across from another booking tool, hidden until you've looked. See [moving from another booking tool](moving.md).

## Tools

| Tool | What it does |
| --- | --- |
| `list_event_types` | Lists your event types, and which are [paused](plans.md#paused-event-types) on your plan. |
| `create_event_type` | Creates an event type with a title, length, link slug, and optional description, several lengths (`lengths`), location or several places (a list in `location`), booking questions, booking limits, limits per week and month (`week_cap`, `month_cap`), how long before the start guests can still cancel or move (`change_hours`), how many guests can book the same time, whether it's hidden from your page, whether you approve each booking, when guests are asked to confirm, whether their time is freed if they don't, what they see after booking (`after_booking`), and whether they can book the same time every few weeks (`repeats`). Turning on freeing times asks you first. **Asks first** when it sets a location, an after-booking page or a calendar. Booking questions can be of kind `many` (pick several). `max_moves` limits how often a guest can move one booking. |
| `update_event_type` | Changes any of an event type's details, or keeps it live when your plan allows fewer than you have. **Asks first** when it changes the location, what guests see after booking or the calendar, or switches approval off. |
| `delete_event_type` | Deletes an event type so it can't be booked. Existing bookings stay. **Asks first.** |
| `get_plan` | Gets your plan, whether it's a trial and when it ends, what it allows, how much of each limit you use, where to upgrade, and a warning when this month's bookings are nearly or all used. Self-hosted servers have no plans. |
| `get_profile` | Gets your name, handle, email, welcome message, timezone, time format, photo address, branding and reminder settings, the [languages](languages.md) guests can have, whether emails are on, and the sender guests see. |
| `update_profile` | Changes your profile, including your photo, your email and the 24 hour and 1 hour guest reminders. A new handle keeps old links working. Also sets your branding, with `logo_base64`, `brand_color`, `open_color` and `hide_app_name`. Send `null` for a colour to go back to the usual one. `guest_lang` sets one [language](languages.md) for every guest, and `null` gives each guest their own. **Asks first** before changing your email or removing the logo. |
| `get_availability` | Gets your weekly hours and timezone. |
| `set_availability` | Replaces your weekly hours. **Asks first.** |
| `list_date_overrides` | Lists upcoming days off and days with different hours. |
| `list_hours` | Lists your sets of hours and the event types offered in each. |
| `add_hours` | Adds another set of hours, as a copy. |
| `rename_hours` | Renames a set of hours. |
| `remove_hours` | Deletes a set of hours and moves its event types. **Asks first.** |
| `set_date_override` | Sets a day off or different hours for one date. Lists any bookings that fall outside the new hours. |
| `remove_date_override` | Removes a date's override, so your weekly hours apply again. **Asks first.** |
| `find_slots` | Finds open start times for an event type, with the places left for group events. |
| `book` | Books an open time for a guest, and gives back their link to move or cancel. `guest_lang` chooses the [language](languages.md) of their emails and booking page. With `repeat`, it books the same time every 1, 2 or 4 weeks and first lists every date. See [Repeating bookings](repeating.md). **Asks first.** |
| `list_bookings` | Lists upcoming bookings and requests waiting for you, with how many places are taken for group events, and cancelled or declined ones with the reason if you ask. Each says whether the guest's email arrived and whether they've confirmed. With `unconfirmed`, only guests who were asked and haven't answered. With `past`, meetings that already happened, newest first, 50 at a time. With `team_id`, every booking of a team you're an admin of. |
| `get_insights` | Counts your bookings between two days, with cancelled and declined ones, no-shows, popular times and each event type, and the visits to your booking pages. See [Insights](insights.md). |
| `mark_coming` | Marks a booking's guest as coming, when they told you so another way. |
| `keep_booking` | Keeps a booking that's about to be cancelled because its guest hasn't confirmed. |
| `get_embed_code` | Gives the code that puts booking or a form on your own website, inline, as a popup or as a floating button. |
| `list_teams` | Lists the teams you're in, with everyone in them, their roles and open invites. See [Teams](teams.md). |
| `create_team` | Makes a team that you own. |
| `rename_team` | Renames a team. Self-hosted servers only. |
| `delete_team` | Deletes a team you own. Its people keep their accounts and bookings. Self-hosted servers only. **Asks first.** |
| `invite_member` | Invites one person. The hosted app emails them, and a self-hosted server gives you a link to pass on. **Asks first.** |
| `revoke_invite` | Stops an open invite. |
| `join_team` | Joins a team with an invite link. Self-hosted servers only. **Asks first.** |
| `list_team_events` | Lists the event types of your teams, with their shared links and who hosts them. `create_event_type` makes one when you give it `team_id` and `host_ids`. With `mode` set to `each`, everyone gets their own copy and `locked` says what they can't change. Leaving someone out of `host_ids` later **asks first**, as it takes theirs away. `find_slots` and `book` take `team`. |
| `set_team_address` | Changes the address in a team's shared links, so the old links stop working. Admins only. **Asks first.** |
| `set_member_role` | Changes someone's role in a team. **Asks first.** |
| `remove_member` | Takes someone out of a team, or leaves it yourself. **Asks first.** |
| `suspend_member` | Stops someone's work for a team until they're brought back. Their own account isn't touched. Admins only. **Asks first.** |
| `reactivate_member` | Brings back someone who was suspended. Admins only. **Asks first.** |
| `list_team_log` | Lists what people changed in a team, 50 at a time, with who did it. Admins only. |
| `set_team_rules` | Sets where a team's event types can meet, and how many days guests' details are kept on its shared bookings. Deleting sooner needs the number a second time. Admins only. **Asks first.** |
| `get_team_report` | Counts the bookings each person in a team hosted, with cancelled ones and no-shows. Admins only. |
| `create_form` | Makes a form that asks visitors a few questions, then sends each to the right event type, a page or a message. See [Forms](routing-forms.md). **Asks first** when it sends visitors to an outside page. |
| `update_form` | Changes a form's questions, rules, title or link, or closes it. **Asks first** before sending visitors to a new outside page or passing answers to it. |
| `delete_form` | Deletes a form and every answer sent to it. **Asks first.** |
| `list_forms` | Lists your forms, their rules, and how many people answered and booked this month. |
| `list_form_responses` | Lists what visitors answered on a form, 50 at a time, and who booked. |
| `test_form` | Says where a visitor with given answers would go. Keeps nothing. |
| `create_single_use_link` | Makes a link that books an event type once, then stops working. |
| `list_single_use_links` | Lists your single-use links and whether each has been used. An assistant that may only read doesn't get the links themselves. |
| `revoke_single_use_link` | Stops a single-use link from working. **Asks first.** |
| `create_poll` | Offers a group 2 to 10 open times and gives a link where they say which work. See [Polls](polls.md). |
| `list_polls` | Lists your polls and how many people answered. An assistant that may only read doesn't get the links. |
| `get_poll` | Gets one poll, with who can make each time and whether you're still free. An assistant that may only read doesn't get the link. |
| `update_poll` | Changes a poll's title, closing time or times. |
| `close_poll` | Closes a poll without booking. **Asks first.** |
| `confirm_poll` | Books one of a poll's times for everyone who can make it, or only the people you pick. **Asks first.** |
| `list_webhooks` | Lists your webhooks and how their recent deliveries went. An assistant that may only read gets each address without its path. |
| `add_webhook` | Adds an address that hears when bookings change, and gives its signing secret once. |
| `update_webhook` | Changes a webhook's address or events. |
| `roll_webhook_secret` | Makes a new signing secret. The old one stops working. **Asks first.** |
| `remove_webhook` | Removes a webhook. **Asks first.** |
| `list_workflows` | Lists the emails you wrote yourself, when each goes out and to whom. See [Your own emails](workflows.md). |
| `add_workflow` | Adds an email before a meeting, after it or for a no-show, in your words. With `channel` set to `text` it adds a [text reminder](texts.md) instead. **Asks first.** |
| `update_workflow` | Changes one of your own emails or text reminders, or turns it on or off. **Asks first**, unless it's only turning it off. |
| `remove_workflow` | Removes one of your own emails. **Asks first.** |
| `test_workflow` | Sends a sample of one to your own address, and nowhere else. |
| `mark_no_show` | Marks that a guest didn't come, once the meeting is over. Sends your no-show emails and tells your webhooks. **Asks first.** |
| `list_requests` | Lists bookings waiting for your approval, soonest first. |
| `approve_booking` | Approves a request, so the guest is booked, invited and emailed. **Asks first.** |
| `decline_booking` | Declines a request with an optional reason, and frees its time. **Asks first.** |
| `reschedule_booking` | Moves a booking to another open time. The guest's invite moves too. A team's booking may go to another free host, and `host` says who. **Asks first.** |
| `cancel_booking` | Cancels a booking and takes it off both calendars. **Asks first.** |
| `list_series` | Lists repeating bookings that still have a meeting ahead, with every date. |
| `cancel_series` | Cancels the rest of a repeating booking, from one meeting on or all that are left. Earlier ones stay. **Asks first.** |
| `list_calendars` | Lists every connected calendar account, whether it needs reconnecting, which of its calendars count as busy, and which account gets new bookings. |
| `set_default_calendar` | Chooses the account and calendar that get new bookings. **Asks first**. |
| `calendar_status` | Says whether Google Calendar is connected, which calendars count as busy, which gets new bookings, and whether it needs reconnecting. |
| `set_calendars` | Chooses which calendars count as busy and which gets new bookings, by calendar ID. Each is checked with Google first. **Asks first**. |
| `disconnect_calendar` | Disconnects a Google Calendar account. **Asks first.** |
| `outlook_status` | Shows whether Outlook is connected, its calendars, which are used, and whether Teams meetings can be made. Connecting needs you to sign in to Microsoft in the dashboard. |
| `set_outlook_calendars` | Chooses which Outlook calendars count as busy and which gets new bookings. **Asks first**. |
| `disconnect_outlook` | Disconnects an Outlook account. **Asks first.** |
| `caldav_status` | Shows whether an iCloud or other CalDAV calendar is connected, which of its calendars are used, and which have events that can't be read exactly. |
| `connect_caldav` | Connects a CalDAV calendar with its address, your username and an app password. It takes a secret, so an assistant only gets the dashboard link to it. |
| `set_caldav_calendars` | Chooses which CalDAV calendars count as busy and which gets new bookings. **Asks first**. |
| `disconnect_caldav` | Disconnects a CalDAV account and forgets its app password. **Asks first.** |
| `zoom_status` | Says whether Zoom is connected and whether it needs reconnecting. |
| `disconnect_zoom` | Disconnects Zoom. Meetings already booked stay in Zoom. **Asks first.** |
| `get_custom_domain` | Shows your [own web address](own-address.md), whether it's live, and the two DNS records to add. |
| `set_custom_domain` | Puts your booking pages at an address of your own, or looks again at one that's waiting. **Asks first.** |
| `remove_custom_domain` | Takes your own web address away. Links on the app's address keep working. **Asks first.** |
| `get_text_setup` | Shows whether [text reminders](texts.md) are set up, where they can go, your monthly limit and how many went this month. |
| `connect_twilio` | Connects your own Twilio account, which sends the texts and bills you for them. It takes a secret, so an assistant only gets the dashboard link to it. |
| `set_text_setup` | Changes the countries texts can go to and the most sent in a month. **Asks first**. |
| `disconnect_twilio` | Disconnects Twilio. No more texts are sent. **Asks first.** |
| `zapier_status` | Says whether you've made a [Zapier](zapier.md) key, and how many of your Zaps are listening. |
| `list_agent_tokens` | Lists your agent tokens by name, with when each was made and last used. One marked `zapier` is your Zapier key. The tokens themselves are never shown. |
| `revoke_agent_token` | Revokes an agent token, so the agent using it loses access right away. Revoking your Zapier key disconnects Zapier. **Asks first.** |
| `sign_out_all_devices` | Signs you out on every browser and desktop app. Agent tokens keep working. **Asks first.** |
| `quick_start` | First-run setup in one step. Confirms your link and timezone, opens Monday to Friday 9 to 5, and makes a 30 minute meeting. |
| `finish_setup` | Ends first-run setup, with or without connecting Google Calendar. |
| `getting_started` | The getting started list on Today and what is done on it. `hide` removes it. |
| `mark_link_shared` | Notes that a link was copied to be sent. Guest pages stay out of search engines until then. |
| `add_meeting_note` | Adds a private note to a booking: prep, an agenda, what was agreed. Only you see notes; guests never do. |
| `list_meeting_notes` | Lists a booking's private notes. |
| `delete_meeting_note` | Deletes a private note. **Asks first.** |
| `prepare_meeting` | Gets a meeting ready in one call: the booking, the guest, their answers, where it happens, and your notes. With no booking, the next one. |
| `export_data` | Gives back all your data as JSON, including private notes, without secrets. |
| `list_waitlist` | Shows who is [waiting for a time](waitlist.md) to open up, and for which days. |
| `remove_from_waitlist` | Takes someone off a waitlist. **Asks first.** |
| `list_blocked_guests` | Shows who you take no bookings from. |
| `block_guest` | Stops bookings from an address or a domain. They aren't told. **Asks first.** |
| `unblock_guest` | Takes bookings from them again. **Asks first.** |
| `find_guest_data` | Shows what's stored about one guest, by email, before you delete it. See [Guest data](guest-data.md). |
| `delete_guest_data` | Deletes one guest's details for good, and says what stays and what's left for you to remove. **Asks first.** |
| `delete_account` | Closes your account for good. Upcoming bookings are cancelled and guests are told. **Asks first.** |

## Asking first

Tools that book, change or remove something for someone else, replace your weekly hours, remove a date's hours or a set of hours, or send guests' details to a new address, don't act on the first call. They return the details and a note to check with you. The assistant shows you what it's about to do, and only acts when it calls again with `confirm` set to `true` after you agree. An agent token gets the same rule on the dashboard's own action route. These are `set_availability`, `remove_hours`, `remove_date_override`, `book`, `reschedule_booking`, `cancel_booking`, `cancel_series`, `approve_booking`, `decline_booking`, `delete_event_type`, `revoke_single_use_link`, `close_poll`, `confirm_poll`, `delete_form`, `delete_team`, `invite_member`, `join_team`, `set_member_role`, `suspend_member`, `reactivate_member`, `remove_member`, `set_team_address`, `set_team_rules`, `remove_from_waitlist`, `block_guest`, `unblock_guest`, `delete_guest_data`, `delete_meeting_note`, `set_custom_domain`, `remove_custom_domain`, `add_webhook`, `update_webhook` (when it changes the address), `roll_webhook_secret`, `remove_webhook`, `add_workflow`, `update_workflow` (unless it only turns one off), `remove_workflow`, `mark_no_show`, `update_profile` (when it changes your email or removes the logo), `disconnect_calendar`, `disconnect_outlook`, `disconnect_caldav`, `disconnect_zoom`, `disconnect_twilio`, `revoke_agent_token`, `sign_out_all_devices` and `delete_account`. `create_event_type` and `update_event_type` ask when they turn on freeing unconfirmed times, because meetings are then cancelled without asking again, when they set or change where the meeting happens, what guests see after booking or which calendar gets the bookings, and when `update_event_type` switches approval off. `set_default_calendar`, `set_calendars`, `set_outlook_calendars`, `set_caldav_calendars` and `set_text_setup` always ask. `create_form` and `update_form` ask when a form would newly send visitors to an outside page, or pass their answers to one. "Asks first" means your assistant asks you; it is not a lock, so connect only assistants you trust.

Every tool also tells the assistant whether it only reads, only adds, or can change or destroy something (MCP `readOnlyHint` and `destructiveHint`), so it can ask you by itself.

Making an agent token isn't a tool either, so an agent can never give itself or another agent access. Make tokens in **Settings > AI agents**.

With more than one account of a kind, the tools for that kind need its `connection_id` from `list_calendars`, and say so when it's missing. `create_event_type` and `update_event_type` take `write_calendar` to send one event type's bookings to its own calendar.

Connecting or reconnecting Google Calendar or Outlook needs you to sign in yourself, so it isn't a tool. Open **Hours** in the dashboard to do it.
