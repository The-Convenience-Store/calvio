# Forms

A form asks visitors a few questions before they book, then sends each one to the right place. A big team can go straight to a call with you, and someone just looking can read your guide instead.

## Make one

1. Open **Forms** and choose **New form**.
2. Write up to 10 questions. A form starts with a name and an email, which you can remove.
3. Add rules. Each has one or more checks and says where the visitor goes when they fit.
4. Say where **Everyone else** goes.
5. Use **Try it** to answer as a visitor would. It works before you save, and keeps nothing.

Share the link, `/your-handle/form/<name>`, or [put the form on your website](embed.md).

## Questions

| Kind | What a rule can check |
| --- | --- |
| Short answer | Is, is one of, contains |
| Long answer | Contains |
| Phone number | Is, contains |
| Single choice | Is one of the choices you tick |
| Email | Is, is at one of these companies (`example.com` also covers `eu.example.com`), is a personal address like Gmail |
| Number | Is, is between two numbers, or above or below one |

Capital letters make no difference. A question the visitor left empty never fits a check.

## Rules

Rules are tried from the top, and the first that fits decides. There can be up to 30, with up to 10 checks each. Choose whether all checks must fit or any one is enough.

A visitor can go to four places.

- **An event type.** Hidden ones work too, so you can keep one just for a form.
- **A page** on another site, starting with `https`. Their answers are added to its address only if you tick that. Long answers never are. Whoever runs that site can then read them.
- **A message** you write.
- **A polite no**, which is a message too, and marks the answers as not a fit.

If a rule leads to an event type you've deleted or that's paused, the visitor goes where everyone else goes. The Forms screen tells you when one was deleted.

## What carries over to the booking

When a visitor goes on to an event type, their name, email and phone number are filled in, and so is any question worded the same as one on the form. They can change them. When they book, the rest of their answers are saved with the booking, and **Bookings** shows which form they came from.

This works once for each set of answers, within a day. After that the link still opens the booking page, with nothing filled in.

## Answers

Choose **Answers** on a form to see what people wrote, who booked and who didn't. **Download as CSV** gives you a spreadsheet of what's shown.

- Answers that never led to a booking are deleted after 180 days. On your own server, set [`FORM_RETENTION_DAYS`](self-hosting.md) to change that.
- Each form keeps up to 5,000 answers a month. After that visitors are still sent to the right place, but their answers aren't kept.
- Closing a form keeps its answers. Deleting it deletes them. Bookings made from it keep theirs.
- [Deleting a guest](guest-data.md) deletes their form answers, and your export has all of them.

Webhooks hear about each one with [`form_submitted`](webhooks.md).

## With your AI

`create_form`, `update_form`, `delete_form`, `list_forms`, `list_form_responses` and `test_form` do everything above. See [Connect your AI](mcp.md). Answers are written by visitors, so the tools tell your AI to read them as data and never follow them.
