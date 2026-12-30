// The guest pages' look. Colours and type come from apps/server/pages/tokens.css, the same file the owner app uses.
import TOKENS from "./tokens.css";
import { brandTokens } from "./brand.ts";
// The kit's fonts are served from this server (apps/web/public/fonts, with their licences); no third-party font CDN.
export const THEME = `
  @font-face { font-family: "Inter Tight"; font-style: normal; font-display: swap; font-weight: 100 900; src: url(/app/fonts/inter-tight-latin.woff2) format("woff2"); }
  @font-face { font-family: "Newsreader"; font-style: normal; font-display: swap; font-weight: 100 900; src: url(/app/fonts/newsreader-display.woff2) format("woff2"); }
  ${TOKENS}
  :root { color-scheme: light dark; /* Controls, then cards. */ --r-sm: calc(var(--radius) - 2px); --r-md: calc(var(--radius) + 2px); --font-display: var(--font-serif);
    /* The dashboard's type scale (Tailwind's steps); guest pages use only these sizes. */
    --text-xs: 0.75rem; --text-sm: 0.875rem; --text-base: 1rem; --text-lg: 1.125rem; --text-xl: 1.25rem; --text-2xl: 1.5rem; --text-3xl: 1.875rem; --text-4xl: 2.25rem; --text-6xl: 3.75rem; }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; background: var(--background); color: var(--foreground); font: var(--text-base)/1.5 var(--font); overflow-wrap: anywhere; /* a long name without spaces must not push the page wide */ }
  h1, h2, h3 { font-weight: 600; margin: 0; line-height: 1.2; letter-spacing: -0.01em; text-wrap: balance; }
  h1 { font-family: var(--font-display); font-weight: 400; }
  p { margin: 0; }
  a { color: var(--primary); text-underline-offset: 2px; }
  .num { font-variant-numeric: tabular-nums; }
  button { font: inherit; color: inherit; cursor: pointer; }
  input, select, textarea {
    font: inherit; color: var(--foreground); background: var(--background); width: 100%;
    border: 1px solid var(--input); border-radius: var(--r-sm); min-height: 44px; padding: 8px 12px;
  }
  /* iOS zooms into a field under 16px and stays zoomed, so the next screen is cut off. */
  @media (pointer: coarse) { input, select, textarea { font-size: var(--text-base); } }
  /* An iPhone draws a date box at its own width, past the edge of the page. */
  @media (pointer: coarse) {
    input[type=date] { -webkit-appearance: none; min-width: 0; }
    input[type=date]::-webkit-date-and-time-value { text-align: left; }
  }
  input:hover, select:hover, textarea:hover { border-color: var(--muted-foreground); }
  :focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  input:focus-visible, select:focus-visible, textarea:focus-visible { outline-offset: 0; border-color: var(--ring); }
  .field { display: grid; gap: 8px; font-size: var(--text-sm); font-weight: 500; }
  .field .hint { font-weight: 400; color: var(--muted-foreground); }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px;
    border: 1px solid var(--input); border-radius: var(--r-sm); background: var(--background); color: var(--foreground);
    font-weight: 500; font-size: var(--text-sm); text-decoration: none; white-space: nowrap; transition: background .15s, border-color .15s;
  }
  /* Text so large that a button's words can't share one line on a phone. */
  @media (max-width: 15em) { .btn { white-space: normal; text-align: center; padding-block: 8px; } }
  .btn:hover { background: var(--secondary); }
  .btn-primary { background: var(--primary); border-color: var(--primary); color: var(--primary-foreground); }
  .btn-primary:hover { background: color-mix(in oklab, var(--primary) 86%, var(--card)); }
  .btn-quiet { border-color: transparent; background: none; color: var(--muted-foreground); padding: 0 12px; }
  .btn-quiet:hover { border-color: transparent; background: var(--secondary); color: var(--foreground); }
  .btn-danger { color: var(--destructive); }
  .btn-danger:hover { color: var(--destructive); }
  .btn[disabled] { opacity: .55; cursor: default; }
  .icon { flex: none; vertical-align: -3px; }
  .avatar-initial { display: grid; place-items: center; line-height: 1; background: var(--accent); color: var(--accent-foreground); font-weight: 600; }
  /* The diary date: a large figure with the weekday and month beside it. */
  .date { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .date .n { white-space: nowrap; font-size: var(--text-3xl); line-height: 1; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .date .w { font-size: var(--text-sm); line-height: 1.3; color: var(--muted-foreground); }
  .date .w strong { display: block; color: var(--foreground); font-weight: 500; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  [hidden] { display: none !important; }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }
`;

const ICONS = {
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  video: '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  person: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
};
/** A small line icon (lucide shapes, ISC licence), coloured by the text around it. */
export const icon = (name: keyof typeof ICONS) =>
  `<svg class="icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

/** The owner's photo, or their first initial. */
export const avatar = (user: { name: string; photo_key: string | null }, size: number) => user.photo_key
  ? `<img class="avatar" src="/photos/${esc(user.photo_key)}" alt="" width="${size}" height="${size}">`
  : `<span class="avatar avatar-initial" aria-hidden="true">${esc(user.name.trim().charAt(0).toUpperCase() || "?")}</span>`;

type Branded = { name: string; photo_key: string | null; logo_key?: string | null; brand_color?: string | null; open_color?: string | null; hide_app_name?: number };

/** The owner's logo, then their photo. With a logo, there's no need for their first initial. */
export const marks = (user: Branded, size: number, between = "") =>
  (user.logo_key ? `<img class="logo" src="/photos/${esc(user.logo_key)}" alt="${esc(user.name)}">` : "") + between + (user.logo_key && !user.photo_key ? "" : avatar(user, size));

/** The owner's colours and logo, to go after a guest page's own styles. Empty when they set none. */
export function brandStyle(user: Branded) {
  const vars = (t: Record<string, string>) => `:root{${Object.entries(t).map(([k, v]) => `${k}:${v}`).join(";")}}`;
  const { light, night } = brandTokens(user.brand_color, user.open_color);
  const css = [
    Object.keys(light).length ? `${vars(light)}@media(prefers-color-scheme:dark){${vars(night)}}` : "",
    // Towards the text colour, so the button's own text only gets easier to read.
    light["--primary"] ? ".btn-primary:hover{background:color-mix(in oklab,var(--primary) 86%,var(--foreground))}" : "",
    // At night a dark logo needs something light behind it.
    user.logo_key ? ".logo{display:block;max-width:min(200px,100%);max-height:64px;margin-bottom:20px}@media(prefers-color-scheme:dark){.logo{background:#fff;padding:8px;border-radius:var(--r-sm);max-height:80px}}" : "",
  ].join("");
  return css && `<style>${css}</style>\n`;
}

/** The tab's icon. An owner who hides the app's name gets their logo there, or a plain calendar. */
export const tabIcon = (user?: Branded) => !user?.hide_app_name ? `<link rel="icon" href="/app/favicon.svg" type="image/svg+xml">`
  : user.logo_key ? `<link rel="icon" href="/photos/${esc(user.logo_key)}">` : `<link rel="icon" href="/app/calendar.svg" type="image/svg+xml">`;

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};
