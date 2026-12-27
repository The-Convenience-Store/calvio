-- Limits per week and month, several lengths, late changes, blocked guests and colleagues on a booking.
ALTER TABLE event_types ADD COLUMN week_cap INTEGER NOT NULL DEFAULT 0;   -- as daily_cap, per week from Monday, in the owner's timezone
ALTER TABLE event_types ADD COLUMN month_cap INTEGER NOT NULL DEFAULT 0;  -- the same per calendar month
ALTER TABLE event_types ADD COLUMN change_hours INTEGER;                  -- how long before the start guests can still cancel or move; NULL: any time before
ALTER TABLE event_types ADD COLUMN lengths TEXT;                          -- several lengths for the guest to pick, as JSON [{minutes}]; NULL: just minutes
ALTER TABLE event_types ADD COLUMN guests_off INTEGER NOT NULL DEFAULT 0; -- 1 stops guests adding colleagues
-- event_types.location can now also be a list, for the guest to pick from.

ALTER TABLE bookings ADD COLUMN change_hours INTEGER;                     -- the event type's when this was booked, so a later change to it doesn't count

-- Addresses (or whole domains) an owner won't take bookings from.
CREATE TABLE blocked_guests (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  value TEXT NOT NULL,                          -- a lowercase email address, or a domain
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, value)
);

-- Colleagues the guest added to a booking. They hear about it, and can't change it.
CREATE TABLE booking_guests (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  PRIMARY KEY (booking_id, email)
);
CREATE INDEX booking_guests_email ON booking_guests (email);
