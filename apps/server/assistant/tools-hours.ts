// Plan, profile and hours.
import { planReport } from "../plan/plan.ts";
import * as H from "../events/hours.ts";
import * as B from "../bookings/booking.ts";
import * as P from "../account/profile.ts";
import { emailOn, guestSender, hearsBack } from "../mail/email.ts";
import { colleaguesOn } from "../bookings/colleagues.ts";
import { LANGS, langsOn } from "../pages/words.ts";
import { type Tool, needLang, NEEDS_OK, str, HOURS_ID, int } from "./shapes.ts";

export const HOUR_TOOLS: Tool[] = [
  {
    name: "get_plan", description: "Get the owner's plan on this server, what it allows, how much of each limit they use, where to upgrade, and a warning when this month's bookings are nearly or all used. status 'trialing' means a free trial, which ends at period_end. paused counts the event types over the limit, which take no new bookings until the plan allows more. refresh: true asks again now, for just after the plan changed. Self-hosted servers have no plans or limits.",
    inputSchema: { type: "object", properties: { refresh: { type: "boolean" } } },
    run: (env, o, a, person) => planReport(env, o, a.refresh === true, person),
  },
  {
    name: "get_profile", description: "Get the owner's name, link handle, email, welcome message, timezone, time format, photo address, branding (logo, button and open times colours, whether the app's name is hidden from guests) and reminder settings, whether this server sends emails and hears if they were delivered, guest_sender, the sender guests see on them, and colleague_guests, whether guests can add colleagues here at all.",
    inputSchema: { type: "object", properties: {} },
    run: async (env, o) => ({ ...P.profileOf(o), emails: emailOn(env) ? "on" : "off", email_results: emailOn(env) && hearsBack(env) ? "on" : "off", guest_sender: await guestSender(env, o), guest_langs: langsOn(env).map((code) => ({ code, name: LANGS[code] })), colleague_guests: colleaguesOn(env) ? "on" : "off" }),
  },
  {
    name: "update_profile",
    description: "Change the owner's profile. Send only what changes. A new handle changes every booking link; old links keep redirecting to the new one. A new email or removing the logo needs confirm: true after the user agrees.",
    inputSchema: {
      type: "object",
      properties: {
        name: str,
        handle: { type: "string", description: "3 to 30 lowercase letters, digits or dashes" },
        welcome: { type: "string", description: "Short message on the booking pages, up to 500 characters" },
        timezone: { type: "string", description: "IANA timezone, such as Asia/Kolkata" },
        time_format: { type: "string", enum: ["12h", "24h"] },
        email: { type: "string", description: "Where booking emails to the owner go. Empty for none." },
        remind_24h: { type: "boolean", description: "Email guests a reminder 24 hours before" },
        remind_1h: { type: "boolean", description: "Email guests a reminder 1 hour before" },
        notify_minutes: { type: "integer", enum: P.NOTIFY_MINUTES, description: "Notify the owner this many minutes before a meeting, while the dashboard is open. 0 is off." },
        photo_base64: { type: "string", description: "A JPEG, PNG or WebP image up to 2 MB, base64 encoded" },
        remove_photo: { type: "boolean" },
        logo_base64: { type: "string", description: "The owner's logo for their booking pages and guest emails. A PNG or JPEG image up to 2 MB, base64 encoded" },
        remove_logo: { type: "boolean", description: "Ask the user to confirm first" },
        brand_color: { type: ["string", "null"], description: "Button and link colour on the booking pages and in guest emails, such as #14597a. The rest of the page takes soft tints of it, and its shade is adjusted where needed so text stays readable. null for the usual colour." },
        open_color: { type: ["string", "null"], description: "Colour of open days on the booking pages, such as #dcecf7, shown as a light tint. null to follow brand_color." },
        hide_app_name: { type: "boolean", description: "Leave this app's icon off the booking pages, and send guest emails under the owner's name (see guest_sender in get_profile)" },
        guest_lang: { type: ["string", "null"], description: "One language for every guest's pages and emails, such as de, from guest_langs in get_profile. null for each guest's own." },
        confirm: { type: "boolean" },
      },
    },
    run: async (env, o, a) => {
      needLang(env, a.guest_lang);
      const email = a.email === undefined ? undefined : String(a.email).trim().toLowerCase();
      const asks = { ...(a.remove_logo === true && { remove_logo: true }), ...(email !== undefined && email !== (o.email ?? "").toLowerCase() && { email }) };
      if (a.confirm !== true && Object.keys(asks).length) return { status: NEEDS_OK, ...asks };
      // Checked before anything is saved, so a bad picture leaves everything as it was.
      const photo = a.photo_base64 ? P.checkPhoto(env.PHOTOS, a.photo_base64) : null, logo = a.logo_base64 ? P.checkPhoto(env.PHOTOS, a.logo_base64, "logo") : null;
      await P.updateProfile(env, o, a);
      if (photo) await P.setPhoto(env.DB, env.PHOTOS!, o, photo);
      else if (a.remove_photo === true) await P.removePhoto(env.DB, env.PHOTOS, o);
      if (logo) await P.setPhoto(env.DB, env.PHOTOS!, o, logo, "logo");
      else if (a.remove_logo === true) await P.removePhoto(env.DB, env.PHOTOS, o, "logo");
      const me = (await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(o.id).first<B.User>())!;
      return { ...P.profileOf(me), guest_sender: await guestSender(env, me) };
    },
  },
  {
    name: "get_availability", description: "Get the owner's weekly working hours and timezone.",
    inputSchema: { type: "object", properties: { hours_id: HOURS_ID } },
    run: ({ DB: db }, o, a) => B.getAvailability(db, o, a.hours_id),
  },
  {
    name: "list_hours", description: "List the owner's sets of hours, such as weekdays for calls and Saturdays for lessons, with the event types offered in each. The first set comes first and its id is first.",
    inputSchema: { type: "object", properties: {} },
    run: ({ DB: db }, o) => H.listHours(db, o),
  },
  {
    name: "add_hours", description: "Add another set of hours. It starts as a copy of the first set, days off too, or of the set in copy. Change it with set_availability, then give it to an event type with update_event_type.",
    inputSchema: { type: "object", required: ["name"], properties: { name: str, copy: HOURS_ID } },
    run: ({ DB: db }, o, a) => H.addHours(db, o, a),
  },
  {
    name: "rename_hours", description: "Rename a set of hours. Only the owner sees the name.",
    inputSchema: { type: "object", required: ["id", "name"], properties: { id: str, name: str } },
    run: ({ DB: db }, o, a) => H.renameHours(db, o, a),
  },
  {
    name: "remove_hours", description: "Delete a set of hours and its days off. When event types use it, move_to says which set they go to. The first set can't be deleted. Bookings already made stay. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", required: ["id"], properties: { id: str, move_to: HOURS_ID, confirm: { type: "boolean" } } },
    run: async ({ DB: db }, o, a) => a.confirm === true ? H.removeHours(db, o, a) : { status: NEEDS_OK, remove_hours: (await H.listHours(db, o)).find((s) => s.id === a.id) ?? a.id },
  },
  {
    name: "set_availability",
    description: "Replace the owner's weekly working hours. Weekday 0 is Sunday. startMin and endMin are minutes after midnight in the owner's timezone. Needs confirm: true after the user agrees.",
    inputSchema: {
      type: "object", required: ["windows"],
      properties: {
        hours_id: HOURS_ID,
        timezone: { type: "string", description: "IANA timezone, such as Asia/Kolkata" },
        windows: { type: "array", items: { type: "object", required: ["weekday", "startMin", "endMin"], properties: { weekday: int, startMin: int, endMin: int } } },
        confirm: { type: "boolean" },
      },
    },
    run: async ({ DB: db }, o, a) => a.confirm === true ? B.setAvailability(db, o, a) : { status: NEEDS_OK, weekly_hours: { hours_id: a.hours_id, timezone: a.timezone, windows: a.windows } },
  },
  {
    name: "list_date_overrides", description: "List upcoming dates whose hours replace the weekly hours, including days off, soonest first. in_all_hours: the date is the same in every set of hours. open_in: for a day off, the other sets a guest can still book it in.",
    inputSchema: { type: "object", properties: { hours_id: HOURS_ID } },
    run: ({ DB: db }, o, a) => B.listDateOverrides(db, o, a.hours_id),
  },
  {
    name: "set_date_override",
    description: "Set the hours for one date, replacing the weekly hours on that date. Leave windows empty for a day off. Existing bookings on that date are kept; the result lists any that fall outside the new hours so the user can decide what to do.",
    inputSchema: {
      type: "object", required: ["date"],
      properties: {
        date: { type: "string", description: "YYYY-MM-DD in the owner's timezone" },
        hours_id: HOURS_ID,
        all_hours: { type: "boolean", description: "True to set the date in every set of hours, such as a holiday" },
        windows: { type: "array", items: { type: "object", required: ["startMin", "endMin"], properties: { startMin: int, endMin: int } }, description: "Minutes after midnight; empty or missing for a day off" },
      },
    },
    run: ({ DB: db }, o, a) => B.setDateOverride(db, o, a),
  },
  {
    name: "remove_date_override", description: "Remove a date's override so the weekly hours apply again. A date that is the same in every set of hours is removed from all of them. Needs confirm: true after the user agrees.",
    inputSchema: { type: "object", required: ["date"], properties: { date: { type: "string", description: "YYYY-MM-DD" }, hours_id: HOURS_ID, confirm: { type: "boolean" } } },
    run: async ({ DB: db }, o, a) => a.confirm === true ? B.removeDateOverride(db, o, a.date, a.hours_id) : { status: NEEDS_OK, remove_date_override: a.date },
  },
];
