-- When a joined booking starts, beside who joins it, so someone's time near a date is read without their whole history.
-- The database keeps it, so code from before this step fills it in too.
-- On a live copy, after "migrations apply" look for both triggers in sqlite_master before the new code goes on. If one is missing, stop.
ALTER TABLE booking_hosts ADD COLUMN start_utc INTEGER;
UPDATE booking_hosts SET start_utc = (SELECT start_utc FROM bookings WHERE id = booking_id);
CREATE INDEX booking_hosts_time ON booking_hosts (user_id, start_utc);
DROP INDEX booking_hosts_user;
CREATE TRIGGER booking_hosts_joined AFTER INSERT ON booking_hosts BEGIN
  UPDATE booking_hosts SET start_utc = (SELECT start_utc FROM bookings WHERE id = NEW.booking_id) WHERE booking_id = NEW.booking_id AND user_id = NEW.user_id;
END;
CREATE TRIGGER booking_hosts_moved AFTER UPDATE OF start_utc ON bookings BEGIN
  UPDATE booking_hosts SET start_utc = NEW.start_utc WHERE booking_id = NEW.id;
END;
