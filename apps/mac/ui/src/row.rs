//! A row of a list that can be chosen: a title and a line under it. Up and
//! Down move to the row beside, Return, Space and a press choose.

use gpui::{App, ClickEvent, Div, ElementId, Role, SharedString, Stateful, Window, div, prelude::*, px, rgb};

use super::{
    parts::{FORWARD, icon},
    theme::Palette,
};

/// The box rows sit in. The caller names it for `VoiceOver`.
pub fn list(id: impl Into<ElementId>, colours: Palette) -> Stateful<Div> {
    div().id(id).role(Role::ListBox).flex().flex_col().p(px(4.)).rounded(px(8.)).border_1().border_color(rgb(colours.border)).bg(rgb(colours.card))
}

/// `said` is what `VoiceOver` reads. What sits at the end, a badge say, is the caller's `.child()`,
/// and its words belong in `said`.
pub fn row(
    id: impl Into<ElementId>,
    title: impl Into<SharedString>,
    line: impl Into<SharedString>,
    said: impl Into<SharedString>,
    chosen: bool,
    colours: Palette,
    on_choose: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    div()
        .id(id)
        .role(Role::ListBoxOption)
        .aria_label(said.into())
        .aria_selected(chosen)
        .tab_index(0)
        .flex()
        .items_center()
        .gap(px(12.))
        .px(px(12.))
        .py(px(6.))
        .rounded(px(6.))
        .border_1()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .when(chosen, |this| this.bg(rgb(colours.accent)))
        .hover(move |this| this.bg(rgb(colours.accent)))
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(on_choose)
        // shortcut: these follow the Tab order, so from the first or last row of a list the
        // arrows leave it.
        .on_key_down(|event, window, cx| match event.keystroke.key.as_str() {
            "up" => window.focus_prev(cx),
            "down" => window.focus_next(cx),
            _ => {}
        })
        .child(
            div()
                .flex_1()
                .min_w_0()
                .child(div().truncate().child(title.into()))
                .child(div().truncate().text_size(px(12.)).text_color(rgb(colours.muted_foreground)).child(line.into())),
        )
}

/// Lines that each open something, in one card.
pub fn settings(colours: Palette, lines: impl IntoIterator<Item = Stateful<Div>>) -> Div {
    div()
        .flex()
        .flex_col()
        .rounded(px(8.))
        .border_1()
        .border_color(rgb(colours.border))
        .bg(rgb(colours.card))
        .children(lines.into_iter().enumerate().map(|(i, line)| div().when(i > 0, |this| this.border_t_1().border_color(rgb(colours.border))).child(line)))
}

/// A line of `settings`: its name, how it's set now, and an arrow.
pub fn setting(
    id: impl Into<ElementId>,
    name: &'static str,
    value: impl Into<SharedString>,
    colours: Palette,
    on_open: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    let value = value.into();
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(format!("{name}. {value}"))
        .tab_index(0)
        .flex()
        .items_center()
        .gap(px(12.))
        .h(px(42.))
        .px(px(14.))
        .rounded(px(8.))
        .border_1()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .hover(move |this| this.bg(rgb(colours.accent)))
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(on_open)
        .child(div().flex_shrink_0().child(name))
        .child(div().flex_1().min_w_0().truncate().text_right().text_color(rgb(colours.muted_foreground)).child(value))
        .child(icon(FORWARD, 14., colours.muted_foreground))
}
