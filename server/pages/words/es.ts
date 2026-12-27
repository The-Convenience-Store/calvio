// Guests' sentences in Spanish. A draft until someone who speaks it has read every line. See docs/languages.md.
import { words } from "./en.ts";

export const ES = words({
  "and":
    "y",
  "{n} others":
    "{n} más",
  "{day}, {start} to {end} ({zone} time)":
    "{day}, de {start} a {end} (hora de {zone})",
  "Answers":
    "Respuestas",
  "Cancel":
    "Cancelar",
  "Move or cancel":
    "Cambiar la hora o cancelar",
  "Cancel at {url}":
    "Cancela en {url}",
  "Move or cancel at {url}":
    "Cambia la hora o cancela en {url}",
  "Join meeting":
    "Entrar en la reunión",
  "{event} with {name}":
    "{event} con {name}",
  "Confirm you're coming":
    "Confirma que vienes",
  "Book again":
    "Reservar de nuevo",
  "Book a new time":
    "Reservar otra hora",
  "Need to change it?":
    "¿Necesitas cambiarla?",
  "You can cancel from your booking page, then book another time.":
    "Puedes cancelar desde la página de tu reserva y luego reservar otra hora.",
  "You can move or cancel from your booking page.":
    "Puedes cambiar la hora o cancelar desde la página de tu reserva.",
  "Sent for {name}. Reply to reach them.":
    "Enviado en nombre de {name}. Responde para escribirle.",
  "Reason":
    "Motivo",
  "{n} meetings of {event} with {name} are booked":
    "{n} reuniones de {event} con {name} reservadas",
  "Your meetings are booked":
    "Tus reuniones están reservadas",
  "You're booked with {name} for {n} meetings.":
    "Tienes {n} reuniones reservadas con {name}.",
  "Open the attached file to add them to your calendar.":
    "Abre el archivo adjunto para añadirlas a tu calendario.",
  "{n} meetings of {event} with {name} are cancelled":
    "{n} reuniones de {event} con {name} canceladas",
  "Your meetings are cancelled":
    "Tus reuniones están canceladas",
  "These meetings are cancelled. You can book new times any time.":
    "Estas reuniones están canceladas. Puedes reservar otras horas cuando quieras.",
  "{name} cancelled these meetings. You can book new times any time.":
    "{name} ha cancelado estas reuniones. Puedes reservar otras horas cuando quieras.",
  "Your calendar":
    "Tu calendario",
  "If you added these from our file, take them off your calendar too.":
    "Si las añadiste con nuestro archivo, quítalas también de tu calendario.",
  "{event} with {name} is booked":
    "{event} con {name}, reserva confirmada",
  "Your meeting is booked":
    "Tu reunión está reservada",
  "You're booked with {name}.":
    "Tienes una reunión con {name}.",
  "You asked to book {event} with {name}":
    "Has pedido reservar {event} con {name}",
  "Your request is sent":
    "Tu solicitud se ha enviado",
  "{name} will confirm it soon. You'll get an email either way.":
    "{name} la confirmará pronto. Recibirás un correo en cualquier caso.",
  "{event} with {name} wasn't confirmed":
    "{event} con {name} no se ha confirmado",
  "Your request was declined":
    "Tu solicitud se ha rechazado",
  "{name} can't make this time. You can ask for another time.":
    "{name} no puede a esa hora. Puedes pedir otra.",
  "{event} with {name} has moved":
    "{event} con {name} ha cambiado de hora",
  "Your meeting has moved":
    "Tu reunión ha cambiado de hora",
  "Your meeting is at its new time, now with {name}.":
    "Tu reunión tiene nueva hora, ahora con {name}.",
  "Your meeting is at its new time.":
    "Tu reunión tiene nueva hora.",
  "{name} moved your meeting to a new time.":
    "{name} ha cambiado la hora de tu reunión.",
  "{event} with {name} is cancelled":
    "{event} con {name}, reunión cancelada",
  "Your meeting is cancelled":
    "Tu reunión está cancelada",
  "{name} closed their booking account, so your meeting is cancelled.":
    "{name} ha cerrado su cuenta de reservas, así que tu reunión está cancelada.",
  "We didn't hear from you, so your meeting is cancelled. You can book a new time any time.":
    "No hemos tenido respuesta tuya, así que tu reunión está cancelada. Puedes reservar otra hora cuando quieras.",
  "Your meeting is cancelled. You can book a new time any time.":
    "Tu reunión está cancelada. Puedes reservar otra hora cuando quieras.",
  "{name} cancelled your meeting. You can book a new time any time.":
    "{name} ha cancelado tu reunión. Puedes reservar otra hora cuando quieras.",
  "Reminder, {event} with {name} is coming up":
    "Recordatorio, {event} con {name} se acerca",
  "Your meeting is coming up":
    "Tu reunión se acerca",
  "A reminder of your meeting with {name} on {day}.":
    "Te recordamos tu reunión con {name} el {day}.",
  "Are you coming to {event} with {name}?":
    "¿Vienes a {event} con {name}?",
  "Are you coming?":
    "¿Vienes?",
  "Let {name} know you'll be there on {day}.":
    "Dile a {name} que vendrás el {day}.",
  "If we don't hear from you by {time}, your meeting may be cancelled.":
    "Si no tenemos respuesta antes del {time}, tu reunión podría cancelarse.",
  "Can't make it?":
    "¿No puedes venir?",
  "You can cancel from the same page.":
    "Puedes cancelar desde la misma página.",
  "You can pick another time or cancel from the same page.":
    "Puedes elegir otra hora o cancelar desde la misma página.",
  "Still coming to {event} with {name}?":
    "¿Sigues viniendo a {event} con {name}?",
  "Are you still coming?":
    "¿Sigues viniendo?",
  "We haven't heard from you. Confirm by {time}, or your meeting will be cancelled.":
    "No hemos tenido respuesta tuya. Confirma antes del {time} o tu reunión se cancelará.",
  "Your private link":
    "Tu enlace privado",
  "Reminder, {event} with {name} starts in an hour":
    "Recordatorio, {event} con {name} empieza en una hora",
  "Your meeting starts in an hour":
    "Tu reunión empieza en una hora",
  "Your meeting with {name} starts soon.":
    "Tu reunión con {name} empieza pronto.",
  "Not taking bookings right now":
    "Ahora no se aceptan reservas",
  "{name} can't take new bookings here at the moment. Try again later.":
    "{name} no puede aceptar nuevas reservas aquí por ahora. Inténtalo más tarde.",
  "Not taking bookings":
    "Sin reservas",
  "You're off the waitlist":
    "Ya no estás en la lista de espera",
  "You won't get any more emails about it.":
    "No recibirás más correos sobre esto.",
  "Off the waitlist":
    "Fuera de la lista de espera",
  "This link has been used":
    "Este enlace ya se ha usado",
  "It was for one booking. Ask {name} for a new link if you need another time.":
    "Era para una sola reserva. Pide a {name} un enlace nuevo si necesitas otra hora.",
  "Link used":
    "Enlace usado",
  "This form is closed":
    "Este formulario está cerrado",
  "Ask {name} how to book a time.":
    "Pregunta a {name} cómo reservar una hora.",
  "Form closed":
    "Formulario cerrado",
  "Phone call, {name} calls you":
    "Llamada, {name} te llama",
  "Phone call, you call {name}":
    "Llamada, tú llamas a {name}",
  "In person, {place}":
    "En persona, {place}",
  "Video call":
    "Videollamada",
  "Join on Zoom at {url}":
    "Entra en Zoom en {url}",
  "{name} will send you the Zoom link.":
    "{name} te enviará el enlace de Zoom.",
  "{name} will call you on {number}.":
    "{name} te llamará al {number}.",
  "Call {name} on {number}.":
    "Llama a {name} al {number}.",
  "Meet at {place}.":
    "Nos vemos en {place}.",
  "Join at {url}":
    "Entra en {url}",
  "Legal":
    "Información legal",
  "Privacy":
    "Privacidad (en inglés)",
  "Terms":
    "Condiciones (en inglés)",
  "Language":
    "Idioma",
  "Book time with {name}.":
    "Reserva una hora con {name}.",
  "Book time with me.":
    "Reserva un hueco conmigo.",
  "How long?":
    "¿Cuánto tiempo?",
  "{n} min":
    "{n} min",
  "{n} minutes":
    "{n} minutos",
  "There's nothing to book here yet. Check back soon.":
    "Aún no hay nada que reservar aquí. Vuelve pronto.",
  "the team's page":
    "la página del equipo",
  "{name}'s page":
    "la página de {name}",
  "Your booking with {name}":
    "Tu reserva con {name}",
  "Continue to {site}":
    "Continuar a {site}",
  "We didn't hear from you, so this booking was cancelled.":
    "No hemos tenido respuesta tuya, así que esta reserva se canceló.",
  "This booking was cancelled.":
    "Esta reserva se canceló.",
  "To meet, book a new time on {page}.":
    "Para reuniros, reserva otra hora en {page}.",
  "{name} couldn't take this time.":
    "{name} no podía a esa hora.",
  "To meet, ask for another time on {page}.":
    "Para reuniros, pide otra hora en {page}.",
  "This meeting has already happened, so it can't be changed.":
    "Esta reunión ya ha tenido lugar, así que no se puede cambiar.",
  "Waiting for {name} to confirm.":
    "Esperando a que {name} confirme.",
  "You'll get an email either way.":
    "Recibirás un correo en cualquier caso.",
  "{name} approves each time. To change it, cancel this booking and ask for another.":
    "{name} aprueba cada hora. Para cambiarla, cancela esta reserva y pide otra.",
  "Are you coming? {name} would like to know.":
    "¿Vienes? A {name} le gustaría saberlo.",
  "If you don't answer, this meeting may be cancelled.":
    "Si no respondes, esta reunión podría cancelarse.",
  "You're coming. {name} can see that.":
    "Has confirmado que vienes. {name} puede verlo.",
  "Yes, I'm coming":
    "Sí, voy",
  "Move":
    "Cambiar la hora",
  "Withdraw request":
    "Retirar la solicitud",
  "Cancel booking":
    "Cancelar la reserva",
  "What to cancel":
    "Qué cancelar",
  "Just this meeting":
    "Solo esta reunión",
  "This one and the one after it":
    "Esta y la siguiente",
  "This one and the {n} after it":
    "Esta y las {n} siguientes",
  "Reason for cancelling":
    "Motivo de la cancelación",
  "Optional. {name} will see it.":
    "Opcional. {name} lo verá.",
  "Yes, cancel booking":
    "Sí, cancelar la reserva",
  "Keep booking":
    "Mantener la reserva",
  "Meeting {n} of {total}":
    "Reunión {n} de {total}",
  "Cancelled":
    "Cancelada",
  "Done":
    "Hecha",
  "This meeting":
    "Esta reunión",
  "{day}, {start} to {end}":
    "{day}, de {start} a {end}",
  "Yes, cancel them all":
    "Sí, cancelar todas",
  "That did not go through. Try again.":
    "No ha funcionado. Inténtalo de nuevo.",
  "The cancellation did not go through. Try again.":
    "La cancelación no ha funcionado. Inténtalo de nuevo.",
  "1 can make it":
    "1 puede",
  "{n} can make it":
    "{n} pueden",
  "{n} if needed":
    "{n} si hace falta",
  "Nobody yet":
    "Nadie todavía",
  "{name} picked {time}.":
    "{name} ha elegido {time}.",
  "If you're invited, the details are in your email.":
    "Si te han invitado, los detalles están en tu correo.",
  "This poll is closed.":
    "Esta encuesta está cerrada.",
  "This poll isn't taking answers any more. {name} will pick a time.":
    "Esta encuesta ya no admite respuestas. {name} elegirá una hora.",
  "None of these times are free any more. {name} can suggest new ones.":
    "Ninguna de estas horas está libre ya. {name} puede proponer otras.",
  "Which times work for you? {name} will pick one.":
    "¿Qué horas te van bien? {name} elegirá una.",
  "Answer by {time}.":
    "Responde antes del {time}.",
  "{name}'s calendar can't be checked right now, so the times will be confirmed later.":
    "Ahora no se puede consultar el calendario de {name}, así que las horas se confirmarán más tarde.",
  "Works":
    "Me va bien",
  "If needed":
    "Si hace falta",
  "Doesn't work":
    "No puedo",
  "No longer free":
    "Ya no está libre",
  "Name":
    "Nombre",
  "Email":
    "Correo electrónico",
  "Save changes":
    "Guardar cambios",
  "Send answers":
    "Enviar respuestas",
  "Only {name} sees who answered. Answers are deleted 30 days after the poll closes.":
    "Solo {name} ve quién ha respondido. Las respuestas se borran 30 días después de cerrar la encuesta.",
  "Your changes are saved.":
    "Tus cambios se han guardado.",
  "Your answers are in. {name} will pick a time.":
    "Hemos recibido tus respuestas. {name} elegirá una hora.",
  "Keep this link in case you need to change them. It's only for you.":
    "Guarda este enlace por si necesitas cambiarlas. Es solo para ti.",
  "Copy link":
    "Copiar enlace",
  "Your answers did not go through. Try again.":
    "Tus respuestas no se han enviado. Inténtalo de nuevo.",
  "Copied":
    "Copiado",
  "{question} (optional)":
    "{question} (opcional)",
  "Leave this empty":
    "Deja esto vacío",
  "Continue":
    "Continuar",
  "{name} sees your answers.":
    "{name} ve tus respuestas.",
  "Thanks. Your next step is on another page.":
    "Gracias. El siguiente paso está en otra página.",
  "A few questions from {name}.":
    "Unas preguntas de {name}.",
  "We can't find that page":
    "No encontramos esa página",
  "The link may be mistyped, or the page may have moved. Ask the person who shared it for a fresh link.":
    "Puede que el enlace esté mal escrito o que la página haya cambiado de sitio. Pide un enlace nuevo a quien lo compartió.",
  "Page not found":
    "Página no encontrada",
  "Leave the waitlist":
    "Salir de la lista de espera",
  "Leave the waitlist?":
    "¿Salir de la lista de espera?",
  "You won't hear when a time opens up for {event} with {name}.":
    "No te avisaremos cuando quede libre una hora para {event} con {name}.",
  "Send request":
    "Enviar solicitud",
  "Book meeting":
    "Reservar",
  "Move your booking":
    "Cambia la hora de tu reserva",
  "Book {n} minutes with {name}.":
    "Reserva {n} minutos con {name}.",
  "{name} confirms each booking":
    "{name} confirma cada reserva",
  "We'll email you {n} hours before to confirm. If you don't, this time may be freed.":
    "Te escribiremos {n} horas antes para que confirmes. Si no lo haces, esta hora podría liberarse.",
  "Booked for {time}":
    "Reservada para el {time}",
  "Pick a time":
    "Elige una hora",
  "Previous month":
    "Mes anterior",
  "Next month":
    "Mes siguiente",
  "Tell me if a time opens up":
    "Avísame si queda libre una hora",
  "It's now booked for {time}.":
    "Ahora está reservada para el {time}.",
  "Move booking":
    "Cambiar la hora",
  "Change time":
    "Elegir otra hora",
  "How often":
    "Con qué frecuencia",
  "Just once":
    "Solo una vez",
  "Every week":
    "Cada semana",
  "Every {n} weeks":
    "Cada {n} semanas",
  "How many meetings":
    "Cuántas reuniones",
  "Your dates":
    "Tus fechas",
  "Add your details":
    "Añade tus datos",
  "Other guests can see your name and email.":
    "Los demás invitados pueden ver tu nombre y tu correo.",
  "Once it's booked, other guests can see your name and email.":
    "Cuando se reserve, los demás invitados podrán ver tu nombre y tu correo.",
  "The invite and joining details go here.":
    "Aquí enviaremos la invitación y los datos para entrar.",
  "Where do you want to meet?":
    "¿Dónde quieres que os reunáis?",
  "You'll get the address once you book.":
    "Recibirás la dirección cuando reserves.",
  "Phone call":
    "Llamada",
  "{name} calls you.":
    "{name} te llama.",
  "Your phone number":
    "Tu número de teléfono",
  "You can cancel until 1 hour before.":
    "Puedes cancelar hasta 1 hora antes.",
  "You can cancel until {n} hours before.":
    "Puedes cancelar hasta {n} horas antes.",
  "You can cancel or move until 1 hour before.":
    "Puedes mover o cancelar hasta 1 hora antes.",
  "You can cancel or move until {n} hours before.":
    "Puedes mover o cancelar hasta {n} horas antes.",
  "Phone number":
    "Número de teléfono",
  "{name} will call you on this number.":
    "{name} te llamará a este número.",
  "Reply STOP to end texts.":
    "Responde STOP para dejar de recibir SMS.",
  "Mobile number for a text reminder":
    "Número de móvil para un recordatorio por SMS",
  "With its country code, such as +14155550123. Leave it empty for no text.":
    "Con el prefijo del país, por ejemplo +14155550123. Déjalo vacío si no quieres SMS.",
  "Text me a reminder before this meeting. {name} sends it to this number. Message and data rates may apply. Reply STOP to end them.":
    "Envíame un recordatorio por SMS antes de esta reunión. {name} lo envía a este número. Pueden aplicarse tarifas de mensajes y datos. Responde STOP para dejar de recibirlos.",
  "Enter your mobile number with its country code, such as +14155550123.":
    "Introduce tu número de móvil con el prefijo del país, por ejemplo +14155550123.",
  "Tick the box to get a text, or clear the number.":
    "Marca la casilla para recibir un SMS o borra el número.",
  "Texts can't go to that country yet. Clear the number to book without one.":
    "Todavía no se pueden enviar SMS a ese país. Borra el número para reservar sin SMS.",
  "Hear when a time opens up":
    "Te avisamos cuando quede libre una hora",
  "Choose the days that work. If a time opens up on one of them, we'll email you a link to book it. Times aren't held.":
    "Elige los días que te van bien. Si queda libre una hora en uno de ellos, te enviaremos un enlace para reservarla. Las horas no se guardan.",
  "First day":
    "Primer día",
  "Last day":
    "Último día",
  "Tell me":
    "Avísame",
  "Back to the calendar":
    "Volver al calendario",
  "We'll let you know":
    "Te avisaremos",
  "Meeting moved":
    "Hora cambiada",
  "You're booked.":
    "Reserva hecha.",
  "Times are in {zone}.":
    "Horas en la zona {zone}.",
  "{day}, today":
    "{day}, hoy",
  "{n} open times":
    "{n} horas libres",
  "no open times":
    "sin horas libres",
  "1 place left":
    "Queda 1 plaza",
  "{n} places left":
    "Quedan {n} plazas",
  "1 time on {day}":
    "1 hora libre el {day}",
  "{n} times on {day}":
    "{n} horas libres el {day}",
  "Finding open times.":
    "Buscando horas libres.",
  "Open times did not load. Refresh the page to try again.":
    "No se han cargado las horas libres. Recarga la página para intentarlo de nuevo.",
  "Open times did not load. Check your connection and refresh.":
    "No se han cargado las horas libres. Comprueba tu conexión y recarga la página.",
  "No open times in {month}. Try the next month.":
    "No hay horas libres en {month}. Prueba el mes siguiente.",
  "We couldn't make this booking.":
    "No hemos podido hacer esta reserva.",
  "Contact {name} another way.":
    "Contacta con {name} de otra forma.",
  "Add guests":
    "Añadir invitados",
  "Guests":
    "Invitados",
  "Remove guest":
    "Quitar invitado",
  "They get the invite and any changes. Up to 10.":
    "Reciben la invitación y los cambios. Hasta 10.",
  "{email} is invited too.":
    "{email} también está invitado.",
  "{emails} are invited too.":
    "{emails} también están invitados.",
  "The week of {day} is full.":
    "La semana del {day} está completa.",
  "{month} is full.":
    "No queda sitio en {month}.",
  "See {month}":
    "Ver {month}",
  "{time} is too far ahead to book.":
    "Aún no se puede reservar el {time}.",
  "{time} is too far ahead to book, so it's left out.":
    "Aún no se puede reservar el {time}, así que se omite.",
  "{time} is too soon to book.":
    "Ya no hay tiempo para reservar el {time}.",
  "{time} is too soon to book, so it's left out.":
    "Ya no hay tiempo para reservar el {time}, así que se omite.",
  "{time} isn't open.":
    "{time} no está libre.",
  "{time} isn't open, so it's left out.":
    "{time} no está libre, así que se omite.",
  "Book {n} meetings":
    "Reservar {n} reuniones",
  "Instead of {day}":
    "En lugar del {day}",
  "Choose what to do":
    "Elige qué hacer",
  "Leave it out":
    "Omitirla",
  "Every date is open.":
    "Todas las fechas están libres.",
  "{n} of {total} dates are open.":
    "{n} de {total} fechas están libres.",
  "Checking every date.":
    "Comprobando todas las fechas.",
  "Your dates did not load. Choose how often again.":
    "No se han cargado tus fechas. Elige de nuevo la frecuencia.",
  "The first is {day} at {time} ({zone}) with {name} for {n} minutes.":
    "La primera es el {day} a las {time} ({zone}) con {name}, {n} minutos.",
  "{day} at {time} ({zone}) with {name} for {n} minutes.":
    "{day} a las {time} ({zone}) con {name}, {n} minutos.",
  "Moving":
    "Cambiando",
  "The change did not go through. Try again.":
    "El cambio no ha funcionado. Inténtalo de nuevo.",
  "Your calendar invite moves too.":
    "La invitación de tu calendario también cambia.",
  "Back to your booking":
    "Volver a tu reserva",
  "Enter your name.":
    "Escribe tu nombre.",
  "Enter a valid email address.":
    "Escribe un correo electrónico válido.",
  "Enter a phone number we can call you on.":
    "Escribe un número de teléfono al que podamos llamarte.",
  "Please answer {question}":
    "Responde a {question}",
  "Your answer to {question} is too long.":
    "Tu respuesta a {question} es demasiado larga.",
  "Enter a valid phone number for {question}":
    "Escribe un número de teléfono válido en {question}",
  "Wait for your dates to load, or choose Just once.":
    "Espera a que se carguen tus fechas o elige Solo una vez.",
  "Choose another time instead of {day}, or leave it out.":
    "Elige otra hora en lugar del {day} u omítela.",
  "None of these dates are open. Pick another time.":
    "Ninguna de estas fechas está libre. Elige otra hora.",
  "Sending":
    "Enviando",
  "Booking":
    "Reservando",
  "The booking did not go through. Try again.":
    "La reserva no ha funcionado. Inténtalo de nuevo.",
  "{n} meetings booked":
    "{n} reuniones reservadas",
  "Everything you need is on its way to {email}.":
    "Todo lo que necesitas va de camino a {email}.",
  "See you then.":
    "Hasta entonces.",
  "Request sent":
    "Solicitud enviada",
  "{name} will confirm it soon.":
    "{name} la confirmará pronto.",
  "You'll get an email at {email} either way.":
    "Recibirás un correo en {email} en cualquier caso.",
  "A calendar invite is on its way to {email}.":
    "Una invitación de calendario va de camino a {email}.",
  "A calendar invite with the meeting link is on its way to {email}.":
    "Una invitación de calendario con el enlace de la reunión va de camino a {email}.",
  "Open meeting link":
    "Abrir el enlace de la reunión",
  "See your meetings":
    "Ver tus reuniones",
  "See your request":
    "Ver tu solicitud",
  "View or cancel booking":
    "Ver o cancelar la reserva",
  "Keep this link to check or withdraw your request.":
    "Guarda este enlace para consultar o retirar tu solicitud.",
  "Keep this link to cancel later.":
    "Guarda este enlace para cancelar más tarde.",
  "Keep this link to change your booking later.":
    "Guarda este enlace para cambiar tu reserva más tarde.",
  "Choose a first day within the next 60 days.":
    "Elige un primer día dentro de los próximos 60 días.",
  "Choose a last day within the next 60 days.":
    "Elige un último día dentro de los próximos 60 días.",
  "The last day has to be on or after the first one.":
    "El último día no puede ser anterior al primero.",
  "If a time opens up on those days, an email goes to {email}. It's one a day at most, with a link to leave.":
    "Si queda libre una hora esos días, enviaremos un correo a {email}. Como mucho uno al día, con un enlace para salir de la lista.",
  "{time} isn't open any more.":
    "{time} ya no está libre.",
  "These times are open.":
    "Estas horas están libres.",
  "{day} at {time}":
    "{day} a las {time}",
  "{time} is no longer open. Nothing is booked yet.":
    "{time} ya no está libre. Aún no se ha reservado nada.",
  "{times} are no longer open. Nothing is booked yet.":
    "{times} ya no están libres. Aún no se ha reservado nada.",
  "You'll meet one of {names}":
    "Te atenderá uno de estos, {names}",
  "With {names}":
    "Con {names}",
  "{day} opened up for {event}":
    "Ha quedado libre el {day} para {event}",
  "A time opened up":
    "Ha quedado libre una hora",
  "Hi {guest}, you can now book {event} with {name} at this time.":
    "Hola, {guest}. Ya puedes reservar {event} con {name} a esta hora.",
  "It isn't held for you, so someone else may book it first.":
    "No está guardada para ti, así que otra persona podría reservarla antes.",
  "Book this time":
    "Reservar esta hora",
  "Don't need it any more?":
    "¿Ya no la necesitas?",
  "You get this because you asked to hear when a time opens up.":
    "Recibes este correo porque pediste que te avisáramos cuando quedara libre una hora.",

  // Errors
  "Something went wrong":
    "Algo ha ido mal",
  "Too many requests. Wait a minute and try again.":
    "Demasiados intentos. Espera un minuto e inténtalo de nuevo.",
  "Confirm you're not a robot, then try again.":
    "Confirma que no eres un robot e inténtalo de nuevo.",
  "No such link":
    "Este enlace no existe",
  "No such person":
    "Esta persona no existe",
  "No such event":
    "Esta reunión no existe",
  "No such poll":
    "Esta encuesta no existe",
  "This link has already been used":
    "Este enlace ya se ha usado",
  "This link doesn't match a booking":
    "Este enlace no corresponde a ninguna reserva",
  "This booking was already cancelled":
    "Esta reserva ya estaba cancelada",
  "This request was declined":
    "Esta solicitud se rechazó",
  "This meeting has already happened":
    "Esta reunión ya ha tenido lugar",
  "Wait for {name} to confirm before moving it":
    "Espera a que {name} confirme antes de cambiar la hora",
  "{name} approves each time. Cancel this booking, then ask for another time.":
    "{name} aprueba cada hora. Cancela esta reserva y pide otra hora.",
  "Thanks for your answers.":
    "Gracias por tus respuestas.",
  "Thanks for your answers. Ask {name} how to book a time.":
    "Gracias por tus respuestas. Pregunta a {name} cómo reservar una hora.",
  "The calendar could not be checked. Try again in a moment.":
    "No se ha podido consultar el calendario. Inténtalo de nuevo en un momento.",
  "That time is too soon. Book at least {length} ahead.":
    "Esa hora está demasiado cerca. Reserva con al menos {length} de antelación.",
  "That time has passed":
    "Esa hora ya ha pasado",
  "That date is too far ahead. Book within {n} days.":
    "Esa fecha está demasiado lejos. Reserva dentro de los próximos {n} días.",
  "That week is fully booked for this event. Pick another week.":
    "Esa semana está completa para este evento. Elige otra semana.",
  "That month is fully booked for this event. Pick another month.":
    "Ese mes está completo para este evento. Elige otro mes.",
  "We couldn't make this booking. Contact {name} another way.":
    "No hemos podido hacer esta reserva. Contacta con {name} de otra forma.",
  "Pick all that fit.":
    "Elige todas las que correspondan.",
  "Pick at least one.":
    "Elige al menos una.",
  'Pick from the choices for "{question}"':
    "Elige entre las opciones de «{question}».",
  "Changes are closed.":
    "Ya no se admiten cambios.",
  "You could move or cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Podías mover o cancelar hasta 1 hora antes. Para cambiarlo ahora, escribe a {name} a {email}.",
  "You could cancel until 1 hour before. To change it now, write to {name} at {email}.":
    "Podías cancelar hasta 1 hora antes. Para cambiarlo ahora, escribe a {name} a {email}.",
  "You could cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Podías cancelar hasta {n} horas antes. Para cambiarlo ahora, escribe a {name} a {email}.",
  "You could move or cancel until {n} hours before. To change it now, write to {name} at {email}.":
    "Podías mover o cancelar hasta {n} horas antes. Para cambiarlo ahora, escribe a {name} a {email}.",
  "You've moved this booking as often as you can. To move it again, write to {name} at {email}. You can still cancel.":
    "Ya has movido esta reserva todas las veces que puedes. Para moverla otra vez, escribe a {name} a {email}. Aún puedes cancelar.",
  "In person":
    "En persona",
  "Pick one of the lengths offered":
    "Elige una de las duraciones disponibles",
  "Pick one of the places offered":
    "Elige uno de los lugares disponibles",
  "{guest} added you to their meeting with {name}.":
    "{guest} te ha añadido a su reunión con {name}.",
  "The meeting {guest} added you to is at its new time.":
    "La reunión a la que {guest} te añadió tiene nueva hora.",
  "The meeting {guest} added you to is cancelled.":
    "La reunión a la que {guest} te añadió se ha cancelado.",
  "Adding guests isn't open yet":
    "Todavía no se pueden añadir invitados",
  "You can add up to 10 guests":
    "Puedes añadir hasta 10 invitados",
  "You can't add guests to this booking":
    "No puedes añadir invitados a esta reserva",
  "That day is fully booked for this event. Pick another day.":
    "Ese día está completo. Elige otro.",
  "That time is no longer open":
    "Esa hora ya no está libre",
  "That time was just taken":
    "Alguien acaba de reservar esa hora",
  "Name is required, up to 100 characters":
    "Escribe tu nombre, de 100 caracteres como máximo",
  "Enter your name, up to 100 characters":
    "Escribe tu nombre, de 100 caracteres como máximo",
  "Name looks wrong":
    "El nombre no parece correcto",
  "Email looks wrong":
    "El correo no parece correcto",
  "Enter a valid email address":
    "Escribe un correo electrónico válido",
  "Enter a phone number we can call you on":
    "Escribe un número de teléfono al que podamos llamarte",
  "{name} can't take more bookings today. Try again tomorrow.":
    "{name} no puede aceptar más reservas hoy. Inténtalo mañana.",
  "{name} can't take new bookings right now. Try again later.":
    "{name} no puede aceptar nuevas reservas ahora. Inténtalo más tarde.",
  "{name} can't take that many bookings this month. Choose fewer.":
    "{name} no puede aceptar tantas reservas este mes. Elige menos.",
  "Nobody can take this booking right now. Try again later.":
    "Nadie puede aceptar esta reserva ahora. Inténtalo más tarde.",
  "This booking can't be made right now. Try again later.":
    "Esta reserva no se puede hacer ahora. Inténtalo más tarde.",
  "This can only be booked one at a time":
    "Solo se puede reservar de una en una",
  "Choose how often from the options":
    "Elige la frecuencia entre las opciones",
  "Choose 2 to {max} meetings":
    "Elige de 2 a {max} reuniones",
  "Those dates don't make a run. Load the page again and choose the time once more.":
    "Esas fechas no forman una serie. Recarga la página y elige la hora otra vez.",
  "Two of those meetings are too close together. Pick another time for one of them.":
    "Dos de esas reuniones están demasiado juntas. Elige otra hora para una de ellas.",
  "One of those times was just taken. Nothing is booked yet.":
    "Alguien acaba de reservar una de esas horas. Aún no se ha reservado nada.",
  "Keep the reason to 500 characters or fewer":
    "Escribe el motivo en 500 caracteres como máximo",
  "No meetings left to cancel":
    "No quedan reuniones que cancelar",
  "No open booking with that id":
    "Esta reserva ya no está activa",
  "This event type was deleted, so its bookings can't be moved. Cancel and book again.":
    "Este tipo de reunión se ha eliminado, así que no se puede cambiar la hora. Cancela y reserva de nuevo.",
  "Group bookings can't be moved. Cancel this one and book another time.":
    "Las reservas de grupo no se pueden cambiar de hora. Cancela esta y reserva otra.",
  "That's the time it's already booked for":
    "Ya está reservada para esa hora",
  "This meeting changed. Check its time, then confirm again.":
    "Esta reunión ha cambiado. Comprueba la hora y confirma de nuevo.",
  "Please answer \"{question}\"":
    "Responde a \"{question}\"",
  "The answer to \"{question}\" is too long. Keep it to {max} characters or fewer.":
    "La respuesta a \"{question}\" es demasiado larga. Usa {max} caracteres como máximo.",
  "The answer to \"{question}\" has characters we can't use. Type it again.":
    "La respuesta a \"{question}\" tiene caracteres que no podemos usar. Escríbela de nuevo.",
  "Enter a valid phone number for \"{question}\"":
    "Escribe un número de teléfono válido en \"{question}\"",
  "Pick one of the choices for \"{question}\"":
    "Elige una de las opciones de \"{question}\"",
  "Enter a valid email address for \"{question}\"":
    "Escribe un correo electrónico válido en \"{question}\"",
  "Enter a number for \"{question}\"":
    "Escribe un número en \"{question}\"",
  "Enter a number up to {max} for \"{question}\"":
    "Escribe un número de {max} como máximo en \"{question}\"",
  "Enter a number of at least {min} for \"{question}\"":
    "Escribe un número de {min} como mínimo en \"{question}\"",
  "Enter a number from {min} to {max} for \"{question}\"":
    "Escribe un número de {min} a {max} en \"{question}\"",
  "This poll isn't taking answers any more":
    "Esta encuesta ya no admite respuestas",
  "Say whether at least one time works":
    "Indica si te va bien al menos una hora",
  "The times changed. Reload the page and answer again.":
    "Las horas han cambiado. Recarga la página y responde de nuevo.",
  "This link doesn't match an answer":
    "Este enlace no corresponde a ninguna respuesta",
  "This poll has all the answers it can take. Reach the person who sent it another way.":
    "Esta encuesta ya tiene todas las respuestas posibles. Escribe a quien te la envió por otro medio.",
  "This form isn't taking answers any more":
    "Este formulario ya no admite respuestas",
  "There's no waitlist for this":
    "No hay lista de espera para esto",
  "Choose the days that work for you":
    "Elige los días que te van bien",
  "The last day has to be on or after the first one":
    "El último día no puede ser anterior al primero",
  "Those days have passed":
    "Esos días ya han pasado",
  "Choose days within the next {n} days":
    "Elige días dentro de los próximos {n} días",
  "You've joined many times today. Try again tomorrow.":
    "Hoy ya te has apuntado muchas veces. Inténtalo mañana.",
  "You've tried to book many times today. Try again tomorrow.":
    "Hoy ya has intentado reservar muchas veces. Inténtalo mañana.",
  "The waitlist is full right now. Try again another day.":
    "La lista de espera está llena. Inténtalo otro día.",
  "This link doesn't work":
    "Este enlace no funciona",
  "1 hour":
    "1 hora",
  "{n} hours":
    "{n} horas",
});
