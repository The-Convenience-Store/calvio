//! A small word or number on a row. The row that carries it says it to `VoiceOver` too.

use gpui::{Div, FontWeight, SharedString, div, prelude::*, px, rgb};

use super::theme::Palette;

#[derive(Clone, Copy, PartialEq)]
pub enum Badge {
    /// A count.
    Filled,
    /// Something not settled yet.
    Dashed,
    /// Something that went wrong.
    #[allow(dead_code, reason = "Settings")]
    Destructive,
}

pub fn badge(text: impl Into<SharedString>, kind: Badge, colours: Palette) -> Div {
    let (ink, line) = match kind {
        Badge::Filled => (colours.primary_foreground, colours.primary),
        Badge::Dashed => (colours.primary, colours.primary),
        Badge::Destructive => (colours.destructive, colours.destructive),
    };
    div()
        .flex_shrink_0()
        .px(px(6.))
        .rounded(px(4.))
        .border_1()
        .border_color(rgb(line))
        .when(kind == Badge::Dashed, gpui::Styled::border_dashed)
        .when(kind == Badge::Filled, |this| this.bg(rgb(colours.primary)))
        .text_color(rgb(ink))
        .text_size(px(11.))
        .line_height(px(16.))
        .font_weight(FontWeight::SEMIBOLD)
        .child(text.into())
}
