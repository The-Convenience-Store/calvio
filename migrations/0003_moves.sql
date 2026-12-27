-- A host's limit on how often a guest moves one booking.
ALTER TABLE event_types ADD COLUMN max_moves INTEGER;   -- 1 to 10; NULL: as often as they like
ALTER TABLE bookings ADD COLUMN moves_left INTEGER;     -- the event type's max_moves when this was booked, less the guest's own moves
