# Polls

Meeting a group? Offer a few times, let each person say which ones work, then book the best one for everybody in one go.

## Make a poll

Open **Bookings > Polls** and choose **New poll**. Pick an event type, which sets the length and the place, then 2 to 10 of its open times, all within 60 days of each other. Copy the link and send it to your group yourself. Nothing is emailed to them.

People can answer until the last time passes. Set **Answer by** to stop sooner. You can still book a time after that.

Event types that have required questions or have you phoning the guest can't be used, since a poll only asks for a name and email.

The times aren't held. If one gets booked, or your calendar fills up, the poll shows it as no longer free and nobody can pick it. What people already said about it stays. Use **Change times** to add new ones.

## Answering

Each time gets one of three answers, "Works", "If needed" or "Doesn't work". Times show in each person's own timezone. Everyone sees how many people can make each time. Only you see who.

After answering, each person gets a private link to change their answer. It isn't emailed, so they need to keep it. Answering again from the main link counts as a second answer. A poll takes up to 30 answers.

Anyone with the link can answer under any name or email, so check the list before you invite people.

## Book a time

**See answers** shows everyone against every time, with the best one picked out. Choose a time, untick anyone you don't want to invite, then press the **Book** button. Calvio checks your calendar again first. If the time has gone, nothing is booked and the poll stays open.

Everyone shares one meeting and one calendar event. Each person gets the usual booking email and their own link to see it or cancel their place. They can't move it, since others are coming too. If the same email answered twice, it's invited once.

Each person counts as one booking towards your plan and the daily limit. If they don't all fit, nobody is booked and you're told why.

With emails off, you get each person's link to pass on after you book.

## What's kept

Names, emails and answers are deleted 30 days after the poll is booked or closed. The bookings stay. Polls are part of your data export, and deleting your account removes them.

## With your AI

Ask "offer the team three times next week for a one hour chat" and your AI makes the poll and gives you the link. It uses `create_poll`, `list_polls`, `get_poll`, `update_poll`, `close_poll` and `confirm_poll`. Before it books or closes a poll it shows you the time and everyone who'd be invited, and waits for your yes. See [Connect your AI](mcp.md).
