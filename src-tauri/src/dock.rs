use tauri::ipc::{InvokeBody, Request};
use tauri::AppHandle;

/// Sets the Dock icon from PNG bytes sent as the raw request body. The icon in the app bundle is one fixed color,
/// so the app repaints it to match the theme. A no-op outside macOS.
#[tauri::command]
pub fn set_dock_icon(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let InvokeBody::Raw(png) = request.body() else {
        return Err("set_dock_icon wants raw PNG bytes".into());
    };
    #[cfg(target_os = "macos")]
    {
        let png = png.clone();
        app.run_on_main_thread(move || {
            use objc2::AllocAnyThread;
            use objc2_app_kit::{NSApplication, NSImage};
            use objc2_foundation::{MainThreadMarker, NSData};
            let Some(mtm) = MainThreadMarker::new() else { return };
            let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(&png));
            match image {
                // SAFETY: runs on the main thread and `image` is a valid NSImage.
                Some(image) => unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image)) },
                None => eprintln!("dock: the bytes are not an image"),
            }
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, png);
    Ok(())
}
