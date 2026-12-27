// The owner's colours for their guest pages, emails and website button. Any colour works: its hue is kept and its lightness moved until text on it, and links
// in it, are readable. The dashboard's preview uses this file too, so it imports nothing.
type Lch = { l: number; c: number; h: number };
const HEX = /^#[0-9a-f]{6}$/;
export const isColor = (v: unknown): v is string => typeof v === "string" && HEX.test(v);

const channels = (hex: string) => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

function toLch(hex: string): Lch {
  const [r, g, b] = channels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
    s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, c: Math.hypot(a, bb), h: Math.atan2(bb, a) };
}

/** The colour as #rrggbb, with as much of its strength as a screen can show at that lightness. */
function toHex(l: number, c: number, h: number): string {
  for (; ; c = Math.max(0, c - 0.004)) {
    const a = c * Math.cos(h), b = c * Math.sin(h);
    const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3, M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3, S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
    if (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) continue;
    return "#" + rgb.map((v) => {
      const x = Math.min(1, Math.max(0, v));
      return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
    }).join("");
  }
}

/** The WCAG contrast between two colours, 1 to 21. */
export function contrast(a: string, b: string) {
  const [x, y] = [a, b].map((hex) => { const [r, g, bl] = channels(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; });
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const textOn = (bg: string) => (contrast(bg, "#ffffff") >= contrast(bg, "#000000") ? "#ffffff" : "#000000");

/** One mode's values. The tints follow the recipe in tokens.css, with the owner's hue in place of the app's. */
function mode(button: string | null, open: string | null, night: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (button) {
    const { l, c, h } = toLch(button);
    const tint = (L: number, most: number) => toHex(L, Math.min(c, most), h);
    out["--brand"] = night ? tint(0.185, 0.022) : tint(0.945, 0.022);
    out["--brand-muted"] = night ? tint(0.76, 0.025) : tint(0.45, 0.03);
    out["--accent"] = night ? tint(0.32, 0.045) : tint(0.905, 0.038);
    out["--accent-foreground"] = night ? tint(0.93, 0.03) : tint(0.35, 0.07);
    out["--open"] = night ? tint(0.29, 0.042) : tint(0.92, 0.032);
    out["--open-foreground"] = night ? tint(0.92, 0.035) : tint(0.35, 0.07);
    const behind = [...(night ? ["#1c1c1e", "#26262a"] : ["#f4eee3", "#fbf8f2"]), out["--brand"]];
    const readable = (hex: string) => behind.every((b) => contrast(hex, b) >= 4.5);
    let primary = button;
    for (let L = l; !readable(primary); L += night ? 0.005 : -0.005) primary = toHex(Math.min(1, Math.max(0, L)), c, h);
    out["--primary"] = out["--ring"] = primary;
    out["--primary-foreground"] = textOn(primary);
  }
  if (open) {
    // Always a tint, so the chosen day, in the button colour, still stands out among the open ones.
    const { l, c, h } = toLch(open);
    out["--open"] = toHex(night ? Math.min(0.4, Math.max(0.26, l)) : Math.min(0.95, Math.max(0.82, l)), c, h);
    out["--open-foreground"] = textOn(out["--open"]);
  }
  return out;
}

/** The colours to use by day and by night, from the owner's button and open time colours. Only values made here reach a page. */
export function brandTokens(button?: string | null, open?: string | null) {
  const b = isColor(button) ? button : null, o = isColor(open) ? open : null;
  return { light: mode(b, o, false), night: mode(b, o, true) };
}
