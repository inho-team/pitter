use crate::tree::Write;
use serde_json::Value;
use windows::Win32::{
    Foundation::*,
    Graphics::Gdi::ScreenToClient,
    UI::{Controls::*, WindowsAndMessaging::*},
};

// A point has to hit the permitted window, not a popup or an overlapping app.
pub unsafe fn point(h: HWND, p: &Value) -> Option<POINT> {
    let mut rect = RECT::default();
    GetWindowRect(h, &mut rect).ok()?;
    let x = p["x"].as_f64()?;
    let y = p["y"].as_f64()?;
    if x < 0.0
        || y < 0.0
        || x >= f64::from(rect.right - rect.left)
        || y >= f64::from(rect.bottom - rect.top)
    {
        return None;
    }
    let pt = POINT {
        x: rect.left + x as i32,
        y: rect.top + y as i32,
    };
    (GetAncestor(WindowFromPoint(pt), GA_ROOT) == h).then_some(pt)
}

pub unsafe fn focus(h: HWND) -> Option<HWND> {
    if GetForegroundWindow() != h {
        return None;
    }
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    GetGUIThreadInfo(0, &mut info).ok()?;
    (info.hwndActive == h && GetAncestor(info.hwndFocus, GA_ROOT) == h).then_some(info.hwndFocus)
}

unsafe fn edit(h: HWND, field: HWND, pid: u32) -> bool {
    let mut buf = [0u16; 64];
    let len = GetClassNameW(field, &mut buf) as usize;
    let mut owner = 0;
    GetWindowThreadProcessId(field, Some(&mut owner));
    owner == pid
        && GetAncestor(field, GA_ROOT) == h
        && IsWindowVisible(field).as_bool()
        && String::from_utf16_lossy(&buf[..len]).eq_ignore_ascii_case("Edit")
        && GetWindowLongW(field, GWL_STYLE) & (ES_PASSWORD | ES_READONLY | WS_DISABLED.0 as i32)
            == 0
}

unsafe fn message(field: HWND, msg: u32, w: usize, l: isize) -> Option<usize> {
    let mut result = 0;
    (SendMessageTimeoutW(
        field,
        msg,
        WPARAM(w),
        LPARAM(l),
        SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT,
        1000,
        Some(&mut result),
    )
    .0 != 0)
        .then_some(result)
}

unsafe fn character(h: HWND, field: HWND, p: &Value) -> Option<usize> {
    let mut pt = point(h, p)?;
    if WindowFromPoint(pt) != field
        || !ScreenToClient(field, &mut pt).as_bool()
        || !(0..=32767).contains(&pt.x)
        || !(0..=32767).contains(&pt.y)
    {
        return None;
    }
    Some(message(field, EM_CHARFROMPOS, 0, (pt.x | pt.y << 16) as isize)? & 0xffff)
}

// Target standard Win32 Edit controls only. No keyboard simulation, mouse
// capture, focus changes or clipboard access, even for paste or drag.
pub unsafe fn prepare(a: &Value, h: HWND, field: HWND, pid: u32) -> Option<Write> {
    let focused = a.get("element").is_none() && a["kind"] != "drag";
    let valid = move || edit(h, field, pid) && (!focused || focus(h) == Some(field));
    if !valid() {
        return None;
    }
    let write: Write = match a["kind"].as_str()? {
        "type" | "paste" => {
            let text = a["text"].as_str()?;
            if text.contains('\0') {
                return None;
            }
            let utf: Vec<u16> = text.encode_utf16().chain([0]).collect();
            Box::new(move || {
                valid() && message(field, EM_REPLACESEL, 1, utf.as_ptr() as isize).is_some()
            })
        }
        "key"
            if matches!(
                a["key"].as_str()?.to_ascii_lowercase().as_str(),
                "ctrl+a" | "control+a" | "cmdorctrl+a"
            ) =>
        {
            Box::new(move || valid() && message(field, EM_SETSEL, 0, -1).is_some())
        }
        "drag" => {
            // Only a same-field text selection can be represented atomically.
            if message(field, WM_GETTEXTLENGTH, 0, 0)? >= 65535 {
                return None;
            }
            let start = character(h, field, &a["fromAt"])?;
            let end = character(h, field, &a["toAt"])?;
            Box::new(move || valid() && message(field, EM_SETSEL, start, end as isize).is_some())
        }
        _ => return None,
    };
    Some(write)
}
