# Repeating bookings

A guest picks a time once and books it every week, every 2 weeks or every 4 weeks. It suits weekly coaching or a check-in every month.

## Turning it on

1. Open **Event types** and edit one.
2. Under **Repeat bookings**, choose how often guests can book it.
3. Set the most meetings in one go, from 2 to 26.

It isn't offered on event types you approve, ones several guests share, or a team's shared link.

**Days ahead** still applies. If guests can book 30 days ahead, a weekly run reaches about 4 meetings.

## What guests see

- After they pick a time they choose **Just once** or how often, and how many. Every date is listed before they book.
- The time stays the same where you are. A meeting at 10:00 stays at 10:00 when the clocks change.
- When a date isn't open, they pick another time within 3 days or leave it out.
- All the meetings are booked together. If one was taken in the meantime, nothing is booked and they're told which one.
- They get one email with every date and a calendar file. Outlook sends its own invite for each meeting. Reminders come before each meeting as usual.

## Changing it

Each meeting is a booking of its own, so you or your guest can move or cancel one and the others stay. Their private page lists every meeting.

When cancelling, choose just that meeting, or that one and the ones after it. Moving several at once isn't possible yet.

## Limits

Each meeting counts towards your bookings per day and your plan's bookings for the month in which it was booked. A long run makes many calls to your calendar, so a self-hosted copy on Cloudflare's free Workers plan can run out of them. Use the paid Workers plan, or allow fewer meetings.

## With your AI

`book` takes `repeat`, and first lists every date and what isn't open. `list_series` shows the runs you have, and `cancel_series` cancels the rest of one after asking you.
