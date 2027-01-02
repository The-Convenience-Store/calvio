-- Times are UTC epoch milliseconds unless a comment says otherwise. Availability minutes are wall-clock minutes in the user's timezone.
-- Columns ending in _enc are AES-GCM encrypted with the TOKEN_KEY secret, _hash ones are SHA-256.

-- Owners and their pages

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  welcome TEXT NOT NULL DEFAULT '',
  hour12 INTEGER NOT NULL DEFAULT 1,
  photo_key TEXT,
  -- The owner can turn each guest reminder off.
  remind_24h INTEGER NOT NULL DEFAULT 1,
  remind_1h INTEGER NOT NULL DEFAULT 1,
  account_sub TEXT,                             -- their id at the store's account service
  setup_step INTEGER NOT NULL DEFAULT 0,        -- 0 not started, 1 link made (the optional calendar step is left), 2 done
  -- The plan as the account service last gave it, so booking pages don't wait on it every time.
  plan_json TEXT,
  plan_at INTEGER NOT NULL DEFAULT 0,
  notify_minutes INTEGER NOT NULL DEFAULT 0,    -- how long before a booking the dashboard notifies them, 0 is off
  -- Branding on guest pages and emails. NULL keeps the usual look. Colours are #rrggbb.
  logo_key TEXT,
  brand_color TEXT,
  open_color TEXT,
  hide_app_name INTEGER NOT NULL DEFAULT 0,     -- 1 leaves the app's mark and sender name out of what guests see
  account_verified INTEGER NOT NULL DEFAULT 0,  -- 1 once the account service said the email is verified; a self-hosted server keeps that in identities
  write_connection TEXT,                        -- the calendar connection that gets new bookings; NULL: the first one, Google then Outlook then CalDAV
  guest_lang TEXT                               -- one language for all their guests; NULL: each guest's own
);
CREATE UNIQUE INDEX users_account_sub ON users (account_sub);

-- Handles an owner used before, so their old links keep working.
CREATE TABLE old_handles (
  handle TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id)
);

-- A deleted account's handles stay held for a while, so nobody else picks up its old links straight away.
CREATE TABLE held_handles (
  handle TEXT PRIMARY KEY,
  until INTEGER NOT NULL
);

-- An owner's own web address for their booking pages, such as book.theirname.com. One per owner.
-- Several owners may wait on the same address; only the one who proves it (cf_id set) holds it.
CREATE TABLE custom_domains (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  hostname TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'live', 'failed')),
  check_token TEXT NOT NULL,
  cf_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  since INTEGER NOT NULL,
  checked_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX custom_domains_held ON custom_domains (hostname) WHERE cf_id IS NOT NULL;
CREATE INDEX custom_domains_host ON custom_domains (hostname, status);

-- Weekly hours.
CREATE TABLE availability (
  user_id TEXT NOT NULL REFERENCES users(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  CHECK (start_min >= 0 AND end_min <= 1440 AND start_min < end_min)
);

-- Hours for one date that replace the weekly hours. A day off is a single row with no times.
CREATE TABLE date_overrides (
  user_id TEXT NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,                           -- YYYY-MM-DD in the owner's timezone
  start_min INTEGER,
  end_min INTEGER,
  CHECK ((start_min IS NULL AND end_min IS NULL) OR (start_min >= 0 AND end_min <= 1440 AND start_min < end_min))
);
CREATE INDEX date_overrides_user_date ON date_overrides (user_id, date);

-- Signing in

-- The platform_ columns are the Platform sign-in behind a session, so a sign-out there ends it here.
CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  platform_sid TEXT,
  platform_iat INTEGER,
  platform_refresh TEXT                         -- sealed with TOKEN_KEY, for what only the person may ask Platform: sign out, delete, assistants
);
CREATE INDEX sessions_user ON sessions (user_id);

-- The desktop app's one-time code, swapped with its proof key for a session. Lives 2 minutes.
CREATE TABLE desktop_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  platform_sid TEXT,
  platform_iat INTEGER,
  platform_refresh TEXT
);

-- Tokens for AI agents and Zapier, which the owner can revoke.
CREATE TABLE mcp_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  scope TEXT NOT NULL DEFAULT 'full'            -- 'full' is an AI agent's; 'zapier' only works on /api/zapier
);
CREATE INDEX mcp_tokens_user ON mcp_tokens (user_id);

-- Sign-in on a self-hosted server: several owners, each with their own ways in. The hosted version keeps its account service.
-- One row per way a person proves who they are: google, github, oidc, cloudflare, email (a magic link) or password.
-- The subject is the provider's own id for the person; for email and password it's the address in lower case.
CREATE TABLE identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  -- Marks the password the server was set up with. Until its email is proven it holds that email: a sign-in with the
  -- same address is refused instead of making a second, empty account beside the operator's.
  setup INTEGER NOT NULL DEFAULT 0,
  UNIQUE (provider, subject)
);
CREATE INDEX identities_user ON identities (user_id);
CREATE INDEX identities_email ON identities (email COLLATE NOCASE);

-- A provider account its owner removed in Settings. Sign-in never joins it back by email; only adding it again in Settings does.
CREATE TABLE unlinked_identities (
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, subject)
);

-- The password itself, beside its identity row: PBKDF2-SHA256 as "pbkdf2-sha256$<iterations>$<salt>$<hash>".
CREATE TABLE passwords (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Passkeys (WebAuthn). The id is the credential id, base64url; the public key is COSE, base64url.
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- Short-lived, single-use steps of a sign-in: a provider's state, a passkey challenge, a magic link. Stored as a hash.
CREATE TABLE auth_states (
  id_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL
);
CREATE INDEX auth_states_expires ON auth_states (expires_at);

-- Deleted accounts, by Platform's id, so no later call or sign-in makes one again.
-- store 1: the whole store account, for good. store 0: only this app's data, and signing in again starts over.
CREATE TABLE gone_subs (sub TEXT PRIMARY KEY, store INTEGER NOT NULL);

-- Connected accounts

-- Who started each connect (Google, Outlook, Zoom). The callback reads the owner from here, never from the
-- state text the browser sends back, so nobody can attach their own account to another owner.
CREATE TABLE connect_states (
  state TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  session_hash TEXT                             -- the signed-in session that started it, as sessions.id_hash: the way back works only while it is still signed in
);

-- Google calendars. An owner can connect several accounts of each kind, and an account is kept once per owner.
CREATE TABLE calendar_connections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id),
  provider TEXT NOT NULL DEFAULT 'google',
  account_email TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token_enc TEXT,
  access_expires INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  busy_ids TEXT NOT NULL DEFAULT '["primary"]', -- which calendars count as busy
  write_id TEXT NOT NULL DEFAULT 'primary',     -- which one gets new bookings
  broken_at INTEGER,                            -- when the connection stopped working
  UNIQUE (user_id, account_email)
);

-- Outlook and Microsoft 365 calendars.
CREATE TABLE outlook_connections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id),
  account_email TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token_enc TEXT,
  access_expires INTEGER NOT NULL DEFAULT 0,
  calendars TEXT NOT NULL DEFAULT '[]',
  busy_ids TEXT NOT NULL DEFAULT '[]',
  write_id TEXT,
  broken_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, account_email)
);

-- CalDAV calendars (iCloud, Fastmail, Nextcloud and others), signed in with an app password. Calendars are their full addresses.
CREATE TABLE caldav_connections (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL REFERENCES users(id),
  server_url TEXT NOT NULL,
  username TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  calendars TEXT NOT NULL,
  busy_urls TEXT NOT NULL,
  write_url TEXT,
  broken_at INTEGER,
  created_at INTEGER NOT NULL,
  held_urls TEXT NOT NULL DEFAULT '[]',         -- calendars whose last busy check had events that couldn't be read exactly, so the owner can be told which
  UNIQUE (user_id, server_url, username)
);

-- Each owner's Zoom account, for a Zoom meeting per booking.
CREATE TABLE zoom_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  account_email TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token_enc TEXT,
  access_expires INTEGER NOT NULL DEFAULT 0,
  broken_at INTEGER,
  created_at INTEGER NOT NULL
);

-- Each owner's Twilio account, for text reminders.
CREATE TABLE sms_connections (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  account_sid TEXT NOT NULL,
  token TEXT NOT NULL,                          -- the Auth Token, encrypted with TOKEN_KEY
  sender TEXT NOT NULL,                         -- a number in full international form, or a Messaging Service's id
  hook_key TEXT NOT NULL UNIQUE,                -- the secret part of the address Twilio reports to
  countries TEXT NOT NULL DEFAULT '[]',         -- calling codes such as +1 that texts may go to; none until the owner turns some on
  monthly_cap INTEGER NOT NULL DEFAULT 200,
  created_at INTEGER NOT NULL
);

-- Teams

-- Teams on a self-hosted server. The hosted app's teams live in the store's account service.
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),  -- always an admin
  created_at INTEGER NOT NULL
);
CREATE INDEX teams_owner ON teams (owner_id);

CREATE TABLE team_members (
  team_id TEXT NOT NULL REFERENCES teams(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('admin', 'member', 'read_only')),
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user ON team_members (user_id);

-- Open invites only. Using or stopping one deletes it. Inviting an address again replaces its link.
CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  team_id TEXT NOT NULL REFERENCES teams(id),
  email TEXT,                                   -- NULL for a link anyone can be given
  role TEXT NOT NULL CHECK (role IN ('admin', 'member', 'read_only')),
  invited_by TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  UNIQUE (team_id, email)
);
CREATE INDEX team_invites_by ON team_invites (invited_by);

-- A team's address, on any server. The hosted app also keeps who's in it here, asked again within a minute.
CREATE TABLE team_pages (
  team_id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  people TEXT,                                  -- JSON of account id to role, hosted only
  asked_at INTEGER NOT NULL DEFAULT 0,
  answered_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX team_pages_owner ON team_pages (owner_id);

-- Members an admin has suspended from a team. Their own account isn't touched. member is their id in list_teams.
CREATE TABLE team_suspended (
  team_id TEXT NOT NULL,
  member TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (team_id, member)
);

-- What a team's admins decided for its shared work. Never touches a member's own bookings.
CREATE TABLE team_rules (
  team_id TEXT PRIMARY KEY,
  places TEXT,                                  -- JSON list of allowed meeting places, NULL for any
  keep_days INTEGER                             -- days after a meeting before its guest's details go, NULL to keep them
);

-- What people changed in a team, for its admins. Never a guest's details. Kept for a year.
CREATE TABLE team_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,                       -- stays after the account is deleted, when no name goes with it any more
  via TEXT,                                     -- the AI token's name, NULL in the dashboard
  action TEXT NOT NULL,                         -- the tool
  target TEXT,                                  -- the event type's title
  member TEXT,                                  -- who it was done to, or the booking's host
  detail TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX team_log_team ON team_log (team_id, id);
CREATE INDEX team_log_at ON team_log (at);
CREATE INDEX team_log_actor ON team_log (actor_id);

-- Event types

-- One event type a team's admin gives to members, who each get their own copy under their own link.
-- What's shared is kept here and never booked itself. It counts towards the plan of user_id, the team's owner.
CREATE TABLE managed_types (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  fields TEXT NOT NULL,                         -- JSON of an event type's settings
  locked TEXT NOT NULL,                         -- JSON list of what members can't change
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX managed_types_team ON managed_types (team_id);
CREATE INDEX managed_types_user ON managed_types (user_id);

-- A team event type belongs to the team's owner, whose plan it counts towards,
-- and its slug is stored as slug~team id, so it never clashes with the owner's own.
CREATE TABLE event_types (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 5 AND 480),
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,            -- deleting one hides it instead, so past bookings keep their event
  buffer_before INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before BETWEEN 0 AND 240),
  buffer_after INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after BETWEEN 0 AND 240),
  min_notice INTEGER NOT NULL DEFAULT 0 CHECK (min_notice BETWEEN 0 AND 43200),      -- minutes, up to 30 days
  max_days_ahead INTEGER NOT NULL DEFAULT 0 CHECK (max_days_ahead BETWEEN 0 AND 730), -- 0 is no limit, as for daily_cap
  daily_cap INTEGER NOT NULL DEFAULT 0 CHECK (daily_cap BETWEEN 0 AND 100),
  questions TEXT NOT NULL DEFAULT '[]',         -- JSON list
  location TEXT,                                -- where it happens, as JSON (see server/events/location.ts); NULL: not set
  requires_approval INTEGER NOT NULL DEFAULT 0, -- bookings wait as 'pending', holding the time, until the owner approves or declines
  hidden INTEGER NOT NULL DEFAULT 0,            -- off the owner's public page, but its own link still works
  seats INTEGER NOT NULL DEFAULT 1,             -- how many guests can book the same time
  confirm_hours INTEGER,                        -- how long before the start guests are asked whether they're coming; NULL is off
  release_hours INTEGER,                        -- how long before the start an unconfirmed booking is cancelled and its time freed; NULL is off
  release_since INTEGER,                        -- when the owner last turned that on, so bookings made before then are never freed
  after_booking TEXT,                           -- what guests see after they book, as JSON: a message with links, or a redirect; NULL: the usual confirmation
  kept_at INTEGER,                              -- when the owner last chose to keep it live; only matters while their plan allows fewer than they have
  write_calendar TEXT,                          -- where its bookings go, as {"connection_id", "calendar_id"}; NULL: the owner's default
  team_id TEXT,
  mode TEXT CHECK (mode IN ('round_robin', 'collective')),
  managed_id TEXT REFERENCES managed_types(id), -- set on a member's copy for as long as the team manages it
  repeats TEXT,                                 -- how guests can repeat it, as JSON such as {"every":[1,2],"max":8}; NULL: one meeting at a time
  waitlist INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, slug)
);
CREATE INDEX event_types_team ON event_types (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX event_types_managed ON event_types (managed_id) WHERE managed_id IS NOT NULL;

-- Who takes a team event type's bookings. The first one holds the meetings everyone joins, and wins a tie.
CREATE TABLE event_type_hosts (
  event_type_id TEXT NOT NULL REFERENCES event_types(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  position INTEGER NOT NULL,
  PRIMARY KEY (event_type_id, user_id)
);
CREATE INDEX event_type_hosts_user ON event_type_hosts (user_id);

-- Links that book an event type once. A used link stays, so it can say it was used. Revoking deletes it.
CREATE TABLE once_links (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  event_type_id TEXT NOT NULL REFERENCES event_types(id),
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  booking_id TEXT
);
CREATE INDEX once_links_user ON once_links (user_id, created_at);

-- Polls

-- A poll offers a few of an event type's open times to a group. Nothing is held: the owner books the best one.
CREATE TABLE polls (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  event_type_id TEXT NOT NULL REFERENCES event_types(id),
  title TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open',          -- open, booked or closed
  option_id TEXT,                               -- the time that was booked
  closes_at INTEGER,                            -- no answers after this; NULL: until the last time passes
  created_at INTEGER NOT NULL,
  closed_at INTEGER                             -- when it was booked or closed; answers go 30 days later
);
CREATE INDEX polls_user ON polls (user_id, created_at);
CREATE INDEX polls_event ON polls (event_type_id);
CREATE INDEX polls_status ON polls (status);

CREATE TABLE poll_options (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id),
  start_utc INTEGER NOT NULL,
  UNIQUE (poll_id, start_utc)
);

CREATE TABLE poll_votes (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  timezone TEXT,
  choices TEXT NOT NULL,                        -- JSON, option id to yes, maybe or no
  edit_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  guest_lang TEXT
);
CREATE INDEX poll_votes_poll ON poll_votes (poll_id, created_at);

-- Bookings

-- 'pending' waits for the owner's approval, holding its time.
CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  event_type_id TEXT NOT NULL REFERENCES event_types(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  start_utc INTEGER NOT NULL,
  end_utc INTEGER NOT NULL,
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'cancelled', 'declined')),
  created_at INTEGER NOT NULL,
  calendar_event_id TEXT,
  meet_url TEXT,
  answers TEXT NOT NULL DEFAULT '[]',           -- to the event type's questions, as a JSON list
  location TEXT,
  manage_hash TEXT,                             -- of the token in the guest's private link
  cancel_reason TEXT,
  cancelled_by TEXT,
  guest_tz TEXT,
  origin TEXT,                                  -- the site's address, for links in emails
  scheduled_at INTEGER,                         -- when the time was last set, for reminders
  ics_seq INTEGER NOT NULL DEFAULT 0,           -- the calendar file's sequence number, so updates replace the earlier invite
  confirmed_for INTEGER,                        -- the start time the guest said they're coming to, so moving the booking asks again
  made_by TEXT,                                 -- guest or owner; only ones known to be made by a guest are ever freed
  release_at INTEGER,                           -- the deadline to confirm the guest was given; NULL: it won't be freed
  poll_id TEXT REFERENCES polls(id),            -- everyone booked from one poll shares its meeting
  erased_at INTEGER,                            -- when the guest's details were deleted; the booking stays, so past counts still add up
  no_show_at INTEGER,
  calendar_connection TEXT,                     -- the connection holding its event, so moving and cancelling reach the right account
  utm TEXT,                                     -- the campaign tags on the link the guest came through, as JSON
  series_id TEXT,
  series_no INTEGER,
  guest_lang TEXT,                              -- the language the guest had, so later emails match
  -- A calendar change that failed is tried again at this time. See retryCalendar in bookings/calendar-work.ts.
  calendar_retry_at INTEGER,
  calendar_tries INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX bookings_user_time ON bookings (user_id, start_utc);
CREATE INDEX bookings_event_time ON bookings (event_type_id, start_utc);
CREATE UNIQUE INDEX bookings_manage_hash ON bookings (manage_hash);
-- The every-few-minutes job finds bookings by status and start time: reminders and requests that ran out.
CREATE INDEX bookings_status_time ON bookings (status, start_utc);
-- The daily cap on an owner's new bookings counts their bookings made in the last day.
CREATE INDEX bookings_user_created ON bookings (user_id, created_at);
-- One person's bookings, without reading all of an owner's.
CREATE INDEX bookings_guest ON bookings (user_id, lower(guest_email));
-- Finds the few whose guest's details are due to go, without reading every old booking.
CREATE INDEX bookings_unerased ON bookings (event_type_id, end_utc) WHERE erased_at IS NULL;
CREATE INDEX bookings_release ON bookings (release_at) WHERE release_at IS NOT NULL;
CREATE INDEX bookings_poll ON bookings (poll_id) WHERE poll_id IS NOT NULL;
CREATE INDEX bookings_no_show ON bookings (user_id, no_show_at) WHERE no_show_at IS NOT NULL;
CREATE INDEX bookings_series ON bookings (series_id) WHERE series_id IS NOT NULL;
CREATE INDEX bookings_calendar_retry ON bookings (calendar_retry_at) WHERE calendar_retry_at IS NOT NULL;

-- Guests can book the same time every week, two or four in one go. Each meeting is an ordinary booking.
CREATE TABLE booking_series (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type_id TEXT NOT NULL,
  every_weeks INTEGER NOT NULL,
  count INTEGER NOT NULL,                       -- how many were booked, cancelled ones included
  created_at INTEGER NOT NULL,
  -- When its calendar events and emails were last being made, and when all of them were.
  working_at INTEGER NOT NULL,
  ready_at INTEGER
);
CREATE INDEX booking_series_user ON booking_series (user_id);
CREATE INDEX booking_series_unready ON booking_series (working_at) WHERE ready_at IS NULL;

-- The other hosts of a booking everyone joins. bookings.user_id is the one who holds it.
CREATE TABLE booking_hosts (
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (booking_id, user_id)
);
CREATE INDEX booking_hosts_user ON booking_hosts (user_id);

-- The owner's private notes on a booking, written by them or their agent. Kept out of bookings so nothing a guest sees can read them.
CREATE TABLE meeting_notes (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  sealed INTEGER NOT NULL DEFAULT 0,            -- 1 when text is encrypted, which it is if the server has a TOKEN_KEY
  source TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX meeting_notes_booking ON meeting_notes (booking_id, created_at);

-- Guests who want to hear when a time opens up. A row is someone waiting: it goes when they book, leave or their days pass.
CREATE TABLE waitlist_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  event_type_id TEXT NOT NULL REFERENCES event_types(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,                          -- in lower case
  timezone TEXT NOT NULL,
  from_utc INTEGER NOT NULL,                    -- the days that work, in their timezone
  to_utc INTEGER NOT NULL,
  seen TEXT NOT NULL,                           -- open times they saw or were told about, so only newly opened ones count
  offered_start INTEGER,                        -- the last time they were told about
  offered_at INTEGER,
  origin TEXT NOT NULL,                         -- the address their links use
  checked_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  guest_lang TEXT
);
CREATE UNIQUE INDEX waitlist_once ON waitlist_entries (event_type_id, email);
CREATE INDEX waitlist_owner ON waitlist_entries (user_id);
CREATE INDEX waitlist_email ON waitlist_entries (email);

-- A record that a guest's details were deleted. Never who for.
CREATE TABLE guest_erasures (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  bookings INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX guest_erasures_user ON guest_erasures (user_id);

-- Routing forms

-- Forms that ask visitors a few questions, then send each one to an event type, a page or a message.
-- fields, rules and fallback are JSON, checked by server/forms/forms.ts before they're saved.
CREATE TABLE forms (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  fields TEXT NOT NULL,
  rules TEXT NOT NULL DEFAULT '[]',
  fallback TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, slug)
);

-- What visitors answered. booking_id is set once they book from it. The rest are deleted after FORM_RETENTION_DAYS.
CREATE TABLE form_responses (
  id TEXT PRIMARY KEY,
  form_id TEXT NOT NULL REFERENCES forms(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  answers TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('event', 'url', 'message', 'disqualified')),
  target TEXT,                                  -- the event type's id, or the page's address
  booking_id TEXT REFERENCES bookings(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX form_responses_form ON form_responses (form_id, created_at);
CREATE INDEX form_responses_user ON form_responses (user_id);
CREATE INDEX form_responses_booking ON form_responses (booking_id);
CREATE INDEX form_responses_age ON form_responses (created_at);

-- Emails, texts and webhooks

-- Outbox. The id says what the email is for, so the same email is never queued twice.
-- Bodies hold a placeholder for the guest's manage link, filled in only when sending.
CREATE TABLE emails (
  id TEXT PRIMARY KEY,
  booking_id TEXT,
  to_addr TEXT NOT NULL,
  mail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  -- What the email provider says happened to it after taking it. NULL means nothing was heard.
  provider_id TEXT,
  delivery TEXT CHECK (delivery IN ('delivered', 'delayed', 'bounced', 'blocked', 'complained')),
  delivery_at INTEGER,
  own_of TEXT                                   -- the owner who wrote it, for the daily limit; NULL for the usual booking emails
);
CREATE INDEX emails_due ON emails (status, next_at);
CREATE INDEX emails_provider ON emails (provider_id);
CREATE INDEX emails_booking ON emails (booking_id);
CREATE INDEX emails_own ON emails (own_of, created_at) WHERE own_of IS NOT NULL;

-- Emails and texts owners write themselves, sent around a meeting's time or when a guest doesn't show up.
CREATE TABLE workflows (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  trigger TEXT NOT NULL CHECK (trigger IN ('before_start', 'after_end', 'no_show')),
  offset_min INTEGER NOT NULL,
  send_to TEXT NOT NULL CHECK (send_to IN ('guest', 'owner')),
  event_type_ids TEXT,                          -- a JSON list; NULL is every event type
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  since INTEGER NOT NULL,                       -- when it was turned on or its timing changed; moments before this are never caught up on
  created_at INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'text'))
);
CREATE INDEX workflows_user ON workflows (user_id);

-- What a guest agreed to when they booked, in the words they saw. Texts only go to guests who ticked the box.
CREATE TABLE text_consents (
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  phone TEXT NOT NULL,
  consent_at INTEGER NOT NULL,
  wording TEXT NOT NULL
);
CREATE INDEX text_consents_phone ON text_consents (user_id, phone);

-- One row per reminder and meeting time, made before sending, so each goes once.
CREATE TABLE text_messages (
  key TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  workflow_id TEXT NOT NULL,
  to_phone TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending', 'unsure', 'sent', 'delivered', 'failed')),
  tries INTEGER NOT NULL DEFAULT 1,
  sid TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX text_messages_user ON text_messages (user_id, created_at);
CREATE INDEX text_messages_booking ON text_messages (booking_id);
CREATE INDEX text_messages_sid ON text_messages (sid);
CREATE INDEX text_messages_open ON text_messages (status, updated_at) WHERE status IN ('sending', 'unsure');

-- Numbers that said stop to one owner. Held until the guest says yes again.
CREATE TABLE sms_stops (
  user_id TEXT NOT NULL REFERENCES users(id),
  phone TEXT NOT NULL,
  stopped_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, phone)
);

-- Addresses an owner wants told about bookings. The secret signs each delivery; the owner sees it only when it's made.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  url TEXT NOT NULL,
  events TEXT NOT NULL,
  secret TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  token_id TEXT                                 -- the Zapier key that turned it on; NULL for the owner's own
);
CREATE INDEX webhooks_user ON webhooks (user_id);

-- Outbox for webhook calls, retried with backoff like emails. Rows go with their webhook.
CREATE TABLE webhook_deliveries (
  id TEXT PRIMARY KEY,
  webhook_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  response_code INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  booking_id TEXT                               -- which booking it's about, so its copy of the guest's details can be found
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (status, next_at);
CREATE INDEX webhook_deliveries_hook ON webhook_deliveries (webhook_id, created_at);
CREATE INDEX webhook_deliveries_booking ON webhook_deliveries (booking_id);

-- The server's own

-- Request counts per key and minute, for rate limits.
CREATE TABLE rate_limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL);

-- One random secret a day keys the visitor addresses in rate_limits, so no address is stored as it is. Old ones are deleted.
CREATE TABLE ip_salts (day INTEGER PRIMARY KEY, salt TEXT NOT NULL);

-- Held for the moment one guest's request makes a group session's meeting, so another guest confirmed at the same time joins it instead of making a second.
CREATE TABLE meeting_locks (key TEXT PRIMARY KEY, at INTEGER NOT NULL);

-- Install reports from self-hosted servers. See "Install reports" in docs/self-hosting.md.
-- This server's random install id, made on its first report, and when it last reported. One row.
CREATE TABLE install (
  key INTEGER PRIMARY KEY CHECK (key = 1),
  id TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT 0
);

-- Owners who said yes to product-update emails. A withdrawal stays until a report has told the receiver to delete it.
CREATE TABLE update_emails (
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  consented_at INTEGER NOT NULL,
  withdrawn_at INTEGER,
  PRIMARY KEY (user_id, email)
);

-- Reports received, on a server with TELEMETRY_RECEIVE=on. No address or other detail of the sender is kept.
CREATE TABLE telemetry_installs (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  mode TEXT NOT NULL,
  owners INTEGER NOT NULL,
  methods TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE telemetry_emails (
  install_id TEXT NOT NULL REFERENCES telemetry_installs(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  consented_at INTEGER NOT NULL,
  PRIMARY KEY (install_id, email)
);
