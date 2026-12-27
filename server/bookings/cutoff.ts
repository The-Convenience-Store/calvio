// What limits a guest's own changes: the cutoff for late cancels and moves, and how often they can move.
import type { User } from "./booking.ts";
import { guestClosed } from "../slots/slots.ts";

/** Whether it's too late for the guest to cancel or move this. The host always can. */
export const changesClosed = (b: { start_utc: number; change_hours?: number | null }) => (guestClosed(b.start_utc, Date.now(), b.change_hours, null) & 1) !== 0;
/** The same sentence the booking's page shows. Group and approved bookings can't be moved, so theirs only says cancel. */
export const closedWords = (b: { change_hours?: number | null }, host: User, et?: { seats: number; requires_approval: number }) =>
  `You could ${et && (et.seats > 1 || et.requires_approval) ? "cancel" : "move or cancel"} until ${b.change_hours === 1 ? "1 hour" : `${b.change_hours} hours`} before. To change it now, write to ${host.name} at ${host.email}.`;

/** Whether the guest has moved this as often as the host allows. Cancelling stays open, and the host can always move it. */
export const movesUsed = (b: { moves_left?: number | null }) => (guestClosed(0, 0, null, b.moves_left) & 2) !== 0;
export const movesWords = (host: User) => `You've moved this booking as often as you can. To move it again, write to ${host.name} at ${host.email}. You can still cancel.`;
