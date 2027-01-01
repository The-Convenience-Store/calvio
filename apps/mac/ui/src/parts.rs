//! Buttons, icons and the centred notice. Every control names itself for `VoiceOver`,
//! is reached with Tab, and is pressed with Return or Space.

use gpui::{App, ClickEvent, Div, ElementId, FontWeight, Role, SharedString, Stateful, Svg, Window, div, prelude::*, px, rgb, svg};

use super::theme::{Palette, SERIF, SERIF_WEIGHT};

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Primary,
    Outline,
    Ghost,
    Destructive,
}

// Lucide shapes (ISC licence), listed in THIRD_PARTY_NOTICES.md.
macro_rules! line_icon {
    ($shapes:literal) => {
        concat!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">"##,
            $shapes,
            "</svg>"
        )
    };
}
pub const HOME: &str = line_icon!(
    r#"<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>"#
);
pub const COPY: &str = line_icon!(r#"<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>"#);
pub const VIDEO: &str =
    line_icon!(r#"<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>"#);
pub const WARNING: &str =
    line_icon!(r#"<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>"#);

pub const CHECK: &str = line_icon!(r#"<path d="M20 6 9 17l-5-5"/>"#);
pub const CHEVRON: &str = line_icon!(r#"<path d="m6 9 6 6 6-6"/>"#);
pub const FORWARD: &str = line_icon!(r#"<path d="m9 18 6-6-6-6"/>"#);
pub const CALENDAR: &str = line_icon!(r#"<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>"#);
pub const CLOCK: &str = line_icon!(r#"<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>"#);
pub const LINK: &str = line_icon!(
    r#"<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>"#
);
pub const SLIDERS: &str = line_icon!(
    r#"<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>"#
);

pub const PLUS: &str = line_icon!(r#"<path d="M5 12h14"/><path d="M12 5v14"/>"#);
pub const X: &str = line_icon!(r#"<path d="M18 6 6 18"/><path d="m6 6 12 12"/>"#);
pub const ELLIPSIS: &str = line_icon!(r#"<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>"#);

pub fn icon(source: &str, size: f32, colour: u32) -> Svg {
    svg().data(source.as_bytes()).size(px(size)).flex_shrink_0().text_color(rgb(colour))
}

/// Height is 28 (small), or 44 (large).
pub fn button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    kind: Kind,
    large: bool,
    glyph: Option<&'static str>,
    colours: Palette,
    on_click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    build(id.into(), label.into(), kind, large, glyph, colours, Some(Box::new(on_click)))
}

/// A button that can't be pressed now: faded, out of the Tab order, and "dimmed" to `VoiceOver`.
// shortcut: this GPUI has no disabled state for VoiceOver, so the word is part of the name; use the state once it has one.
pub fn disabled_button(
    id: impl Into<ElementId>,
    label: impl Into<SharedString>,
    kind: Kind,
    large: bool,
    glyph: Option<&'static str>,
    colours: Palette,
) -> Stateful<Div> {
    build(id.into(), label.into(), kind, large, glyph, colours, None)
}

type OnClick = Box<dyn Fn(&ClickEvent, &mut Window, &mut App)>;

fn build(
    id: ElementId,
    label: SharedString,
    kind: Kind,
    large: bool,
    glyph: Option<&'static str>,
    colours: Palette,
    on_click: Option<OnClick>,
) -> Stateful<Div> {
    let enabled = on_click.is_some();
    let said: SharedString = if enabled { label.clone() } else { format!("{label}, dimmed").into() };
    let (fill, ink, line) = match kind {
        Kind::Primary => (Some(colours.primary), colours.primary_foreground, colours.primary),
        Kind::Outline => (None, colours.foreground, colours.input),
        Kind::Ghost => (None, colours.foreground, colours.background),
        Kind::Destructive => (Some(colours.destructive), colours.primary_foreground, colours.destructive),
    };
    div()
        .id(id)
        .role(Role::Button)
        .aria_label(said)
        .flex()
        .flex_shrink_0()
        .items_center()
        .justify_center()
        .gap(px(8.))
        .h(px(if large { 44. } else { 28. }))
        .min_w(px(72.))
        .px(px(if large { 24. } else { 12. }))
        .rounded(px(6.))
        .border_2()
        .border_color(rgb(line))
        // A ghost button's edge takes whatever it sits on.
        .when(kind == Kind::Ghost, |this| this.border_color(gpui::transparent_black()))
        .when(kind == Kind::Outline, gpui::Styled::border_1)
        .when_some(fill, |this, fill| this.bg(rgb(fill)))
        .text_color(rgb(ink))
        .text_size(px(if large { 14. } else { 12. }))
        .font_weight(FontWeight::MEDIUM)
        .when(!enabled, |this| this.opacity(0.5))
        .when_some(on_click, |this, on_click| {
            this.tab_index(0)
                .cursor_pointer()
                .hover(|this| this.opacity(0.9))
                // The ring stands off the fill, so it shows on the teal button too.
                .focus_visible(move |this| this.border_2().border_color(rgb(colours.foreground)))
                .on_click(on_click)
        })
        .when_some(glyph, |this, glyph| this.child(icon(glyph, 14., ink)))
        .child(label)
}

/// A button that is only a drawn icon. `name` is what `VoiceOver` says.
pub fn icon_button(
    id: impl Into<ElementId>,
    name: impl Into<SharedString>,
    glyph: &'static str,
    colours: Palette,
    on_click: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Stateful<Div> {
    div()
        .id(id.into())
        .role(Role::Button)
        .aria_label(name.into())
        .tab_index(0)
        .flex()
        .flex_shrink_0()
        .items_center()
        .justify_center()
        .size(px(28.))
        .rounded(px(6.))
        .border_2()
        .border_color(gpui::transparent_black())
        .cursor_pointer()
        .hover(|this| this.opacity(0.7))
        .focus_visible(move |this| this.border_color(rgb(colours.foreground)))
        .on_click(on_click)
        .child(icon(glyph, 16., colours.foreground))
}

/// A serif headline.
pub fn display(text: impl Into<SharedString>, size: f32) -> Div {
    div().font_family(SERIF).font_weight(SERIF_WEIGHT).text_size(px(size)).line_height(px(size + 6.)).child(text.into())
}

/// A mark, a headline and a line in the middle of the window, with at most one button.
pub fn notice(mark: &str, head: &'static str, line: &'static str, action: Option<Stateful<Div>>, colours: Palette) -> Div {
    div()
        .size_full()
        .flex()
        .flex_col()
        .items_center()
        .justify_center()
        .gap(px(12.))
        .px(px(64.))
        .py(px(24.))
        .text_center()
        .child(icon(mark, 40., colours.mark))
        .child(div().id("notice").role(Role::Heading).aria_label(format!("{head}. {line}")).child(display(head, 28.)))
        .child(div().text_color(rgb(colours.muted_foreground)).child(line))
        .children(action)
}
