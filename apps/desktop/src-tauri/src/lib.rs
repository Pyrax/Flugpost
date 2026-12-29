//! The app around the web app. The engine and all screens are in there; this side adds what a browser cannot do.

mod db;

#[cfg(desktop)]
mod computer;
#[cfg(desktop)]
mod files;
mod mail;
mod names;
mod network;
#[cfg(desktop)]
mod notices;
#[cfg(desktop)]
mod options;
#[cfg(desktop)]
mod programs;
#[cfg(desktop)]
mod voice;

#[cfg(desktop)]
pub use computer::run;
#[cfg(target_os = "android")]
mod background;
#[cfg(mobile)]
mod phone;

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
