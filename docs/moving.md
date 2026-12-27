# Moving from another booking tool

If your page is already set up somewhere else, your own AI can bring your event types and hours across in a few minutes. Everything arrives hidden, so you look before guests can book.

Calvio never signs in to your old tool and never asks for its key or password. Your AI reads what you show it, and makes the same things here with the [tools](mcp.md) it already has.

## What comes across

| From your old tool | Here |
| --- | --- |
| Event type name, length, link ending and description | The same |
| Questions with a short answer, a long answer, a phone number or one choice from a list | The same |
| Free time before and after a meeting | The same, up to 240 minutes each |
| Notice needed before a meeting | The same, up to 30 days |
| How far ahead people can book, and the most bookings in a day | The same |
| Where the meeting happens | Google Meet, Zoom, Teams, a phone call, an address or your own link |
| Weekly hours and timezone | The same, only when you say so |
| Days off and special hours on coming dates | The same, only when you say so |

## What doesn't

- Meetings already booked. They stay in your old tool, and its links and reminders keep running until those meetings are over. Once your [calendar is connected](getting-started.md#connect-your-calendars) here, those times are busy and can't be booked twice.
- Past meetings, payments and your guests' details.
- Questions that take more than one choice. Your AI names each one, and you decide whether to make it one choice or a long answer.
- An event type with several lengths to choose from. Pick one length, or make one event type for each.
- Limits by week or month, and meeting apps we don't have. Your AI names these too.
- Prices. Calvio doesn't take payments from guests.

## How to do it

1. [Connect your AI](mcp.md) to Calvio.
2. Show your AI what you have now. If it already has a connection to your old tool that you set up yourself, it can read from there. Otherwise open each event type and your hours in the old tool, and paste the settings or a screenshot into the chat. Check your old tool's terms if you're not sure what they allow.
3. Paste the request below.
4. Read the list your AI shows you. Take out anything you don't want, then say yes.
5. Open **Event types** in your dashboard. Each new one is marked **Hidden**. Open it, check it, and turn **Hidden** off under **Who can book** when it's right.

```text
Move my booking setup into Calvio from what I've shown you.

First call list_event_types and get_availability, and leave out anything that's already here with the same link ending.

Before you change anything, show me one list with every event type you found, what will be the same, what will differ, and what can't come across and why. Name every question kind, location or limit Calvio doesn't have. Don't drop one quietly.

When I say yes, create each event type with hidden true. If one fails, tell me which and why, and carry on with the rest.

Don't touch my weekly hours or dates unless I ask. If I do, show me the hours I have now next to the new ones first.

Don't ask me for a password or key for my old tool.
```

## Doing it again

Run the same request later and your AI offers only what isn't here yet, because it reads your event types first. Nothing is made twice.

## If your plan is full

Hidden event types count towards your [plan](plans.md). Once it's full, the next one isn't made, and your AI tells you which ones didn't fit.
