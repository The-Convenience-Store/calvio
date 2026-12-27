// What limits a guest's own changes: the cutoff for late cancels and moves, and how often they can move.
import type { User } from "./booking.ts";

/** Whether it's too late for the guest to cancel or move this. The host always can. */
export const changesClosed = (b: { start_utc: number; change_hours?: number | null }) => b.change_hours != null && Date.now() > b.start_utc - b.change_hours * 3_600_000;
/** The same sentence the booking's page shows. Group and approved bookings can't be moved, so theirs only says cancel. */
export const closedWords = (b: { change_hours?: number | null }, host: User, et?: { seats: number; requires_approval: number }) =>
  `You could ${et && (et.seats > 1 || et.requires_approval) ? "cancel" : "move or cancel"} until ${b.change_hours === 1 ? "1 hour" : `${b.change_hours} hours`} before. To change it now, write to ${host.name} at ${host.email}.`;

/** Whether the guest has moved this as often as the host allows. Cancelling stays open, and the host can always move it. */
export const movesUsed = (b: { moves_left?: number | null }) => b.moves_left === 0;
export const movesWords = (host: User) => `You've moved this booking as often as you can. To move it again, write to ${host.name} at ${host.email}. You can still cancel.`;
