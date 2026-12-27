-- When the owner first copied their page's link or an event type's. Guest pages stay out of search engines until then.
ALTER TABLE users ADD COLUMN shared_at INTEGER;
-- Everyone here with a link has been out there, so nothing of theirs leaves a search engine. An account that never made one starts like a new one.
UPDATE users SET shared_at = unixepoch() * 1000 WHERE setup_step > 0 OR id IN (SELECT user_id FROM event_types);
