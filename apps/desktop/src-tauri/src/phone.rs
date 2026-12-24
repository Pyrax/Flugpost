//! The app on a phone. It has the window, the database and the network from here, and the rest from Phone.kt on Android
//! and from Phone.swift on an iPhone.

use crate::{WINDOW, db, is_own, mail, names, network, start_clock};
use std::fs;
use tauri::{
    Builder, Context, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Wry,
    plugin::{Builder as PluginBuilder, TauriPlugin},
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_phone);

/// What the phone does for the page, such as notifications and files in a folder.
fn native<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("phone")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("io.github.pyrax.flugpost", "Phone")?;
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_phone)?;
            Ok(())
        })
        .build()
}

/// The web app is embedded here, so this must be the only place that does it.
pub fn context() -> Context<Wry> {
    tauri::generate_context!()
}

#[tauri::mobile_entry_point]
pub fn run() {
    Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(native())
        .invoke_handler(tauri::generate_handler![
            db::db_read,
            db::db_batch,
            mail::mail,
            names::has_address,
            network::load_page,
        ])
        .setup(|app| {
            // Where Android keeps databases.
            let data = app.path().app_data_dir()?.join("databases");
            fs::create_dir_all(&data)?;
            app.manage(db::Db::new(&data.join("flugpost.db")));
            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
                .on_navigation(is_own)
                .build()?;
            start_clock(app.handle());
            Ok(())
        })
        .run(context())
        .expect("Flugpost could not start");
}
