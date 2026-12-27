# Plans and limits

On the hosted app, each owner's plan comes from the store's account service. This app keeps no plan names or numbers. It asks the account service what the owner's plan allows, keeps the answer for five minutes (less when the account service says the plan changed), and counts these meters against it.

| Meter | What it counts |
| --- | --- |
| `event_types` | Event types, including hidden ones (deleted ones free their place). One a team [gives to each member](teams.md#give-everyone-the-same-event-type) counts once, for the team's owner |
| `bookings_per_month` | New bookings since the 1st of this month, in the owner's timezone, that are confirmed or still waiting for approval, plus ones the owner later cancelled. Bookings declined, or cancelled by the guest, don't count |
| `calendars` | Connected calendar accounts (Google, Outlook and CalDAV). Reconnecting one is always allowed |
| `workflows` | [Emails of your own](workflows.md) that are turned on |
| `routing_forms` | [Forms](routing-forms.md) that are open. A plan with 0 has none |

An owner's [own web address](own-address.md) isn't a meter either. A plan has it when its limits list `custom_domains` as 1 or more, and a plan that doesn't list it doesn't have it. An address already live keeps working on a plan without it, and can't be added again once removed.

[Text reminders](texts.md) work the same way. A plan has them when its limits list `text_reminders` as 1 or more. The texts go through the owner's own Twilio account, so there's no meter for them here. An owner whose plan stops including them keeps their setup, and no texts are sent until it does again.

[Teams](teams.md) aren't a meter here. The account service decides whether a plan comes with a team and how many seats it has, and refuses an invite when none is free.

- A meter the plan doesn't list is 0: the plan has none of it. A meter at 1,000,000,000 or more has no limit, and no number is shown for it. So a plan has to list every meter it gives, unlimited ones too.
- Going over a limit stops only the next new thing, except for event types, which pause (see below). Bookings already made, moving them and cancelling them always work.
- When an owner's monthly bookings are full, guests see that the owner can't take new bookings right now, and the owner sees it in Settings.
- Owners are warned at four in five of their monthly bookings, and again when they're all used. Both show on Today and Bookings, in `get_plan`, and as one email each a month when this server sends emails. A new limit starts the warnings over.
- If the account service can't be reached, the last plan it gave stands until it answers again. With no plan ever given, there are no limits, so a guest isn't turned away by a short outage.
- A deleted account is removed by the account service's delete call, not by the plan check.
- A failed check is retried after a minute, not on every request.
- `get_plan` and Settings show the plan, what's used and where to upgrade.

## Paused event types

When a plan allows fewer event types than the owner has, such as after moving to a smaller plan, the extra ones pause. Nothing is deleted.

- The ones the owner chose to keep stay live, the latest choice first, then their oldest. Hidden ones count. One given by a team never pauses.
- A paused one is left off the owner's page and takes no new bookings from its link, single-use links, group sessions, polls or the owner's AI. Guests see that the owner can't take new bookings right now.
- Its bookings can still be moved and cancelled.
- The owner chooses with **Keep this one live** in Event types, or `update_event_type` with `keep_live`. If the plan is full, another one pauses instead.
- `list_event_types` marks them with `paused`, and `get_plan` counts them.
- They all come back by themselves when the plan allows more. After **See plans**, coming back to the app checks the plan again at once, and `get_plan` with `refresh` does the same. It asks the account service at most every 30 seconds.

## Self-hosting

A self-hosted copy has no account service (`ACCOUNT_URL` unset), so it has no plans and no limits, and nothing pauses. Every server, hosted or not, takes up to 5 calendar accounts an owner and checks up to 20 of their calendars, so looking up open times stays quick.
