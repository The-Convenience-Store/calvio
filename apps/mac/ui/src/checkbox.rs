//! A tick box and its label, one control. The caller keeps the value.

use gpui::{App, Div, ElementId, Role, SharedString, Stateful, Toggled, Window, div, prelude::*, px, rgb};

use super::{
    parts::{CHECK, icon},
    theme::Palette,
};

pub fn checkbox(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    on: bool,
    colours: Palette,
    on_change: impl Fn(bool, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    control(id.into(), label.into(), Role::CheckBox, mark(on, colours), on, colours, on_change)
}

fn mark(on: bool, colours: Palette) -> Div {
    div()
        .size(px(16.))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .border_1()
        .border_color(rgb(if on { colours.primary } else { colours.input }))
        .when(on, |this| this.bg(rgb(colours.primary)).child(icon(CHECK, 12., colours.primary_foreground)))
}

/// A tick box in a box of its own, for choices that sit side by side. Not `enabled`: faded, out of the Tab order, and "dimmed" to `VoiceOver`.
pub fn chip(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    on: bool,
    enabled: bool,
    colours: Palette,
    on_change: impl Fn(bool, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    let label = label.into();
    let said: SharedString = if enabled { label.clone() } else { format!("{label}, dimmed").into() };
    div()
        .id(id)
        .role(Role::CheckBox)
        .aria_label(said)
        .aria_toggled(if on { Toggled::True } else { Toggled::False })
        .flex()
        .items_center()
        .gap(px(8.))
        .h(px(32.))
        .px(px(10.))
        .rounded(px(6.))
        .border_1()
        .border_color(rgb(colours.input))
        .when(!enabled, |this| this.opacity(0.5))
        .when(enabled, |this| {
            this.tab_index(0)
                .cursor_pointer()
                .hover(move |this| this.bg(rgb(colours.accent)))
                .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
                .on_click(move |_, window, cx| on_change(!on, window, cx))
        })
        .child(mark(on, colours))
        .child(label)
}

/// The row a tick box or a switch sits in: the whole of it is pressed.
pub(super) fn control(
    id: ElementId,
    label: SharedString,
    role: Role,
    mark: Div,
    on: bool,
    colours: Palette,
    on_change: impl Fn(bool, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    div()
        .id(id)
        .role(role)
        .aria_label(label.clone())
        .aria_toggled(if on { Toggled::True } else { Toggled::False })
        .tab_index(0)
        .flex()
        .items_center()
        .gap(px(8.))
        // Padding and focus ring hang left, so the mark lines up with the text above.
        .ml(px(-5.))
        .px(px(4.))
        .py(px(4.))
        .rounded(px(6.))
        .border_1()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(move |_, window, cx| on_change(!on, window, cx))
        .child(mark)
        .child(label)
}
