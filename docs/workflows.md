# Your own emails

Write your own reminders and follow-ups, for your guest or for yourself. Find them in **Settings** under **Your own emails**, or ask your AI. The usual 24 hour and 1 hour reminders stay as they are.

## When they go out

| When | What happens |
| --- | --- |
| Before the meeting starts | 5 minutes to 30 days before. Someone who books later than that moment doesn't get it, since they've only just read the details |
| After the meeting ends | Right away, or up to 30 days after. Guests you marked as a no-show by then don't get it |
| When you mark a no-show | At once, after you choose **Mark as no-show** on a past booking |

- An email only counts from when you turn it on. Nobody is emailed about a moment that already passed.
- We look for emails to send every 5 minutes, so one can arrive a few minutes after its moment.
- Only confirmed bookings count. If a booking moves, the email follows the new time. If it's cancelled, it isn't sent.
- In a group session there's one email for each guest, including the ones to you.
- Choose all event types, or only some.

## Details we fill in

| Write this | It becomes |
| --- | --- |
| `{guest_name}` | The guest's name |
| `{event}` | The event type's title |
| `{start}` | The day and time it starts, such as Monday, January 4, 2027 at 9:30 AM |
| `{end}` | The time it ends |
| `{timezone}` | The timezone those times are in. The guest's own in emails to them, yours in emails to you |
| `{join_link}` | The video link, or where you're meeting when there isn't one |
| `{manage_link}` | The guest's private page to move or cancel. Only in emails to guests |
| `{owner_name}` | Your name |

Emails are plain text. A subject can have up to 150 characters and a message up to 5,000. Anything else in curly brackets is refused when you save, so a typo never reaches a guest.

For example, three days before.

> Hi {guest_name}, we're meeting on {start}. Please send me your questions by tomorrow.

An hour after.

> Thank you for today, {guest_name}. Reply if anything else comes to mind.

**Send me a test** sends a sample to your own address, with made-up details. You can send 10 an hour.

## Limits

You can have 20 of these, and up to 200 go out in any 24 hours. The rest wait their turn, and Settings says so. A follow-up that has waited 3 days isn't sent. Where anyone can sign up, you first verify the email you sign in with. On the hosted app, [your plan](plans.md) can set how many are turned on. A self-hosted copy has no plan limit.

Emails only go to the person who booked, or to you.

## Without email

A server with no email set up can't save or send these, and Settings says so. **Mark as no-show** still works, and [webhooks](webhooks.md) still hear about it. To turn emails on, see [self-hosting](self-hosting.md). A follow-up adds about one email for each booking, which counts toward your email provider's allowance.
