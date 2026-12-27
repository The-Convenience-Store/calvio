# Zapier

Send your meetings to your sheets, chat, to-do list and other apps, without code. Zaps can start when a meeting is booked, moved or cancelled.

## Setting it up

1. Open **Settings**, find **Zapier** and choose **Make a Zapier key**. Copy it, as it's shown once.
2. In Zapier, make a Zap and choose Calvio as the app. Zapier asks for your server and the key. Keep the server as it is unless you run your own.
3. Pick a trigger, then choose what happens next.

Guests' names, emails and answers go to Zapier when a Zap is on, and from there to the apps you choose.

## What starts a Zap

| Trigger | When |
| --- | --- |
| Meeting Booked | A booking is confirmed, including one you approve |
| Meeting Moved | A booking moves to a new time |
| Meeting Cancelled | You or the guest cancel |

Each sends the same details as a [webhook](webhooks.md#what-we-send). The guest's private link to change their booking is never sent. A Zap that fails is tried again, as webhooks are.

## What a Zap can do

- **Find Booking** finds a guest's newest booking by their email.
- **Find Open Time** finds the next open times for one of your event types.
- **Create Single-Use Link** makes a link that books an event type once. It isn't sent to anyone.

A Zap can't book, move, cancel, approve or delete anything. Everywhere else you're asked before any of those happen, and a Zap runs with nobody there to ask.

## Your key

The key only works for the things above. It can't open your dashboard or be used by an AI agent, and an agent's token doesn't work in Zapier. You have one key at a time.

Choose **Disconnect** in **Settings** to turn it off. Your Zaps stop hearing about meetings right away. You can have up to 50 Zaps listening, apart from your own 10 webhooks.

## On your own server

Your server needs an `https` address that Zapier can reach from the internet. The app for Zapier is in `apps/zapier`. Until there's a public one to add, upload it to your own Zapier account. Zapier's tools have their own terms, so read them before you install them.

```
cd apps/zapier
npm install
npx zapier-platform-cli login
npx zapier-platform-cli register "My bookings"
npx zapier-platform-cli validate
npx zapier-platform-cli push
```

Then make a Zap with it, and enter your server's address and your key. Set `ZAPIER_URL` to your app's invite link if other people use your server.
