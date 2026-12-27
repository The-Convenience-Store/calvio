// Meeting reminders: which upcoming bookings the owner should hear about now. No DOM here, so it can be tested on its own.
export type Upcoming = { id: string; event_type_id: string; start_utc: number; status: string; event_title: string; guest_name: string; meet_url: string | null };

/** A moved booking keeps its id, so the start time is part of the key and the new time gets its own reminder. */
export const sentKey = (b: Upcoming) => `${b.id}:${b.start_utc}`;

/** One per group session at one time, so a guest who joins after the reminder doesn't cause a second one. */
export const groupKey = (b: Upcoming) => `${b.event_type_id}:${b.start_utc}`;

/**
 * Confirmed bookings that start within `minutes` from now and haven't started yet, minus those already notified,
 * grouped by event and start so a group session with many guests gives one reminder.
 * A dashboard opened late still reminds about a meeting a minute away, but never about one that has begun.
 */
export function dueReminders(list: Upcoming[], minutes: number, now: number, sent: ReadonlySet<string>): Upcoming[][] {
  if (!minutes) return [];
  const groups = new Map<string, Upcoming[]>();
  for (const b of list) {
    if (b.status !== "confirmed" || sent.has(sentKey(b)) || sent.has(groupKey(b)) || b.start_utc <= now || b.start_utc - minutes * 60_000 > now) continue;
    const k = groupKey(b);
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  return [...groups.values()];
}

/** The sent keys worth keeping: those still in the upcoming list, so the stored set can't grow forever. */
export const keepSent = (list: Upcoming[], sent: ReadonlySet<string>) => [...new Set(list.flatMap((b) => [sentKey(b), groupKey(b)]))].filter((k) => sent.has(k));
