// Guests' sentences in German. A draft until someone who speaks it has read every line. See docs/languages.md.
import { words } from "./en.ts";

export const DE = words({
  "and":
    "und",
  "{n} others":
    "{n} weitere",
  "{day}, {start} to {end} ({zone} time)":
    "{day}, {start} bis {end} Uhr (Zeitzone {zone})",
  "Answers":
    "Antworten",
  "Cancel":
    "Absagen",
  "Move or cancel":
    "Verschieben oder absagen",
  "Cancel at {url}":
    "Absagen unter {url}",
  "Move or cancel at {url}":
    "Verschieben oder absagen unter {url}",
  "Join meeting":
    "Am Termin teilnehmen",
  "{event} with {name}":
    "{event} mit {name}",
  "Confirm you're coming":
    "Teilnahme bestätigen",
  "Book again":
    "Erneut buchen",
  "Book a new time":
    "Neuen Termin buchen",
  "Need to change it?":
    "Möchten Sie etwas ändern?",
  "You can cancel from your booking page, then book another time.":
    "Sie können auf Ihrer Buchungsseite absagen und dann einen anderen Termin buchen.",
  "You can move or cancel from your booking page.":
    "Sie können auf Ihrer Buchungsseite verschieben oder absagen.",
  "Sent for {name}. Reply to reach them.":
    "Gesendet für {name}. Antworten Sie einfach auf diese E-Mail.",
  "Reason":
    "Grund",
  "{n} meetings of {event} with {name} are booked":
    "{n} Termine {event} mit {name} sind gebucht",
  "Your meetings are booked":
    "Ihre Termine sind gebucht",
  "You're booked with {name} for {n} meetings.":
    "Sie haben {n} Termine mit {name}.",
  "Open the attached file to add them to your calendar.":
    "Öffnen Sie die angehängte Datei, um sie in Ihren Kalender zu übernehmen.",
  "{n} meetings of {event} with {name} are cancelled":
    "{n} Termine {event} mit {name} sind abgesagt",
  "Your meetings are cancelled":
    "Ihre Termine sind abgesagt",
  "These meetings are cancelled. You can book new times any time.":
    "Diese Termine sind abgesagt. Sie können jederzeit neue buchen.",
  "{name} cancelled these meetings. You can book new times any time.":
    "{name} hat diese Termine abgesagt. Sie können jederzeit neue buchen.",
  "Your calendar":
    "Ihr Kalender",
  "If you added these from our file, take them off your calendar too.":
    "Falls Sie die Termine aus unserer Datei übernommen haben, löschen Sie sie auch aus Ihrem Kalender.",
  "{event} with {name} is booked":
    "{event} mit {name} ist gebucht",
  "Your meeting is booked":
    "Ihr Termin ist gebucht",
  "You're booked with {name}.":
    "Sie haben einen Termin mit {name}.",
  "You asked to book {event} with {name}":
    "Ihre Anfrage für {event} mit {name}",
  "Your request is sent":
    "Ihre Anfrage ist gesendet",
  "{name} will confirm it soon. You'll get an email either way.":
    "{name} meldet sich bald. Sie bekommen in jedem Fall eine E-Mail.",
  "{event} with {name} wasn't confirmed":
    "{event} mit {name} wurde nicht bestätigt",
  "Your request was declined":
    "Ihre Anfrage wurde abgelehnt",
  "{name} can't make this time. You can ask for another time.":
    "{name} kann zu dieser Zeit nicht. Sie können einen anderen Termin anfragen.",
  "{event} with {name} has moved":
    "{event} mit {name} wurde verschoben",
  "Your meeting has moved":
    "Ihr Termin wurde verschoben",
  "Your meeting is at its new time, now with {name}.":
    "Ihr Termin hat eine neue Zeit, jetzt mit {name}.",
  "Your meeting is at its new time.":
    "Ihr Termin hat eine neue Zeit.",
  "{name} moved your meeting to a new time.":
    "{name} hat Ihren Termin verschoben.",
  "{event} with {name} is cancelled":
    "{event} mit {name} ist abgesagt",
  "Your meeting is cancelled":
    "Ihr Termin ist abgesagt",
  "{name} closed their booking account, so your meeting is cancelled.":
    "{name} hat das Buchungskonto geschlossen, daher ist Ihr Termin abgesagt.",
  "We didn't hear from you, so your meeting is cancelled. You can book a new time any time.":
    "Wir haben nichts von Ihnen gehört, daher ist Ihr Termin abgesagt. Sie können jederzeit einen neuen buchen.",
  "Your meeting is cancelled. You can book a new time any time.":
    "Ihr Termin ist abgesagt. Sie können jederzeit einen neuen buchen.",
  "{name} cancelled your meeting. You can book a new time any time.":
    "{name} hat Ihren Termin abgesagt. Sie können jederzeit einen neuen buchen.",
  "Reminder, {event} with {name} is coming up":
    "Erinnerung, {event} mit {name} steht bevor",
  "Your meeting is coming up":
    "Ihr Termin steht bevor",
  "A reminder of your meeting with {name} on {day}.":
    "Wir erinnern Sie an Ihren Termin mit {name} am {day}.",
  "Are you coming to {event} with {name}?":
    "Kommen Sie zu {event} mit {name}?",
  "Are you coming?":
    "Kommen Sie?",
  "Let {name} know you'll be there on {day}.":
    "Geben Sie {name} Bescheid, dass Sie am {day} dabei sind.",
  "If we don't hear from you by {time}, your meeting may be cancelled.":
    "Wenn wir bis {time} nichts von Ihnen hören, kann Ihr Termin abgesagt werden.",
  "Can't make it?":
    "Sie können nicht?",
  "You can cancel from the same page.":
    "Sie können auf derselben Seite absagen.",
  "You can pick another time or cancel from the same page.":
    "Sie können auf derselben Seite einen anderen Termin wählen oder absagen.",
  "Still coming to {event} with {name}?":
    "Kommen Sie noch zu {event} mit {name}?",
  "Are you still coming?":
    "Kommen Sie noch?",
  "We haven't heard from you. Confirm by {time}, or your meeting will be cancelled.":
    "Wir haben noch nichts von Ihnen gehört. Bestätigen Sie bis {time}, sonst wird Ihr Termin abgesagt.",
  "Your private link":
    "Ihr privater Link",
  "Reminder, {event} with {name} starts in an hour":
    "Erinnerung, {event} mit {name} beginnt in einer Stunde",
  "Your meeting starts in an hour":
    "Ihr Termin beginnt in einer Stunde",
  "Your meeting with {name} starts soon.":
    "Ihr Termin mit {name} beginnt bald.",
  "Not taking bookings right now":
    "Zurzeit keine Buchungen möglich",
  "{name} can't take new bookings here at the moment. Try again later.":
    "{name} kann hier zurzeit keine neuen Buchungen annehmen. Versuchen Sie es später erneut.",
  "Not taking bookings":
    "Keine Buchungen",
  "You're off the waitlist":
    "Sie sind nicht mehr auf der Warteliste",
  "You won't get any more emails about it.":
    "Sie bekommen dazu keine E-Mails mehr.",
  "Off the waitlist":
    "Von der Warteliste entfernt",
  "This link has been used":
    "Dieser Link wurde schon benutzt",
  "It was for one booking. Ask {name} for a new link if you need another time.":
    "Er galt für eine Buchung. Bitten Sie {name} um einen neuen Link, wenn Sie einen weiteren Termin brauchen.",
  "Link used":
    "Link benutzt",
  "This form is closed":
    "Dieses Formular ist geschlossen",
  "Ask {name} how to book a time.":
    "Fragen Sie {name}, wie Sie einen Termin buchen können.",
  "Form closed":
    "Formular geschlossen",
  "Phone call, {name} calls you":
    "Telefonat, {name} ruft Sie an",
  "Phone call, you call {name}":
    "Telefonat, Sie rufen {name} an",
  "In person, {place}":
    "Vor Ort, {place}",
  "Video call":
    "Videoanruf",
  "Join on Zoom at {url}":
    "Nehmen Sie über Zoom teil unter {url}",
  "{name} will send you the Zoom link.":
    "{name} schickt Ihnen den Zoom-Link.",
  "{name} will call you on {number}.":
    "{name} ruft Sie unter {number} an.",
  "Call {name} on {number}.":
    "Rufen Sie {name} unter {number} an.",
  "Meet at {place}.":
    "Treffpunkt ist {place}.",
  "Join at {url}":
    "Nehmen Sie teil unter {url}",
  "Legal":
    "Rechtliches",
  "Privacy":
    "Datenschutz (auf Englisch)",
  "Terms":
    "Bedingungen (auf Englisch)",
  "Language":
    "Sprache",
  "Book time with {name}.":
    "Buchen Sie einen Termin mit {name}.",
  "Book time with me.":
    "Buchen Sie einen Termin bei mir.",
  "How long?":
    "Wie lange?",
  "{n} min":
    "{n} Min.",
  "{n} minutes":
    "{n} Minuten",
  "There's nothing to book here yet. Check back soon.":
    "Hier gibt es noch nichts zu buchen. Schauen Sie bald wieder vorbei.",
  "the team's page":
    "der Seite des Teams",
  "{name}'s page":
    "der Seite von {name}",
  "Your booking with {name}":
    "Ihre Buchung bei {name}",
  "Continue to {site}":
    "Weiter zu {site}",
  "We didn't hear from you, so this booking was cancelled.":
    "Wir haben nichts von Ihnen gehört, daher wurde diese Buchung abgesagt.",
  "This booking was cancelled.":
    "Diese Buchung wurde abgesagt.",
  "To meet, book a new time on {page}.":
    "Buchen Sie für ein Treffen einen neuen Termin auf {page}.",
  "{name} couldn't take this time.":
    "{name} konnte zu dieser Zeit nicht.",
  "To meet, ask for another time on {page}.":
    "Fragen Sie für ein Treffen einen anderen Termin auf {page} an.",
  "This meeting has already happened, so it can't be changed.":
    "Dieser Termin ist schon vorbei und kann nicht mehr geändert werden.",
  "Waiting for {name} to confirm.":
    "Wir warten auf die Bestätigung von {name}.",
  "You'll get an email either way.":
    "Sie bekommen in jedem Fall eine E-Mail.",
  "{name} approves each time. To change it, cancel this booking and ask for another.":
    "{name} bestätigt jeden Termin selbst. Zum Ändern sagen Sie diese Buchung ab und fragen einen neuen Termin an.",
  "Are you coming? {name} would like to know.":
    "Kommen Sie? {name} möchte es gern wissen.",
  "If you don't answer, this meeting may be cancelled.":
    "Ohne Antwort kann dieser Termin abgesagt werden.",
  "You're coming. {name} can see that.":
    "Sie haben zugesagt. {name} kann das sehen.",
  "Yes, I'm coming":
    "Ja, ich komme",
  "Move":
    "Verschieben",
  "Withdraw request":
    "Anfrage zurückziehen",
  "Cancel booking":
    "Buchung absagen",
  "What to cancel":
    "Was möchten Sie absagen",
  "Just this meeting":
    "Nur diesen Termin",
  "This one and the one after it":
    "Diesen und den nächsten",
  "This one and the {n} after it":
    "Diesen und die {n} danach",
  "Reason for cancelling":
    "Grund für die Absage",
  "Optional. {name} will see it.":
    "Freiwillig. {name} sieht ihn.",
  "Yes, cancel booking":
    "Ja, Buchung absagen",
  "Keep booking":
    "Buchung behalten",
  "Meeting {n} of {total}":
    "Termin {n} von {total}",
  "Cancelled":
    "Abgesagt",
  "Done":
    "Vorbei",
  "This meeting":
    "Dieser Termin",
  "{day}, {start} to {end}":
    "{day}, {start} bis {end} Uhr",
  "Yes, cancel them all":
    "Ja, alle absagen",
  "That did not go through. Try again.":
    "Das hat nicht geklappt. Versuchen Sie es erneut.",
  "The cancellation did not go through. Try again.":
    "Die Absage hat nicht geklappt. Versuchen Sie es erneut.",
  "1 can make it":
    "1 kann",
  "{n} can make it":
    "{n} können",
  "{n} if needed":
    "{n} zur Not",
  "Nobody yet":
    "Noch niemand",
  "{name} picked {time}.":
    "{name} hat {time} gewählt.",
  "If you're invited, the details are in your email.":
    "Wenn Sie eingeladen sind, stehen die Details in Ihrer E-Mail.",
  "This poll is closed.":
    "Diese Umfrage ist geschlossen.",
  "This poll isn't taking answers any more. {name} will pick a time.":
    "Diese Umfrage nimmt keine Antworten mehr an. {name} wählt einen Termin.",
  "None of these times are free any more. {name} can suggest new ones.":
    "Keiner dieser Termine ist noch frei. {name} kann neue vorschlagen.",
  "Which times work for you? {name} will pick one.":
    "Welche Zeiten passen Ihnen? {name} wählt eine davon.",
  "Answer by {time}.":
    "Antworten Sie bis {time}.",
  "{name}'s calendar can't be checked right now, so the times will be confirmed later.":
    "Der Kalender von {name} kann gerade nicht geprüft werden. Die Zeiten werden später bestätigt.",
  "Works":
    "Passt",
  "If needed":
    "Zur Not",
  "Doesn't work":
    "Passt nicht",
  "No longer free":
    "Nicht mehr frei",
  "Name":
    "Name",
  "Email":
    "E-Mail",
  "Save changes":
    "Änderungen speichern",
  "Send answers":
    "Antworten senden",
  "Only {name} sees who answered. Answers are deleted 30 days after the poll closes.":
    "Nur {name} sieht, wer geantwortet hat. Antworten werden 30 Tage nach dem Ende der Umfrage gelöscht.",
  "Your changes are saved.":
    "Ihre Änderungen sind gespeichert.",
  "Your answers are in. {name} will pick a time.":
    "Ihre Antworten sind da. {name} wählt einen Termin.",
  "Keep this link in case you need to change them. It's only for you.":
    "Bewahren Sie diesen Link auf, falls Sie etwas ändern möchten. Er ist nur für Sie.",
  "Copy link":
    "Link kopieren",
  "Your answers did not go through. Try again.":
    "Ihre Antworten wurden nicht gesendet. Versuchen Sie es erneut.",
  "Copied":
    "Kopiert",
  "{question} (optional)":
    "{question} (freiwillig)",
  "Leave this empty":
    "Bitte leer lassen",
  "Continue":
    "Weiter",
  "{name} sees your answers.":
    "{name} sieht Ihre Antworten.",
  "Thanks. Your next step is on another page.":
    "Danke. Der nächste Schritt ist auf einer anderen Seite.",
  "A few questions from {name}.":
    "Ein paar Fragen von {name}.",
  "We can't find that page":
    "Diese Seite gibt es nicht",
  "The link may be mistyped, or the page may have moved. Ask the person who shared it for a fresh link.":
    "Vielleicht ist der Link falsch geschrieben oder die Seite ist umgezogen. Bitten Sie die Person, die ihn geteilt hat, um einen neuen.",
  "Page not found":
    "Seite nicht gefunden",
  "Leave the waitlist":
    "Warteliste verlassen",
  "Leave the waitlist?":
    "Warteliste verlassen?",
  "You won't hear when a time opens up for {event} with {name}.":
    "Sie erfahren dann nicht mehr, wenn ein Termin für {event} mit {name} frei wird.",
  "Send request":
    "Anfrage senden",
  "Book meeting":
    "Termin buchen",
  "Move your booking":
    "Buchung verschieben",
  "Book {n} minutes with {name}.":
    "Buchen Sie {n} Minuten mit {name}.",
  "{name} confirms each booking":
    "{name} bestätigt jede Buchung",
  "We'll email you {n} hours before to confirm. If you don't, this time may be freed.":
    "Wir schreiben Ihnen {n} Stunden vorher, damit Sie bestätigen. Sonst kann diese Zeit wieder frei werden.",
  "Booked for {time}":
    "Gebucht für {time}",
  "Pick a time":
    "Termin wählen",
  "Previous month":
    "Voriger Monat",
  "Next month":
    "Nächster Monat",
  "Tell me if a time opens up":
    "Bei freiem Termin benachrichtigen",
  "It's now booked for {time}.":
    "Gebucht ist zurzeit {time}.",
  "Move booking":
    "Verschieben",
  "Change time":
    "Andere Zeit",
  "How often":
    "Wie oft",
  "Just once":
    "Nur einmal",
  "Every week":
    "Jede Woche",
  "Every {n} weeks":
    "Alle {n} Wochen",
  "How many meetings":
    "Wie viele Termine",
  "Your dates":
    "Ihre Termine",
  "Add your details":
    "Ihre Angaben",
  "Other guests can see your name and email.":
    "Andere Gäste können Ihren Namen und Ihre E-Mail-Adresse sehen.",
  "Once it's booked, other guests can see your name and email.":
    "Sobald gebucht ist, können andere Gäste Ihren Namen und Ihre E-Mail-Adresse sehen.",
  "The invite and joining details go here.":
    "Hierhin schicken wir die Einladung und alle Details.",
  "Where do you want to meet?":
    "Wo möchten Sie sich treffen?",
  "You'll get the address once you book.":
    "Die Adresse erhalten Sie nach der Buchung.",
  "Phone call":
    "Telefonat",
  "{name} calls you.":
    "{name} ruft Sie an.",
  "Your phone number":
    "Ihre Telefonnummer",
  "You can cancel until 1 hour before.":
    "Absagen ist bis 1 Stunde vorher möglich.",
  "You can cancel until {n} hours before.":
    "Absagen ist bis {n} Stunden vorher möglich.",
  "You can cancel or move until 1 hour before.":
    "Verschieben oder absagen ist bis 1 Stunde vorher möglich.",
  "You can cancel or move until {n} hours before.":
    "Verschieben oder absagen ist bis {n} Stunden vorher möglich.",
  "Phone number":
    "Telefonnummer",
  "{name} will call you on this number.":
    "{name} ruft Sie unter dieser Nummer an.",
  "Reply STOP to end texts.":
    "Antworten Sie mit STOP, um keine SMS mehr zu erhalten.",
  "Mobile number for a text reminder":
    "Handynummer für eine Erinnerung per SMS",
  "With its country code, such as +14155550123. Leave it empty for no text.":
    "Mit Ländervorwahl, zum Beispiel +14155550123. Leer lassen, wenn Sie keine SMS möchten.",
  "Text me a reminder before this meeting. {name} sends it to this number. Message and data rates may apply. Reply STOP to end them.":
    "Senden Sie mir vor diesem Termin eine Erinnerung per SMS. {name} sendet sie an diese Nummer. Es können Kosten für Nachrichten und Daten anfallen. Antworten Sie mit STOP, um sie zu beenden.",
  "Enter your mobile number with its country code, such as +14155550123.":
    "Geben Sie Ihre Handynummer mit Ländervorwahl ein, zum Beispiel +14155550123.",
  "Tick the box to get a text, or clear the number.":
    "Setzen Sie das Häkchen, um eine SMS zu erhalten, oder löschen Sie die Nummer.",
  "Texts can't go to that country yet. Clear the number to book without one.":
    "In dieses Land können noch keine SMS gesendet werden. Löschen Sie die Nummer, um ohne SMS zu buchen.",
  "Hear when a time opens up":
    "Bei freiem Termin Bescheid bekommen",
  "Choose the days that work. If a time opens up on one of them, we'll email you a link to book it. Times aren't held.":
    "Wählen Sie die Tage, die Ihnen passen. Wird an einem davon ein Termin frei, schicken wir Ihnen einen Link zum Buchen. Termine werden nicht freigehalten.",
  "First day":
    "Erster Tag",
  "Last day":
    "Letzter Tag",
  "Tell me":
    "Benachrichtigen",
  "Back to the calendar":
    "Zurück zum Kalender",
  "We'll let you know":
    "Wir melden uns",
  "Meeting moved":
    "Termin verschoben",
  "You're booked.":
    "Gebucht.",
  "Times are in {zone}.":
    "Alle Zeiten in der Zeitzone {zone}.",
  "{day}, today":
    "{day}, heute",
  "{n} open times":
    "{n} freie Zeiten",
  "no open times":
    "keine freien Zeiten",
  "1 place left":
    "Noch 1 Platz",
  "{n} places left":
    "Noch {n} Plätze",
  "1 time on {day}":
    "1 freie Zeit am {day}",
  "{n} times on {day}":
    "{n} freie Zeiten am {day}",
  "Finding open times.":
    "Freie Zeiten werden gesucht.",
  "Open times did not load. Refresh the page to try again.":
    "Die freien Zeiten wurden nicht geladen. Laden Sie die Seite neu.",
  "Open times did not load. Check your connection and refresh.":
    "Die freien Zeiten wurden nicht geladen. Prüfen Sie Ihre Verbindung und laden Sie die Seite neu.",
  "No open times in {month}. Try the next month.":
    "Keine freien Zeiten im {month}. Versuchen Sie es im nächsten Monat.",
  "We couldn't make this booking.":
    "Diese Buchung war nicht möglich.",
  "Contact {name} another way.":
    "Kontaktieren Sie {name} auf anderem Weg.",
  "Add guests":
    "Gäste hinzufügen",
  "Guests":
    "Gäste",
  "Remove guest":
    "Gast entfernen",
  "They get the invite and any changes. Up to 10.":
    "Sie erhalten die Einladung und alle Änderungen. Bis zu 10.",
  "{email} is invited too.":
    "{email} ist auch eingeladen.",
  "{emails} are invited too.":
    "{emails} sind auch eingeladen.",
  "The week of {day} is full.":
    "Die Woche vom {day} ist ausgebucht.",
  "{month} is full.":
    "{month} ist ausgebucht.",
  "See {month}":
    "{month} ansehen",
  "{time} is too far ahead to book.":
    "{time} liegt zu weit in der Zukunft.",
  "{time} is too far ahead to book, so it's left out.":
    "{time} liegt zu weit in der Zukunft und wird ausgelassen.",
  "{time} is too soon to book.":
    "{time} ist zu kurzfristig.",
  "{time} is too soon to book, so it's left out.":
    "{time} ist zu kurzfristig und wird ausgelassen.",
  "{time} isn't open.":
    "{time} ist nicht frei.",
  "{time} isn't open, so it's left out.":
    "{time} ist nicht frei und wird ausgelassen.",
  "Book {n} meetings":
    "{n} Termine buchen",
  "Instead of {day}":
    "Statt {day}",
  "Choose what to do":
    "Bitte auswählen",
  "Leave it out":
    "Auslassen",
  "Every date is open.":
    "Alle Termine sind frei.",
  "{n} of {total} dates are open.":
    "{n} von {total} Terminen sind frei.",
  "Checking every date.":
    "Alle Termine werden geprüft.",
  "Your dates did not load. Choose how often again.":
    "Ihre Termine wurden nicht geladen. Wählen Sie noch einmal, wie oft.",
  "The first is {day} at {time} ({zone}) with {name} for {n} minutes.":
    "Der erste ist am {day} um {time} ({zone}) mit {name}, {n} Minuten.",
  "{day} at {time} ({zone}) with {name} for {n} minutes.":
    "{day} um {time} ({zone}) mit {name}, {n} Minuten.",
  "Moving":
    "Wird verschoben",
  "The change did not go through. Try again.":
    "Die Änderung hat nicht geklappt. Versuchen Sie es erneut.",
  "Your calendar invite moves too.":
    "Ihre Kalendereinladung wird auch verschoben.",
  "Back to your booking":
    "Zurück zu Ihrer Buchung",
  "Enter your name.":
    "Geben Sie Ihren Namen ein.",
  "Enter a valid email address.":
    "Geben Sie eine gültige E-Mail-Adresse ein.",
  "Enter a phone number we can call you on.":
    "Geben Sie eine Telefonnummer ein, unter der wir Sie erreichen.",
  "Please answer {question}":
    "Bitte beantworten Sie {question}",
  "Your answer to {question} is too long.":
    "Ihre Antwort auf {question} ist zu lang.",
  "Enter a valid phone number for {question}":
    "Geben Sie bei {question} eine gültige Telefonnummer ein",
  "Wait for your dates to load, or choose Just once.":
    "Warten Sie, bis Ihre Termine geladen sind, oder wählen Sie Nur einmal.",
  "Choose another time instead of {day}, or leave it out.":
    "Wählen Sie statt {day} eine andere Zeit oder lassen Sie den Termin aus.",
  "None of these dates are open. Pick another time.":
    "Keiner dieser Termine ist frei. Wählen Sie eine andere Zeit.",
  "Sending":
    "Wird gesendet",
  "Booking":
    "Wird gebucht",
  "The booking did not go through. Try again.":
    "Die Buchung hat nicht geklappt. Versuchen Sie es erneut.",
  "{n} meetings booked":
    "{n} Termine gebucht",
  "Everything you need is on its way to {email}.":
    "Alles Wichtige ist unterwegs an {email}.",
  "See you then.":
    "Bis dann.",
  "Request sent":
    "Anfrage gesendet",
  "{name} will confirm it soon.":
    "{name} meldet sich bald.",
  "You'll get an email at {email} either way.":
    "Sie bekommen in jedem Fall eine E-Mail an {email}.",
  "A calendar invite is on its way to {email}.":
    "Eine Kalendereinladung ist unterwegs an {email}.",
  "A calendar invite with the meeting link is on its way to {email}.":
    "Eine Kalendereinladung mit dem Link zum Termin ist unterwegs an {email}.",
  "Open meeting link":
    "Link zum Termin öffnen",
  "See your meetings":
    "Ihre Termine ansehen",
  "See your request":
    "Ihre Anfrage ansehen",
  "View or cancel booking":
    "Buchung ansehen oder absagen",
  "Keep this link to check or withdraw your request.":
    "Bewahren Sie diesen Link auf, um Ihre Anfrage zu prüfen oder zurückzuziehen.",
  "Keep this link to cancel later.":
    "Bewahren Sie diesen Link auf, um später abzusagen.",
  "Keep this link to change your booking later.":
    "Bewahren Sie diesen Link auf, um Ihre Buchung später zu ändern.",
  "Choose a first day within the next 60 days.":
    "Wählen Sie einen ersten Tag innerhalb der nächsten 60 Tage.",
  "Choose a last day within the next 60 days.":
    "Wählen Sie einen letzten Tag innerhalb der nächsten 60 Tage.",
  "The last day has to be on or after the first one.":
    "Der letzte Tag darf nicht vor dem ersten liegen.",
  "If a time opens up on those days, an email goes to {email}. It's one a day at most, with a link to leave.":
    "Wird an diesen Tagen ein Termin frei, geht eine E-Mail an {email}. Höchstens eine am Tag, mit einem Link zum Abmelden.",
  "{time} isn't open any more.":
    "{time} ist nicht mehr frei.",
  "These times are open.":
    "Diese Zeiten sind frei.",
  "{day} at {time}":
    "{day} um {time}",
  "{time} is no longer open. Nothing is booked yet.":
    "{time} ist nicht mehr frei. Es ist noch nichts gebucht.",
  "{times} are no longer open. Nothing is booked yet.":
    "{times} sind nicht mehr frei. Es ist noch nichts gebucht.",
  "You'll meet one of {names}":
    "Sie treffen eine Person aus {names}",
  "With {names}":
    "Mit {names}",
  "{day} opened up for {event}":
    "Freier Termin am {day} für {event}",
  "A time opened up":
    "Ein Termin ist frei geworden",
  "Hi {guest}, you can now book {event} with {name} at this time.":
    "Hallo {guest}, Sie können jetzt {event} mit {name} zu dieser Zeit buchen.",
  "It isn't held for you, so someone else may book it first.":
    "Er wird nicht für Sie freigehalten, jemand anderes kann ihn also vorher buchen.",
  "Book this time":
    "Diesen Termin buchen",
  "Don't need it any more?":
    "Brauchen Sie ihn nicht mehr?",
  "You get this because you asked to hear when a time opens up.":
    "Sie bekommen diese E-Mail, weil Sie über freie Termine informiert werden wollten.",

  // Errors
  "Something went wrong":
    "Etwas ist schiefgelaufen",
  "Too many requests. Wait a minute and try again.":
    "Zu viele Versuche. Warten Sie eine Minute und versuchen Sie es erneut.",
  "Confirm you're not a robot, then try again.":
    "Bestätigen Sie, dass Sie kein Roboter sind, und versuchen Sie es erneut.",
  "No such link":
    "Diesen Link gibt es nicht",
  "No such person":
    "Diese Person gibt es nicht",
  "No such event":
    "Diesen Termin gibt es nicht",
  "No such poll":
    "Diese Umfrage gibt es nicht",
  "This link has already been used":
    "Dieser Link wurde schon benutzt",
  "This link doesn't match a booking":
    "Zu diesem Link gibt es keine Buchung",
  "This booking was already cancelled":
    "Diese Buchung wurde schon abgesagt",
  "This request was declined":
    "Diese Anfrage wurde abgelehnt",
  "This meeting has already happened":
    "Dieser Termin ist schon vorbei",
  "Wait for {name} to confirm before moving it":
    "Warten Sie mit dem Verschieben auf die Bestätigung von {name}",
  "{name} approves each time. Cancel this booking, then ask for another time.":
    "{name} bestätigt jeden Termin selbst. Sagen Sie diese Buchung ab und fragen Sie dann einen anderen an.",
  "Thanks for your answers.":
    "Danke für Ihre Antworten.",
  "Thanks for your answers. Ask {name} how to book a time.":
    "Danke für Ihre Antworten. Fragen Sie {name}, wie Sie einen Termin buchen können.",
  "The calendar could not be checked. Try again in a moment.":
    "Der Kalender konnte nicht geprüft werden. Versuchen Sie es gleich noch einmal.",
  "That time is too soon. Book at least {length} ahead.":
    "Diese Zeit ist zu kurzfristig. Der Mindestvorlauf beträgt {length}.",
  "That time has passed":
    "Diese Zeit ist schon vorbei",
  "That date is too far ahead. Book within {n} days.":
    "Dieses Datum liegt zu weit in der Zukunft. Buchen Sie innerhalb der nächsten {n} Tage.",
  "That week is fully booked for this event. Pick another week.":
    "Diese Woche ist für diesen Termin ausgebucht. Wählen Sie eine andere Woche.",
  "That month is fully booked for this event. Pick another month.":
    "Dieser Monat ist für diesen Termin ausgebucht. Wählen Sie einen anderen Monat.",
  "We couldn't make this booking. Contact {name} another way.":
    "Diese Buchung war nicht möglich. Kontaktieren Sie {name} auf anderem Weg.",
  "Pick all that fit.":
    "Wählen Sie alles Zutreffende.",
  "Pick at least one.":
    "Wählen Sie mindestens eine Option.",
  'Pick from the choices for "{question}"':
    "Wählen Sie bei „{question}“ aus den Optionen.",
  "Changes are closed.":
    "Änderungen sind nicht mehr möglich.",
  "You could move or cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Verschieben oder absagen war bis 1 Stunde vorher möglich. Um jetzt etwas zu ändern, schreiben Sie {name} an {email}.",
  "You could cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Absagen war bis 1 Stunde vorher möglich. Um jetzt etwas zu ändern, schreiben Sie {name} an {email}.",
  "You could cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Absagen war bis {n} Stunden vorher möglich. Um jetzt etwas zu ändern, schreiben Sie {name} an {email}.",
  "You could move or cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Verschieben oder absagen war bis {n} Stunden vorher möglich. Um jetzt etwas zu ändern, schreiben Sie {name} an {email}.",
  "You've moved this booking as often as you can. To move it again, write to {name} at {email}. You can still cancel.":
    "Sie haben diesen Termin so oft verschoben wie möglich. Um ihn noch einmal zu verschieben, schreiben Sie {name} an {email}. Absagen können Sie weiterhin.",
  "In person":
    "Vor Ort",
  "Pick one of the lengths offered":
    "Wählen Sie eine der angebotenen Längen",
  "Pick one of the places offered":
    "Wählen Sie einen der angebotenen Orte",
  "{guest} added you to their meeting with {name}.":
    "{guest} hat Sie zu einem Termin mit {name} hinzugefügt.",
  "The meeting {guest} added you to is at its new time.":
    "Der Termin, zu dem {guest} Sie hinzugefügt hat, hat eine neue Zeit.",
  "The meeting {guest} added you to is cancelled.":
    "Der Termin, zu dem {guest} Sie hinzugefügt hat, wurde abgesagt.",
  "Adding guests isn't open yet":
    "Gäste hinzufügen ist noch nicht möglich",
  "You can add up to 10 guests":
    "Sie können bis zu 10 Gäste hinzufügen",
  "You can't add guests to this booking":
    "Zu dieser Buchung können Sie keine Gäste hinzufügen",
  "That day is fully booked for this event. Pick another day.":
    "Dieser Tag ist ausgebucht. Wählen Sie einen anderen.",
  "That time is no longer open":
    "Diese Zeit ist nicht mehr frei",
  "That time was just taken":
    "Diese Zeit wurde gerade vergeben",
  "Name is required, up to 100 characters":
    "Geben Sie Ihren Namen ein, höchstens 100 Zeichen",
  "Enter your name, up to 100 characters":
    "Geben Sie Ihren Namen ein, höchstens 100 Zeichen",
  "Name looks wrong":
    "Der Name scheint nicht zu stimmen",
  "Email looks wrong":
    "Die E-Mail-Adresse scheint nicht zu stimmen",
  "Enter a valid email address":
    "Geben Sie eine gültige E-Mail-Adresse ein",
  "Enter a phone number we can call you on":
    "Geben Sie eine Telefonnummer ein, unter der wir Sie erreichen",
  "{name} can't take more bookings today. Try again tomorrow.":
    "{name} kann heute keine weiteren Buchungen annehmen. Versuchen Sie es morgen erneut.",
  "{name} can't take new bookings right now. Try again later.":
    "{name} kann gerade keine neuen Buchungen annehmen. Versuchen Sie es später erneut.",
  "{name} can't take that many bookings this month. Choose fewer.":
    "{name} kann diesen Monat nicht so viele Buchungen annehmen. Wählen Sie weniger.",
  "Nobody can take this booking right now. Try again later.":
    "Gerade kann niemand diese Buchung annehmen. Versuchen Sie es später erneut.",
  "This booking can't be made right now. Try again later.":
    "Diese Buchung ist gerade nicht möglich. Versuchen Sie es später erneut.",
  "This can only be booked one at a time":
    "Hier ist nur eine Buchung auf einmal möglich",
  "Choose how often from the options":
    "Wählen Sie eine der angebotenen Häufigkeiten",
  "Choose 2 to {max} meetings":
    "Wählen Sie 2 bis {max} Termine",
  "Those dates don't make a run. Load the page again and choose the time once more.":
    "Diese Termine ergeben keine Serie. Laden Sie die Seite neu und wählen Sie die Zeit noch einmal.",
  "Two of those meetings are too close together. Pick another time for one of them.":
    "Zwei dieser Termine liegen zu nah beieinander. Wählen Sie für einen davon eine andere Zeit.",
  "One of those times was just taken. Nothing is booked yet.":
    "Eine dieser Zeiten wurde gerade vergeben. Es ist noch nichts gebucht.",
  "Keep the reason to 500 characters or fewer":
    "Der Grund darf höchstens 500 Zeichen lang sein",
  "No meetings left to cancel":
    "Es gibt keine Termine mehr zum Absagen",
  "No open booking with that id":
    "Diese Buchung ist nicht mehr aktiv",
  "This event type was deleted, so its bookings can't be moved. Cancel and book again.":
    "Diese Terminart wurde gelöscht und kann nicht verschoben werden. Sagen Sie ab und buchen Sie neu.",
  "Group bookings can't be moved. Cancel this one and book another time.":
    "Gruppenbuchungen können nicht verschoben werden. Sagen Sie diese ab und buchen Sie eine andere Zeit.",
  "That's the time it's already booked for":
    "Für diese Zeit ist schon gebucht",
  "This meeting changed. Check its time, then confirm again.":
    "Dieser Termin hat sich geändert. Prüfen Sie die Zeit und bestätigen Sie erneut.",
  "Please answer \"{question}\"":
    "Bitte beantworten Sie \"{question}\"",
  "The answer to \"{question}\" is too long. Keep it to {max} characters or fewer.":
    "Die Antwort auf \"{question}\" ist zu lang. Höchstens {max} Zeichen sind möglich.",
  "The answer to \"{question}\" has characters we can't use. Type it again.":
    "Die Antwort auf \"{question}\" enthält Zeichen, die nicht möglich sind. Geben Sie sie erneut ein.",
  "Enter a valid phone number for \"{question}\"":
    "Geben Sie bei \"{question}\" eine gültige Telefonnummer ein",
  "Pick one of the choices for \"{question}\"":
    "Wählen Sie bei \"{question}\" eine der Möglichkeiten",
  "Enter a valid email address for \"{question}\"":
    "Geben Sie bei \"{question}\" eine gültige E-Mail-Adresse ein",
  "Enter a number for \"{question}\"":
    "Geben Sie bei \"{question}\" eine Zahl ein",
  "Enter a number up to {max} for \"{question}\"":
    "Geben Sie bei \"{question}\" eine Zahl bis {max} ein",
  "Enter a number of at least {min} for \"{question}\"":
    "Geben Sie bei \"{question}\" eine Zahl ab {min} ein",
  "Enter a number from {min} to {max} for \"{question}\"":
    "Geben Sie bei \"{question}\" eine Zahl von {min} bis {max} ein",
  "This poll isn't taking answers any more":
    "Diese Umfrage nimmt keine Antworten mehr an",
  "Say whether at least one time works":
    "Geben Sie bei mindestens einer Zeit an, ob sie passt",
  "The times changed. Reload the page and answer again.":
    "Die Zeiten haben sich geändert. Laden Sie die Seite neu und antworten Sie erneut.",
  "This link doesn't match an answer":
    "Zu diesem Link gibt es keine Antwort",
  "This poll has all the answers it can take. Reach the person who sent it another way.":
    "Diese Umfrage hat alle möglichen Antworten. Melden Sie sich auf anderem Weg bei der Person, die sie geschickt hat.",
  "This form isn't taking answers any more":
    "Dieses Formular nimmt keine Antworten mehr an",
  "There's no waitlist for this":
    "Dafür gibt es keine Warteliste",
  "Choose the days that work for you":
    "Wählen Sie die Tage, die Ihnen passen",
  "The last day has to be on or after the first one":
    "Der letzte Tag darf nicht vor dem ersten liegen",
  "Those days have passed":
    "Diese Tage sind schon vorbei",
  "Choose days within the next {n} days":
    "Wählen Sie Tage innerhalb der nächsten {n} Tage",
  "You've joined many times today. Try again tomorrow.":
    "Sie haben sich heute schon oft eingetragen. Versuchen Sie es morgen erneut.",
  "You've tried to book many times today. Try again tomorrow.":
    "Sie haben heute schon oft versucht zu buchen. Versuchen Sie es morgen erneut.",
  "The waitlist is full right now. Try again another day.":
    "Die Warteliste ist gerade voll. Versuchen Sie es an einem anderen Tag.",
  "This link doesn't work":
    "Dieser Link funktioniert nicht",
  "1 hour":
    "1 Stunde",
  "{n} hours":
    "{n} Stunden",
});
