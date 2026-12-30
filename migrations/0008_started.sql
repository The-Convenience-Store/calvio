-- The getting started list on Today. started_at is set when an account makes its link, and emptied by Hide or by finishing:
-- empty means no list, so nobody from before this step gets one. visits_seen_at: when their first visit numbers were shown.
ALTER TABLE users ADD COLUMN started_at INTEGER;
ALTER TABLE users ADD COLUMN visits_seen_at INTEGER;
