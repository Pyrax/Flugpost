//! The app on Android. It has the window, the database and the network from here, and the rest from Phone.kt.

use crate::{WINDOW, db, is_own, names, network, start_clock};
use std::fs;
use tauri::{
    Builder, Context, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Wry,
    plugin::{Builder as PluginBuilder, TauriPlugin},
};

/// What Android does for the page, such as notifications and files in a folder.
fn android<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("phone")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("io.github.pyrax.flugpost", "Phone")?;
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
        .plugin(android())
        .invoke_handler(tauri::generate_handler![
            db::db_read,
            db::db_batch,
            names::has_address,
            network::load_page,
        ])
        .setup(|app| {
            // Where Android keeps databases.
            let data = app.path().app_data_dir()?.join("databases");
            fs::create_dir_all(&data)?;
            app.manage(db::Db::open(&data.join("flugpost.db"))?);
            WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
                .on_navigation(is_own)
                .build()?;
            start_clock(app.handle());
            Ok(())
        })
        .run(context())
        .expect("Flugpost could not start");
}
