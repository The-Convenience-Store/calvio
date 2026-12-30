//! One choice of a few, one under the other. Up and Down choose the one beside, as Return, Space
//! and a press do.

use std::rc::Rc;

use gpui::{App, Div, ElementId, Role, SharedString, Stateful, Toggled, Window, div, prelude::*, px, rgb};

use super::theme::Palette;

pub fn radio(
    id: &'static str,
    // What VoiceOver calls the group: the question the choices answer.
    name: impl Into<SharedString>,
    labels: &[SharedString],
    chosen: usize,
    colours: Palette,
    on_choose: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    let choose = Rc::new(on_choose);
    let count = labels.len();
    let column = div().id(id).role(Role::RadioGroup).aria_label(name.into()).flex().flex_col().gap(px(4.));
    column.children(labels.iter().enumerate().map(|(i, label)| {
        let (press, key) = (choose.clone(), choose.clone());
        let on = i == chosen;
        div()
            .id(ElementId::NamedInteger(id.into(), i as u64))
            .role(Role::RadioButton)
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
            .on_click(move |_, window, cx| press(i, window, cx))
            .on_key_down(move |event, window, cx| match event.keystroke.key.as_str() {
                "up" if i > 0 => {
                    window.focus_prev(cx);
                    key(i - 1, window, cx);
                }
                "down" if i + 1 < count => {
                    window.focus_next(cx);
                    key(i + 1, window, cx);
                }
                _ => {}
            })
            .child(
                div()
                    .size(px(16.))
                    .flex_shrink_0()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .border_1()
                    .border_color(rgb(if on { colours.primary } else { colours.input }))
                    .when(on, |this| this.child(div().size(px(8.)).rounded_full().bg(rgb(colours.primary)))),
            )
            .child(label.clone())
    }))
}
