//! The screen parts. None of them knows which app it's in.

// As in the app: pedantic rules that would only make this code longer. A part that isn't drawn is seen at once.
#![allow(clippy::must_use_candidate, clippy::too_many_arguments, clippy::too_many_lines, clippy::similar_names)]

pub mod badge;
pub mod checkbox;
pub mod input;
pub mod parts;
pub mod radio;
pub mod row;
pub mod select;
pub mod switch;
pub mod tabs;
pub mod textarea;
pub mod theme;
