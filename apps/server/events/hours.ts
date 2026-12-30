// An owner's sets of hours, such as weekdays for calls and Saturdays for lessons. Each event type is offered in one of them.
// The first set's rows have no set_id, so an owner with one set stores nothing extra. Read a set's rows with `set_id IS ?`.
import { nameList, need, type User } from "../bookings/booking.ts";

/** What the first set is called outside the database, where it has no id. */
export const FIRST = "first";
const FIRST_NAME = "Working hours", MAX_SETS = 20, MAX_NAME = 60;

/** The set_id behind an id someone gave: null for the first set. Refuses a set that isn't this owner's. */
export async function hoursId(db: D1Database, user: User, id: unknown): Promise<string | null> {
  if (id == null || id === FIRST) return null;
  need(typeof id === "string" && await db.prepare("SELECT 1 FROM hour_sets WHERE id = ? AND user_id = ?").bind(id, user.id).first(), "No such hours", 404);
  return id;
}

/** Every set, the first one first, with the live event types offered in it. A team's event types always use each host's first set. */
export async function listHours(db: D1Database, user: User) {
  const [first, sets, types] = await Promise.all([
    db.prepare("SELECT hours_name FROM users WHERE id = ?").bind(user.id).first<{ hours_name: string | null }>(),
    db.prepare("SELECT id, name FROM hour_sets WHERE user_id = ? ORDER BY created_at, rowid").bind(user.id).all<{ id: string; name: string }>(),
    db.prepare("SELECT id, title, hours_id FROM event_types WHERE user_id = ? AND active = 1 AND team_id IS NULL ORDER BY rowid").bind(user.id).all<{ id: string; title: string; hours_id: string | null }>(),
  ]);
  return [{ id: FIRST, name: first?.hours_name ?? FIRST_NAME }, ...sets.results].map((s) => ({
    ...s, event_types: types.results.filter((t) => (t.hours_id ?? FIRST) === s.id).map(({ id, title }) => ({ id, title })),
  }));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
function checkName(v: unknown, others: { name: string }[]) {
  const name = String(v ?? "").trim();
  need(name && name.length <= MAX_NAME, `Give these hours a name of up to ${MAX_NAME} characters`);
  need(!others.some((s) => same(s.name, name)), "You already have hours with that name", 409);
  return name;
}

/** A new set, starting as a copy of another one, days off included: a holiday someone already added then holds in both. */
export async function addHours(db: D1Database, user: User, a: { name: unknown; copy?: unknown }) {
  const sets = await listHours(db, user), name = checkName(a.name, sets), from = await hoursId(db, user, a.copy);
  need(sets.length < MAX_SETS, `You can have up to ${MAX_SETS} sets of hours`, 409);
  const id = "hrs_" + crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO hour_sets (id, user_id, name, created_at) VALUES (?, ?, ?, ?)").bind(id, user.id, name, Date.now()),
    db.prepare("INSERT INTO availability (user_id, set_id, weekday, start_min, end_min) SELECT user_id, ?, weekday, start_min, end_min FROM availability WHERE user_id = ? AND set_id IS ?").bind(id, user.id, from),
    db.prepare("INSERT INTO date_overrides (user_id, set_id, date, start_min, end_min) SELECT user_id, ?, date, start_min, end_min FROM date_overrides WHERE user_id = ? AND set_id IS ?").bind(id, user.id, from),
  ]);
  return { id, name };
}

export async function renameHours(db: D1Database, user: User, a: { id: unknown; name: unknown }) {
  const id = await hoursId(db, user, a.id), name = checkName(a.name, (await listHours(db, user)).filter((s) => s.id !== (id ?? FIRST)));
  await (id ? db.prepare("UPDATE hour_sets SET name = ? WHERE id = ? AND user_id = ?").bind(name, id, user.id)
    : db.prepare("UPDATE users SET hours_name = ? WHERE id = ?").bind(name, user.id)).run();
  return { id: id ?? FIRST, name };
}

/** Deletes a set. One that event types use needs move_to, the set they go to. The first one stays: teams and event types without a choice use it. */
export async function removeHours(db: D1Database, user: User, a: { id: unknown; move_to?: unknown }) {
  const id = await hoursId(db, user, a.id);
  need(id, "Your first hours can't be deleted. Rename or change them instead.", 409);
  const moved = (await listHours(db, user)).find((s) => s.id === id)?.event_types ?? [];
  need(a.move_to != null || !moved.length, `${nameList(moved.map((t) => t.title))} ${moved.length === 1 ? "uses" : "use"} these hours. Say which hours to move to.`, 409);
  const to = await hoursId(db, user, a.move_to);
  need(to !== id, "Choose other hours to move to");
  // An event type that picks this set right now stops the delete: the database refuses it, and nothing changes.
  await db.batch([
    db.prepare("UPDATE event_types SET hours_id = ?1 WHERE user_id = ?2 AND hours_id = ?3 AND (active = 0 OR ?4)").bind(to, user.id, id, a.move_to == null ? 0 : 1),
    ...["availability", "date_overrides"].map((t) => db.prepare(`DELETE FROM ${t} WHERE user_id = ? AND set_id = ?`).bind(user.id, id)),
    db.prepare("DELETE FROM hour_sets WHERE id = ? AND user_id = ?").bind(id, user.id),
  ]);
  return { id, deleted: true, moved };
}

/** The dates that are the same in every set, such as a holiday: a day off in all of them, or the same hours. Worked out from the rows, so it's right after any change to one set. */
export async function datesInAll(db: D1Database, user: User): Promise<Set<string>> {
  const { results } = await db.prepare(`SELECT date FROM (SELECT date, set_id, group_concat(COALESCE(start_min || '-' || end_min, 'off')) AS hours
      FROM (SELECT * FROM date_overrides WHERE user_id = ?1 ORDER BY date, set_id, start_min) GROUP BY date, set_id)
    GROUP BY date HAVING COUNT(DISTINCT hours) = 1 AND COUNT(*) = 1 + (SELECT COUNT(*) FROM hour_sets WHERE user_id = ?1)`).bind(user.id).all<{ date: string }>();
  return new Set(results.map((r) => r.date));
}

/** For a day off in one set: the names of the other sets a guest can still book that date in. A set nothing is offered in isn't one. */
export async function openElsewhere(db: D1Database, user: User, setId: string | null) {
  const [sets, team, weekly, dated] = await Promise.all([
    listHours(db, user),
    // A team's event type uses each host's first set.
    db.prepare("SELECT 1 FROM event_type_hosts h JOIN event_types e ON e.id = h.event_type_id WHERE h.user_id = ? AND e.active = 1 AND e.team_id IS NOT NULL").bind(user.id).first(),
    db.prepare("SELECT set_id, weekday FROM availability WHERE user_id = ?").bind(user.id).all<{ set_id: string | null; weekday: number }>(),
    db.prepare("SELECT set_id, date, start_min FROM date_overrides WHERE user_id = ?").bind(user.id).all<{ set_id: string | null; date: string; start_min: number | null }>(),
  ]);
  return (date: string) => sets.filter((s) => {
    const id = s.id === FIRST ? null : s.id;
    if (id === setId || !(s.event_types.length || (id === null && team))) return false;
    const own = dated.results.filter((d) => d.set_id === id && d.date === date);
    return own.length ? own.some((d) => d.start_min !== null) : weekly.results.some((w) => w.set_id === id && w.weekday === new Date(date + "T00:00:00Z").getUTCDay());
  }).map((s) => s.name);
}
