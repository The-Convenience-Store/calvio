// A guest with many bookings is deleted a part at a time.
export type ByHand = { start: string; event_title: string; where: string };
export type Gone = { deleted: true; bookings: number; cancelled: number; poll_answers: number; form_answers: number; by_hand: ByHand[]; elsewhere: string[]; remaining: number };

/** Asks again until nothing is left, or stops where the server says nothing more was deleted.
 * `toRemove` hears each part's list at once: a later part can fail, and the list can't be made again. */
export async function eraseInParts<Changed extends { deleted: false }>(ask: (bookings: number) => Promise<Gone | Changed>, left: number, toRemove: (list: ByHand[]) => void): Promise<Gone | Changed> {
  let sum: Gone | null = null;
  do {
    const r: Gone | Changed = await ask(left);
    if (!r.deleted) return r;
    toRemove(r.by_hand);
    sum = sum ? { ...r, bookings: sum.bookings + r.bookings, cancelled: sum.cancelled + r.cancelled, poll_answers: sum.poll_answers + r.poll_answers, form_answers: sum.form_answers + r.form_answers,
      by_hand: [...sum.by_hand, ...r.by_hand], elsewhere: [...new Set([...sum.elsewhere, ...r.elsewhere])] } : r;
    left = r.remaining;
  } while (left > 0);
  return sum;
}
