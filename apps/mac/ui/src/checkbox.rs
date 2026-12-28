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
    let mark = div()
        .size(px(16.))
        .flex_shrink_0()
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(4.))
        .border_1()
        .border_color(rgb(if on { colours.primary } else { colours.input }))
        .when(on, |this| this.bg(rgb(colours.primary)).child(icon(CHECK, 12., colours.primary_foreground)));
    control(id.into(), label.into(), Role::CheckBox, mark, on, colours, on_change)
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
