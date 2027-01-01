//! Guest answers: the rules mirror what JavaScript counts and trims.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Text,
    Phone,
    Choice,
    Many,
    Number,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Bad {
    Missing = 1,
    TooLong = 2,
    Characters = 3,
    Phone = 4,
    Choice = 5,
    Number = 6,
    Range = 7,
}

#[derive(Debug)]
pub struct Ask<'a> {
    pub kind: Kind,
    pub required: bool,
    pub longest: usize,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub given: Vec<&'a str>,
    pub options: Vec<&'a str>,
}

/// JavaScript whitespace, for trimming and phone numbers.
fn space(c: char) -> bool {
    matches!(
        c,
        '\u{0009}'..='\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

fn line_breaks(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            out.push('\n');
        } else {
            out.push(c);
        }
    }
    out
}

fn forbidden(c: char) -> bool {
    matches!(c, '\u{0000}'..='\u{0008}' | '\u{000B}'..='\u{001F}' | '\u{007F}')
}

fn phone(text: &str) -> bool {
    let rest = text.strip_prefix('+').unwrap_or(text);
    let (mut chars, mut digits) = (0usize, 0usize);
    for c in rest.chars() {
        if c.is_ascii_digit() {
            digits += 1;
        } else if !space(c) && !matches!(c, '(' | ')' | '.' | '-') {
            return false;
        }
        chars += 1;
    }
    chars <= 30 && digits >= 5
}

fn decimal(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut i = usize::from(bytes.first() == Some(&b'-'));
    let start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == start {
        return false;
    }
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let frac = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == frac {
            return false;
        }
    }
    i == bytes.len()
}

/// The cleaned answer, or why it can't be saved. An empty string means it was left out.
///
/// # Errors
/// Returns the first reason the answer is refused: missing, too long, refused characters, or the kind's own rule.
pub fn check(ask: &Ask) -> Result<String, Bad> {
    if ask.kind == Kind::Many {
        if ask.given.iter().any(|g| !ask.options.contains(g)) {
            return Err(Bad::Choice);
        }
        if ask.given.is_empty() {
            return if ask.required { Err(Bad::Missing) } else { Ok(String::new()) };
        }
        let picked: Vec<&str> = ask.options.iter().copied().filter(|o| ask.given.contains(o)).collect();
        return Ok(picked.join(", "));
    }
    let raw = ask.given.first().copied().unwrap_or("");
    let joined = line_breaks(raw);
    let text = joined.trim_matches(space);
    if text.is_empty() {
        return if ask.required { Err(Bad::Missing) } else { Ok(String::new()) };
    }
    if text.encode_utf16().count() > ask.longest {
        return Err(Bad::TooLong);
    }
    if text.chars().any(forbidden) {
        return Err(Bad::Characters);
    }
    match ask.kind {
        Kind::Phone => {
            if !phone(text) {
                return Err(Bad::Phone);
            }
        }
        Kind::Choice => {
            if !ask.options.contains(&text) {
                return Err(Bad::Choice);
            }
        }
        Kind::Number => {
            if !decimal(text) {
                return Err(Bad::Number);
            }
            let Ok(n) = text.parse::<f64>() else {
                return Err(Bad::Number);
            };
            if ask.min.is_some_and(|m| n < m) || ask.max.is_some_and(|m| n > m) {
                return Err(Bad::Range);
            }
        }
        Kind::Text | Kind::Many => {}
    }
    Ok(text.to_owned())
}
