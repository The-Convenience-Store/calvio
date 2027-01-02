-- The hosts a booking was handed on from, as JSON: their calendar entry and Zoom meeting, until each is taken off.
ALTER TABLE bookings ADD COLUMN handed_from TEXT;
