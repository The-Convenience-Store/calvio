-- The timer asks for bookings set in the last day.
CREATE INDEX bookings_scheduled ON bookings (scheduled_at);
