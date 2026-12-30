//! A field of many lines. The editing, the drawing and the keys are `input.rs`'s; this adds what
//! only many lines have: Return starts one, and Up and Down move between them.

use gpui::{Context, EntityInputHandler, Pixels, SharedString, Window, point};

use super::input::{Down, Newline, TextInput, Up};

impl TextInput {
    #[allow(dead_code, reason = "Event types")]
    pub fn area(label: impl Into<SharedString>, placeholder: impl Into<SharedString>, cx: &mut Context<Self>) -> Self {
        let mut field = Self::new(label, placeholder, cx);
        field.many = true;
        field
    }

    pub(super) fn newline(&mut self, _: &Newline, window: &mut Window, cx: &mut Context<Self>) {
        self.replace_text_in_range(None, "\n", window, cx);
    }

    pub(super) fn up(&mut self, _: &Up, window: &mut Window, cx: &mut Context<Self>) {
        self.across(-1., window, cx);
    }

    pub(super) fn down(&mut self, _: &Down, window: &mut Window, cx: &mut Context<Self>) {
        self.across(1., window, cx);
    }

    /// One drawn line up or down, keeping the place across. Past the first or last is the end.
    fn across(&mut self, by: f32, window: &mut Window, cx: &mut Context<Self>) {
        let at = self.position(self.cursor_offset());
        let y: Pixels = at.y + self.line_height() * by;
        let to = if y < Pixels::ZERO {
            0
        } else if y > self.position(self.text().len()).y {
            self.text().len()
        } else {
            self.index_at(point(at.x, y))
        };
        self.move_to(to, window, cx);
    }
}
