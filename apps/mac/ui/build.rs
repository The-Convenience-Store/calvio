//! The colours come from the stylesheet the app names in `UI_TOKENS`, so its web pages and the Mac can't drift.

use std::{collections::HashMap, env, fmt::Write, fs, path::Path};

const NAMES: [&str; 12] =
    ["background", "card", "foreground", "primary", "primary-foreground", "muted-foreground", "accent", "border", "input", "brand", "mark", "destructive"];

type Tokens = HashMap<String, String>;

fn main() {
    println!("cargo:rerun-if-env-changed=UI_TOKENS");
    let source = env::var("UI_TOKENS").expect("UI_TOKENS, set in the app's .cargo/config.toml");
    println!("cargo:rerun-if-changed={source}");
    let css = fs::read_to_string(&source).expect("the stylesheet in UI_TOKENS");
    let mut light = Tokens::new();
    let mut night = Tokens::new();
    let mut dark = false;
    for line in css.lines().map(str::trim) {
        dark |= line.starts_with("@media (prefers-color-scheme: dark)");
        let Some((name, value)) = line.strip_prefix("--").and_then(|line| line.split_once(':')) else {
            continue;
        };
        let value = value.split(';').next().unwrap_or_default().trim();
        let into = if dark { &mut night } else { &mut light };
        into.insert(name.to_string(), value.to_string());
    }
    // Night only says what changes.
    let mut all_night = light.clone();
    all_night.extend(night);

    let fields = NAMES.map(|name| name.replace('-', "_"));
    let mut out = String::from("#[derive(Clone, Copy)]\npub struct Palette {\n");
    for field in &fields {
        let _ = writeln!(out, "    pub {field}: u32,");
    }
    out.push_str("}\n");
    for (constant, tokens) in [("LIGHT", &light), ("NIGHT", &all_night)] {
        let _ = writeln!(out, "pub const {constant}: Palette = Palette {{");
        for (name, field) in NAMES.iter().zip(&fields) {
            let [r, g, b] = colour(tokens, &format!("var(--{name})"));
            let _ = writeln!(out, "    {field}: 0x{r:02x}{g:02x}{b:02x},");
        }
        out.push_str("};\n");
    }
    let dir = env::var("OUT_DIR").expect("OUT_DIR");
    fs::write(Path::new(&dir).join("palette.rs"), out).expect("palette");
}

/// `#rrggbb`, `var(--name)` or `color-mix(in srgb, A N%, B)`: the three forms the file uses.
fn colour(tokens: &Tokens, value: &str) -> [u8; 3] {
    if let Some(hex) = value.strip_prefix('#') {
        let n = u32::from_str_radix(hex, 16).expect("hex colour");
        assert_eq!(hex.len(), 6, "colour {value}");
        let [_, r, g, b] = n.to_be_bytes();
        return [r, g, b];
    }
    if let Some(name) = value.strip_prefix("var(--").and_then(|v| v.strip_suffix(')')) {
        let next = tokens.get(name).unwrap_or_else(|| panic!("no --{name} in tokens.css"));
        return colour(tokens, next);
    }
    let parts = value.strip_prefix("color-mix(in srgb, ").and_then(|v| v.strip_suffix(')')).unwrap_or_else(|| panic!("colour {value}"));
    let (first, second) = parts.split_once(", ").expect("two colours");
    let (first, share) = first.rsplit_once(' ').expect("a share");
    let share: f32 = share.trim_end_matches('%').parse::<f32>().expect("share") / 100.;
    let (a, b) = (colour(tokens, first), colour(tokens, second));
    // A mix of two bytes rounds to a byte.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let mix = std::array::from_fn(|i| (f32::from(a[i]) * share + f32::from(b[i]) * (1. - share)).round() as u8);
    mix
}
