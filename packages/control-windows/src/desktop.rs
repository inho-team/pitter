use crate::tree::Tree;
use serde_json::{json, Value};
use std::{collections::BTreeSet, path::Path};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::*,
        System::{Com::*, RemoteDesktop::*, StationsAndDesktops::*, Threading::*},
        UI::{Accessibility::*, WindowsAndMessaging::*},
    },
};

// A disconnected session can still have a Default desktop. Require both checks.
unsafe fn unlocked() -> bool {
    let mut data = PWSTR::null();
    let mut bytes = 0;
    if WTSQuerySessionInformationW(
        WTS_CURRENT_SERVER_HANDLE,
        WTS_CURRENT_SESSION,
        WTSSessionInfoEx,
        &mut data,
        &mut bytes,
    )
    .is_err()
        || data.is_null()
    {
        return false;
    }
    let info = data.0.cast::<WTSINFOEXW>();
    let active = bytes as usize >= size_of::<WTSINFOEXW>()
        && (*info).Level == 1
        && (*info).Data.WTSInfoExLevel1.SessionState == WTSActive
        && (*info).Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_UNLOCK as i32;
    WTSFreeMemory(data.0.cast());
    if !active {
        return false;
    }
    let Ok(d) = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) else {
        return false;
    };
    let mut name = [0u16; 64];
    let ok = GetUserObjectInformationW(
        HANDLE(d.0),
        UOI_NAME,
        Some(name.as_mut_ptr().cast()),
        size_of_val(&name) as u32,
        None,
    )
    .is_ok();
    let _ = CloseDesktop(d);
    ok && String::from_utf16_lossy(&name)
        .trim_end_matches('\0')
        .eq_ignore_ascii_case("default")
}

unsafe fn owner(hwnd: HWND) -> u32 {
    let mut pid = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    pid
}

unsafe fn image(pid: u32) -> Option<String> {
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    let got = QueryFullProcessImageNameW(
        process,
        PROCESS_NAME_WIN32,
        PWSTR(path.as_mut_ptr()),
        &mut len,
    );
    let _ = CloseHandle(process);
    got.ok()?;
    String::from_utf16(&path[..len as usize]).ok()
}

fn app(pid: u32, path: &str) -> Option<Value> {
    let id = Path::new(path).file_stem()?.to_str()?;
    Some(json!({"pid":pid,"id":id,"name":id}))
}

unsafe extern "system" fn collect(hwnd: HWND, param: LPARAM) -> BOOL {
    if IsWindowVisible(hwnd).as_bool() && GetAncestor(hwnd, GA_ROOT) == hwnd {
        (*(param.0 as *mut Vec<HWND>)).push(hwnd);
    }
    TRUE
}

unsafe fn windows() -> Option<Vec<HWND>> {
    let mut handles = Vec::new();
    EnumWindows(
        Some(collect),
        LPARAM(&mut handles as *mut Vec<HWND> as isize),
    )
    .ok()?;
    Some(handles)
}

unsafe fn record(h: HWND, pid: u32) -> Option<Value> {
    if owner(h) != pid || GetAncestor(h, GA_ROOT) != h || !IsWindowVisible(h).as_bool() {
        return None;
    }
    let mut rect = RECT::default();
    GetWindowRect(h, &mut rect).ok()?;
    let mut title = [0u16; 1024];
    let n = GetWindowTextW(h, &mut title) as usize;
    (owner(h) == pid).then(|| {
        json!({"id":h.0 as usize, "title":String::from_utf16_lossy(&title[..n]),
        "width":rect.right-rect.left,"height":rect.bottom-rect.top,
        "main":GetForegroundWindow()==h,"minimized":IsIconic(h).as_bool()})
    })
}

unsafe fn launch(path: &str, bundle: &str, ready: impl FnOnce() -> bool) -> Option<Value> {
    use std::os::windows::fs::MetadataExt;
    let exe = Path::new(path);
    if !matches!(exe.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_)))
        || !exe.is_absolute()
        || !exe.extension()?.eq_ignore_ascii_case("exe")
        || !exe.file_stem()?.to_str()?.eq_ignore_ascii_case(bundle)
        || path[2..].contains(':')
    {
        return None;
    }
    for component in exe.ancestors() {
        if component.symlink_metadata().ok()?.file_attributes() & 0x400 != 0 {
            return None;
        }
    }
    if !exe.is_file() || !ready() || !unlocked() {
        return None;
    }
    let child = std::process::Command::new(exe)
        .env_clear()
        .envs(std::env::vars_os().filter(|(k, _)| {
            [
                "SYSTEMROOT",
                "WINDIR",
                "TEMP",
                "TMP",
                "USERPROFILE",
                "LOCALAPPDATA",
                "APPDATA",
                "PROGRAMFILES",
                "PROGRAMDATA",
                "PATH",
            ]
            .iter()
            .any(|s| k.eq_ignore_ascii_case(s))
        }))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let pid = child.id();
    if !unlocked() || !image(pid).is_some_and(|actual| actual.eq_ignore_ascii_case(path)) {
        std::process::exit(1)
    }
    Some(json!({"app":app(pid,path)?,"launched":true,"front":owner(GetForegroundWindow())==pid}))
}

pub unsafe fn handle(q: &Value, ready: impl FnOnce() -> bool) -> Option<Value> {
    use windows::Win32::UI::HiDpi::*;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).ok()?;
    let op = q["op"].as_str()?;
    let ui: Option<IUIAutomation> = CoInitializeEx(None, COINIT_MULTITHREADED)
        .ok()
        .ok()
        .and_then(|_| CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok());
    if op == "info" {
        let mut missing = vec![];
        if ui.is_none() {
            missing.push("accessibility")
        }
        return Some(json!({"platform":"win32","locked":!unlocked(),"missing":missing}));
    }
    let ui = ui?;
    if !unlocked() {
        return None;
    }
    if op == "apps" {
        let pids: BTreeSet<_> = windows()?.into_iter().map(|h| owner(h)).collect();
        let apps = pids
            .into_iter()
            .filter_map(|pid| app(pid, &image(pid)?))
            .collect();
        return unlocked().then_some(Value::Array(apps));
    }
    let bundle = q["bundle"].as_str()?;
    let target = q["app"].as_str()?;
    if op == "launch" {
        return launch(target, bundle, ready);
    }
    let pid = target.strip_prefix("pid:")?.parse::<u32>().ok()?;
    let path = image(pid)?;
    let identity = app(pid, &path)?;
    if !identity["id"].as_str()?.eq_ignore_ascii_case(bundle) {
        return None;
    }
    if op == "windows" {
        let list: Vec<_> = windows()?
            .into_iter()
            .filter_map(|h| record(h, pid))
            .collect();
        return (unlocked() && image(pid)? == path).then(|| json!({"app":identity,"windows":list}));
    }
    let hwnd = match q.get("window") {
        Some(id) => HWND(usize::try_from(id.as_u64()?).ok()? as _),
        None if op == "read" => windows()?.into_iter().find(|&h| owner(h) == pid)?,
        _ => return None,
    };
    let valid = || {
        unlocked()
            && owner(hwnd) == pid
            && GetAncestor(hwnd, GA_ROOT) == hwnd
            && IsWindowVisible(hwnd).as_bool()
            && image(pid).as_ref() == Some(&path)
    };
    if !valid() {
        return None;
    }
    let mut tree = Tree::scan(&ui, hwnd, pid)?;
    let mut verified = false;
    let was_front = GetForegroundWindow() == hwnd;
    if op == "act" {
        let before = tree.text(None)?;
        // A place on the screen is only good for the layout it was chosen from.
        let by_point = ["at", "fromAt", "toAt"]
            .iter()
            .any(|k| q["action"].get(k).is_some());
        let fresh = |now: &Tree| {
            !by_point
                || now
                    .layout(hwnd)
                    .is_some_and(|layout| q["expectedLayout"].as_str() == Some(layout.as_str()))
        };
        let stale = || Some(json!({"refused":true,"layoutStale":true}));
        if !fresh(&tree) {
            return stale();
        }
        let write = tree.prepare(q, &ui, hwnd, pid)?;
        if !ready() {
            return None;
        }
        // The window may have changed while the server confirmed.
        if by_point && !Tree::scan(&ui, hwnd, pid).is_some_and(|now| fresh(&now)) {
            return stale();
        }
        if !valid() || IsIconic(hwnd).as_bool() {
            return None;
        }
        if !write() {
            std::process::exit(1)
        }
        tree = Tree::scan(&ui, hwnd, pid).unwrap_or_else(|| std::process::exit(1));
        verified = tree.verify(q, &before);
    } else if op != "read" {
        return None;
    }
    let state = || -> Option<Value> {
        let selected = match q.get("element") {
            Some(n) => Some(n.as_u64()? as usize),
            None => None,
        };
        let mut state = json!({"app":identity,"window":record(hwnd,pid)?,"treeText":tree.text(selected)?,
            "partial":tree.partial,"disabled":tree.disabled,"shot":null});
        // Taken before the capture. A change in between makes the capture stale, never the other way around.
        if op == "read" {
            if let Some(layout) = tree.layout(hwnd) {
                state["layout"] = json!(layout);
            }
        }
        if q["shot"] == true {
            if let Some(shot) = (!tree.partial && valid())
                .then(|| crate::capture::capture(hwnd))
                .flatten()
            {
                state["shot"] = shot;
            } else {
                state["shotFailed"] = json!("Window capture unavailable.")
            }
        }
        valid().then_some(state)
    };
    if op == "act" {
        Some(
            json!({"state":state().unwrap_or_else(||std::process::exit(1)),"verified":verified,"front":!was_front && GetForegroundWindow()==hwnd}),
        )
    } else {
        state()
    }
}
