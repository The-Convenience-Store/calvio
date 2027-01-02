-- How often telling of a change has failed, so it is given up in the end.
ALTER TABLE bookings ADD COLUMN tell_tries INTEGER NOT NULL DEFAULT 0;
