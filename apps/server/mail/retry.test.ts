import { test } from "node:test";
import { notify } from "../mail/email.ts";
import assert from "node:assert/strict";
import { cancelBooking, makeMeeting, rescheduleBooking, retryCalendar, type Calendar } from "../bookings/booking.ts";
import { HOUR, setup } from "../test/owner.fake.ts";

test("a calendar change that fails is tried again until it takes", async () => {
  const s = setup(), ava = s.owner("ava"), db = s.env.DB;
  await s.call(ava, "create_event_type", { slug: "free", title: "Chat", minutes: 30 });
  const et = s.raw.prepare("SELECT * FROM event_types WHERE slug = 'free'").get() as any, start = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR;
  s.insert("bookings", { id: "bk_1", event_type_id: et.id, user_id: "ava", start_utc: start, end_utc: start + HOUR / 2, guest_name: "Gia", guest_email: "g@example.com", created_at: 0, scheduled_at: 0 });
  let down = true;
  const done: string[] = [];
  const say = (what: string) => { if (down) throw new Error("calendar down"); done.push(what); };
  const cal = { busy: async () => [], createEvent: async () => { say("create"); return { id: "ev1", meetUrl: null }; },
    moveEvent: async (_u: unknown, id: string, at: number) => say(`move ${id} ${at - start}`), deleteEvent: async (_u: unknown, id: string) => say("delete " + id) } as unknown as Calendar;
  const row = () => s.raw.prepare("SELECT * FROM bookings WHERE id = 'bk_1'").get() as any;
  const later = async () => { down = false; await retryCalendar(db, cal, Date.now() + 24 * HOUR); await retryCalendar(db, cal, Date.now() + 48 * HOUR); down = true; return done.splice(0); };

  await makeMeeting(db, cal, ava, { ...et, location: null }, row());
  await retryCalendar(db, cal, Date.now() + 24 * HOUR);
  assert.deepEqual(await later(), ["create"], "still down once, then added, and only once");
  assert.equal(row().calendar_event_id, "ev1");
  await rescheduleBooking(db, cal, ava, "bk_1", start + HOUR, "owner").catch((e) => assert.fail(e));
  // As every caller does: telling closes what the change noted.
  await notify(s.env, "moved", "bk_1");
  assert.deepEqual(await later(), [`move ev1 ${HOUR}`]);
  await cancelBooking(db, cal, ava, "bk_1");
  await notify(s.env, "cancelled", "bk_1");
  assert.deepEqual(await later(), ["delete ev1"]);
});
