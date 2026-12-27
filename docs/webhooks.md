# Webhooks

A webhook tells your own tools when a booking changes. Add one in **Settings** under **Webhooks**, or ask your AI with `add_webhook`.

Using Zapier? You don't need to copy addresses. See [Zapier](zapier.md). Your AI's `list_webhooks` shows the ones your Zaps turned on too, marked `zapier`.

## Events

Pick any of these for each webhook. New webhooks get all of them. A webhook you already have keeps the events it was made with.

| Event | When |
| --- | --- |
| `booked` | A booking is confirmed, including when you approve a request |
| `requested` | A guest asks to book an event type that needs your approval |
| `declined` | You decline a request, or it lapses unanswered |
| `rescheduled` | A booking moves to a new time |
| `cancelled` | You or the guest cancel |
| `email_failed` | The email telling a guest their meeting time didn't arrive |
| `no_show` | You mark that a guest didn't come |
| `form_submitted` | A visitor fills in one of your [forms](routing-forms.md) |
| `guest_deleted` | You deleted a guest's data, or your team's rules did. Delete your copies of those bookings too |

## What we send

Each call is a `POST` with a JSON body.

```json
{
  "id": "whd_…",
  "event": "booked",
  "created_at": "2027-01-04T09:12:00.000Z",
  "booking": {
    "id": "bk_…",
    "status": "confirmed",
    "start": "2027-01-05T04:30:00.000Z",
    "end": "2027-01-05T05:00:00.000Z",
    "event_type": { "id": "et_…", "slug": "intro", "title": "Intro call" },
    "guest": { "name": "Sam Lee", "email": "sam@example.com", "timezone": "Europe/London" },
    "answers": [{ "question": "What would you like to talk about?", "answer": "Onboarding" }],
    "location": { "kind": "google_meet" },
    "meeting_url": "https://meet.google.com/…",
    "cancelled_by": null,
    "cancel_reason": null,
    "created_at": "2027-01-04T09:12:00.000Z"
  }
}
```

`cancelled_by` is `owner`, `guest`, or `unconfirmed` when the time was [freed because the guest never confirmed](attendance.md#free-the-time-when-nobody-confirms).

A [team's](teams.md) booking also has `team` and `host` inside `booking`. The host's webhooks get the event.

```json
"team": { "id": "t_…", "name": "Studio One" },
"host": { "name": "Ben Carter", "email": "ben@example.com" }
```

When a move hands the booking to another host, `rescheduled` goes to both hosts' webhooks, with the new one as `host`.

A meeting from a [repeating booking](repeating.md) also has `series` inside `booking`. Each meeting sends its own event.

```json
"series": { "id": "run_…", "number": 3, "of": 8 }
```

If the guest came through a link with campaign tags, `booking` also has `utm`, with any of `utm_source`, `utm_medium`, `utm_campaign`, `utm_term` and `utm_content`.

`form_submitted` has no `booking`. It has `form` and `response`, with what the visitor wrote. `outcome` is `event`, `url`, `message` or `disqualified`, and `target` is the event type's id or the page's address.

```json
"form": { "id": "…", "slug": "start", "title": "Tell us about your project" },
"response": {
  "id": "fr_…",
  "answers": [{ "question": "Team size", "answer": "80" }],
  "outcome": "event",
  "target": "…",
  "created_at": "2027-01-04T09:12:00.000Z"
}
```

If they go on to book, `booking` has the same id as `form_response_id`.

The guest's private reschedule and cancel link is never sent.

`guest_deleted` has no `booking`. It has `bookings`, a list of booking ids, and never says who the guest was. See [Guest data](guest-data.md).

## Checking a call came from your server

Every webhook has a signing secret, shown once when you add it. Each call carries three headers.

- `webhook-id` is the delivery's id. The same id can arrive twice if a retry crosses a slow reply, so skip ids you've seen.
- `webhook-timestamp` is when it was sent, in Unix seconds.
- `webhook-signature` is `v1=` followed by the hex HMAC-SHA256 of `timestamp.body`, keyed with your secret.

In Node, for example.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function isGenuine(secret, headers, rawBody) {
  const ts = headers["webhook-timestamp"];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // older than 5 minutes
  const want = "v1=" + createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex");
  const got = headers["webhook-signature"] ?? "";
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
```

Check the body exactly as it arrived, before parsing it.

If your secret leaks, choose **New secret**. The old one stops working at once.

## Retries

Answer with any `2xx` status within 10 seconds. Anything else is tried again after 2, 4, 8, 16 and 32 minutes, then given up. Redirects aren't followed. **Settings** shows each webhook's last 10 deliveries and how they went. Finished deliveries are deleted after 30 days, since they hold guests' details.

Addresses must use `https://` and a public domain name: IP addresses, `localhost`, `*.localhost`, `*.local`, `*.internal`, `*.workers.dev`, addresses with a port, this server's own address and the account service are refused. You can have up to 10 webhooks.
