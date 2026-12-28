//! One choice of many, from a menu under a button. Up and Down move in the menu, Return, Space and
//! a press choose, Escape and a press outside close it. The caller keeps the value and whether the
//! menu is open. `menu` is the same list under a "…" button, for things to do.

use std::rc::Rc;

use gpui::{App, Deferred, Div, ElementId, KeyBinding, Role, SharedString, Stateful, Window, actions, anchored, deferred, div, prelude::*, px, rgb};

use super::{
    parts::{CHECK, CHEVRON, ELLIPSIS, icon},
    theme::Palette,
};

actions!(select, [Close]);

/// Its own context, so Escape closes the menu before it reaches what's behind.
const CONTEXT: &str = "Select";

type Toggle = Rc<dyn Fn(bool, &mut Window, &mut App)>;
type Choose = Rc<dyn Fn(usize, &mut Window, &mut App)>;

pub fn keys() -> [KeyBinding; 1] {
    [KeyBinding::new("escape", Close, Some(CONTEXT))]
}

pub fn select(
    id: &'static str,
    // What VoiceOver calls it: the question the choices answer.
    name: impl Into<SharedString>,
    labels: &[SharedString],
    chosen: usize,
    open: bool,
    colours: Palette,
    on_open: impl Fn(bool, &mut Window, &mut App) + 'static,
    on_choose: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> Div {
    let (name, on_open) = (name.into(), Rc::new(on_open));
    let current = labels.get(chosen).cloned().unwrap_or_default();
    let press = on_open.clone();
    let button = div()
        .id(id)
        .debug_selector(move || id.into())
        .role(Role::ComboBox)
        .aria_label(format!("{name}: {current}"))
        .aria_expanded(open)
        .tab_index(0)
        .flex()
        .items_center()
        .justify_between()
        .gap(px(8.))
        .h(px(32.))
        .px(px(12.))
        .rounded(px(6.))
        .border_1()
        .border_color(rgb(colours.input))
        .cursor_pointer()
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(move |_, window, cx| press(!open, window, cx))
        .on_key_down(move |event, window, cx| {
            if open && event.keystroke.key == "down" {
                window.focus_next(cx);
            }
        })
        .child(div().truncate().child(current))
        .child(icon(CHEVRON, 14., colours.muted_foreground));
    let menu = open.then(|| popup(id, name, labels, Some(chosen), None, colours, on_open.clone(), Rc::new(on_choose)));
    hang(button, menu, open, on_open)
}

/// Things to do, in a list under a "…" button. `danger` is the one that deletes.
pub fn menu(
    id: &'static str,
    // What VoiceOver calls the button and its list.
    name: impl Into<SharedString>,
    labels: &[SharedString],
    danger: Option<usize>,
    open: bool,
    colours: Palette,
    on_open: impl Fn(bool, &mut Window, &mut App) + 'static,
    on_choose: impl Fn(usize, &mut Window, &mut App) + 'static,
) -> Div {
    let (name, on_open): (SharedString, _) = (name.into(), Rc::new(on_open));
    let press = on_open.clone();
    let button = div()
        .id(id)
        .debug_selector(move || id.into())
        .role(Role::Button)
        .aria_label(name.clone())
        .aria_expanded(open)
        .tab_index(0)
        .flex()
        .items_center()
        .justify_center()
        .h(px(28.))
        .w(px(32.))
        .rounded(px(6.))
        .border_1()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(move |_, window, cx| press(!open, window, cx))
        .on_key_down(move |event, window, cx| {
            if open && event.keystroke.key == "down" {
                window.focus_next(cx);
            }
        })
        .child(icon(ELLIPSIS, 16., colours.foreground));
    let list = open.then(|| popup(id, name, labels, None, danger, colours, on_open.clone(), Rc::new(on_choose)));
    hang(button, list, open, on_open)
}

/// The open list. With `chosen` it's a list of choices, without it a menu of actions.
#[allow(clippy::needless_pass_by_value)] // handed over, as `hang` is
fn popup(
    id: &'static str,
    name: SharedString,
    labels: &[SharedString],
    chosen: Option<usize>,
    danger: Option<usize>,
    colours: Palette,
    on_open: Toggle,
    on_choose: Choose,
) -> Deferred {
    let away = on_open.clone();
    let options = labels.iter().enumerate().map(|(i, label)| {
        let (pick, close) = (on_choose.clone(), on_open.clone());
        let on = chosen == Some(i);
        div()
            .id(ElementId::NamedInteger(id.into(), i as u64))
            .debug_selector(move || format!("{id}-{i}"))
            .role(if chosen.is_some() { Role::ListBoxOption } else { Role::MenuItem })
            .aria_label(label.clone())
            .when(chosen.is_some(), |this| this.aria_selected(on))
            .when(danger == Some(i), |this| this.text_color(rgb(colours.destructive)))
            .tab_index(0)
            .flex()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .h(px(28.))
            .flex_shrink_0()
            .px(px(8.))
            .rounded(px(4.))
            .border_1()
            .border_color(gpui::transparent_black())
            .cursor_pointer()
            .hover(move |this| this.bg(rgb(colours.accent)))
            .focus_visible(move |this| this.bg(rgb(colours.accent)).border_color(rgb(colours.foreground)))
            .on_click(move |_, window, cx| {
                close(false, window, cx);
                pick(i, window, cx);
            })
            .on_key_down(|event, window, cx| match event.keystroke.key.as_str() {
                "up" => window.focus_prev(cx),
                "down" => window.focus_next(cx),
                _ => {}
            })
            .child(label.clone())
            .when(on, |this| this.child(icon(CHECK, 14., colours.primary)))
    });
    let list = div()
        .id("menu")
        .role(if chosen.is_some() { Role::ListBox } else { Role::Menu })
        .aria_label(name)
        .occlude()
        .mt(px(4.))
        .min_w(px(if chosen.is_some() { 180. } else { 140. }))
        .max_h(px(240.))
        .overflow_y_scroll()
        .flex()
        .flex_col()
        .p(px(4.))
        .rounded(px(8.))
        .border_1()
        .border_color(rgb(colours.border))
        .bg(rgb(colours.card))
        .shadow_md()
        // The press that closes does nothing else, as a Mac menu's doesn't.
        .on_mouse_down_out(move |_, window, cx| {
            cx.stop_propagation();
            away(false, window, cx);
        })
        .children(options);
    deferred(anchored().snap_to_window_with_margin(px(8.)).child(list))
}

/// The button, its list under it, and Escape.
fn hang(button: Stateful<Div>, list: Option<Deferred>, open: bool, shut: Toggle) -> Div {
    div()
        .key_context(CONTEXT)
        .on_action(move |_: &Close, window, cx| {
            if open {
                shut(false, window, cx);
            } else {
                // Nothing to close here: Escape is for what's behind.
                cx.propagate();
            }
        })
        .flex()
        .flex_col()
        // The menu hangs from an empty box under the button. Straight in the column it would start at the top and cover it.
        .child(button)
        .child(div().children(list))
}

// Built with the pictures' test support, so the plain `cargo test` needs no second copy of GPUI.
#[cfg(all(test, feature = "pictures"))]
mod tests {
    use gpui::{Context, Modifiers, Render, TestAppContext, VisualTestContext};

    use super::*;
    use crate::theme::LIGHT;

    #[derive(Default)]
    struct Pick {
        open: bool,
        chosen: usize,
    }

    impl Render for Pick {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let (a, b) = (cx.entity(), cx.entity());
            select(
                "length",
                "Length",
                &["15".into(), "30".into()],
                self.chosen,
                self.open,
                LIGHT,
                move |open, _, cx| {
                    a.update(cx, |this, cx| {
                        this.open = open;
                        cx.notify();
                    });
                },
                move |i, _, cx| {
                    b.update(cx, |this, cx| {
                        this.chosen = i;
                        cx.notify();
                    });
                },
            )
            .w(px(200.))
        }
    }

    fn press(name: &'static str, cx: &mut VisualTestContext) {
        let at = cx.debug_bounds(name).expect(name).center();
        cx.simulate_click(at, Modifiers::default());
        cx.run_until_parked();
    }

    #[gpui::test]
    fn a_press_opens_and_choosing_escape_and_outside_close(cx: &mut TestAppContext) {
        cx.update(|cx| cx.bind_keys(keys()));
        let (view, cx) = cx.add_window_view(|_, _| Pick::default());
        let state = |cx: &mut VisualTestContext| view.read_with(cx, |v, _| (v.open, v.chosen));

        press("length", cx);
        assert_eq!(state(cx), (true, 0));
        press("length-1", cx);
        assert_eq!(state(cx), (false, 1), "choosing closes and keeps the choice");

        press("length", cx);
        cx.simulate_keystrokes("escape");
        assert_eq!(state(cx), (false, 1), "Escape closes and changes nothing");

        press("length", cx);
        press("length", cx);
        assert_eq!(state(cx), (false, 1), "the button closes it again, not closes and reopens");
    }

    struct More(Pick);

    impl Render for More {
        fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
            let (a, b) = (cx.entity(), cx.entity());
            menu(
                "more",
                "More",
                &["Rename".into(), "Delete".into()],
                Some(1),
                self.0.open,
                LIGHT,
                move |open, _, cx| {
                    a.update(cx, |this, cx| {
                        this.0.open = open;
                        cx.notify();
                    });
                },
                move |i, _, cx| {
                    b.update(cx, |this, cx| {
                        this.0.chosen = i;
                        cx.notify();
                    });
                },
            )
        }
    }

    #[gpui::test]
    fn a_menu_does_what_was_pressed_and_closes(cx: &mut TestAppContext) {
        cx.update(|cx| cx.bind_keys(keys()));
        let (view, cx) = cx.add_window_view(|_, _| More(Pick::default()));
        let state = |cx: &mut VisualTestContext| view.read_with(cx, |v, _| (v.0.open, v.0.chosen));

        press("more", cx);
        press("more-1", cx);
        assert_eq!(state(cx), (false, 1));
        press("more", cx);
        cx.simulate_keystrokes("escape");
        assert_eq!(state(cx), (false, 1), "Escape closes and does nothing");
    }
}
