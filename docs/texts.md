# Text reminders

Send guests a short text before a meeting, next to the email. It's for people who miss emails. A guest only gets one if they give a mobile number and tick the box when they book.

Texts go through your own [Twilio](https://www.twilio.com) account. Twilio bills you for each text, and the texts come from your Twilio number. This is on the hosted app when your plan includes it, and on a server you host yourself when it has a `TOKEN_KEY` ([self-hosting](self-hosting.md)).

## What you need

- A Twilio account, with its Account SID and Auth Token.
- A Twilio number that can send texts, or a Messaging Service.
- For some countries, your number or sender registered with Twilio before texts are let through. In the United States that means registering your business and what you send. Twilio's console walks you through it. This is yours to do, and texts to those countries fail until it's done.

## Set it up

1. Open **Settings** and find **Text reminders**. Paste your Account SID and Auth Token, type the number texts come from, and choose **Connect Twilio**. We check them with Twilio, and keep the token encrypted.
2. Under **Countries texts can go to**, add the calling codes you want, such as `+1, +44`. None are on to start with, so nothing is sent until you choose.
3. Copy the address under **Where Twilio sends replies**. In Twilio, open your number and paste it under **A message comes in**, as a webhook using HTTP POST. If you use a Messaging Service, paste it as the service's incoming request URL. This is how a guest's STOP reaches Calvio.
4. Choose **Add a text reminder**, say how long before the meeting it goes, and write it.

## What guests see

Event types with a text reminder show one more field on the booking form, a mobile number, with a box that starts unticked. The words by the box carry your name, say that message and data rates may apply, and say that replying STOP ends them. A guest who leaves it alone books as before and gets no text. We keep the time they ticked it and the exact words they agreed to.

Numbers are written with their country code, such as `+14155550123`. A number in a country you haven't turned on is refused with a note to clear it.

Team event types don't ask for a number yet.

## Writing the text

A text is one line of up to 300 characters. You can add the guest's name, the event type, the start, your name and the guest's private link to move or cancel. `Reply STOP to end texts.` is added at the end for you.

Phones split long texts, and Twilio charges for each part. A part holds about 160 plain characters, or about 70 once the text has an emoji or a letter outside the basic set. When you save, you see how many parts a usual one takes. Keep it short.

## When it's sent

- Only between 8 in the morning and 9 at night in the guest's time zone. One that would land at night goes the evening before, never later.
- One reminder is one text. If Twilio's answer is lost, we ask Twilio whether it has the text before trying again.
- A moved booking gets its text for the new time. A cancelled one gets none.
- Not once the meeting has started.

## Stop

A guest who replies STOP gets no more texts from you. It's recorded as soon as Twilio tells us, and holds until they reply START or tick the box on a new booking. Twilio also blocks the number on its side.

## Your limit

**Most in a month** is the most texts sent in a calendar month. It starts at 200. When it's reached, texts stop until next month and you get one email saying so. Your guests' emails carry on. Raise it in Settings at any time. Each part of a long text is charged by Twilio but counts once here.

## Seeing what arrived

A booking shows **Text sent**, **Text delivered** or **Text not delivered** once its reminder has gone. Delivered means it reached the phone's network.

## What's kept

The guest's number, when they agreed and the words they agreed to, each text and whether it arrived, and numbers that said stop. [Deleting a guest's data](guest-data.md) removes all of it. Disconnecting Twilio deletes your key and stops texts. Your export has the rest, never the key.

## Not included

Marketing texts, two-way chat and other messaging apps. A reply other than STOP or START isn't shown in Calvio. It's in your Twilio account.

## With your AI

`get_text_setup`, `connect_twilio`, `set_text_setup` and `disconnect_twilio` do what the Settings card does, except that `connect_twilio` only gives an assistant the link to it, so your Auth Token never passes through a chat. `add_workflow` with `channel` set to `text` adds a text reminder, and asks first. See [MCP tools](mcp.md).
