use serde_json::Value;
use windows::{
    core::BSTR,
    Win32::{
        Foundation::{HWND, RECT},
        UI::{Accessibility::*, WindowsAndMessaging::GetWindowRect},
    },
};

type Element = IUIAutomationElement;
pub type Write = Box<dyn FnOnce() -> bool>;

struct Row {
    element: Element,
    depth: usize,
    label: String,
}

#[derive(Default)]
pub struct Tree {
    rows: Vec<Row>,
    pub partial: bool,
    pub disabled: Vec<usize>,
    visited: usize,
}

fn clean(text: &str) -> String {
    text.chars()
        .take(450)
        .map(|c| {
            if c.is_control() || matches!(c,'\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}') {
                ' '
            } else {
                c
            }
        })
        .collect()
}

unsafe fn value(e: &Element) -> Option<IUIAutomationValuePattern> {
    e.GetCurrentPatternAs(UIA_ValuePatternId).ok()
}

unsafe fn label(e: &Element, pid: u32) -> Option<String> {
    if e.CurrentProcessId().ok()? as u32 != pid || e.CurrentIsPassword().ok()?.as_bool() {
        return None;
    }
    let role = e.CurrentLocalizedControlType().ok()?.to_string();
    let name = e.CurrentName().ok()?.to_string();
    let mut text = format!("{} {}", clean(&role), clean(&name));
    if let Some(v) = value(e).and_then(|p| p.CurrentValue().ok()) {
        let v = v.to_string();
        if !v.is_empty() && v != name {
            text.push_str(&format!(" {:?}", clean(&v)))
        }
    }
    Some(text.trim().to_string())
}

impl Tree {
    pub unsafe fn scan(ui: &IUIAutomation, h: HWND, pid: u32) -> Option<Self> {
        let root = ui.ElementFromHandle(h).ok()?;
        if root.CurrentNativeWindowHandle().ok()? != h {
            return None;
        }
        let mut tree = Self::default();
        tree.visit(&ui.ControlViewWalker().ok()?, root, pid, 0);
        tree.rows.first()?;
        Some(tree)
    }

    unsafe fn visit(
        &mut self,
        walker: &IUIAutomationTreeWalker,
        e: Element,
        pid: u32,
        depth: usize,
    ) {
        self.visited += 1;
        let Some(label) = label(&e, pid) else {
            self.partial = true;
            return;
        };
        if !e.CurrentIsEnabled().is_ok_and(|b| b.as_bool()) {
            self.disabled.push(self.rows.len())
        }
        self.rows.push(Row {
            element: e.clone(),
            depth,
            label,
        });
        let mut child = walker.GetFirstChildElement(&e);
        while let Ok(node) = child {
            if self.visited >= 400 || depth >= 20 {
                self.partial = true;
                break;
            }
            self.visit(walker, node.clone(), pid, depth + 1);
            child = walker.GetNextSiblingElement(&node);
        }
    }

    pub fn text(&self, selected: Option<usize>) -> Option<String> {
        let start = selected.unwrap_or(0);
        let depth = self.rows.get(start)?.depth;
        Some(
            self.rows
                .iter()
                .enumerate()
                .skip(start)
                .take_while(|(i, r)| selected.is_none() || *i == start || r.depth > depth)
                .map(|(i, r)| format!("{}{i} {}", "\t".repeat(r.depth), r.label))
                .collect::<Vec<_>>()
                .join("\n"),
        )
    }

    pub unsafe fn layout(&self, h: HWND) -> Option<String> {
        let mut frame = RECT::default();
        GetWindowRect(h, &mut frame).ok()?;
        crate::layout::digest(
            h.0 as usize,
            frame,
            self.rows
                .iter()
                .map(|r| (r.label.as_str(), r.element.CurrentBoundingRectangle().ok())),
        )
    }

    pub unsafe fn prepare(
        &self,
        q: &Value,
        ui: &IUIAutomation,
        h: HWND,
        pid: u32,
    ) -> Option<Write> {
        let a = &q["action"];
        let index = if let Some(index) = a["element"].as_u64() {
            let index = index as usize;
            if q["expected"].as_str()? != self.rows.get(index)?.label {
                return None;
            }
            index
        } else {
            if q["front"] != true {
                return None;
            }
            let hit = match a["kind"].as_str()? {
                "click" | "scroll" => ui.ElementFromPoint(crate::edit::point(h, &a["at"])?).ok()?,
                "drag" => ui
                    .ElementFromPoint(crate::edit::point(h, &a["fromAt"])?)
                    .ok()?,
                "type" | "paste" | "key" => ui.ElementFromHandle(crate::edit::focus(h)?).ok()?,
                _ => return None,
            };
            self.rows.iter().position(|r| {
                ui.CompareElements(&hit, &r.element)
                    .is_ok_and(|b| b.as_bool())
            })?
        };
        let row = self.rows.get(index)?;
        let e = &row.element;
        if self.disabled.contains(&index) {
            return None;
        }
        let write: Write = match a["kind"].as_str()? {
            "type" | "paste" | "key" | "drag" => {
                crate::edit::prepare(a, h, e.CurrentNativeWindowHandle().ok()?, pid)?
            }
            "set" => {
                let text = a["text"].as_str()?;
                if text.contains('\0') {
                    return None;
                }
                let v = value(e)?;
                if v.CurrentIsReadOnly().ok()?.as_bool() {
                    return None;
                }
                let text = BSTR::from(text);
                Box::new(move || v.SetValue(&text).is_ok())
            }
            "scroll"
                if q["front"] == true && a.get("pages").is_none_or(|v| v.as_f64() == Some(1.0)) =>
            {
                let scroll: IUIAutomationScrollPattern =
                    e.GetCurrentPatternAs(UIA_ScrollPatternId).ok()?;
                let (x, y) = match a["to"].as_str()? {
                    "up" => (ScrollAmount_NoAmount, ScrollAmount_LargeDecrement),
                    "down" => (ScrollAmount_NoAmount, ScrollAmount_LargeIncrement),
                    "left" => (ScrollAmount_LargeDecrement, ScrollAmount_NoAmount),
                    "right" => (ScrollAmount_LargeIncrement, ScrollAmount_NoAmount),
                    _ => return None,
                };
                Box::new(move || scroll.Scroll(x, y).is_ok())
            }
            "click" | "action" => {
                let name = if a["kind"] == "click" {
                    if ["button", "count", "with"]
                        .iter()
                        .any(|k| a.get(k).is_some())
                    {
                        return None;
                    }
                    "invoke".to_owned()
                } else {
                    a["name"].as_str()?.to_ascii_lowercase()
                };
                match name.as_str() {
                    "invoke" | "press" => {
                        let p: IUIAutomationInvokePattern =
                            e.GetCurrentPatternAs(UIA_InvokePatternId).ok()?;
                        Box::new(move || p.Invoke().is_ok())
                    }
                    "toggle" => {
                        let p: IUIAutomationTogglePattern =
                            e.GetCurrentPatternAs(UIA_TogglePatternId).ok()?;
                        Box::new(move || p.Toggle().is_ok())
                    }
                    "select" => {
                        let p: IUIAutomationSelectionItemPattern =
                            e.GetCurrentPatternAs(UIA_SelectionItemPatternId).ok()?;
                        Box::new(move || p.Select().is_ok())
                    }
                    _ => return None,
                }
            }
            _ => return None,
        };
        // A provider may have moved the element since enumeration. Walk back to
        // this exact window before asking the server for final confirmation.
        let walker = ui.ControlViewWalker().ok()?;
        let root = ui.ElementFromHandle(h).ok()?;
        let mut ancestor = e.clone();
        for _ in 0..=row.depth {
            if ancestor.CurrentProcessId().ok()? as u32 != pid
                || ancestor.CurrentIsPassword().ok()?.as_bool()
            {
                return None;
            }
            if ui.CompareElements(&ancestor, &root).ok()?.as_bool() {
                return (label(e, pid)? == row.label && e.CurrentIsEnabled().ok()?.as_bool())
                    .then_some(write);
            }
            ancestor = walker.GetParentElement(&ancestor).ok()?;
        }
        None
    }

    pub unsafe fn verify(&self, q: &Value, before: &str) -> bool {
        let a = &q["action"];
        if a["kind"] == "set" {
            return a["element"]
                .as_u64()
                .and_then(|i| self.rows.get(i as usize))
                .and_then(|r| value(&r.element))
                .and_then(|v| v.CurrentValue().ok())
                .is_some_and(|v| v.to_string() == a["text"]);
        }
        self.text(None).is_some_and(|text| text != before)
    }
}
