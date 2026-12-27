// Loaded only in the dedicated extension supervisor. The job handle must stay
// open for this process's lifetime and must not be inherited by its children.
use std::ffi::c_void;
use windows::{
    core::{Result, PCWSTR},
    Win32::System::{JobObjects::*, Threading::GetCurrentProcess},
};
fn own_children() -> Result<()> {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: the limits buffer lives through the call. A null security descriptor
    // creates a non-inheritable handle. Windows closes that handle at process exit.
    unsafe {
        let job = CreateJobObjectW(None, PCWSTR::null())?;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of_val(&limits) as u32,
        )?;
        AssignProcessToJobObject(job, GetCurrentProcess())
    }
}
// Node-API module initialization. Never run the host without process ownership.
#[no_mangle]
pub extern "C" fn napi_register_module_v1(_env: *mut c_void, exports: *mut c_void) -> *mut c_void {
    if own_children().is_err() {
        std::process::exit(1)
    }
    exports
}
