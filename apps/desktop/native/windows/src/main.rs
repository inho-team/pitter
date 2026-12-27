// Run in a dedicated MTA process so waiting for Windows Hello never blocks Electron.
use windows::{
    core::{factory, Result, HSTRING},
    Foundation::IAsyncOperation,
    Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    },
    Win32::{
        Foundation::HWND,
        System::WinRT::{IUserConsentVerifierInterop, RoInitialize, RO_INIT_MULTITHREADED},
        UI::WindowsAndMessaging::GetForegroundWindow,
    },
};

fn verify() -> Result<bool> {
    // SAFETY: first and only initialization of this process's main thread.
    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let available = UserConsentVerifier::CheckAvailabilityAsync()?.get()?;
    let mut args = std::env::args().skip(1);
    let Some(handle) = args.next() else {
        println!(
            "{}",
            if available == UserConsentVerifierAvailability::Available {
                "available"
            } else {
                "unavailable"
            }
        );
        return Ok(true);
    };
    let Ok(raw) = handle.parse::<usize>() else {
        return Ok(false);
    };
    let window = HWND(raw as *mut _);
    // SAFETY: querying the foreground window does not dereference the supplied handle.
    if raw == 0
        || unsafe { GetForegroundWindow() } != window
        || available != UserConsentVerifierAvailability::Available
    {
        return Ok(false);
    }
    let verifier = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
    let reason = HSTRING::from("Pitter - Confirm access to saved passwords");
    // SAFETY: the handle belongs to the foreground Pitter window. WinRT validates it again.
    let request: IAsyncOperation<UserConsentVerificationResult> =
        unsafe { verifier.RequestVerificationForWindowAsync(window, &reason)? };
    Ok(request.get()? == UserConsentVerificationResult::Verified)
}
fn main() {
    if !matches!(verify(), Ok(true)) {
        std::process::exit(1)
    }
}
