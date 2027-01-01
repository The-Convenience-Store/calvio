// Privacy and terms.
import { type Env } from "../bookings/booking.ts";
import { colleaguesOn } from "../bookings/colleagues.ts";
import { THEME, esc } from "./theme.ts";
import { SOURCE_URL } from "../shared/source.ts";
import { keepDays } from "../forms/forms.ts";
import { PAGE_CSS, legal } from "./layout.ts";

function docPage(title: string, updated: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="/app/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<title>${esc(title)}</title>
<style>${THEME}${PAGE_CSS}</style>
</head>
<body>
<div class="shell">
<main class="card doc">
  <h1>${esc(title)}</h1>
  <p class="welcome">Updated ${updated}</p>
  ${body}
</main>
${legal()}
</div>
</body>
</html>`;
}

/** Who runs this server and how to reach them. Each line is left out when its setting isn't set. */
function operator(env: Env) {
  const who = env.OPERATOR_NAME ? esc(env.OPERATOR_NAME) : "the people who run it";
  const ask = env.CONTACT_EMAIL ? `<p>Questions or requests go to <a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a>.</p>` : "";
  return { who, ask };
}

export function privacyPage(env: Env): string {
  const app = esc(env.APP_NAME);
  const { who, ask } = operator(env);
  return docPage("Privacy policy", "27 December 2026", `
  <p>${app} lets people book time with an owner. This server is run by ${who}. This page says what it keeps, why, and who else sees it.</p>
  ${ask}
  <h2>What we keep about owners</h2>
  <ul>
    <li>Your name, email, link handle, timezone, welcome message, photo, logo and colours, so guests can find and book you.</li>
    <li>Your event types, hours, days off and bookings.</li>
    <li>Names of the agent tokens you make. The tokens themselves are stored only as a fingerprint.</li>
  </ul>
  <h2>What we keep about guests</h2>
  <p>When you book, we keep your name, email, timezone, page language, answers to the owner's questions and a phone number if the owner calls you.</p>
  <p>We also keep whether you said you're coming, the reason if it's cancelled, a mark if the owner says you missed it, copies of the emails we send you and whether they arrived.</p>
  <p>We use these to run the booking: its emails, the owner's calendar and video meeting, and the tools the owner connects.</p>
  <p>It's seen by the owner, anyone else hosting the meeting, team admins for that team's bookings, any AI assistant the owner connects and any service the owner sends bookings to.</p>
  <p>The owner may send you their own emails about a booking, such as a follow-up.</p>${colleaguesOn(env) ? `
  <p>A guest can add colleagues to a booking by email. We keep those addresses with the booking, only to email them about that meeting. The host sees them, and so do the host's team and any AI assistant they connect. To have yours removed, ask the host; the booking stays.</p>` : ""}
  <p>If you give a mobile number and tick the box for a text reminder, we keep the number, when you agreed and the words you agreed to. The number and the reminder go to Twilio, the owner's text provider, which sends it. Reply STOP to a text and no more are sent. We keep that you said stop, so it holds.</p>
  <p>When you answer a poll about times, we keep your name, email, timezone and answers for the owner to see. They're deleted 30 days after the poll closes.</p>
  <p>When you fill in an owner's form, we keep your answers for the owner to see. If you book from it, they're kept with the booking. If you don't, they're deleted after ${keepDays(env)} days.</p>
  <p>If the link you booked through has campaign tags, such as which newsletter it was in, we keep those tags with the booking for the owner. We count visits to a booking page for its owner, and where they came from: a campaign tag or a site's name. The owner sees totals.</p>
  <p>If you join a waitlist, we keep your name, email, timezone, page language and the days you chose until you book, leave or those days pass.</p>
  <p>Owners can keep private notes about their meetings. Only they and the AI tools they connect can read them. Ask the owner if you want to see or delete them.</p>
  <h2>Calendars</h2>
  <p>If an owner connects a calendar (Google, Microsoft or another, such as Apple's), ${app} reads when they're busy, so guests only see open times, and adds each booking to it with the guest's name, email and answers, the place or phone number, and a link to change the booking.</p>
  <p>Google and Microsoft calendars also invite the guest. When a meeting has more than one guest, they can see each other's name and email there, unless the host has hidden them.</p>
  <p>Other events aren't kept or shown.</p>
  <p>The sign-in or app password is stored encrypted and deleted when the owner disconnects, and disconnecting Google also tells Google to cut our access.</p>
  <p>${app}'s use and transfer of information received from Google APIs to any other app will adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. We don't use Google data for ads, don't sell it, and don't use it to train AI models.</p>
  <h2>Zoom</h2>
  <p>If an owner connects Zoom, ${app} makes, moves and deletes one Zoom meeting per booking on their account, with the guest's name in its title. The connection is stored encrypted, and disconnecting cuts our access.</p>
  <h2>Zapier</h2>
  <p>If an owner connects Zapier, ${app} sends it the bookings their Zaps listen for, with the guest's name, email, timezone and answers, the place or phone number, campaign tags and the reason if it's cancelled. The owner chooses which apps it goes to from there. Disconnecting stops it.</p>
  <h2>Webhooks</h2>
  <p>An owner can have bookings and form answers sent to a web address of their choice, with the same details as for Zapier.</p>
  <p>We keep a copy of each delivery for 30 days.</p>
  <h2>Signing in</h2>${env.ACCOUNT_URL ? `
  <p>You sign in with your account at ${esc(new URL(env.ACCOUNT_URL).host)}. It gives us your name, email and plan, and keeps the list of assistants you approve.</p>` : ""}
  <p>For owners, we keep the email and account id each sign-in method gives us, a fingerprint of a password and a passkey's public key.</p>
  <p>We don't store your internet address, only a scrambled form of it for about a day, to stop floods of requests, so quick reloads of a booking page aren't counted again, and to match a picked time to its visit. For that it's kept with the page you opened.</p>
  <p>Where a page checks that you're not a robot, Cloudflare sees your internet address to do it.</p>
  <h2>Teams</h2>
  <p>A team keeps a log of who changed what for a year, without guests' names.</p>
  <h2>Who else handles it</h2>
  <ul>
    ${env.EMAIL ? "<li>Cloudflare runs the servers, stores the data, sends the emails and holds an owner's own web address.</li>" : `<li>Cloudflare runs the servers, stores the data and holds an owner's own web address.</li>
    <li>Resend sends the emails and tells us whether they arrived.</li>`}
    <li>Google, Microsoft, other calendar providers, Zoom, Zapier and Twilio, only for owners who connect them.</li>
    <li>Any service an owner sends webhooks to.</li>
    <li>An AI assistant an owner connects can read their bookings, guests' details included, and what it does with them is between the owner and its maker.</li>
  </ul>
  <p>We don't sell data, show ads or use tracking cookies. The only cookies are for signing in, connecting a service and joining a team. A sign-in lasts up to 30 days and a password sign-in also remembers your browser for 90. The others go within an hour.</p>
  <h2>Keeping and deleting it</h2>
  <p>Owners can download everything or delete their account in Settings at any time.</p>
  <p>Deleting cancels upcoming bookings, tells the guests and removes the owner's data.</p>
  <p>Their link names are then held for 30 days so nobody else can take them.</p>
  <p>A team's log still says what was done, but not who did it.</p>
  <p>A team meeting page that others have bookings on passes to one of them, closed.</p>${env.ACCOUNT_URL ? "\n  <p>We keep your store account id, to know it was deleted and for any team that suspended you.</p>" : ""}
  <p>Guests who want their details removed can ask the owner they booked with${env.CONTACT_EMAIL ? ", or write to us" : ""}, and the owner can delete them in Settings.</p>
  <p>Meetings already on a calendar or in another service may need removing there.</p>
  <h2>Changes</h2>
  <p>If this policy changes, the date at the top changes too.</p>`);
}

export function termsPage(env: Env): string {
  const app = esc(env.APP_NAME);
  const { who, ask } = operator(env);
  return docPage("Terms of use", "27 December 2026", `
  <p>These terms cover using ${app} on this server, which is run by ${who}. By using it you agree to them.</p>
  ${ask}
  <h2>Your account</h2>
  <p>Keep your sign-in and agent tokens safe. You're responsible for what happens through them, including what your AI does with the tokens you give it.</p>
  <h2>Using it fairly</h2>
  <ul>
    <li>Don't use it to send spam, mislead guests, or collect details you have no right to.</li>
    <li>Don't try to break, overload or get around the limits of the service.</li>
    <li>Meetings you set up are between you and your guests. We aren't part of them.</li>
  </ul>
  <h2>The service</h2>
  <p>We work to keep it running and your data safe, but it's offered as it is, without promises that it will always be available or free of mistakes. As far as the law allows, we aren't liable for missed meetings or other indirect losses.</p>
  <h2>Open source</h2>
  <p>The code is free under the GNU Affero General Public License v3.0. You can run your own copy instead of this one. <a href="${SOURCE_URL}">Source code</a></p>
  <h2>Ending it</h2>
  <p>You can delete your account in Settings at any time. We may close accounts that break these terms, and will tell you why.</p>
  <h2>Changes</h2>
  <p>If these terms change, the date at the top changes too.</p>`);
}
