//! What shows before anyone is signed in: the sign-in screen, and the address of a server you run yourself.

use gpui::{App, ClickEvent, Div, FontWeight, Role, Stateful, Window, div, prelude::*, px, rgb, rgba};

use crate::{
    signin,
    today::{MARK, muted},
    ui::{
        parts::{display, icon},
        theme::Palette,
    },
};

pub fn failed(colours: Palette) -> Stateful<Div> {
    div()
        .id("failed")
        .role(Role::Alert)
        .aria_label("Sign-in didn’t finish. Try again.")
        .text_color(rgb(colours.destructive))
        .child("Sign-in didn’t finish. Try again.")
}

/// While the browser page is open.
pub const WAITING: &str = "Waiting for your browser. Press Sign in to start again.";

/// The small link under the button, for someone who runs their own server.
pub fn own_server(on_click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static, colours: Palette) -> Stateful<Div> {
    div()
        .id("own-server")
        .role(Role::Link)
        .aria_label("Use your own server")
        .tab_index(0)
        .self_start()
        .border_1()
        .border_color(gpui::transparent_black())
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .cursor_pointer()
        .underline()
        .text_size(px(12.))
        .text_color(rgb(colours.muted_foreground))
        .hover(move |this| this.text_color(rgb(colours.foreground)))
        .on_click(on_click)
        .child("Use your own server")
}

/// The first sign in: a month of squares beside one button.
pub fn welcome(did_fail: bool, sign_in: Stateful<Div>, own_server: Option<Stateful<Div>>, colours: Palette) -> Div {
    // How strongly each square of the drawing is filled, five to a row.
    let strength = |at: usize| match at {
        11 | 12 => 0xffu32,
        23 => 0x8c,
        9 | 25 | 27 => 0x50,
        _ => 0x1c,
    };
    let art = div().w(gpui::relative(0.38)).h_full().flex_shrink_0().flex().items_center().justify_center().bg(rgb(colours.brand)).child(
        div()
            .w(px(239.))
            .flex()
            .flex_wrap()
            .gap(px(6.))
            .children((0..35).map(|at| div().size(px(43.)).rounded(px(6.)).bg(rgba((colours.primary << 8) | strength(at))))),
    );
    let form = div()
        .flex_1()
        .h_full()
        .flex()
        .flex_col()
        .justify_center()
        .gap(px(12.))
        .px(px(32.))
        .child(div().flex().items_center().gap(px(8.)).font_weight(FontWeight::MEDIUM).child(icon(MARK, 20., colours.mark)).child("Calvio"))
        .child(
            div()
                .id("welcome")
                .role(Role::Heading)
                .aria_label("Get booked without the back and forth.")
                .child(display("Get booked without the back and forth.", 28.)),
        )
        .child(muted("Sign in once. This Mac remembers you.".into(), 14., colours))
        .child(sign_in)
        .children(did_fail.then(|| failed(colours)))
        .child(muted(if signin::waiting() { WAITING } else { "Your browser opens to sign you in." }.into(), 12., colours))
        .children(own_server)
        .child(div().pt(px(48.)).child(muted("Powered by The Convenience Store".into(), 12., colours)));
    div().size_full().flex().child(art).child(form)
}
