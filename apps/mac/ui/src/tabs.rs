//! A row of tabs, one of them chosen. Left and Right choose the one beside, as Return, Space and
//! a press do.

use std::rc::Rc;

use gpui::{App, Div, ElementId, FontWeight, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb};

use super::theme::Palette;

pub fn tabs(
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
    let row = div().id(id).role(Role::TabList).aria_label(name.into()).flex().flex_wrap().gap(px(8.));
    row.children(labels.iter().enumerate().map(|(i, label)| {
        let (press, key) = (choose.clone(), choose.clone());
        div()
            .id(ElementId::NamedInteger(id.into(), i as u64))
            .role(Role::Tab)
            .aria_label(label.clone())
            .aria_selected(i == chosen)
            .tab_index(0)
            .h(px(28.))
            .px(px(12.))
            .flex()
            .items_center()
            .rounded(px(6.))
            .border_1()
            .border_color(gpui::transparent_black())
            .text_size(px(12.))
            .font_weight(FontWeight::MEDIUM)
            .cursor_pointer()
            .when(i == chosen, |this| this.bg(rgb(colours.accent)))
            .hover(move |this| this.bg(rgb(colours.accent)))
            .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
            .on_click(move |_, window, cx| press(i, window, cx))
            .on_key_down(move |event, window, cx| match event.keystroke.key.as_str() {
                "left" if i > 0 => {
                    window.focus_prev(cx);
                    key(i - 1, window, cx);
                }
                "right" if i + 1 < count => {
                    window.focus_next(cx);
                    key(i + 1, window, cx);
                }
                _ => {}
            })
            .child(label.clone())
    }))
}
