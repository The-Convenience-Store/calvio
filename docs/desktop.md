# Desktop app

The desktop app is where you manage your schedule on your Mac. Guests still book through your online booking page, so they can book even when your computer is off.

## Install it

There's no download yet. [Build the Mac app yourself](#build-the-mac-app-yourself) in a few steps.

## Use it

1. Open the app and choose **Sign in**.
2. Sign in. The app opens your browser to do it. If it asks, confirm that you want to sign in to the app on this computer. Then it brings you back. Your sign-in is kept in the system keychain, so you stay signed in when you close and reopen the app. On a server you host yourself, it works the same way with the sign-in methods that server offers.
3. Manage event types, hours, days off and bookings as you would on the web. Booking pages and meeting links open in your default browser. Connecting Google Calendar, Outlook or Zoom also finishes in your browser, because Google won't let you sign in to it inside an app. If the browser asks, sign in there first and choose connect again. When you come back to the app, it reloads to show the connection.

## The menu bar

Click the Calvio mark at the top of your screen to see your next meeting, join it, see what's later today and copy your link. It stays there when you close the window. To stop it, choose **Quit Calvio**.

The app looks for changes every five minutes and tells you about new, moved and cancelled bookings. It doesn't notify you before a meeting starts. Your Mac may ask you to allow notifications first.

The menu bar never saves names or titles on your Mac. It keeps only your server's address and each booking's id and start time, so it knows what's new. Signing out deletes them.

To have it ready when you start your Mac, choose **Calvio > Open at Login**.

## Saved files

Files you download, such as a CSV of your bookings, go to your Downloads folder. Finder opens to show you each one.

## Use your own server

Choose **Calvio > Change Server Address**. For a server you host yourself, enter its address, such as the one Wrangler printed when you deployed. See [self-hosting](self-hosting.md). The address must start with `https://`, so your sign-in can't be read on the way. Plain `http://` only works for a server on the same computer.

If you're offline or the server can't be reached, the app says so and lets you try again. A version that is too old to sign in safely asks you to update.

## Run it from a clone

It runs on a Mac. You need Node.js 22.18 or later, Rust, and what Tauri lists for macOS at https://tauri.app/start/prerequisites/.

```sh
npm install
npm run desktop
```

A server on your own computer is for trying Calvio with made-up data. Start yours first with `npm run dev`, then choose **Calvio > Change Server Address** and enter `http://localhost:8787`.

## Build the Mac app yourself

You need a Mac with macOS 11 or later. Each Mac builds for itself, and the app works on both Apple silicon and Intel.

1. Install Apple's command line tools. A window asks you to confirm.

   ```sh
   xcode-select --install
   ```

2. Install Node.js 22.18 or later from https://nodejs.org, and Rust from https://rustup.rs.
3. Add both Mac targets to Rust, so one app runs on Apple silicon and Intel.

   ```sh
   rustup target add aarch64-apple-darwin x86_64-apple-darwin
   ```

4. Get the code and build.

   ```sh
   git clone https://github.com/The-Convenience-Store/calvio.git
   cd calvio
   npm install
   npm run desktop:build:mac
   ```

5. Open the `.dmg` from `apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg` and drag Calvio into Applications.

The app opens straight away on the Mac that built it. Copied to another Mac, it isn't signed with an Apple certificate yet, so macOS warns the first time. Open **System Settings > Privacy & Security** and choose **Open Anyway**.

## Try it on the Mac that built it

The app needs a booking server to talk to. Without a hosted one, run your own on the same Mac, from the same folder. Running Calvio on your own computer is for trying it with made-up data. For real guests, put it online, as [the self-hosting guide](self-hosting.md#deploy-to-your-own-cloudflare-account) shows.

1. Make your local settings.

   ```sh
   cp .dev.vars.example .dev.vars
   ```

   Open `.dev.vars` and set `OWNER_TOKEN` to any long random string. Guests' reschedule and cancel links are made from it.

2. Set up the database and start the server. Leave it running.

   ```sh
   npm run db:migrate
   npm run dev
   ```

3. Open Calvio from Applications. Choose **Calvio > Change Server Address**, enter `http://localhost:8787`, then make your account with your email and a password. Sign in with them after that.

Your booking page is at `http://localhost:8787/<your handle>/<event type>`. Open it in a browser to book as a guest. See [self-hosting](self-hosting.md) for Google Calendar, emails and the rest.

## The new Mac app

The Mac app is being rewritten in Rust with its own screens, in [`apps/mac`](../apps/mac). It isn't released yet. It builds as **Calvio Next**, with its own name and id, so it never replaces the Calvio in your Applications folder. Everything above is about today's app.

You need an Apple silicon Mac with Xcode, Rust from https://rustup.rs (it fetches the version the folder pins) and, for packaging, Python 3.11 or later.

Build and test it from its folder. The first build downloads its packages, including the Zed repository for the screen library.

```sh
cd apps/mac
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings -W clippy::pedantic
cargo test --locked --workspace
cargo test --locked --workspace --features pictures
cargo build --release --locked
sh package.sh
```

The last line makes `Calvio Next.app` in `apps/mac/target/release`, signed for that Mac only.

### Its updates

A released build looks for a new version once a day, downloads it and checks it. You choose **Restart to update** in the menu bar when it suits you. Until then nothing changes, and if the update fails on the way, the version you have stays.

It takes a version only if it's newer, if it's signed with the release's own update key for that exact version and kind of Mac, if macOS finds the same app from the same developer in it, and if it starts on your Mac.

A build you make yourself has no update address, so it never looks. To give yours one, build it with `APP_UPDATES` (the `https://` address of your `latest.json`) and `APP_UPDATE_KEY` (your public key), and sign it with your own Developer ID. [`release.sh`](../apps/mac/release.sh) then makes the download, the update and `latest.json`. The app doesn't follow redirects, so host the update and `latest.json` at those addresses themselves.
