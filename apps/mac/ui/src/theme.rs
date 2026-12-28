//! Colours and type.

// The palette is generated from the design tokens and keeps their 0xrrggbb.
#![allow(clippy::unreadable_literal)]

use gpui::{App, FontWeight, Window, WindowAppearance};

include!(concat!(env!("OUT_DIR"), "/palette.rs"));

pub const SANS: &str = "Inter Tight";
pub const SERIF: &str = "Newsreader";
pub const SERIF_WEIGHT: FontWeight = FontWeight(340.);

/// Static weights cut from the variable fonts, because GPUI loads a variable font at its default
/// weight only. SIL OFL 1.1, licences beside them.
const FONTS: [&[u8]; 4] = [
    include_bytes!("../assets/fonts/InterTight-Regular.ttf"),
    include_bytes!("../assets/fonts/InterTight-Medium.ttf"),
    include_bytes!("../assets/fonts/InterTight-SemiBold.ttf"),
    include_bytes!("../assets/fonts/Newsreader-340.ttf"),
];

/// GPUI falls back to the system font on its own if these don't load.
pub fn load_fonts(cx: &mut App) {
    if let Err(error) = cx.text_system().add_fonts(FONTS.iter().map(|bytes| (*bytes).into()).collect()) {
        eprintln!("the app's fonts didn't load: {error}");
    }
}

/// The headless renderer is always light, so the pictures ask for dark here.
#[cfg(feature = "pictures")]
pub static DARK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn palette(window: &Window) -> Palette {
    #[cfg(feature = "pictures")]
    if DARK.load(std::sync::atomic::Ordering::Relaxed) {
        return NIGHT;
    }
    match window.appearance() {
        WindowAppearance::Dark | WindowAppearance::VibrantDark => NIGHT,
        WindowAppearance::Light | WindowAppearance::VibrantLight => LIGHT,
    }
}
