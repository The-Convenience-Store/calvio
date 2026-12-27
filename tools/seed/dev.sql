-- Local development data only. Weekdays 9am to 5pm in Asia/Kolkata.
-- Signing in first already makes an owner with the handle demo; the rest goes on whichever owner has it.
INSERT OR IGNORE INTO users (id, handle, name, email, timezone)
VALUES ('u_demo', 'demo', 'Demo Owner', 'demo@example.com', 'Asia/Kolkata');

INSERT OR IGNORE INTO event_types (id, user_id, slug, title, minutes, description)
SELECT 'et_demo_30', id, '30min', 'Quick chat', 30, 'A short call to get to know each other.'
FROM users WHERE handle = 'demo';

DELETE FROM availability WHERE user_id = (SELECT id FROM users WHERE handle = 'demo');
INSERT INTO availability (user_id, weekday, start_min, end_min)
SELECT id, day, 540, 1020 FROM users, (SELECT 1 AS day UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5)
WHERE handle = 'demo';
