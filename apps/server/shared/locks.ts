// What a team's admin can lock on an event type they give to members. The dashboard uses this too, so it imports nothing.
export const LOCKS = {
  title: ["Title", ["title"]],
  minutes: ["Length", ["minutes"]],
  description: ["Description", ["description"]],
  location: ["Location", ["location"]],
  questions: ["Booking questions", ["questions"]],
  limits: ["Booking limits", ["buffer_before", "buffer_after", "min_notice", "max_days_ahead", "daily_cap", "week_cap", "month_cap", "change_hours", "max_moves", "guests_off", "start_every"]],
  confirm: ["Asking guests to confirm", ["confirm_hours", "release_hours"]],
  after_booking: ["After booking", ["after_booking"]],
  seats: ["Guests per time", ["seats"]],
  repeats: ["Repeating", ["repeats"]],
  approval: ["Approving each booking", ["requires_approval"]],
} as const;
export type Lock = keyof typeof LOCKS;
export const LOCK_KEYS = Object.keys(LOCKS) as Lock[];
