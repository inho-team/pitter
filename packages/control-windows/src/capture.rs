use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, RgbImage};
use serde_json::{json, Value};
use windows::Win32::{
    Foundation::*, Graphics::Gdi::*, Storage::Xps::*, UI::WindowsAndMessaging::*,
};

// Request rendering from this HWND only. Screen-region capture would leak
// overlapping windows and must never be used as a fallback.
pub unsafe fn capture(h: HWND) -> Option<Value> {
    let mut rect = RECT::default();
    GetWindowRect(h, &mut rect).ok()?;
    let width = u32::try_from(rect.right.checked_sub(rect.left)?).ok()?;
    let height = u32::try_from(rect.bottom.checked_sub(rect.top)?).ok()?;
    let count = width.checked_mul(height)?;
    if count == 0 || count > 16_777_216 || IsIconic(h).as_bool() {
        return None;
    }
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut ptr = std::ptr::null_mut();
    let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut ptr, None, 0).ok()?;
    let dc = CreateCompatibleDC(None);
    let frame = (|| {
        if ptr.is_null() || dc.is_invalid() {
            return None;
        }
        let old = SelectObject(dc, bitmap);
        if old.is_invalid() {
            return None;
        }
        // Keep the DIB memory owned by GDI and copy into an initialized Rust buffer.
        let cleared = PatBlt(dc, 0, 0, width as i32, height as i32, BLACKNESS).as_bool();
        let printed = cleared && PrintWindow(h, dc, PRINT_WINDOW_FLAGS(2)).as_bool();
        let flushed = GdiFlush().as_bool();
        let restored = SelectObject(dc, old);
        if !printed || !flushed || restored.is_invalid() {
            return None;
        }
        let mut pixels = vec![0u8; count as usize * 4];
        let rows = GetDIBits(
            dc,
            bitmap,
            0,
            height,
            Some(pixels.as_mut_ptr().cast()),
            &mut info,
            DIB_RGB_COLORS,
        );
        if rows != height as i32 {
            return None;
        }
        if pixels.chunks_exact(4).all(|p| p[..3] == pixels[..3]) {
            return None;
        }
        Some(RgbImage::from_fn(width, height, |x, y| {
            let offset = ((y * width + x) * 4) as usize;
            image::Rgb([pixels[offset + 2], pixels[offset + 1], pixels[offset]])
        }))
    })();
    let _ = DeleteDC(dc);
    let _ = DeleteObject(bitmap);
    let frame = frame?;
    let scale = (1568.0 / width.max(height) as f64).min(1.0);
    let frame = if scale < 1.0 {
        image::imageops::thumbnail(
            &frame,
            ((width as f64 * scale).round() as u32).max(1),
            ((height as f64 * scale).round() as u32).max(1),
        )
    } else {
        frame
    };
    let mut bytes = vec![];
    JpegEncoder::new_with_quality(&mut bytes, 80)
        .encode_image(&frame)
        .ok()?;
    Some(
        json!({"width":frame.width(),"height":frame.height(),"scale":scale,"jpeg":STANDARD.encode(bytes)}),
    )
}
