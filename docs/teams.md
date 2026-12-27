# Teams

Bring in the people you work with, and share one booking link between you. Everyone keeps their own account, hours, calendars and bookings.

## Make a team

1. Open **Team** and choose **New team**.
2. Choose **Invite**, pick a role, and add their email.
3. They open the link, sign in or make an account, and press **Join the team**.

A link adds one person and works for 7 days. **Stop** an open invite and its link no longer works. Inviting the same address again makes a new link and stops the old one.

On a self-hosted server the email is optional. You get a link to pass on, and if the server sends email it goes to their address too. The link isn't tied to that address, so anyone who has it can join. Someone new needs to be able to make an account on your server, as set by `SIGNUP` and `ALLOWED_EMAILS` in [Self-hosting](self-hosting.md#settings).

## Share one link

1. Open **Event types** and choose **New team event type**.
2. Choose how a host is picked, then pick who hosts it, up to 10 people.
3. Save it, then copy the link.

| Choice | What happens |
| --- | --- |
| Pick a free host | Guests see every time at least one host is free. Each booking goes to whoever has the fewest from this team this month. On a tie, the first person in your list gets it. If they were just booked, the next free host takes it |
| Everyone must be free | Guests only see times that suit every host. The first person in your list holds the meeting, and the others join it |

Each booking belongs to its host. It goes on their calendar, uses their Zoom or Google Meet, and counts towards their plan's monthly bookings. The event type itself counts towards the team owner's plan. People who join see the meeting in their own bookings and get an email.

Hosts need an account here, and need to have connected Google Calendar, Zoom or Outlook if the meeting happens there. A host whose calendar can't be checked is left out until it can be, and if everyone must be free, no times are shown.

Your links look like `/team/studio-one/intro`, made from the team's name. An admin can change the address on the **Event types** screen. Links to the old address stop working, and nobody else can take it for 90 days.

A limit on bookings per day counts each host on their own. The limits per week and per month do too. Team event types take one guest per time. They can't be used in single-use links, polls or forms.

Someone who leaves the team stops hosting right away and keeps the bookings they already have. On the hosted app a change made on the team page can take a minute to show.

## Give everyone the same event type

An admin can set up one event type, such as a 30 minute product demo, and give it to each member. Everyone gets their own copy on their own page, with their own link, hours, calendar and guests.

1. Open **Event types** and choose **New team event type**.
2. Choose **Each gets their own** and pick who gets it, up to 50 people.
3. Tick what members can't change, then save.

- **What you tick** follows every change you make, on everyone's copy at once. Title and length start ticked.
- **The rest** is copied once, when you give it. After that it's theirs to change. If you tick something later, everyone's copy goes back to yours.
- Members always choose their own link, their own calendar for new bookings, and whether it shows on their page. If someone already uses the link, theirs gets a number, such as `demo-2`.
- Someone who hasn't connected what it needs, such as Zoom, gets it hidden. You both see what's missing. Once they've connected it, they can show it on their page.
- Members can't delete their copy. Taking someone off the list, removing them from the team or deleting the event type takes copies back, and bookings already made stay.
- It counts once towards the team owner's plan, and copies don't count towards members' plans. Bookings count towards the plan of the member who has them.

## Change a team booking

The host can move, cancel, approve or decline their bookings, and so can any admin. Admins see them all under **Bookings** by choosing the team at the top. The host is told by email when an admin changes something. Private notes stay with the host who wrote them, and nobody else can read them.

When a booking moves, its host keeps it if they're free. If they aren't and the event type picks a free host, the next free host takes it over. The guest is told who they're meeting now, the new host gets the calendar event and meeting link, and the old host hears that someone else has it. When everyone has to be free, it only moves to a time that suits them all.

## Suspend someone

An admin can suspend a member from the menu beside their name on the **Team** screen. It covers their work for the team and nothing else.

- They stop hosting shared links, and event types the team gave them stop taking bookings.
- They can't see the team's people, event types or bookings, or change anything in it. They can still leave.
- Bookings they already have stay with them, team ones too. An admin can move or cancel those.
- Their account, their own page and links, their guests and how they sign in aren't touched.

**Bring back** puts everything back as it was. Invites a suspended admin made stop working for good.

## See what changed

Admins can open **Activity** from the menu beside the team's name. It lists changes to the team, its event types and its bookings, with who made each one and when. When someone's AI made it, the name of its token shows too. Choose one person to see only their changes, or download it all as a CSV.

- What people do in their own accounts isn't there, and nor are changes guests make.
- It never holds a guest's name, email or answers.
- Changes are kept for a year. Someone who deletes their account shows as **A deleted account**.

## Set team rules

Admins can open **Rules** from the menu beside the team's name. They cover the team's work and never anyone's own event types or bookings.

**Only meet in places you choose** limits the meeting place, such as Zoom only. It covers shared links and event types you give to members. Ones already set elsewhere are listed when you save, and keep working until their place is changed.

**Delete old guest details** is off until you turn it on. Choose how many days after a meeting, from 30, then type the number again to confirm.

- It covers meetings booked through the team's shared links, for every host. Bookings on members' own pages are never touched, even for an event type the team gave them.
- The guest's name, email, answers and private link go, and so do the host's private notes. The booking stays as "Deleted guest", so reports still add up.
- It's checked every few minutes, and nothing deleted can be brought back.
- It still holds for bookings already made if the team is deleted, or its owner deletes their account.
- Copies in hosts' calendars, inboxes and Zoom stay, so delete those by hand if you need to. Webhooks of the host hear `guest_deleted`.
- Everyone in the team sees the number of days on the **Team** screen.

## See who hosted what

**Bookings report**, in the same menu, counts the bookings each person hosted through shared links in the last 30, 90 or 365 days, with cancelled ones and no-shows. Download it as a CSV. A meeting that several people host counts for each of them, and once for the whole team. Bookings on members' own pages aren't counted.

## Roles

| Role | What it allows |
| --- | --- |
| Admin | Invite, suspend and remove people, see activity and the bookings report, set rules, change roles, make and change shared links, and change any team booking |
| Member | Host shared links, book them for a guest, and leave the team |
| View only | Look at the team, and leave it |

Whoever makes a team owns it. The owner is always an admin and can't be removed. Only the owner can suspend or remove another admin, or change their role. An admin who leaves, is removed or gets another role can't come back with an invite they made, as those stop too.

Leaving a team changes nothing about someone's own event types and bookings. Copies the team gave them go.

## On the hosted app

Teams come from the store's account service, so the same team is there in every app. It checks roles, plans and seats, and it sends the invite emails.

- A team needs a plan that comes with one. Each person takes a seat, and so does each open invite.
- **Seats and billing** opens the team page, where seats are bought.
- Suspending only covers this app. Someone who is an admin can still change the team on the team page, so change their role too.
- Changes made on the team page aren't in **Activity**.
- A team can't be renamed or deleted from this app yet.

## On a self-hosted server

Teams have no limit on people. The owner can rename or delete a team. Someone whose team still has other people in it removes them or deletes the team before deleting their own account.

## With your AI

Your AI can do all of this with the team tools in [MCP tools](mcp.md). It asks you before inviting, suspending or removing anyone, changing a role or the rules, joining or deleting a team.
