# Insights

See how your bookings are going, under **Insights** in the dashboard. It's counted from the bookings you already have. Nothing new is collected, and nothing is sent anywhere.

Choose the last 30 days, this month, the last 90 days or your own dates, up to 366 days. You can look at one event type on its own.

| Number | Counts |
| --- | --- |
| Bookings | Confirmed and cancelled bookings, one for each guest. A group session with 4 guests counts 4. |
| Cancelled | Cancelled bookings, split into by you, by guests, and [freed because the guest never confirmed](attendance.md#free-the-time-when-nobody-confirms). A request the guest took back counts here too. |
| Declined | Requests you declined or didn't answer in time. They aren't part of Bookings. |
| No-shows | Guests you marked as no-shows in Bookings, one for each guest. The percentage is out of confirmed bookings whose meeting is over, and shows from 5 of those up. |
| Popular times | When confirmed meetings start, by weekday and hour in your timezone. |
| Event types | Bookings, cancelled and no-shows for each event type. Ones nobody booked show 0, and deleted ones stay while they have bookings in those dates. |

Everything is counted by the day the meeting takes place, not the day it was booked. Dates can be in the future. Requests still waiting for you aren't counted.

Your AI reads the same numbers with `get_insights`. Ask it "which event type do people cancel most?" The answer never holds a guest's name, email or answers.
