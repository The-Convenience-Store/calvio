import { brandTokens } from "./brand.ts";

// Booking pages inside other websites. Only the public profile, booking and form pages can be framed, and only with ?embed=1.

/** Turns a profile or booking page into its framed version: no full-height layout, links that leave open in a new tab,
 * event links that stay framed, and the page's height told to the site around it. */
export function embedPage(html: string): string {
  const head = `<base target="_blank"><style>
  body { background: transparent; }
  .shell { min-height: 0 !important; padding: 8px !important; }
  /* In a frame the viewport is the frame, so anything sized to it would grow with every resize. */
  .home, .card, .book { min-height: 0 !important; border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
  .home { padding: 20px; background: var(--background); }
  .slots { max-height: 420px !important; }
  /* The host page shows through, so the legal links sit on the page colour to keep their contrast. */
  nav[aria-label="Legal"] { position: static !important; background: var(--background); border-radius: var(--r-sm); }
</style>`;
  const script = `<script>
for (const a of document.querySelectorAll('.events a')) { a.target = "_self"; const q = new URLSearchParams(a.search); q.set("embed", "1"); a.search = q.toString(); }
const tell = () => parent.postMessage({ type: "booking-embed:height", height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, "*");
new ResizeObserver(tell).observe(document.documentElement);
tell();
addEventListener("keydown", (e) => { if (e.key === "Escape") parent.postMessage({ type: "booking-embed:close" }, "*"); });
</script>`;
  return html.replace("</head>", head + "</head>").replace(/<\/body>(?![\s\S]*<\/body>)/, script + "</body>");
}

/** The code to paste, in each style. Kept in step with web/events/EmbedDialog.tsx. */
export function embedCode(origin: string, path: string, color?: string | null) {
  const { light } = brandTokens(color), colors = color ? ` data-color="${light["--primary"]}" data-text-color="${light["--primary-foreground"]}"` : "";
  const script = `<script src="${origin}/embed.js" async></script>`;
  return {
    inline: `<div data-booking-inline="${path}"></div>\n${script}`,
    popup: `<button data-booking-popup="${path}">Book a time</button>\n${script}`,
    button: `<script src="${origin}/embed.js" data-button="${path}" data-label="Book a time"${colors} async></script>`,
  };
}

export const EMBED_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors *",
};

/** The script owners paste into their site. It reads data- attributes, so it needs no build step and no settings. */
export const EMBED_JS = `(() => {
  // Pasted more than once on a page, it still sets up once; each copy only adds its own floating button.
  const me = document.currentScript;
  const add = window.__bookingEmbed || (window.__bookingEmbed = start(new URL(me.src).origin));
  const go = () => add(me);
  document.readyState === "loading" ? addEventListener("DOMContentLoaded", go) : go();

function start(origin) {
  let dialog;
  const frames = new Set();
  addEventListener("message", (e) => {
    if (e.origin !== origin || !e.data) return;
    if (e.data.type === "booking-embed:close" && dialog && dialog.open && dialog.querySelector("iframe")?.contentWindow === e.source) dialog.close();
    if (e.data.type !== "booking-embed:height") return;
    for (const f of frames) if (f.contentWindow === e.source) f.style.height = e.data.height + "px";
  });
  const frame = (path) => {
    const f = document.createElement("iframe");
    const u = new URL(path, origin);
    if (u.origin !== origin) throw new Error("Booking embeds only show pages from " + origin);
    u.searchParams.set("embed", "1");
    // Campaign tags on the site's own address go with the guest.
    for (const [k, v] of new URLSearchParams(location.search)) if (k.startsWith("utm_") && !u.searchParams.has(k)) u.searchParams.set(k, v);
    f.src = u.toString();
    f.title = "Book a time";
    f.style.cssText = "display:block;width:100%;height:640px;border:0;background:transparent";
    frames.add(f);
    return f;
  };

  const open = (path) => {
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.setAttribute("aria-label", "Book a time");
      dialog.style.cssText = "width:min(1040px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;border:0;border-radius:12px;overflow:auto;background:transparent";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "\\u00d7";
      close.setAttribute("aria-label", "Close");
      close.style.cssText = "position:sticky;top:8px;float:right;margin:8px 8px -48px 0;z-index:1;width:36px;height:36px;border:0;border-radius:50%;background:rgb(0 0 0 / .55);color:#fff;font:20px/1 system-ui,sans-serif;cursor:pointer";
      close.onclick = () => dialog.close();
      dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
      dialog.addEventListener("close", () => { const f = dialog.querySelector("iframe"); if (f) { frames.delete(f); f.remove(); } });
      const style = document.createElement("style");
      style.textContent = "dialog[data-booking-popup-frame]::backdrop{background:rgb(0 0 0 / .5)}";
      dialog.setAttribute("data-booking-popup-frame", "");
      dialog.append(style, close);
      document.body.append(dialog);
    }
    dialog.append(frame(path));
    dialog.showModal();
  };
  document.addEventListener("click", (e) => {
    const t = e.target.closest && e.target.closest("[data-booking-popup]");
    if (!t) return;
    e.preventDefault();
    open(t.dataset.bookingPopup);
  });

  const floating = (me) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = me.dataset.label || "Book a time";
    b.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483000;padding:12px 20px;border:0;border-radius:6px;background:" +
      (me.dataset.color || "#2f6b52") + ";color:" + (me.dataset.textColor || "#fff") + ";font:600 15px/1.2 system-ui,sans-serif;box-shadow:0 4px 12px rgb(0 0 0 / .16);cursor:pointer";
    b.onclick = () => open(me.dataset.button);
    document.body.append(b);
  };
  return (me) => {
    for (const el of document.querySelectorAll("[data-booking-inline]:not([data-booking-ready])")) {
      el.setAttribute("data-booking-ready", "");
      el.replaceChildren(frame(el.dataset.bookingInline));
    }
    if (me.dataset.button) floating(me);
  };
}
})();
`;
