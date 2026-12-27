# Guest data

A guest can ask you to delete what you hold about them. You can find it by their email, see what's there, and delete it for good. Do it in **Settings** under **Your data** with **Delete a guest's data**, or ask your AI.

## How it works

1. Enter the guest's full email. Capital letters don't matter. Only your own bookings are searched.
2. Check what's stored. You see how many bookings, emails, notes, poll answers and filled in forms there are, and any upcoming meetings.
3. Choose **Delete for good**. This can't be undone.

Upcoming meetings with the guest are cancelled first. The guest gets the usual cancellation email, and the time opens up again.

A team can also have this done for its old bookings on its own. See [Team rules](teams.md#set-team-rules).

If a booking is made or removed after you looked, nothing is deleted and you see the new details first.

## What's deleted and what stays

| Where | What happens |
| --- | --- |
| Bookings | The name, email, timezone, answers, place, meeting link, cancel reason and the guest's private link are removed. The booking stays as "Deleted guest" with its time, event type and status, so your numbers still add up |
| Emails to the guest, and to you about them | Deleted. A last cancellation email goes out first |
| Webhook deliveries | Deleted. A last cancellation goes out first |
| Your private notes on those bookings | Deleted |
| Their place on your [waitlists](waitlist.md) | Deleted |
| Poll answers under that email | Deleted |
| [Form](routing-forms.md) answers that give that email or led to one of those bookings | Deleted |
| A record that you did this | The date and how many bookings. Never who it was |

An email typed inside a longer answer, or your own notes about other people, isn't found.

## Calendars and Zoom

| Where | What happens |
| --- | --- |
| Google Calendar and CalDAV | The meeting is deleted. Nobody is emailed about past ones |
| Outlook | Upcoming meetings are deleted. Past ones are listed for you to remove, because Outlook emails guests whenever a meeting is deleted |
| A meeting shared with other guests | Only this guest is taken off. The meeting stays |
| Zoom | The meeting is deleted, unless others share it |

Tick **Keep past meetings in my calendar** to leave past ones where they are. If a calendar can't be reached or isn't connected any more, everything else is still deleted and you get the dates to remove yourself.

## What only you can remove

Some copies are out of reach. After deleting, you see the ones that apply to you.

- Your own inbox, and the guest's inbox and calendar
- Zoom's reports and the service that sends your emails
- Zapier and the apps your [Zaps](zapier.md) send to, if you connected it
- Tools your webhooks send to. Turn on the `guest_deleted` event so they hear about it. See [Webhooks](webhooks.md)
- AI tools you connected

Cloudflare keeps database backups for up to 30 days, or 7 on its free plan. They clear by themselves. If you ever restore one, delete the guest again.

## With your AI

Ask "delete everything we hold about sam@example.com". Your AI uses `find_guest_data` to show you what's there, waits for your yes, then uses `delete_guest_data`. See [Connect your AI](mcp.md).
