// Only the default string value of a browser NativeMessagingHosts registration.
use windows::{
    core::{HSTRING, PCWSTR},
    Win32::System::Registry::*,
};
fn main() {
    let mut args = std::env::args().skip(1);
    let root = match args.next().as_deref() {
        Some("HKCU") => HKEY_CURRENT_USER,
        Some("HKLM") => HKEY_LOCAL_MACHINE,
        _ => return,
    };
    let Some(key) = args.next() else { return };
    if !key.to_ascii_lowercase().starts_with("software\\")
        || !key.contains("\\NativeMessagingHosts\\")
    {
        return;
    }
    let mut buf = vec![0u16; 32768];
    let mut size = (buf.len() * 2) as u32;
    // SAFETY: buffer capacity is specified in bytes. Request only strings and
    // allow Windows to expand environment variables for REG_EXPAND_SZ.
    let result = unsafe {
        RegGetValueW(
            root,
            &HSTRING::from(key),
            PCWSTR::null(),
            RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if result.is_ok() && size >= 2 {
        if let Ok(path) = String::from_utf16(&buf[..size as usize / 2 - 1]) {
            print!("{path}")
        }
    }
}
