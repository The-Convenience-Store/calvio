-- A group's host can stop guests seeing each other on the invite.
ALTER TABLE event_types ADD COLUMN hide_guests INTEGER NOT NULL DEFAULT 0; -- 1: each guest sees only themselves
ALTER TABLE polls ADD COLUMN hide_guests INTEGER NOT NULL DEFAULT 0;       -- chosen when the poll is made
ALTER TABLE bookings ADD COLUMN hide_guests INTEGER NOT NULL DEFAULT 0;    -- as it was when booked, so a time booked while hidden stays so
