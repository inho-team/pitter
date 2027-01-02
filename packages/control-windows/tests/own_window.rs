#![cfg(windows)]
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    sync::mpsc,
};
use windows::{
    core::w,
    Win32::{Foundation::*, UI::WindowsAndMessaging::*},
};

fn call(q: &Value, go: Option<bool>) -> Value {
    let mut child = Command::new(env!("CARGO_BIN_EXE_pitter-control"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    writeln!(input, "{q}").unwrap();
    let mut line = String::new();
    output.read_line(&mut line).unwrap();
    if let Some(allow) = go {
        assert_eq!(line, "ready\n");
        if allow {
            writeln!(input, "go").unwrap()
        }
        drop(input);
        line.clear();
        output.read_line(&mut line).unwrap();
    }
    assert_ne!(line, "ready\n", "unapproved operation requested a write");
    assert!(child.wait().unwrap().success());
    serde_json::from_str(&line).unwrap()
}

/// A point inside the field, counted from the corner of the window.
fn place(window: usize, field: usize, x: i32) -> Value {
    let (mut outer, mut inner) = (RECT::default(), RECT::default());
    unsafe {
        GetWindowRect(HWND(window as _), &mut outer).unwrap();
        GetWindowRect(HWND(field as _), &mut inner).unwrap();
    }
    json!({"x":inner.left - outer.left + x,"y":inner.top - outer.top + 8})
}

#[test]
fn only_the_fixture_edit_can_change_after_confirmation() {
    let pid = std::process::id();
    let bundle = std::env::current_exe()
        .unwrap()
        .file_stem()
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    let (tx, rx) = mpsc::channel();
    let (removed, clean) = mpsc::channel();
    let thread = std::thread::spawn(move || unsafe {
        let h = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
            w!("#32770"),
            w!("Pitter test"),
            WS_OVERLAPPEDWINDOW,
            10,
            10,
            350,
            170,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let field = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("EDIT"),
            w!("sample"),
            WS_CHILD | WS_VISIBLE,
            10,
            10,
            200,
            32,
            h,
            None,
            None,
            None,
        )
        .unwrap();
        let password = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("EDIT"),
            w!("never print this"),
            WS_CHILD | WS_VISIBLE | WINDOW_STYLE(ES_PASSWORD as u32),
            10,
            50,
            200,
            32,
            h,
            None,
            None,
            None,
        )
        .unwrap();
        let _ = ShowWindow(h, SW_SHOWNOACTIVATE);
        tx.send((h.0 as usize, field.0 as usize)).unwrap();
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_APP + 1 && msg.hwnd == h {
                DestroyWindow(password).unwrap();
                removed.send(()).unwrap();
                continue;
            }
            if msg.message == WM_APP && msg.hwnd == h {
                DestroyWindow(h).unwrap();
                break;
            }
            DispatchMessageW(&msg);
            if !IsWindow(h).as_bool() {
                break;
            }
        }
    });
    let (h, field) = rx.recv().unwrap();
    let read = json!({"op":"read","app":format!("pid:{pid}"),"bundle":bundle,"window":h});
    assert_eq!(
        call(&json!({"op":"info"}), None)["locked"],
        false,
        "requires an unlocked Windows test runner"
    );
    let mut capture = read.clone();
    capture["shot"] = json!(true);
    let state = call(&capture, None);
    assert!(state["shot"].is_null());
    assert_eq!(state["partial"], true);
    let text = state["treeText"].as_str().unwrap();
    assert!(!text.contains("never print this"));
    let (index, label) = text
        .lines()
        .find(|line| line.contains("sample"))
        .expect("fixture edit")
        .trim_start()
        .split_once(' ')
        .unwrap();
    let index = index.parse::<usize>().unwrap();
    let mut act = read.clone();
    act["op"] = json!("act");
    act["expected"] = json!(label);
    act["action"] = json!({"kind":"set","element":index,"text":"updated"});
    for (key, value) in [
        ("window", json!(field)),
        ("app", json!("pid:0")),
        ("bundle", json!("other")),
        ("expected", json!("stale")),
        (
            "action",
            json!({"kind":"key","key":"alt+tab","element":index}),
        ),
    ] {
        let mut bad = act.clone();
        bad[key] = value;
        assert_eq!(call(&bad, None), json!({"refused":true}));
    }
    assert_eq!(call(&act, Some(false)), json!({"refused":true}));
    assert!(call(&read, None)["treeText"]
        .as_str()
        .unwrap()
        .contains("sample"));
    let result = call(&act, Some(true));
    assert_eq!(result["verified"], true);
    assert!(result["state"]["treeText"]
        .as_str()
        .unwrap()
        .contains("updated"));
    let updated = result["state"]["treeText"]
        .as_str()
        .unwrap()
        .lines()
        .find(|s| s.contains("updated"))
        .unwrap();
    act["expected"] = json!(updated.trim_start().split_once(' ').unwrap().1);
    act["action"] = json!({"kind":"type","element":index,"text":"한글"});
    let typed = call(&act, Some(true));
    assert!(typed["state"]["treeText"]
        .as_str()
        .unwrap()
        .contains("한글"));
    let layout = call(&read, None)["layout"].clone();
    assert_eq!(layout.as_str().unwrap().len(), 64);
    assert_eq!(call(&read, None)["layout"], layout);
    let mut drag = read.clone();
    drag["op"] = json!("act");
    drag["front"] = json!(true);
    drag["action"] = json!({"kind":"drag","fromAt":place(h, field, 4),"toAt":place(h, field, 40)});
    let stale = json!({"refused":true,"layoutStale":true});
    assert_eq!(call(&drag, None), stale);
    drag["expectedLayout"] = layout.clone();
    unsafe { MoveWindow(HWND(field as _), 10, 90, 200, 32, true).unwrap() };
    assert_eq!(call(&drag, None), stale);
    let moved = call(&read, None)["layout"].clone();
    assert_ne!(moved, layout);
    drag["expectedLayout"] = moved;
    drag["action"] = json!({"kind":"drag","fromAt":place(h, field, 4),"toAt":place(h, field, 40)});
    assert_eq!(call(&drag, Some(false)), json!({"refused":true}));
    assert!(call(&drag, Some(true))["state"].is_object());
    unsafe { PostMessageW(HWND(h as _), WM_APP + 1, WPARAM(0), LPARAM(0)).unwrap() };
    clean
        .recv_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let shot = call(&capture, None);
    assert!(shot["shot"]["jpeg"]
        .as_str()
        .is_some_and(|v| v.starts_with("/9j/")));
    unsafe { PostMessageW(HWND(h as _), WM_APP, WPARAM(0), LPARAM(0)).unwrap() };
    thread.join().unwrap();
}
