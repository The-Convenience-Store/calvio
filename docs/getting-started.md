# Getting started

Calvio gives you a page where people pick a time to meet you. You set what can be booked and when. Guests book without an account.

Open your dashboard in a browser or in the desktop app, and sign in with your email, Google or GitHub. On a server you host yourself, the first visit makes your account with an email and a password. It asks for the server's setup code too, unless the server runs on your own computer. After that, sign in with your email and password or another way you've added.

The first time you sign in, your link is ready to copy. Guests can book a 30 minute meeting, Monday to Friday 9 to 5, in the timezone of your device. Choose **Change** to set other hours. You can connect Google Calendar on the same page, or go straight to **Today**. The steps below change any of this later. If your page is already set up in another tool, see [moving from another booking tool](moving.md).

## 1. Set up your profile

Open **Settings**.

- **Name** is what guests see.
- **Email** is where booking emails to you go.
- **Handle** starts every booking link, like `your-address/sam`. If you change it later, old links keep working.
- **Upload photo** adds your photo, and **Welcome message** adds a note. Both show on your booking pages and are optional.
- **Timezone** is the one your working hours are in.
- **Time format** switches between 12 and 24 hour times on your pages.
- **Guest reminders** email guests 24 hours and 1 hour before. Turn either off here.

Choose **Save settings**.

## 2. Set your working hours

Open **Hours**.

1. Under **Weekly hours**, add the hours you take meetings on each day. A day with no hours can't be booked.
2. Choose **Save hours**.

For a holiday or a day with different hours, use **Days off and special hours**. Choose **Add a date**, pick the date, then choose **Day off** or **Different hours**, and **Save date**. Bookings you already have on that date stay, and the app tells you about any that now fall outside your hours.

### Connect your calendars

On the same screen, under **Calendars**, choose **Add calendar**. You can connect up to 5 accounts of any kind, such as a work and a personal Google account. Busy times on all of them block bookings.

- **Google Calendar.** Sign in to Google. Bookings can then use Google Meet, and Google sends the guest an invite. Your main calendar is used at first.
- **Outlook.** Sign in with your Microsoft work, school or personal account. Microsoft sends the guest the invite, and the updates when a booking moves or is cancelled.
- **iCloud or other CalDAV.** Fastmail, Nextcloud and most other calendars speak CalDAV. Enter the server's address, your username and an app password, which is stored encrypted. The address must start with `https://` and use a public name, not an IP address. On the hosted app it can't name a port either. For iCloud, the address is `https://caldav.icloud.com`. Use your Apple ID email, and an app-specific password made at account.apple.com. For other services, look for "CalDAV" in their help pages. Every calendar found is checked for busy times at first.

If a kind isn't in the menu, the server isn't set up for it yet. See [self-hosting](self-hosting.md).

**Choose calendars** picks which of an account's calendars are checked, and the one its bookings go on. Up to 20 calendars can be checked across all your accounts. For Google, enter calendar IDs, which are in Google Calendar settings under **Integrate calendar**.

#### Where new bookings go

The account marked **Gets new bookings** gets them. **Make default** on another account changes it. An event type can have its own calendar with **Add new bookings to**, so sales calls can go to work and coaching to personal. Google Meet bookings always go to a Google account and Microsoft Teams ones to Outlook, since only they can make the link.

A booking stays on the account it was added to, so moving or cancelling it works after you change the default. If the chosen calendar can't take a booking, it goes on the next account that can.

#### Reconnecting

If an account stops letting the app in, for example after you change its password, it shows **Reconnect needed**. Guests see a short message instead of times until you reconnect or disconnect it, so nobody books over plans we can't see. Reconnecting the same account keeps the calendars you chose. Signing in to a different one adds it as another account.

## 3. Create an event type

An event type is a kind of meeting people can book, like a 30 minute intro call.

This covers your own event types. Team event types, and ones an admin gives you, keep one **Length in minutes** and one **Location**.

1. Open **Event types** and choose **New event type**.
2. Give it a **Title**. Under **Length**, tick every length you offer, or choose **Another length** (5 to 480 minutes, up to 8). With several, guests pick one when they book. The **Link** fills itself in from the title, and you can change it.
3. Add a **Description** if you like. Guests see it on the booking page.
4. Under **Where you meet**, tick every place that works. Guests pick one when they book.
   - **Google Meet** makes a Meet link for each booking. It needs Google Calendar connected.
   - **Microsoft Teams** makes a Teams meeting for each booking, and the link is in the guest's invite. It needs Outlook connected with a work or school account. Personal Outlook accounts can't make Teams meetings.
   - **Zoom** makes a Zoom meeting for each booking, moves it when the booking moves and deletes it when it's cancelled. Connect Zoom first in **Settings**.
   - **Phone call**: **I call the guest**, or **The guest calls me** with **Your phone number**.
   - **In person** has **Area**, which guests see before they book, and **Address**, which only booked guests see.
   - **Your own link**: the **Meeting link**. Guests get it once they book.
   - A place whose account is no longer connected isn't offered to guests.
5. Under **Booking questions**, add anything else you want guests to answer. Name and email are always asked. Choose **Add a question**. The **Answer type** **Pick several** lets guests tick all that fit. Give its **Choices**, one per line, at least two.
6. Under **Booking limits**, you can keep free time before and after meetings, ask for notice, limit how far ahead people can book, and cap bookings per day. Add **Bookings per week** (weeks start on Monday) and **Bookings per month** (calendar months). Empty means no limit. The booking page tells guests when a week or a month is full.
7. Under **Late changes**, **Guests can cancel or move until** is **Any time before**, or **A number of hours before** (1 to 720). The booking page says so before they book. After that, only you can cancel or move it. **Guests can move a booking** is **As often as they like**, or **A number of times** (1 to 10). Your own moves don't count, and guests can always cancel before the time above. A change to these settings doesn't touch bookings already made.
8. Under **Who can book**, set **Guests per time** for a workshop or class that several people book into. Each guest gets their own confirmation and link, and they share one calendar event and meeting. Group bookings can't be moved, so guests cancel and book again. With more than one in **Guests per time**, the event type has one length and one place. Turn on **Hide from your page** to keep it off your public page. Its link still works. Turn on **Approve each booking** to screen guests first. Their bookings then wait for you as requests. **Guests can add others** lets a guest add up to 10 colleagues by email, who hear when the meeting is booked, moved or cancelled. It's on unless you turn it off, needs a server that sends emails, and doesn't work for phone calls or group bookings.
9. Choose **Create event type**.

## 4. Share your link

Choose **Copy link** next to an event type and send it to anyone. To show all your event types at once, share your handle page, like `your-address/sam`.

Guests pick a day and a time, add their details and book. They see times in their own timezone. After booking, they get a private link to move or cancel. If you set **Late changes**, the link lets them move or cancel only until then. After that it tells them to write to you, and shows your email. When you approve each booking, guests can't move one themselves. They cancel it and ask for another time, so you approve every time you meet.

To let someone book just once, open the **⋯** menu on an event type and choose **Copy a single-use link**. The link works for one booking, then says it has been used. It never shows the event type's own link, so it suits hidden event types. Your links are listed under **Single-use links**, where you can copy or revoke them. If the browser won't copy a new link for you, as Safari and the Mac app sometimes don't, the link is still made and waits in that list.

## 5. Manage bookings

Open **Bookings** to see what's coming up, grouped by day. Each booking shows the guest, their answers and where you're meeting. Group bookings also show how many places are taken.

- **Join meeting** opens the meeting link.
- **Move** moves the booking to another time. Pick a new day on the calendar, then one of its open times, and choose **Move booking**.
- **Cancel booking** asks first, then cancels it and takes it off both calendars.

Requests show in **Upcoming** as **Waiting for you**. Each one holds its time until you answer.

- **Approve** books it like any other booking, with the calendar invite and emails.
- **Decline** asks first, lets you add a reason the guest sees, and frees the time.

A request nobody answers is declined by itself when its time comes, and the guest is told.

Cancelled bookings and declined requests move to the **Cancelled** tab. When a guest cancels, it shows their reason, if they gave one.

If emails are on for your server, you and your guest get an email whenever a booking is made, moved or cancelled. The guest's email has their link to move or cancel. If **Settings** says emails are off, see [self-hosting](self-hosting.md).

### Block a guest

- On a booking, choose **Block guest**. Pick only their email address, or everyone at their domain, then **Block**.
- Or open **Settings**, and under **Blocked guests** type an email or a domain and choose **Block**. **Unblock** lets them book again.
- They aren't told. Trying to book, they read that the booking couldn't be made and to contact you another way. Bookings already made stay.

## Your own emails

Under **Your own emails** in **Settings** you can write reminders, follow-ups and no-show emails in your own words. See [your own emails](workflows.md).

## Your website

To let guests book on your own site, choose **Add to your site** on an event type, or in **Settings** for your whole page. Copy the code into your site. See [adding booking to your website](embed.md) for the three styles.

## Webhooks

To tell your own tools when bookings change, open **Settings** and add an address under **Webhooks**. Pick which changes it hears about. Copy the signing secret when it's shown, since it won't be shown again. Each webhook lists its recent deliveries. See [webhooks](webhooks.md) for what's sent and how to check it.

## Your data

Open **Settings** and choose **Download your data** for a JSON file with your profile, event types, hours, days off and every booking. Secrets like tokens and calendar keys are left out.

**Delete account** closes your account for good. Your booking pages close first, so nobody books mid-way. Upcoming bookings are cancelled and each guest gets an email. Your calendar is disconnected, your agent tokens stop working, and everything else is removed. Nobody else can take your link for 30 days, so old links don't lead to someone new.

## Let your AI do it

Your own AI assistant can do almost everything above too. It can't connect accounts for you or change how you sign in. See [MCP](mcp.md).
