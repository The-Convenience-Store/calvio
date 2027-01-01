// What the guest pages share: head tags, styles, the footer and the one-card page.
import { type User } from "../bookings/booking.ts";
import { THEME, brandStyle, esc, marks, tabIcon } from "./theme.ts";
import { LANGS, now, say, scriptWords } from "./words.ts";

/** Loads the bot check. On an owner's own web address pages/bot-check.ts swaps it for a frame from this server's address. */
export const BOT_CHECK_SCRIPT = `<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`;
/** Title and social preview tags, so a shared link shows a clean card. unlisted: a page only one guest has, never for search engines. */
export function shareTags(origin: string, path: string, title: string, description: string, user: User, unlisted = false) {
  const tag = (k: string, v: string) => `<meta property="${k}" content="${esc(v)}">`;
  return [
    `<title>${esc(title)}</title>`,
    user.shared_at && !unlisted ? "" : `<meta name="robots" content="noindex">`,
    `<meta name="description" content="${esc(description)}">`,
    tag("og:title", title), tag("og:description", description), tag("og:type", "website"), tag("og:url", origin + path),
    user.photo_key ? tag("og:image", origin + "/photos/" + user.photo_key) : "",
    `<meta name="twitter:card" content="summary">`,
  ].filter(Boolean).join("\n");
}

export const PAGE_CSS = `
  body { background: var(--canvas); }
  .shell { min-height: 100vh; display: grid; place-items: center; align-content: center; gap: 16px; padding: 32px 16px; }
  .card { width: 100%; max-width: 640px; background: var(--background); padding: 32px; }
  .avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; margin-bottom: 16px; font-size: var(--text-2xl); }
  .card h1 { font-size: var(--text-3xl); letter-spacing: -0.02em; }
  .welcome { white-space: pre-wrap; color: var(--muted-foreground); margin-top: 12px; max-width: 60ch; }
  .events { list-style: none; margin: 0; padding: 0; }
  .home { width: 100%; max-width: 480px; display: grid; gap: 24px; }
  .home .who { display: flex; align-items: center; gap: 12px; }
  .home .who .avatar { width: 48px; height: 48px; margin: 0; flex: none; }
  .home .logo { margin: 0; }
  .home .name { font-weight: 600; }
  .home .welcome { margin: 0; font-size: var(--text-sm); }
  .home .events { background: var(--card); border: 1px solid var(--border); border-radius: var(--r-md); padding: 0 16px; }
  .home .events li, .home .events li:first-child { border: 0; }
  .home .events li + li { border-top: 1px solid var(--border); }
  .home .events a { grid-template-columns: 1fr auto; padding: 16px 0; }
  .home .events a::after { content: "›" / ""; grid-column: 2; grid-row: 1 / span 2; align-self: center; color: var(--muted-foreground); }
  .home .events h2 { font-size: var(--text-base); }
  .events li { border-bottom: 1px solid var(--border); }
  .events li:first-child { border-top: 1px solid var(--border); }
  .events a { display: grid; grid-template-columns: 1fr auto; column-gap: 24px; row-gap: 4px; padding: 20px 0; color: inherit; text-decoration: none; }
  .events a > * { grid-column: 1; }
  .events a:hover h2 { color: var(--primary); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; }
  .events h2 { font-size: var(--text-lg); }
  .events .meta { font-size: var(--text-sm); color: var(--muted-foreground); display: flex; flex-wrap: wrap; gap: 4px 16px; }
  .events .meta span { display: inline-flex; align-items: center; gap: 8px; }
  .events .desc { font-size: var(--text-sm); white-space: pre-line; max-width: 60ch; }
  .none { margin-top: 24px; color: var(--muted-foreground); }
  @media (max-width: 760px) { .card { padding: 24px 20px; } }
  .doc { text-align: left; }
  .doc h2 { font-size: var(--text-xl); margin: 32px 0 8px; }
  .doc p, .doc li { color: var(--muted-foreground); max-width: 65ch; }
  .doc p + p { margin-top: 12px; }
  .doc ul { margin: 8px 0 0; padding-left: 20px; display: grid; gap: 8px; }
`;

/** Links Google's app review looks for, on every guest page, and the menu that changes its language. The pages they open are in English, and the links say so. */
// Styled inline, since the booking page has its own stylesheet.
export const legal = () => {
  const { lang, menu } = now(), grey = `style="color:var(--muted-foreground)"`;
  return `<nav class="legal" aria-label="${say("Legal")}" style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;padding:8px 16px;font-size:var(--text-sm)"><a href="/privacy" ${grey}>${say("Privacy")}</a><a href="/terms" ${grey}>${say("Terms")}</a>${menu.length ? `
<select aria-label="${say("Language")}" autocomplete="off" style="width:auto;min-height:44px;padding:0 8px;border:0;background:var(--background);color:var(--muted-foreground);cursor:pointer" onchange="const q = new URLSearchParams(location.search); q.set('lang', this.value); location.search = q">${menu.map((l) => `<option value="${l}" lang="${l}"${l === lang ? " selected" : ""}>${LANGS[l]}</option>`).join("")}</select>` : ""}</nav>`;
};
/** Finishes a guest's page in the language being used: its scripts get their sentences, and its links keep a language the guest picked. */
export const inWords = (html: string) => {
  const { lang, picked } = now();
  const out = html.replace('<html lang="en">', `<html lang="${lang}">`).replace(/<script>\n([\s\S]*?)<\/script>/g, (all, js: string) => `<script>\n${scriptWords(js)}${js}</script>`);
  return picked ? out.replace(/(<a [^>]*?href="\/(?!privacy"|terms")(?:&#|[^"#])*)([^"]*)"/g, (all, a: string, hash: string) => `${a}${a.includes("?") ? "&amp;" : "?"}lang=${picked}${hash}"`) : out;
};

/** A question with one answer, on the booking page. */
export const OPT_CSS = `  .qs fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; }
  .qs legend { font-size: var(--text-sm); font-weight: 500; padding: 0; margin-bottom: 8px; }
  .qs .opt { display: flex; align-items: center; gap: 8px; }
  .qs .opt input { width: auto; accent-color: var(--primary); }
  .qs .opt:has(.hint) { align-items: flex-start; }
  .qs .opt:has(.hint) input { min-height: 0; height: 24px; }
  .qs fieldset .hint { display: block; font-size: var(--text-sm); color: var(--muted-foreground); }
`;

const CARD_CSS = `
  .note { margin-top: 24px; padding: 12px 16px; border-radius: var(--r-sm); background: var(--accent); }
  .small { margin-top: 16px; font-size: var(--text-sm); color: var(--muted-foreground); }
  .seen { margin-bottom: 16px; }
  .err { color: var(--destructive); margin-bottom: 16px; }
  .said { white-space: pre-wrap; overflow-wrap: anywhere; max-width: 65ch; }
  .qform { display: grid; gap: 20px; margin-top: 24px; }
  .qform fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  .qform legend { font-size: var(--text-sm); font-weight: 500; padding: 0; margin-bottom: 4px; }
  .qform .opt { display: flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; }
  .qform .opt input { width: auto; accent-color: var(--primary); }
  .qform textarea { resize: vertical; }
  .qform .btn { justify-self: start; }
  .qform .err, .qform .small { margin: 0; }
  .trap { position: absolute; left: -10000px; }
  .join { margin: 8px 0 24px; }
  .join ~ .small { margin-top: 16px; }
  .note .btn { margin-top: 12px; }
`;
/** A guest page in one card, private to whoever has its link unless it's listed. */
export const cardPage = (user: User, title: string, body: string, script: string, head = `<title>${esc(title)}</title>\n<meta name="robots" content="noindex">`) => inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="referrer" content="no-referrer">
${head}
<style>${THEME}${PAGE_CSS}${CARD_CSS}${OPT_CSS}</style>
${brandStyle(user)}</head>
<body>
<div class="shell">
<main class="card">
  ${marks(user, 72)}
  ${body}
</main>
${legal()}
</div>
${script}
</body>
</html>`);

export function notFoundPage(heading = say("We can't find that page"), text = say("The link may be mistyped, or the page may have moved. Ask the person who shared it for a fresh link."), title = say("Page not found"), user?: User): string {
  return inWords(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${tabIcon(user)}
<link rel="preload" href="/app/fonts/inter-tight-latin.woff2" as="font" type="font/woff2" crossorigin>
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>${THEME}${PAGE_CSS}</style>
</head>
<body>
<div class="shell">
<main class="card">
  <h1>${esc(heading)}</h1>${text && `
  <p class="welcome">${esc(text)}</p>`}
</main>
${legal()}
</div>
</body>
</html>`);
}
