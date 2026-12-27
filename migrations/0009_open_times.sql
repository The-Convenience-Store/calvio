-- Every open time on a booking page starts by reading one person's hours. set_id NULL is the first set.
CREATE INDEX availability_user_set ON availability (user_id, set_id);
