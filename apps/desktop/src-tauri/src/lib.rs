//! The app around the web app. The engine and all screens are in there; this side adds what a browser cannot do.

mod db;

#[cfg(desktop)]
mod computer;
#[cfg(desktop)]
mod files;
#[cfg(desktop)]
mod options;
#[cfg(desktop)]
mod programs;

#[cfg(desktop)]
pub use computer::run;

use std::{thread, time::Duration};
use tauri::{AppHandle, Emitter, Url};

const WINDOW: &str = "main";

/// The window only ever shows the app itself. Websites open in the browser.
fn is_own(url: &Url) -> bool {
    matches!(url.scheme(), "tauri" | "about" | "blob")
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
}

/// The clock of the engine. Timers inside a hidden window are slowed down, this one is not.
fn start_clock(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(60));
            let _ = app.emit("tick", ());
        }
    });
}

/// Android, to compare with the app in apps/phone. It has the window, the database and the network, and nothing else.
#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn run() {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![db::db_all, db::db_batch])
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            app.manage(db::Db::open(&data.join("flugpost.db"))?);
            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
                .on_navigation(is_own)
                .build()?;
            start_clock(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Flugpost could not start");
}
