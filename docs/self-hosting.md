# Self-hosting

Calvio runs on Cloudflare Workers with a D1 database. Running Calvio on your own computer is for trying it with made-up data. For real guests, put it online, as [Deploy to your own Cloudflare account](#deploy-to-your-own-cloudflare-account) shows.

## What you need

- Node.js 22.18 or later, and npm.
- Git, to get the code.
- A Cloudflare account, to deploy. Running locally needs no account.
- A Google Cloud project, only if you want Google Calendar and Google Meet.
- A Microsoft Entra app registration, only if you want Outlook and Microsoft Teams.
- A Resend account, only if you want booking emails and reminders.

## Settings

Locally, settings go in `.dev.vars`. Start from `.dev.vars.example`, which has the common ones. When deployed, secrets are set with `npx wrangler secret put`, and the rest live in `wrangler.toml`.

| Setting | Where | What it does |
| --- | --- | --- |
| `OWNER_TOKEN` | secret | The setup code. You enter it once, on the first visit, to make the first account. Any long random string. A local server (see `SIGNUP`) doesn't ask for it. The email you set up with counts as unconfirmed until you prove it: in **Settings**, under **Sign-in methods**, add Google, GitHub or the company login, or confirm it by email link. Until then a sign-in with that email is refused and asks you to sign in with your password first. |
| `OWNER_HANDLE` | secret | Your link handle when you set up the server, like `sam` for `/sam/intro`. 3 to 30 lowercase letters, digits or dashes. You can change the handle later in Settings. |
| `ALLOWED_EMAILS` | secret | Optional. Who may make an account besides you: emails and whole domains, comma separated, like `ana@example.com, @example.com`. A domain entry needs the email proven by Google (only when Google Workspace hosts that domain), GitHub, a company login or an email link. Empty: nobody else. On a local server anyone may sign up and this list isn't needed. |
| `SIGNUP` | `wrangler.toml` `[vars]` | Optional. Who may make an account, with every sign-in method. Unset: anyone on a local server, only `ALLOWED_EMAILS` on a public one. `open` lets anyone sign up; `allowlist` keeps to `ALLOWED_EMAILS` even locally. A server is local only when `APP_URL` points at `localhost` or `127.0.0.1` and it is opened at such an address. Values are matched ignoring case and spaces. Without `APP_URL` it counts as public, whatever address it's opened at. A local server with `SIGNUP=allowlist` asks for the setup code too. |
| `GITHUB_CLIENT_ID` | secret | Optional. Your GitHub OAuth app's client id, for signing in with GitHub. Its callback URL is `https://<your server>/auth/github/callback`. |
| `GITHUB_CLIENT_SECRET` | secret | Optional. Your GitHub OAuth app's client secret. |
| `OIDC_ISSUER` | secret | Optional. A company login (OpenID Connect): the provider's issuer URL. Its redirect URI is `https://<your server>/auth/oidc/callback`. Shown only as a small link on the sign-in page. |
| `OIDC_CLIENT_ID` | secret | Optional. The company login's client id. |
| `OIDC_CLIENT_SECRET` | secret | Optional. The company login's client secret. |
| `OIDC_NAME` | secret | Optional. The company login's name on the sign-in page, like `Acme SSO`. |
| `OIDC_TRUST_EMAIL` | secret | Optional. Set to `1` when the company login never says whether an email is verified (Microsoft Entra ID, ADFS), to let its emails make new accounts. Such an email never joins an existing account; add the company login to that account in Settings instead. It trusts the provider's admins with the addresses they assign. Leave it unset for providers that do say. |
| `CF_ACCESS_TEAM_DOMAIN` | secret | Optional. With Cloudflare Access in front of the server, your team domain, like `team.cloudflareaccess.com`. Anyone Access lets through is signed in by their email, and joins the account that already uses it. A new account still follows `SIGNUP` and `ALLOWED_EMAILS`, as with every method. Use it only with Access login methods that verify emails (one-time PIN, Google, GitHub), not a generic OpenID Connect or SAML provider where people can set their own email. |
| `CF_ACCESS_AUD` | secret | Optional. The Access application's AUD tag. |
| `TOKEN_KEY` | secret | Encrypts stored Google, Microsoft and Zoom tokens, Twilio tokens and CalDAV app passwords. 64 hex characters. Needed for Google Calendar, Outlook, CalDAV calendars, Zoom and [text reminders](texts.md). |
| `GOOGLE_CLIENT_ID` | secret | Your Google OAuth client id. Needed for Google Calendar and Google Meet, and for signing in with Google (add the redirect URI `https://<your server>/auth/google/callback`). |
| `GOOGLE_CLIENT_SECRET` | secret | Your Google OAuth client secret. Needed for Google Calendar and Google Meet. |
| `MICROSOFT_CLIENT_ID` | secret | Your Microsoft Entra app's client id. Needed for Outlook and Microsoft Teams. |
| `MICROSOFT_CLIENT_SECRET` | secret | Your Microsoft Entra app's client secret. Needed for Outlook and Microsoft Teams. |
| `MICROSOFT_TENANT` | `wrangler.toml` | Your Entra tenant id, only if your app lets in accounts from your own organisation alone. Leave it unset otherwise. |
| `ZOOM_CLIENT_ID` | secret | Your Zoom app's client id. Needed for Zoom. |
| `ZOOM_CLIENT_SECRET` | secret | Your Zoom app's client secret. Needed for Zoom. |
| `ZAPIER_URL` | `wrangler.toml` | Optional. Where owners add the app in Zapier, such as its invite link. Settings shows it as **Open Zapier**. See [Zapier](zapier.md). |
| `APP_URL` | `wrangler.toml` `[vars]` | Optional. This server's public address, like `https://book.example`. Links in emails (sign-in links and booking notices) use it. Set it whenever the server is reached directly rather than through Cloudflare (locally, in Docker), or anyone who can reach it can have a link mailed that points at another host. A `localhost` address here makes the server local, so anyone who can reach it may sign up: set `SIGNUP=allowlist` if others on your network can. |
| `RESEND_API_KEY` | secret | Your Resend API key. Needed for booking emails and reminders, and for sign-in links by email. |
| `EMAIL_FROM` | secret | Who emails come from, like `Sam's bookings <bookings@yourdomain.com>`. The domain must be verified in Resend. |
| `RESEND_WEBHOOK_SECRET` | secret | Optional. The signing secret of your Resend webhook, so you hear when a guest's email doesn't arrive. See [Emails and reminders](#emails-and-reminders). |
| `EMAIL_DAILY_CAP` | `wrangler.toml` `[vars]` | Optional. The most emails in a day (UTC), sign-in links and invites included. The last fifth is kept for sign-in links. After that, emails about bookings wait for the next day. A sign-in link isn't sent, and neither is an invite, though you still get its link to pass on. Anything but a whole number above 0 stops all email. With sign-in by email, a stranger asking for links can use up the day's share, so don't set it too low on an open server. |
| `OPERATOR_NAME` | secret | Optional. Who runs the server, named on the privacy and terms pages. |
| `CONTACT_EMAIL` | secret | Optional. Where people send privacy and terms questions. Shown on those pages. |
| `LINK_KEY` | secret | Optional. Makes guests' reschedule and cancel links. Without it, `OWNER_TOKEN` is used. |
| `TURNSTILE_SITE_KEY` | secret | Optional. Your Cloudflare Turnstile widget's site key. With `TURNSTILE_SECRET`, guests pass a Turnstile check before they can book. |
| `TURNSTILE_SECRET` | secret | Optional. Your Cloudflare Turnstile widget's secret key, so the server can check each guest's Turnstile answer. |
| `CF_ZONE_ID` | secret | Optional. The id of the Cloudflare zone this server is on. With the two below and `APP_URL`, owners can use [their own web address](#owners-own-web-addresses). |
| `CF_API_TOKEN` | secret | Optional. A Cloudflare API token for that zone with **SSL and Certificates** edit, and nothing else. |
| `CUSTOM_HOST_TARGET` | secret | Optional. The address owners point their CNAME record at, such as `guests.your-domain`. |
| `FORM_RETENTION_DAYS` | `wrangler.toml` `[vars]` | Optional. How many days answers to a [form](routing-forms.md) are kept when nobody booked. Unset: 180. |
| `VISITS_A_DAY` | `wrangler.toml` `[vars]` | Optional. How many new visits to booking pages are [counted](insights.md) in a day, on the whole server. `2500` unless set. `off` for no limit. |
| `GUEST_LANGS` | `wrangler.toml` `[vars]` | Optional. Turns on [guest languages](languages.md) that are still drafts, like `es,de`. Unset, guests get only the ones that have been read by someone who speaks them. |
| `INSTALL_REPORTS` | `wrangler.toml` `[vars]` | Optional. `off` stops the daily install report. See [Install reports](#install-reports). |
| `DO_NOT_TRACK` | `wrangler.toml` `[vars]` | Optional. `1` also stops the daily install report. |
| `TELEMETRY_URL` | `wrangler.toml` `[vars]` | Optional. Where the daily install report goes. Unset, it goes to the project's address built into the code, which is empty for now, so nothing is sent. |
| `TELEMETRY_RECEIVE` | `wrangler.toml` `[vars]` | Optional. `on` makes this server take other servers' install reports at `/api/telemetry`. Leave it unset. |
| `APP_NAME` | `wrangler.toml` `[vars]` | The app's name, shown on the sign-in page and to MCP clients. |
| `DB` | `wrangler.toml` D1 binding | The database. Required. |
| `PHOTOS` | `wrangler.toml` R2 binding | Storage for your profile photo and logo. Optional. Without it, both are turned off. Your own colours still work. |
| `ACCOUNT_URL`, `ACCOUNT_CLIENT_ID`, `ACCOUNT_CLIENT_SECRET` | | For the hosted version only, which signs people in through the store's shared account service. Leave them unset. Your server then has its own accounts: email and password, passkeys, and Google, GitHub, an email link, a company login or Cloudflare Access when they're set up. |
| `GOOGLE_AUTH_URL`, `GOOGLE_TOKEN_URL`, `GOOGLE_REVOKE_URL`, `GOOGLE_API_URL`, `MICROSOFT_AUTH_URL`, `MICROSOFT_TOKEN_URL`, `MICROSOFT_API_URL`, `ZOOM_OAUTH_URL`, `ZOOM_API_URL`, `RESEND_API_URL`, `TWILIO_API_URL`, `CF_API_URL`, `DNS_URL` | `.dev.vars` | For testing against a stand-in for any of these services only. Leave them unset. |
| `CALDAV_ALLOW_HTTP` | `.dev.vars` | Lets a CalDAV server use plain `http://`, for testing against a local server only. Leave it unset. |

Guests' reschedule and cancel links are made from `LINK_KEY`, or from `OWNER_TOKEN` when `LINK_KEY` isn't set. If you change that key, links already sent stop working, and guests need to ask you to change their booking.

Make a strong setup code and an encryption key with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The first line is for `OWNER_TOKEN`, the second for `TOKEN_KEY`.

## Run it locally

```sh
git clone https://github.com/The-Convenience-Store/calvio.git
cd calvio
npm ci
cp .dev.vars.example .dev.vars
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

The last line prints a random value. Paste it after `OWNER_TOKEN=` in `.dev.vars`. A local server doesn't ask for it, but makes guests' reschedule and cancel links from it. Then set up the database and start the server:

```sh
npm run db:migrate
npm run db:seed
npm run dev
```

`npm run dev` builds the owner app and rebuilds it when you change files under `apps/web/`. Press Ctrl+C to stop it.

On Windows, use `copy` instead of `cp`. If PowerShell says that running scripts is disabled, use the Command Prompt.

`npm run db:seed` is optional. It adds a demo owner with the handle `demo`, weekday hours and one event type. Leave `OWNER_HANDLE=demo` to set up the server as that owner. If you set up before seeding, the hours and event type go on your owner.

Open `http://localhost:8787`. The first visit asks for your email and a password, and makes your account. A local server doesn't ask for the setup code, and anyone who can open it may make an account. After that, sign in with your email and password, or any other way you've added in **Settings**.

On Windows, Smart App Control can block the local server. If it does, run it in Docker instead:

```sh
docker compose up
```

This installs, migrates, seeds and starts the server at the same address. It listens on this machine only: `APP_URL` in `.dev.vars` makes the server local, so anyone else who could reach it could set it up and sign up. Don't change the port line to share it on your network.

## Install reports

Once a day a self-hosted server can send a short report, so the project knows how many servers run. The hosted version sends none.

- What it sends: a random id made for this install, the app's version, whether the server is local or public, how many owners it has, and the names of the sign-in methods that are on (like `password` or `google`).
- What it never sends: names, handles, IP addresses, URLs, bookings, or any email, except as below.
- Emails: only of owners who tick "Send my email to the Calvio team for product updates" when they set up or make an account, or later in **Settings**, under **Sign-in methods**. The box starts unticked. Untick it to take it back: the next report asks the receiver to delete that email, and deleting your account does the same.
- When it's off: with `INSTALL_REPORTS=off` (or `0`, `false`, `no`), with `DO_NOT_TRACK` set to anything but `0` or `false`, or when there's nowhere to send it. The address built into the code is empty for now, so until the project sets one, nothing is sent unless you set `TELEMETRY_URL` yourself. While it's off the box doesn't show and no yes is kept. If you turn reports off after one was sent, an email taken back later still goes once, on its own with the install id, so the receiver deletes it. If you clear `TELEMETRY_URL` instead, it can't, and the receiver keeps what it was sent.
- The receiver stores the report's fields and the ticked emails, with when it first and last heard from the install. It stores no IP address: its rate limit counts per install id, with one shared ceiling on new install ids, and it keeps at most 100 emails per install. Nothing proves a received email's owner ticked the box, so confirm each one by email before sending product mail to it.

## The slot engine

Open booking times are worked out in Rust, in `crates/slots/`, compiled to WebAssembly at `apps/server/slots/slots.wasm`. The built file is in the repo, so running and deploying need no Rust.

If you change `crates/slots/`, rebuild it with [rustup](https://rustup.rs) installed. The pinned toolchain installs itself.

```sh
npm run build:slots
```

Run its own tests with `cargo test` in `crates/slots/`. The checks on pull requests rebuild the file and fail if it doesn't match the source.

## Database migrations

Migrations live in `apps/server/migrations/` and run in order. Apply new ones after every update.

```sh
npm run db:migrate                                # your local database
npx wrangler d1 migrations apply DB --remote      # your deployed database
```

## Deploy to your own Cloudflare account

The quick way, from the repo root:

```sh
npm install
npm run setup:cloud
```

It signs you in to Cloudflare in the browser, makes the database and photo storage, generates the keys, deploys, and prints your address and setup code. Run it again any time to update the server. Then `npm run setup:google` gives the server your Google client (see [Google Calendar and Google Meet](#google-calendar-and-google-meet)). The dashboard's **Finish setup** list shows what's left.

The same, step by step:

1. Sign in to Cloudflare from the command line.

   ```sh
   npx wrangler login
   ```

2. Create the database, then put the `database_id` it prints into `wrangler.toml`, in place of `local`.

   ```sh
   npx wrangler d1 create calvio
   ```

3. For photos, create the bucket. To run without photos, delete the `[[r2_buckets]]` block from `wrangler.toml` instead.

   ```sh
   npx wrangler r2 bucket create calvio-photos
   ```

4. Set up the database.

   ```sh
   npx wrangler d1 migrations apply DB --remote
   ```

5. Set your secrets. Each command asks for the value.

   ```sh
   npx wrangler secret put OWNER_TOKEN
   npx wrangler secret put OWNER_HANDLE
   npx wrangler secret put TOKEN_KEY
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put MICROSOFT_CLIENT_ID
   npx wrangler secret put MICROSOFT_CLIENT_SECRET
   npx wrangler secret put ZOOM_CLIENT_ID
   npx wrangler secret put ZOOM_CLIENT_SECRET
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put EMAIL_FROM
   npx wrangler secret put RESEND_WEBHOOK_SECRET
   ```

   `TOKEN_KEY` is needed for Google Calendar, Outlook, CalDAV calendars, Zoom or [text reminders](texts.md). The Google, Microsoft and Zoom settings are only needed for those. The last three are only needed for emails.

6. Build the owner app and deploy.

   ```sh
   npm run build
   npx wrangler deploy
   ```

Wrangler prints your app's address. Open it and enter the setup code (`OWNER_TOKEN`), your email and a password. That makes your owner account, once. Then set your name and timezone in **Settings**, and your working hours in **Hours**. To use your own domain, add it to the Worker in the Cloudflare dashboard.

Your server runs near each visitor, but the database stays in one place, and a booking asks it many times in a row. If your guests are far from it, run the server beside it instead. `npx wrangler d1 info calvio` shows where it is, as `running_in_region`. Add the nearest region of a big cloud provider to `wrangler.toml`, then deploy again. For Singapore:

```toml
[placement]
region = "aws:ap-southeast-1"
```

Don't run the seed against your deployed database. It's demo data.

## Google Calendar and Google Meet

1. In Google Cloud, create a project and enable the **Google Calendar API**.
2. Set up the OAuth consent screen. Add the scopes `calendar.events` and `calendar.freebusy`.
3. Create an OAuth client of type **Web application**. Add this redirect URI, using your own address:

   ```
   https://your-booking-address/oauth/google/callback
   ```

   For local use, add `http://localhost:8787/oauth/google/callback` too.

4. Put the client id and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and set `TOKEN_KEY`.
   On the consent screen, use your app's `/privacy` and `/terms` pages as the privacy policy and terms links. Set `OPERATOR_NAME` and `CONTACT_EMAIL` so they name you.
5. In the dashboard, open **Hours** and choose **Add calendar**, then **Google Calendar**.

While your Google app is in testing mode, only the Google accounts you list as test users can connect.

## Outlook and Microsoft Teams

1. In the Microsoft Entra admin center, open **App registrations** and choose **New registration**.
2. Under supported account types, choose accounts in any organisational directory and personal Microsoft accounts. To let in only your own organisation, choose single tenant and set `MICROSOFT_TENANT` to your tenant id.
3. Add a **Web** redirect URI, using your own address:

   ```
   https://your-booking-address/oauth/microsoft/callback
   ```

   For local use, add `http://localhost:8787/oauth/microsoft/callback` too.

4. Under **API permissions**, add the Microsoft Graph delegated permissions `User.Read`, `Calendars.ReadWrite` and `offline_access`.
5. Under **Certificates & secrets**, create a client secret. Put the application (client) id and the secret's value in `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`, and set `TOKEN_KEY`.
6. In the dashboard, open **Hours** and choose **Add calendar**, then **Outlook**.

Teams meetings need a work or school account with Teams. A client secret expires, so make a new one before it does.

## Zoom

1. In the Zoom App Marketplace, choose **Develop**, then **Build App**, and create a **General App** that each user authorizes.
2. Add this redirect URL and allow list entry, using your own address:

   ```
   https://your-booking-address/oauth/zoom/callback
   ```

   For local use, add `http://localhost:8787/oauth/zoom/callback` too.

3. Under **Scopes**, add `user:read:user`, `meeting:write:meeting`, `meeting:update:meeting` and `meeting:delete:meeting`.
4. Put the client id and secret in `ZOOM_CLIENT_ID` and `ZOOM_CLIENT_SECRET`, and set `TOKEN_KEY`.
5. In the dashboard, open **Settings** and choose **Connect Zoom**. Then pick **Zoom** as an event type's location.

Until your Zoom app is published, only accounts you add on its test page can connect.

## Emails and reminders

Without email settings, the app works and sends no emails, and **Settings** says emails are off. To turn them on:

1. Create a Resend account, and add and verify the domain you'll send from.
2. Create an API key that can send emails.
3. Set `RESEND_API_KEY` and `EMAIL_FROM`.
4. Add your own email address in **Settings**, so booking emails reach you too.

To hear when a guest's email doesn't arrive, also connect Resend's delivery results. Your server needs a public address for this.

1. In Resend, open **Webhooks** and add `https://your-booking-address/email/events`.
2. Pick the events `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`, `email.failed` and `email.suppressed`.
3. Set `RESEND_WEBHOOK_SECRET` to the webhook's signing secret, which starts with `whsec_`.

[Attendance](attendance.md) says what you see then. Without the secret that address answers 404, and you're only warned when Resend refuses an email outright.

Guests and you get an email when a booking is made, moved or cancelled. Guests also get reminders 24 hours and 1 hour before, which you can turn off in **Settings**. You can also write [your own emails](workflows.md). An event type can [ask guests to confirm](attendance.md#ask-guests-to-confirm). When Google Calendar or Outlook holds the booking, it sends the calendar invite, so the emails leave the calendar file out.

### Or send through Cloudflare

Cloudflare's Email Service can send them instead of Resend, with no API key.

1. In the Cloudflare dashboard, set up Email Sending for the domain you'll send from.
2. Add the binding and a daily cap to `wrangler.toml`. Set `EMAIL_FROM` as above.

   ```toml
   [[send_email]]
   name = "EMAIL"

   [vars]
   EMAIL_DAILY_CAP = "50"
   ```

   If `wrangler.toml` already has a `[vars]` block, put the line in it.

When the binding is there, it's used even if `RESEND_API_KEY` is set. Cloudflare sends no delivery results here, so you're only warned when it refuses an email outright, and unconfirmed times aren't freed. It may also limit who you can send to, depending on your plan.

Emails that are due go out every minute, and the rest of the background work runs every 5 minutes. Both come from the `[triggers]` crons in `wrangler.toml`. A failed email is tried again for about a day, waiting longer each time, up to an hour. One that Resend refuses outright, such as for a bad address, stops after 6 tries. A reminder whose booking was cancelled or moved since it was queued is dropped instead of sent. To run the job by hand while `npm run dev` is running, open `http://localhost:8787/cdn-cgi/local/scheduled`.

## Limits on public pages

Each visitor address can look up open times 60 times a minute, try to book 10 times a minute, and use a booking's private link 30 times a minute. Past that they're asked to wait a minute. This keeps one visitor from using up your calendar's quota or sending emails to strangers. An IPv6 visitor is counted by their /56 network, since one home line can use any address in it. A guest email can also have at most 3 bookings with you waiting for approval.

To stop scripts booking with made-up emails, turn on [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/): create a widget for your site's address, then set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET`. The booking form then shows the check, and the server asks Cloudflare whether the guest passed before booking. Bookings you make yourself, in the dashboard or through MCP, skip it. Without both settings, the form has no check.

## Update

If you used the quick setup, run it again. It updates the database and deploys.

```sh
git pull
npm install
npm run setup:cloud
```

The quick setup keeps your server's details in `wrangler.deploy.toml`. Add `--config wrangler.deploy.toml` to any other `npx wrangler` command in this guide, so it reaches your server.

If you set it up step by step:

```sh
git pull
npm install
npx wrangler d1 migrations apply DB --remote
npm run build
npx wrangler deploy
```

## Check your changes

```sh
npm test
npm run typecheck
```

## Licence

The app is released under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). See `LICENSE` at the root of the repository. If you run a changed version for other people over a network, the licence asks you to offer them your source code.

## Owners' own web addresses

A server with one owner already has its own address, so skip this. It's for a server several owners share, where each can then put their pages at an address such as `book.theirname.com` ([what owners see](own-address.md)).

It uses Cloudflare's custom hostnames, which belong to the zone your server is on.

1. In the Cloudflare dashboard, open your zone, then **SSL/TLS** and **Custom Hostnames**, and turn it on.
2. Add a proxied DNS record for the address owners will point at, such as `guests.your-domain`, as `AAAA` with the value `100::`. Set it as the **Fallback Origin**.
3. Send those addresses to this Worker. Under **Workers Routes**, add the route `*/*` for it. That route takes every address on the zone that has no route of its own, so if the zone has other sites, check each still opens afterwards.
4. Make an API token for the zone with **SSL and Certificates** edit only.
5. Set `APP_URL`, `CF_ZONE_ID`, `CF_API_TOKEN` and `CUSTOM_HOST_TARGET`, then deploy.

With these set, this server answers only on `APP_URL` and on owners' live addresses. Any other address, its `workers.dev` one included, gets a plain "Page not found". Point webhooks from your email service at `APP_URL`.

An owner's address shows only that owner's pages. Sign-in, the dashboard and `/mcp` aren't there. If you use [Turnstile](#limits-on-public-pages), nothing more is needed: on an owner's address the check runs in a small frame from `APP_URL`, so its widget only lists your own address.
