#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod desktop;
#[cfg(windows)]
mod edit;
#[cfg(windows)]
mod layout;
#[cfg(windows)]
mod tree;

#[cfg(any(windows, test))]
use std::io::{BufRead, Write};

#[cfg(any(windows, test))]
fn confirmed(mut input: impl BufRead, mut output: impl Write) -> bool {
    let mut line = String::new();
    output
        .write_all(b"ready\n")
        .and_then(|_| output.flush())
        .is_ok()
        && input.read_line(&mut line).is_ok()
        && line == "go\n"
}

#[cfg(windows)]
fn main() {
    use serde_json::{json, Value};
    let mut line = String::new();
    let mut input = std::io::stdin().lock();
    if input.read_line(&mut line).is_err() {
        return;
    }
    let Ok(q) = serde_json::from_str::<Value>(&line) else {
        return;
    };
    let result = unsafe { desktop::handle(&q, || confirmed(&mut input, std::io::stdout().lock())) };
    println!("{}", result.unwrap_or_else(|| json!({"refused":true})));
}

#[cfg(not(windows))]
fn main() {
    std::process::exit(1)
}

#[test]
fn only_explicit_confirmation_allows_a_write() {
    for text in ["", "yes\n", "go", " go\n", "go\n"] {
        let mut out = Vec::new();
        assert_eq!(confirmed(text.as_bytes(), &mut out), text == "go\n");
        assert_eq!(out, b"ready\n");
    }
}
