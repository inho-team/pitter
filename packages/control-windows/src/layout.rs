//! A fingerprint of where everything in a window is.
//!
//! The macOS helper builds the same bytes in `packages/screen-mac/Sources/pitter-control/Layout.swift`.
//! Every field is the length of its UTF-8 text (32 bits, big endian) followed by the text. The fields
//! are the version, the window number, the window rectangle, and then the label and rectangle of each
//! element in the order it was read. A rectangle is `x,y,width,height`, or `-` when there is none.
use windows::Win32::{
    Foundation::RECT,
    Security::Cryptography::{BCryptHash, BCRYPT_SHA256_ALG_HANDLE},
};

fn text(rect: Option<RECT>) -> String {
    match rect {
        Some(r) if r.right > r.left && r.bottom > r.top => format!(
            "{},{},{},{}",
            r.left,
            r.top,
            i64::from(r.right) - i64::from(r.left),
            i64::from(r.bottom) - i64::from(r.top)
        ),
        _ => "-".to_owned(),
    }
}

pub fn digest<'a>(
    window: usize,
    frame: RECT,
    rows: impl Iterator<Item = (&'a str, Option<RECT>)>,
) -> Option<String> {
    let mut bytes: Vec<u8> = Vec::new();
    let mut add = |text: &str| {
        bytes.extend_from_slice(&(text.len() as u32).to_be_bytes());
        bytes.extend_from_slice(text.as_bytes());
    };
    add("pitter-layout-1");
    add(&window.to_string());
    add(&text(Some(frame)));
    for (label, rect) in rows {
        add(label);
        add(&text(rect));
    }
    let mut hash = [0u8; 32];
    let status = unsafe { BCryptHash(BCRYPT_SHA256_ALG_HANDLE, None, &bytes, &mut hash) };
    (status.0 == 0).then(|| hash.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, y: i32, width: i32, height: i32) -> RECT {
        RECT {
            left: x,
            top: y,
            right: x + width,
            bottom: y + height,
        }
    }

    fn of(rows: &[(&str, Option<RECT>)]) -> String {
        digest(7, rect(-10, 20, 300, 200), rows.iter().copied()).unwrap()
    }

    #[test]
    fn the_same_window_gives_the_same_value_as_on_macos() {
        assert_eq!(
            of(&[
                ("button Save", Some(rect(12, 24, 80, 24))),
                ("group 한글", None)
            ]),
            "52dd85771ecb099947fe03adbbced16d9c6cbec3a5d2d5482a23e032a15277a2"
        );
    }

    #[test]
    fn a_moved_hidden_or_relabeled_control_changes_the_value() {
        let save = ("button Save", Some(rect(12, 24, 80, 24)));
        let delete = ("button Delete", Some(rect(100, 24, 80, 24)));
        let before = of(&[save, delete]);
        assert_eq!(before, of(&[save, delete]));
        for after in [
            of(&[("button Save", Some(rect(12, 48, 80, 24))), delete]),
            of(&[delete]),
            of(&[delete, save]),
            of(&[("button Save", None), delete]),
            of(&[("button Saved", save.1), delete]),
        ] {
            assert_ne!(before, after);
        }
        assert_ne!(of(&[("ab", None), ("c", None)]), of(&[("a", None), ("bc", None)]));
        assert_ne!(
            digest(7, rect(0, 0, 9, 9), std::iter::empty()),
            digest(7, rect(1, 0, 9, 9), std::iter::empty())
        );
    }
}
