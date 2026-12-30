-- More start times, and several sets of hours.
-- An owner's other sets of hours. The first set has no row here: its hours are the ones with no set_id, and users.hours_name is its name.
CREATE TABLE hour_sets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX hour_sets_user ON hour_sets (user_id);

ALTER TABLE users ADD COLUMN hours_name TEXT;                                       -- what they call their first set of hours; NULL: not named yet
-- These only say the set exists. That it's this owner's is checked in hours.ts (hoursId), and every read asks for the owner too.
ALTER TABLE availability ADD COLUMN set_id TEXT REFERENCES hour_sets(id);           -- NULL: the first set
ALTER TABLE date_overrides ADD COLUMN set_id TEXT REFERENCES hour_sets(id);         -- the same
ALTER TABLE event_types ADD COLUMN hours_id TEXT REFERENCES hour_sets(id);          -- the set of hours it's offered in; NULL: the owner's first
ALTER TABLE event_types ADD COLUMN start_every INTEGER CHECK (start_every IN (15, 30)); -- minutes from one start to the next; NULL: the meeting's length
