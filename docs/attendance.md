# Attendance

Know who's really coming. You're warned when a guest's email doesn't arrive, and you can ask guests to confirm.

## When a guest's email doesn't arrive

This covers the email that tells a guest their meeting time, sent when a booking is made or moved. If it bounces, is blocked or can't be sent after several tries, you get

- an email, once for each meeting time
- a mark on the booking, in **Bookings** and on **Today** when it's your next meeting
- an `email_failed` call to your [webhooks](webhooks.md)

Check the address for a typo, or reach the guest another way. To send the details to a different address, cancel and book again.

If Google Calendar or Outlook holds the booking, that calendar sends its own invite too. We can't see whether that one arrived.

## What each booking says

| In **Bookings** | Over MCP, `email_delivery` | Meaning |
| --- | --- | --- |
| Email delivered | `delivered` | The guest's mail server took the email. It can still be in their spam folder, and it doesn't mean they read it. |
| Email delayed | `delayed` | Their mail server hasn't taken it yet. It's still being tried. |
| Email didn't arrive | `bounced`, `blocked` or `failed` | The guest wasn't told by email. |
| Email marked as spam | `complained` | It arrived, and the guest marked it as spam. |
| Nothing | `null` | Nothing is known. |

Ask your AI "did everyone I'm meeting this week get their email?" and it reads the same results.

## Ask guests to confirm

Open an event type and choose a time under **Ask guests to confirm**, or ask your AI to set `confirm_hours` to anything from 2 to 72. It's off until you turn it on. 24 hours suits most meetings.

- Guests get an email at that time. It opens their booking page, where **Yes, I'm coming** confirms. Opening the page never confirms by itself, because mail scanners open links too.
- Each booking then says **Yet to confirm** or **Coming**. In **Bookings** you can show only the guests yet to confirm.
- If a guest tells you another way, choose **Mark as coming**.
- Moving a booking clears the answer, and the guest is asked again. A guest who picks a new time themselves has confirmed it.
- Someone who books, or whose booking you move, later than the time you chose isn't asked. They've only just picked or been told the time.
- When you ask 23 to 25 hours before, the email takes the place of the 24 hour reminder, so guests get one email.
- In a group session, each guest is asked.

Nothing is cancelled when a guest doesn't answer, unless you [turn that on](#free-the-time-when-nobody-confirms). Your AI can answer "who hasn't confirmed this week?" with `list_bookings` and `unconfirmed`.

Asking needs emails to be on.

## Free the time when nobody confirms

This cancels real meetings, so it's off until you turn it on. Someone whose email sat in spam could lose their meeting.

Under **Ask guests to confirm**, choose when to cancel under **If they don't answer**, or ask your AI to set `release_hours`. It has to be at least 2 hours before the meeting, and at least 2 hours after guests are asked. Asking 24 hours before and cancelling 4 hours before suits most meetings.

1. The booking page tells people before they book.
2. The email that asks a guest to confirm gives the deadline.
3. About 90 minutes before the deadline, you and the guest each get a last notice. Choose **Keep this meeting** on the booking, or ask your AI to use `keep_booking`, and it stays.
4. At the deadline the booking is cancelled, the time opens up, and you're both told.

A meeting is only cancelled when both emails to the guest are known to be delivered, the last one at least an hour before. If we can't be sure, the meeting stays and you get an email.

These are never cancelled

- bookings you made for a guest or from a poll, and ones waiting for your approval
- bookings made before you turned this on
- bookings whose owner has no email address

If the server was down past a deadline, the guest gets a new notice and a new deadline. If that falls less than an hour before the meeting, the meeting stays. In a group session, only the guest who didn't confirm loses their place.

It needs [delivery results](#turning-on-delivery-results).

## Turning on delivery results

The hosted version needs nothing from you. On your own server, connect Resend's delivery results as [self-hosting](self-hosting.md#emails-and-reminders) describes. Without them, you're only warned when Resend refuses an email outright.
