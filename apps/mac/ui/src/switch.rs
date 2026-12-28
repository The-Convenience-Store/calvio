//! A switch and its label, one control. The caller keeps the value.

use gpui::{App, Div, ElementId, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb};

use super::{checkbox::control, theme::Palette};

pub fn switch(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    on: bool,
    colours: Palette,
    on_change: impl Fn(bool, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    let track = div()
        .w(px(32.))
        .h(px(18.))
        .flex_shrink_0()
        .flex()
        .items_center()
        .px(px(1.))
        .rounded_full()
        .bg(rgb(if on { colours.primary } else { colours.input }))
        .when(on, gpui::Styled::justify_end)
        .child(div().size(px(16.)).rounded_full().bg(rgb(colours.background)));
    control(id.into(), label.into(), Role::Switch, track, on, colours, on_change)
}
