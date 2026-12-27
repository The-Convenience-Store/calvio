// Guests' sentences in French. A draft until someone who speaks it has read every line. See docs/languages.md.
import { words } from "./en.ts";

export const FR = words({
  "and":
    "et",
  "{n} others":
    "{n} autres",
  "{day}, {start} to {end} ({zone} time)":
    "{day}, de {start} à {end} (heure de {zone})",
  "Answers":
    "Réponses",
  "Cancel":
    "Annuler",
  "Move or cancel":
    "Déplacer ou annuler",
  "Cancel at {url}":
    "Annulez sur {url}",
  "Move or cancel at {url}":
    "Déplacez ou annulez sur {url}",
  "Join meeting":
    "Rejoindre la réunion",
  "{event} with {name}":
    "{event} avec {name}",
  "Confirm you're coming":
    "Confirmer ma venue",
  "Book again":
    "Réserver à nouveau",
  "Book a new time":
    "Réserver un nouveau créneau",
  "Need to change it?":
    "Besoin de la modifier ?",
  "You can cancel from your booking page, then book another time.":
    "Vous pouvez annuler depuis la page de votre réservation, puis choisir un autre créneau.",
  "You can move or cancel from your booking page.":
    "Vous pouvez déplacer ou annuler depuis la page de votre réservation.",
  "Sent for {name}. Reply to reach them.":
    "Envoyé pour {name}. Répondez pour lui écrire.",
  "Reason":
    "Motif",
  "{n} meetings of {event} with {name} are booked":
    "{n} rendez-vous {event} avec {name} sont réservés",
  "Your meetings are booked":
    "Vos rendez-vous sont réservés",
  "You're booked with {name} for {n} meetings.":
    "Vous avez {n} rendez-vous avec {name}.",
  "Open the attached file to add them to your calendar.":
    "Ouvrez le fichier joint pour les ajouter à votre agenda.",
  "{n} meetings of {event} with {name} are cancelled":
    "{n} rendez-vous {event} avec {name} sont annulés",
  "Your meetings are cancelled":
    "Vos rendez-vous sont annulés",
  "These meetings are cancelled. You can book new times any time.":
    "Ces rendez-vous sont annulés. Vous pouvez réserver de nouveaux créneaux quand vous voulez.",
  "{name} cancelled these meetings. You can book new times any time.":
    "{name} a annulé ces rendez-vous. Vous pouvez réserver de nouveaux créneaux quand vous voulez.",
  "Your calendar":
    "Votre agenda",
  "If you added these from our file, take them off your calendar too.":
    "Si vous les avez ajoutés avec notre fichier, retirez-les aussi de votre agenda.",
  "{event} with {name} is booked":
    "{event} avec {name}, c'est réservé",
  "Your meeting is booked":
    "Votre rendez-vous est réservé",
  "You're booked with {name}.":
    "Vous avez rendez-vous avec {name}.",
  "You asked to book {event} with {name}":
    "Votre demande pour {event} avec {name}",
  "Your request is sent":
    "Votre demande est envoyée",
  "{name} will confirm it soon. You'll get an email either way.":
    "{name} vous répondra bientôt. Vous recevrez un e-mail dans tous les cas.",
  "{event} with {name} wasn't confirmed":
    "{event} avec {name} n'a pas été confirmé",
  "Your request was declined":
    "Votre demande a été refusée",
  "{name} can't make this time. You can ask for another time.":
    "{name} n'est pas disponible à cette heure. Vous pouvez demander un autre créneau.",
  "{event} with {name} has moved":
    "{event} avec {name} a été déplacé",
  "Your meeting has moved":
    "Votre rendez-vous a été déplacé",
  "Your meeting is at its new time, now with {name}.":
    "Votre rendez-vous est à sa nouvelle heure, maintenant avec {name}.",
  "Your meeting is at its new time.":
    "Votre rendez-vous est à sa nouvelle heure.",
  "{name} moved your meeting to a new time.":
    "{name} a déplacé votre rendez-vous.",
  "{event} with {name} is cancelled":
    "{event} avec {name} est annulé",
  "Your meeting is cancelled":
    "Votre rendez-vous est annulé",
  "{name} closed their booking account, so your meeting is cancelled.":
    "{name} a fermé son compte de réservation, votre rendez-vous est donc annulé.",
  "We didn't hear from you, so your meeting is cancelled. You can book a new time any time.":
    "Nous n'avons pas eu de réponse de votre part, votre rendez-vous est donc annulé. Vous pouvez réserver un nouveau créneau quand vous voulez.",
  "Your meeting is cancelled. You can book a new time any time.":
    "Votre rendez-vous est annulé. Vous pouvez réserver un nouveau créneau quand vous voulez.",
  "{name} cancelled your meeting. You can book a new time any time.":
    "{name} a annulé votre rendez-vous. Vous pouvez réserver un nouveau créneau quand vous voulez.",
  "Reminder, {event} with {name} is coming up":
    "Rappel, {event} avec {name} approche",
  "Your meeting is coming up":
    "Votre rendez-vous approche",
  "A reminder of your meeting with {name} on {day}.":
    "Petit rappel de votre rendez-vous avec {name} le {day}.",
  "Are you coming to {event} with {name}?":
    "Venez-vous à {event} avec {name} ?",
  "Are you coming?":
    "Venez-vous ?",
  "Let {name} know you'll be there on {day}.":
    "Dites à {name} que vous serez là le {day}.",
  "If we don't hear from you by {time}, your meeting may be cancelled.":
    "Sans réponse de votre part avant le {time}, votre rendez-vous pourra être annulé.",
  "Can't make it?":
    "Un empêchement ?",
  "You can cancel from the same page.":
    "Vous pouvez annuler depuis la même page.",
  "You can pick another time or cancel from the same page.":
    "Vous pouvez choisir un autre créneau ou annuler depuis la même page.",
  "Still coming to {event} with {name}?":
    "Toujours partant pour {event} avec {name} ?",
  "Are you still coming?":
    "Venez-vous toujours ?",
  "We haven't heard from you. Confirm by {time}, or your meeting will be cancelled.":
    "Nous n'avons pas eu de réponse. Confirmez avant le {time}, sinon votre rendez-vous sera annulé.",
  "Your private link":
    "Votre lien privé",
  "Reminder, {event} with {name} starts in an hour":
    "Rappel, {event} avec {name} commence dans une heure",
  "Your meeting starts in an hour":
    "Votre rendez-vous commence dans une heure",
  "Your meeting with {name} starts soon.":
    "Votre rendez-vous avec {name} commence bientôt.",
  "Not taking bookings right now":
    "Pas de réservation pour le moment",
  "{name} can't take new bookings here at the moment. Try again later.":
    "{name} ne peut pas prendre de nouvelles réservations ici pour le moment. Réessayez plus tard.",
  "Not taking bookings":
    "Pas de réservation",
  "You're off the waitlist":
    "Vous n'êtes plus sur la liste d'attente",
  "You won't get any more emails about it.":
    "Vous ne recevrez plus d'e-mails à ce sujet.",
  "Off the waitlist":
    "Retiré de la liste d'attente",
  "This link has been used":
    "Ce lien a déjà été utilisé",
  "It was for one booking. Ask {name} for a new link if you need another time.":
    "Il servait pour une seule réservation. Demandez un nouveau lien à {name} s'il vous faut un autre créneau.",
  "Link used":
    "Lien utilisé",
  "This form is closed":
    "Ce formulaire est fermé",
  "Ask {name} how to book a time.":
    "Demandez à {name} comment réserver un créneau.",
  "Form closed":
    "Formulaire fermé",
  "Phone call, {name} calls you":
    "Appel, {name} vous appelle",
  "Phone call, you call {name}":
    "Appel, vous appelez {name}",
  "In person, {place}":
    "En personne, {place}",
  "Video call":
    "Appel vidéo",
  "Join on Zoom at {url}":
    "Rejoignez sur Zoom à l'adresse {url}",
  "{name} will send you the Zoom link.":
    "{name} vous enverra le lien Zoom.",
  "{name} will call you on {number}.":
    "{name} vous appellera au {number}.",
  "Call {name} on {number}.":
    "Appelez {name} au {number}.",
  "Meet at {place}.":
    "Rendez-vous à l'adresse {place}.",
  "Join at {url}":
    "Rejoignez à l'adresse {url}",
  "Legal":
    "Mentions légales",
  "Privacy":
    "Confidentialité (en anglais)",
  "Terms":
    "Conditions (en anglais)",
  "Language":
    "Langue",
  "Book time with {name}.":
    "Réservez un créneau avec {name}.",
  "Book time with me.":
    "Réservez un moment avec moi.",
  "How long?":
    "Combien de temps ?",
  "{n} min":
    "{n} min",
  "{n} minutes":
    "{n} minutes",
  "There's nothing to book here yet. Check back soon.":
    "Il n'y a encore rien à réserver ici. Revenez bientôt.",
  "the team's page":
    "la page de l'équipe",
  "{name}'s page":
    "la page de {name}",
  "Your booking with {name}":
    "Votre réservation avec {name}",
  "Continue to {site}":
    "Continuer vers {site}",
  "We didn't hear from you, so this booking was cancelled.":
    "Nous n'avons pas eu de réponse de votre part, cette réservation a donc été annulée.",
  "This booking was cancelled.":
    "Cette réservation a été annulée.",
  "To meet, book a new time on {page}.":
    "Pour vous voir, réservez un nouveau créneau sur {page}.",
  "{name} couldn't take this time.":
    "{name} n'était pas disponible à cette heure.",
  "To meet, ask for another time on {page}.":
    "Pour vous voir, demandez un autre créneau sur {page}.",
  "This meeting has already happened, so it can't be changed.":
    "Ce rendez-vous est déjà passé, il ne peut donc plus être modifié.",
  "Waiting for {name} to confirm.":
    "En attente de la confirmation de {name}.",
  "You'll get an email either way.":
    "Vous recevrez un e-mail dans tous les cas.",
  "{name} approves each time. To change it, cancel this booking and ask for another.":
    "{name} approuve chaque créneau. Pour en changer, annulez cette réservation et demandez-en une autre.",
  "Are you coming? {name} would like to know.":
    "Venez-vous ? {name} aimerait le savoir.",
  "If you don't answer, this meeting may be cancelled.":
    "Sans réponse, ce rendez-vous pourra être annulé.",
  "You're coming. {name} can see that.":
    "Votre venue est confirmée. {name} peut le voir.",
  "Yes, I'm coming":
    "Oui, je viens",
  "Move":
    "Déplacer",
  "Withdraw request":
    "Retirer la demande",
  "Cancel booking":
    "Annuler la réservation",
  "What to cancel":
    "Que faut-il annuler",
  "Just this meeting":
    "Seulement ce rendez-vous",
  "This one and the one after it":
    "Celui-ci et le suivant",
  "This one and the {n} after it":
    "Celui-ci et les {n} suivants",
  "Reason for cancelling":
    "Motif de l'annulation",
  "Optional. {name} will see it.":
    "Facultatif. {name} le verra.",
  "Yes, cancel booking":
    "Oui, annuler la réservation",
  "Keep booking":
    "Garder la réservation",
  "Meeting {n} of {total}":
    "Rendez-vous {n} sur {total}",
  "Cancelled":
    "Annulé",
  "Done":
    "Terminé",
  "This meeting":
    "Ce rendez-vous",
  "{day}, {start} to {end}":
    "{day}, de {start} à {end}",
  "Yes, cancel them all":
    "Oui, tout annuler",
  "That did not go through. Try again.":
    "Cela n'a pas fonctionné. Réessayez.",
  "The cancellation did not go through. Try again.":
    "L'annulation n'a pas fonctionné. Réessayez.",
  "1 can make it":
    "1 disponible",
  "{n} can make it":
    "{n} disponibles",
  "{n} if needed":
    "{n} si besoin",
  "Nobody yet":
    "Personne pour l'instant",
  "{name} picked {time}.":
    "{name} a choisi {time}.",
  "If you're invited, the details are in your email.":
    "Si vous êtes invité, les détails sont dans votre e-mail.",
  "This poll is closed.":
    "Ce sondage est fermé.",
  "This poll isn't taking answers any more. {name} will pick a time.":
    "Ce sondage n'accepte plus de réponses. {name} choisira un créneau.",
  "None of these times are free any more. {name} can suggest new ones.":
    "Aucun de ces créneaux n'est encore libre. {name} peut en proposer d'autres.",
  "Which times work for you? {name} will pick one.":
    "Quels créneaux vous conviennent ? {name} en choisira un.",
  "Answer by {time}.":
    "Répondez avant le {time}.",
  "{name}'s calendar can't be checked right now, so the times will be confirmed later.":
    "L'agenda de {name} ne peut pas être consulté pour le moment. Les créneaux seront confirmés plus tard.",
  "Works":
    "Ça me va",
  "If needed":
    "Si besoin",
  "Doesn't work":
    "Impossible",
  "No longer free":
    "Plus libre",
  "Name":
    "Nom",
  "Email":
    "E-mail",
  "Save changes":
    "Enregistrer",
  "Send answers":
    "Envoyer les réponses",
  "Only {name} sees who answered. Answers are deleted 30 days after the poll closes.":
    "Seul {name} voit qui a répondu. Les réponses sont supprimées 30 jours après la fermeture du sondage.",
  "Your changes are saved.":
    "Vos modifications sont enregistrées.",
  "Your answers are in. {name} will pick a time.":
    "Vos réponses sont enregistrées. {name} choisira un créneau.",
  "Keep this link in case you need to change them. It's only for you.":
    "Gardez ce lien au cas où vous voudriez les modifier. Il est réservé à vous seul.",
  "Copy link":
    "Copier le lien",
  "Your answers did not go through. Try again.":
    "Vos réponses n'ont pas été envoyées. Réessayez.",
  "Copied":
    "Copié",
  "{question} (optional)":
    "{question} (facultatif)",
  "Leave this empty":
    "Laissez ce champ vide",
  "Continue":
    "Continuer",
  "{name} sees your answers.":
    "{name} voit vos réponses.",
  "Thanks. Your next step is on another page.":
    "Merci. La prochaine étape est sur une autre page.",
  "A few questions from {name}.":
    "Quelques questions de {name}.",
  "We can't find that page":
    "Cette page est introuvable",
  "The link may be mistyped, or the page may have moved. Ask the person who shared it for a fresh link.":
    "Le lien contient peut-être une erreur, ou la page a été déplacée. Demandez un nouveau lien à la personne qui l'a partagé.",
  "Page not found":
    "Page introuvable",
  "Leave the waitlist":
    "Quitter la liste d'attente",
  "Leave the waitlist?":
    "Quitter la liste d'attente ?",
  "You won't hear when a time opens up for {event} with {name}.":
    "Vous ne serez plus prévenu quand un créneau se libère pour {event} avec {name}.",
  "Send request":
    "Envoyer la demande",
  "Book meeting":
    "Réserver",
  "Move your booking":
    "Déplacer votre réservation",
  "Book {n} minutes with {name}.":
    "Réservez {n} minutes avec {name}.",
  "{name} confirms each booking":
    "{name} confirme chaque réservation",
  "We'll email you {n} hours before to confirm. If you don't, this time may be freed.":
    "Nous vous écrirons {n} heures avant pour confirmer. Sans réponse, ce créneau pourra être libéré.",
  "Booked for {time}":
    "Réservé pour le {time}",
  "Pick a time":
    "Choisissez un créneau",
  "Previous month":
    "Mois précédent",
  "Next month":
    "Mois suivant",
  "Tell me if a time opens up":
    "Me prévenir si un créneau se libère",
  "It's now booked for {time}.":
    "Elle est actuellement prévue le {time}.",
  "Move booking":
    "Déplacer",
  "Change time":
    "Changer de créneau",
  "How often":
    "À quelle fréquence",
  "Just once":
    "Une seule fois",
  "Every week":
    "Chaque semaine",
  "Every {n} weeks":
    "Toutes les {n} semaines",
  "How many meetings":
    "Combien de rendez-vous",
  "Your dates":
    "Vos dates",
  "Add your details":
    "Vos coordonnées",
  "Other guests can see your name and email.":
    "Les autres invités peuvent voir votre nom et votre adresse e-mail.",
  "Once it's booked, other guests can see your name and email.":
    "Une fois la réservation faite, les autres invités pourront voir votre nom et votre adresse e-mail.",
  "The invite and joining details go here.":
    "L'invitation et les détails seront envoyés ici.",
  "Where do you want to meet?":
    "Où souhaitez-vous vous retrouver ?",
  "You'll get the address once you book.":
    "Vous recevrez l’adresse une fois la réservation faite.",
  "Phone call":
    "Appel",
  "{name} calls you.":
    "{name} vous appelle.",
  "Your phone number":
    "Votre numéro de téléphone",
  "You can cancel until 1 hour before.":
    "Vous pouvez annuler jusqu’à 1 heure avant.",
  "You can cancel until {n} hours before.":
    "Vous pouvez annuler jusqu’à {n} heures avant.",
  "You can cancel or move until 1 hour before.":
    "Vous pouvez déplacer ou annuler jusqu’à 1 heure avant.",
  "You can cancel or move until {n} hours before.":
    "Vous pouvez déplacer ou annuler jusqu’à {n} heures avant.",
  "Phone number":
    "Numéro de téléphone",
  "{name} will call you on this number.":
    "{name} vous appellera à ce numéro.",
  "Reply STOP to end texts.":
    "Répondez STOP pour ne plus recevoir de SMS.",
  "Mobile number for a text reminder":
    "Numéro de mobile pour un rappel par SMS",
  "With its country code, such as +14155550123. Leave it empty for no text.":
    "Avec l'indicatif du pays, par exemple +14155550123. Laissez vide si vous ne voulez pas de SMS.",
  "Text me a reminder before this meeting. {name} sends it to this number. Message and data rates may apply. Reply STOP to end them.":
    "Envoyez-moi un rappel par SMS avant ce rendez-vous. {name} l'envoie à ce numéro. Des frais de messages et de données peuvent s'appliquer. Répondez STOP pour ne plus en recevoir.",
  "Enter your mobile number with its country code, such as +14155550123.":
    "Saisissez votre numéro de mobile avec l'indicatif du pays, par exemple +14155550123.",
  "Tick the box to get a text, or clear the number.":
    "Cochez la case pour recevoir un SMS, ou effacez le numéro.",
  "Texts can't go to that country yet. Clear the number to book without one.":
    "Les SMS ne peuvent pas encore être envoyés dans ce pays. Effacez le numéro pour réserver sans SMS.",
  "Hear when a time opens up":
    "Être prévenu quand un créneau se libère",
  "Choose the days that work. If a time opens up on one of them, we'll email you a link to book it. Times aren't held.":
    "Choisissez les jours qui vous conviennent. Si un créneau se libère, nous vous enverrons un lien pour le réserver. Les créneaux ne sont pas gardés.",
  "First day":
    "Premier jour",
  "Last day":
    "Dernier jour",
  "Tell me":
    "Me prévenir",
  "Back to the calendar":
    "Retour au calendrier",
  "We'll let you know":
    "Nous vous préviendrons",
  "Meeting moved":
    "Rendez-vous déplacé",
  "You're booked.":
    "C’est réservé.",
  "Times are in {zone}.":
    "Fuseau horaire {zone}.",
  "{day}, today":
    "{day}, aujourd'hui",
  "{n} open times":
    "{n} créneaux libres",
  "no open times":
    "aucun créneau libre",
  "1 place left":
    "1 place restante",
  "{n} places left":
    "{n} places restantes",
  "1 time on {day}":
    "1 créneau le {day}",
  "{n} times on {day}":
    "{n} créneaux le {day}",
  "Finding open times.":
    "Recherche des créneaux libres.",
  "Open times did not load. Refresh the page to try again.":
    "Les créneaux n'ont pas pu être chargés. Actualisez la page pour réessayer.",
  "Open times did not load. Check your connection and refresh.":
    "Les créneaux n'ont pas pu être chargés. Vérifiez votre connexion et actualisez la page.",
  "No open times in {month}. Try the next month.":
    "Aucun créneau libre en {month}. Essayez le mois suivant.",
  "We couldn't make this booking.":
    "Nous n’avons pas pu faire cette réservation.",
  "Contact {name} another way.":
    "Contactez {name} autrement.",
  "Add guests":
    "Ajouter des invités",
  "Guests":
    "Invités",
  "Remove guest":
    "Retirer l’invité",
  "They get the invite and any changes. Up to 10.":
    "Ils reçoivent l’invitation et les changements. Jusqu’à 10.",
  "{email} is invited too.":
    "{email} est aussi invité.",
  "{emails} are invited too.":
    "{emails} sont aussi invités.",
  "The week of {day} is full.":
    "La semaine du {day} est complète.",
  "{month} is full.":
    "Il n’y a plus de place en {month}.",
  "See {month}":
    "Voir {month}",
  "{time} is too far ahead to book.":
    "Il est trop tôt pour réserver le {time}.",
  "{time} is too far ahead to book, so it's left out.":
    "Il est trop tôt pour réserver le {time}, cette date est donc retirée.",
  "{time} is too soon to book.":
    "Il est trop tard pour réserver le {time}.",
  "{time} is too soon to book, so it's left out.":
    "Il est trop tard pour réserver le {time}, cette date est donc retirée.",
  "{time} isn't open.":
    "{time} n'est pas libre.",
  "{time} isn't open, so it's left out.":
    "{time} n'est pas libre, cette date est donc retirée.",
  "Book {n} meetings":
    "Réserver {n} rendez-vous",
  "Instead of {day}":
    "À la place du {day}",
  "Choose what to do":
    "Choisissez quoi faire",
  "Leave it out":
    "La retirer",
  "Every date is open.":
    "Toutes les dates sont libres.",
  "{n} of {total} dates are open.":
    "{n} dates sur {total} sont libres.",
  "Checking every date.":
    "Vérification de toutes les dates.",
  "Your dates did not load. Choose how often again.":
    "Vos dates n'ont pas pu être chargées. Choisissez à nouveau la fréquence.",
  "The first is {day} at {time} ({zone}) with {name} for {n} minutes.":
    "Le premier est le {day} à {time} ({zone}) avec {name}, pour {n} minutes.",
  "{day} at {time} ({zone}) with {name} for {n} minutes.":
    "{day} à {time} ({zone}) avec {name}, pour {n} minutes.",
  "Moving":
    "Déplacement en cours",
  "The change did not go through. Try again.":
    "Le changement n'a pas fonctionné. Réessayez.",
  "Your calendar invite moves too.":
    "L'invitation dans votre agenda est aussi déplacée.",
  "Back to your booking":
    "Retour à votre réservation",
  "Enter your name.":
    "Saisissez votre nom.",
  "Enter a valid email address.":
    "Saisissez une adresse e-mail valide.",
  "Enter a phone number we can call you on.":
    "Saisissez un numéro où nous pouvons vous appeler.",
  "Please answer {question}":
    "Veuillez répondre à {question}",
  "Your answer to {question} is too long.":
    "Votre réponse à {question} est trop longue.",
  "Enter a valid phone number for {question}":
    "Saisissez un numéro de téléphone valide pour {question}",
  "Wait for your dates to load, or choose Just once.":
    "Attendez que vos dates soient chargées, ou choisissez Une seule fois.",
  "Choose another time instead of {day}, or leave it out.":
    "Choisissez un autre créneau à la place du {day}, ou retirez-le.",
  "None of these dates are open. Pick another time.":
    "Aucune de ces dates n'est libre. Choisissez un autre créneau.",
  "Sending":
    "Envoi en cours",
  "Booking":
    "Réservation en cours",
  "The booking did not go through. Try again.":
    "La réservation n'a pas fonctionné. Réessayez.",
  "{n} meetings booked":
    "{n} rendez-vous réservés",
  "Everything you need is on its way to {email}.":
    "Tout ce qu'il vous faut est en route vers {email}.",
  "See you then.":
    "À bientôt.",
  "Request sent":
    "Demande envoyée",
  "{name} will confirm it soon.":
    "{name} vous répondra bientôt.",
  "You'll get an email at {email} either way.":
    "Vous recevrez un e-mail à {email} dans tous les cas.",
  "A calendar invite is on its way to {email}.":
    "Une invitation d'agenda est en route vers {email}.",
  "A calendar invite with the meeting link is on its way to {email}.":
    "Une invitation d'agenda avec le lien de la réunion est en route vers {email}.",
  "Open meeting link":
    "Ouvrir le lien de la réunion",
  "See your meetings":
    "Voir vos rendez-vous",
  "See your request":
    "Voir votre demande",
  "View or cancel booking":
    "Voir ou annuler la réservation",
  "Keep this link to check or withdraw your request.":
    "Gardez ce lien pour suivre ou retirer votre demande.",
  "Keep this link to cancel later.":
    "Gardez ce lien pour annuler plus tard.",
  "Keep this link to change your booking later.":
    "Gardez ce lien pour modifier votre réservation plus tard.",
  "Choose a first day within the next 60 days.":
    "Choisissez un premier jour dans les 60 prochains jours.",
  "Choose a last day within the next 60 days.":
    "Choisissez un dernier jour dans les 60 prochains jours.",
  "The last day has to be on or after the first one.":
    "Le dernier jour ne peut pas être avant le premier.",
  "If a time opens up on those days, an email goes to {email}. It's one a day at most, with a link to leave.":
    "Si un créneau se libère ces jours-là, un e-mail sera envoyé à {email}. Un par jour au maximum, avec un lien pour quitter la liste.",
  "{time} isn't open any more.":
    "{time} n'est plus libre.",
  "These times are open.":
    "Ces créneaux sont libres.",
  "{day} at {time}":
    "{day} à {time}",
  "{time} is no longer open. Nothing is booked yet.":
    "{time} n'est plus libre. Rien n'est encore réservé.",
  "{times} are no longer open. Nothing is booked yet.":
    "{times} ne sont plus libres. Rien n'est encore réservé.",
  "You'll meet one of {names}":
    "Vous verrez l'un de ceux-ci, {names}",
  "With {names}":
    "Avec {names}",
  "{day} opened up for {event}":
    "Un créneau s'est libéré le {day} pour {event}",
  "A time opened up":
    "Un créneau s'est libéré",
  "Hi {guest}, you can now book {event} with {name} at this time.":
    "Bonjour {guest}, vous pouvez maintenant réserver {event} avec {name} à cette heure.",
  "It isn't held for you, so someone else may book it first.":
    "Il n'est pas gardé pour vous, quelqu'un d'autre peut donc le réserver avant.",
  "Book this time":
    "Réserver ce créneau",
  "Don't need it any more?":
    "Vous n'en avez plus besoin ?",
  "You get this because you asked to hear when a time opens up.":
    "Vous recevez cet e-mail parce que vous avez demandé à être prévenu quand un créneau se libère.",

  // Errors
  "Something went wrong":
    "Un problème est survenu",
  "Too many requests. Wait a minute and try again.":
    "Trop de tentatives. Attendez une minute et réessayez.",
  "Confirm you're not a robot, then try again.":
    "Confirmez que vous n'êtes pas un robot, puis réessayez.",
  "No such link":
    "Ce lien n'existe pas",
  "No such person":
    "Cette personne n'existe pas",
  "No such event":
    "Ce rendez-vous n'existe pas",
  "No such poll":
    "Ce sondage n'existe pas",
  "This link has already been used":
    "Ce lien a déjà été utilisé",
  "This link doesn't match a booking":
    "Ce lien ne correspond à aucune réservation",
  "This booking was already cancelled":
    "Cette réservation est déjà annulée",
  "This request was declined":
    "Cette demande a été refusée",
  "This meeting has already happened":
    "Ce rendez-vous est déjà passé",
  "Wait for {name} to confirm before moving it":
    "Attendez la confirmation de {name} avant de déplacer le rendez-vous",
  "{name} approves each time. Cancel this booking, then ask for another time.":
    "{name} approuve chaque créneau. Annulez cette réservation, puis demandez un autre créneau.",
  "Thanks for your answers.":
    "Merci pour vos réponses.",
  "Thanks for your answers. Ask {name} how to book a time.":
    "Merci pour vos réponses. Demandez à {name} comment réserver un créneau.",
  "The calendar could not be checked. Try again in a moment.":
    "L'agenda n'a pas pu être consulté. Réessayez dans un instant.",
  "That time is too soon. Book at least {length} ahead.":
    "Ce créneau est trop proche. Réservez au moins {length} à l'avance.",
  "That time has passed":
    "Ce créneau est passé",
  "That date is too far ahead. Book within {n} days.":
    "Cette date est trop lointaine. Réservez dans les {n} prochains jours.",
  "That week is fully booked for this event. Pick another week.":
    "Cette semaine est complète pour cet événement. Choisissez une autre semaine.",
  "That month is fully booked for this event. Pick another month.":
    "Ce mois est complet pour cet événement. Choisissez un autre mois.",
  "We couldn't make this booking. Contact {name} another way.":
    "Nous n’avons pas pu faire cette réservation. Contactez {name} autrement.",
  "Pick all that fit.":
    "Choisissez tout ce qui convient.",
  "Pick at least one.":
    "Choisissez au moins une option.",
  'Pick from the choices for "{question}"':
    "Choisissez parmi les options de « {question} ».",
  "Changes are closed.":
    "Les modifications sont closes.",
  "You could move or cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Vous pouviez déplacer ou annuler jusqu’à 1 heure avant. Pour modifier maintenant, écrivez à {name} à {email}.",
  "You could cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Vous pouviez annuler jusqu’à 1 heure avant. Pour modifier maintenant, écrivez à {name} à {email}.",
  "You could cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Vous pouviez annuler jusqu’à {n} heures avant. Pour modifier maintenant, écrivez à {name} à {email}.",
  "You could move or cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Vous pouviez déplacer ou annuler jusqu’à {n} heures avant. Pour modifier maintenant, écrivez à {name} à {email}.",
  "You've moved this booking as often as you can. To move it again, write to {name} at {email}. You can still cancel.":
    "Vous avez déplacé ce rendez-vous autant de fois que possible. Pour le déplacer encore, écrivez à {name} à {email}. Vous pouvez toujours annuler.",
  "In person":
    "En personne",
  "Pick one of the lengths offered":
    "Choisissez l’une des durées proposées",
  "Pick one of the places offered":
    "Choisissez l’un des lieux proposés",
  "{guest} added you to their meeting with {name}.":
    "{guest} vous a ajouté à son rendez-vous avec {name}.",
  "The meeting {guest} added you to is at its new time.":
    "Le rendez-vous auquel {guest} vous a ajouté a changé d’heure.",
  "The meeting {guest} added you to is cancelled.":
    "Le rendez-vous auquel {guest} vous a ajouté est annulé.",
  "Adding guests isn't open yet":
    "L’ajout d’invités n’est pas encore possible",
  "You can add up to 10 guests":
    "Vous pouvez ajouter jusqu’à 10 invités",
  "You can't add guests to this booking":
    "Vous ne pouvez pas ajouter d’invités à cette réservation",
  "That day is fully booked for this event. Pick another day.":
    "Ce jour est complet. Choisissez-en un autre.",
  "That time is no longer open":
    "Ce créneau n'est plus libre",
  "That time was just taken":
    "Ce créneau vient d'être pris",
  "Name is required, up to 100 characters":
    "Saisissez votre nom, 100 caractères au maximum",
  "Enter your name, up to 100 characters":
    "Saisissez votre nom, 100 caractères au maximum",
  "Name looks wrong":
    "Le nom semble incorrect",
  "Email looks wrong":
    "L'adresse e-mail semble incorrecte",
  "Enter a valid email address":
    "Saisissez une adresse e-mail valide",
  "Enter a phone number we can call you on":
    "Saisissez un numéro où nous pouvons vous appeler",
  "{name} can't take more bookings today. Try again tomorrow.":
    "{name} ne peut plus prendre de réservations aujourd'hui. Réessayez demain.",
  "{name} can't take new bookings right now. Try again later.":
    "{name} ne peut pas prendre de nouvelles réservations pour le moment. Réessayez plus tard.",
  "{name} can't take that many bookings this month. Choose fewer.":
    "{name} ne peut pas prendre autant de réservations ce mois-ci. Choisissez-en moins.",
  "Nobody can take this booking right now. Try again later.":
    "Personne ne peut prendre cette réservation pour le moment. Réessayez plus tard.",
  "This booking can't be made right now. Try again later.":
    "Cette réservation n'est pas possible pour le moment. Réessayez plus tard.",
  "This can only be booked one at a time":
    "La réservation se fait une à la fois",
  "Choose how often from the options":
    "Choisissez la fréquence parmi les options",
  "Choose 2 to {max} meetings":
    "Choisissez de 2 à {max} rendez-vous",
  "Those dates don't make a run. Load the page again and choose the time once more.":
    "Ces dates ne forment pas une série. Rechargez la page et choisissez à nouveau le créneau.",
  "Two of those meetings are too close together. Pick another time for one of them.":
    "Deux de ces rendez-vous sont trop rapprochés. Choisissez un autre créneau pour l'un d'eux.",
  "One of those times was just taken. Nothing is booked yet.":
    "L'un de ces créneaux vient d'être pris. Rien n'est encore réservé.",
  "Keep the reason to 500 characters or fewer":
    "Limitez le motif à 500 caractères",
  "No meetings left to cancel":
    "Il n'y a plus de rendez-vous à annuler",
  "No open booking with that id":
    "Cette réservation n'est plus active",
  "This event type was deleted, so its bookings can't be moved. Cancel and book again.":
    "Ce type de rendez-vous a été supprimé, il ne peut donc pas être déplacé. Annulez et réservez à nouveau.",
  "Group bookings can't be moved. Cancel this one and book another time.":
    "Les réservations de groupe ne peuvent pas être déplacées. Annulez celle-ci et choisissez un autre créneau.",
  "That's the time it's already booked for":
    "C'est déjà l'heure prévue",
  "This meeting changed. Check its time, then confirm again.":
    "Ce rendez-vous a changé. Vérifiez l'heure, puis confirmez à nouveau.",
  "Please answer \"{question}\"":
    "Veuillez répondre à \"{question}\"",
  "The answer to \"{question}\" is too long. Keep it to {max} characters or fewer.":
    "La réponse à \"{question}\" est trop longue. Limitez-la à {max} caractères.",
  "The answer to \"{question}\" has characters we can't use. Type it again.":
    "La réponse à \"{question}\" contient des caractères non acceptés. Saisissez-la à nouveau.",
  "Enter a valid phone number for \"{question}\"":
    "Saisissez un numéro de téléphone valide pour \"{question}\"",
  "Pick one of the choices for \"{question}\"":
    "Choisissez une des options pour \"{question}\"",
  "Enter a valid email address for \"{question}\"":
    "Saisissez une adresse e-mail valide pour \"{question}\"",
  "Enter a number for \"{question}\"":
    "Saisissez un nombre pour \"{question}\"",
  "Enter a number up to {max} for \"{question}\"":
    "Saisissez un nombre de {max} au maximum pour \"{question}\"",
  "Enter a number of at least {min} for \"{question}\"":
    "Saisissez un nombre d'au moins {min} pour \"{question}\"",
  "Enter a number from {min} to {max} for \"{question}\"":
    "Saisissez un nombre de {min} à {max} pour \"{question}\"",
  "This poll isn't taking answers any more":
    "Ce sondage n'accepte plus de réponses",
  "Say whether at least one time works":
    "Indiquez si au moins un créneau vous convient",
  "The times changed. Reload the page and answer again.":
    "Les créneaux ont changé. Rechargez la page et répondez à nouveau.",
  "This link doesn't match an answer":
    "Ce lien ne correspond à aucune réponse",
  "This poll has all the answers it can take. Reach the person who sent it another way.":
    "Ce sondage a atteint le nombre maximal de réponses. Contactez autrement la personne qui l'a envoyé.",
  "This form isn't taking answers any more":
    "Ce formulaire n'accepte plus de réponses",
  "There's no waitlist for this":
    "Il n'y a pas de liste d'attente pour ceci",
  "Choose the days that work for you":
    "Choisissez les jours qui vous conviennent",
  "The last day has to be on or after the first one":
    "Le dernier jour ne peut pas être avant le premier",
  "Those days have passed":
    "Ces jours sont passés",
  "Choose days within the next {n} days":
    "Choisissez des jours dans les {n} prochains jours",
  "You've joined many times today. Try again tomorrow.":
    "Vous vous êtes inscrit de nombreuses fois aujourd'hui. Réessayez demain.",
  "You've tried to book many times today. Try again tomorrow.":
    "Vous avez essayé de réserver de nombreuses fois aujourd'hui. Réessayez demain.",
  "The waitlist is full right now. Try again another day.":
    "La liste d'attente est complète. Réessayez un autre jour.",
  "This link doesn't work":
    "Ce lien ne fonctionne pas",
  "1 hour":
    "1 heure",
  "{n} hours":
    "{n} heures",
});
