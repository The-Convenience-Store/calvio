-- Visits to booking pages, for their owner: daily totals by where the visit came from. No row per visitor.
CREATE TABLE visits (
  event_type_id TEXT NOT NULL,
  day INTEGER NOT NULL,   -- days since 1970 of the date in the owner's timezone
  kind TEXT NOT NULL,     -- tag, site, direct or other
  source TEXT NOT NULL,   -- the tag or the site's name; '' for direct and other
  visits INTEGER NOT NULL DEFAULT 0,
  no_time INTEGER NOT NULL DEFAULT 0, -- visits that saw no free time in the next 7 days
  picked INTEGER NOT NULL DEFAULT 0,
  booked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, event_type_id, kind, source)
) WITHOUT ROWID;

-- New visits counted on the whole server, one row a day. It stops counting at a set number.
CREATE TABLE visit_days (
  day INTEGER PRIMARY KEY,
  n INTEGER NOT NULL
);
