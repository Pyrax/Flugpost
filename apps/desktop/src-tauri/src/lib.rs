//! The desktop app. The engine and all screens are the web app; this side adds what a browser cannot do.

mod db;
mod files;
mod names;
mod network;
mod options;
mod programs;

use options::Options;
use serde::Serialize;
use std::{env, fs, thread, time::Duration};
use tauri::{
    AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    webview::PageLoadEvent,
};
use tauri_plugin_autostart::ManagerExt;

const WINDOW: &str = "main";
const TRAY: &str = "tray";

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Without a tray the app would be hard to find again, so it only stays in the background together with one.
fn update_tray(app: &AppHandle) {
    let wanted = app.state::<Options>().read().background;
    if !wanted {
        app.remove_tray_by_id(TRAY);
        return;
    }
    if app.tray_by_id(TRAY).is_some() {
        return;
    }
    // On Linux the library for the tray may be missing. The app still works and opens again from the menu.
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| build_tray(app)));
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Flugpost", true, None::<&str>)?;
    let refresh = MenuItem::with_id(app, "refresh", "Check for news", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Flugpost")
        .menu(&Menu::with_items(app, &[&open, &refresh, &quit])?)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show(app),
            "refresh" => {
                let _ = app.emit("refresh", ());
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[derive(Serialize)]
struct Computer {
    background: bool,
    autostart: bool,
}

#[tauri::command]
fn computer(app: AppHandle, options: State<'_, Options>) -> Computer {
    Computer {
        background: options.read().background,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
    }
}

#[tauri::command]
fn set_background(app: AppHandle, options: State<'_, Options>, on: bool) {
    options.change(|options| options.background = on);
    update_tray(&app);
}

#[tauri::command]
fn set_autostart(app: AppHandle, on: bool) -> Result<(), String> {
    let autostart = app.autolaunch();
    if on {
        autostart.enable()
    } else {
        autostart.disable()
    }
    .map_err(|error| error.to_string())
}

/// Shows a notification of the system. A click opens the article.
#[tauri::command(async)]
fn notify(app: AppHandle, title: &str, body: &str, path: Option<String>) -> Result<(), String> {
    let mut note = notify_rust::Notification::new();
    note.appname("Flugpost")
        .summary(title)
        .body(body)
        .icon("flugpost");
    #[cfg(target_os = "linux")]
    {
        note.action("default", "Open")
            .hint(notify_rust::Hint::DesktopEntry("Flugpost".into()));
        let handle = note.show().map_err(|error| error.to_string())?;
        thread::spawn(move || {
            handle.wait_for_action(|action| {
                if action == "default" {
                    show(&app);
                    let _ = app.emit("open", path);
                }
            });
        });
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, path);
        note.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The window only ever shows the app itself. Websites open in the browser.
fn is_own(url: &Url) -> bool {
    matches!(url.scheme(), "tauri" | "about" | "blob")
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(debug_assertions) && url.host_str() == Some("localhost"))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--hidden")
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            db::db_read,
            db::db_batch,
            files::pick_folder,
            files::file_read,
            files::file_write,
            files::file_list,
            names::has_address,
            network::load_page,
            programs::run_program,
            programs::has_program,
            computer,
            set_background,
            set_autostart,
            notify,
        ])
        .setup(|app| {
            let data = match env::var_os("FLUGPOST_DATA") {
                Some(folder) => folder.into(),
                None => app.path().app_data_dir()?,
            };
            fs::create_dir_all(&data)?;
            app.manage(db::Db::open(&data.join("flugpost.db"))?);
            app.manage(Options::open(data.join("computer.json")));
            update_tray(app.handle());

            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
                .title("Flugpost")
                .inner_size(1280.0, 860.0)
                .min_inner_size(360.0, 480.0)
                .visible(false)
                .on_navigation(is_own)
                .on_page_load(|window, load| {
                    // Started together with the computer, Flugpost stays out of the way.
                    let is_quiet = env::args().any(|arg| arg == "--hidden")
                        && window.state::<Options>().read().background;
                    if load.event() == PageLoadEvent::Finished && !is_quiet {
                        let _ = window.show();
                    }
                })
                .build()?;

            // The clock of the engine. Timers inside a hidden window are slowed down, this one is not.
            let handle = app.handle().clone();
            thread::spawn(move || {
                loop {
                    thread::sleep(Duration::from_secs(60));
                    let _ = handle.emit("tick", ());
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.state::<Options>().read().background
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("Flugpost could not start");
}
