# Guest languages

Guests can book, move and cancel in their own language. Their emails match.

| Language | Code | State |
| --- | --- | --- |
| English | `en` | On |
| Spanish | `es` | Draft |
| French | `fr` | Draft |
| German | `de` | Draft |
| Portuguese, as in Brazil | `pt` | Draft |

A draft is complete, but nobody who speaks the language has read it yet. Guests don't see it until someone has. On your own server you can turn drafts on anyway, with `GUEST_LANGS` set to codes like `es,de`. See [Self-hosting](self-hosting.md).

## What guests get

- The page follows the guest's browser. A small menu at the bottom changes it.
- The booking remembers the language, so the emails and the page to move or cancel it use the same one.
- Dates and times are written the way the language does. The time zone is always named.
- A link can choose too. Add `?lang=de` to any booking link.

To give every guest the same language, open **Settings** and choose it under **Booking page**. The menu then goes away. The setting shows when there's more than one language.

## What stays as it is

- What you write yourself, such as event titles, questions, your welcome message and your own emails. The dates filled into your own emails follow the guest.
- Your dashboard and the emails you get, which are in English.
- The privacy page and the terms. Links to them say so.
- Pages where someone signs in or joins a team.

## Reading a draft

If you speak one of the languages, read its file in `apps/server/pages/words` from top to bottom. The English sentence is above each translation. Then turn it on with `GUEST_LANGS`, and book, move and cancel a meeting to see the sentences where they belong.

Look for these.

- It sounds like a person wrote it, in short plain sentences without colons.
- The guest is addressed the same way everywhere. Spanish uses tú, French vous, German Sie and Portuguese você.
- Nothing assumes whether the owner or the guest is a man or a woman.
- Buttons are short enough for a phone.

Once every line is read and fixed, take away the draft note at the top of the file, add the code to `READ` in `apps/server/pages/words.ts`, and change its row in the table above.

## Adding a language

1. Copy `apps/server/pages/words/es.ts` to a file named after the language's code, and translate each sentence. Keep the English above it as it is, and keep every gap such as `{name}`. Gaps can go in any order.
2. Add the code and the language's own name to `LANGS`, and its list to `LISTS`, both in `apps/server/pages/words.ts`.
3. Run `npm run typecheck` and `npm test`. They fail when a sentence is missing, or when a gap isn't the same as in English. On a server, a missing sentence shows in English.

Sentences with a number come in two forms, one for 1 and one for the rest. A language that needs more forms, like Polish or Arabic, needs that built first. So does one read from right to left.

## Changing an English sentence

The English sentence is what the code looks up, so change it in `apps/server/pages/words/en.ts`, in each language's file and where the code says it. The type check points to the ones you missed.

## With your AI

`book` takes `guest_lang`. `get_profile` lists the languages there are, and `update_profile` sets one for every guest.
