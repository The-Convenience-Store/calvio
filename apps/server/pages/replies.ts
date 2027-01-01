// The plain answers the Worker's routes give.
import { HTML_HEADERS, esc } from "./theme.ts";

export const err = (status: number, error: string, code?: string) => Response.json({ error, code }, { status });
export const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { ...HTML_HEADERS, ...extra } });
export const redirect = (to: string, cookie?: string) =>
  new Response(null, { status: 303, headers: { Location: to, ...(cookie ? { "Set-Cookie": cookie } : {}) } });

/** A page that shows a line, then moves on. A page rather than a redirect after a step that began on another site, where a SameSite=Strict cookie isn't sent on a redirect. */
export const movePage = (to: string, title: string, text: string, seconds: number, h = new Headers()) => {
  for (const [k, v] of Object.entries(HTML_HEADERS)) h.set(k, v);
  return new Response(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="${seconds};url=${esc(to)}"><title>${esc(title)}</title>
<body style="font-family:system-ui;background:#000;color:#f2f2f2;display:grid;place-items:center;height:100vh;margin:0"><p>${esc(text)}</p>`, { headers: h });
};
