//! The app on a phone. It has the window, the database and the network from here, and the rest from Phone.kt on Android
//! and from Phone.swift on an iPhone.

use crate::{WINDOW, db, is_own, mail, names, network, start_clock};
use std::fs;
use tauri::{
    Builder, Context, Manager, Runtime, WebviewUrl, WebviewWindowBuilder, Wry,
    plugin::{Builder as PluginBuilder, TauriPlugin},
};

#[cfg(target_os = "ios")]
use {
    serde_json::json,
    tauri::{RunEvent, plugin::PluginHandle, utils::config::BackgroundThrottlingPolicy},
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_phone);

/// What the phone does for the page, such as notifications and files in a folder.
#[cfg(target_os = "android")]
fn native<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("phone")
        .setup(|_app, api| {
            api.register_android_plugin("io.github.pyrax.flugpost", "Phone")?;
            Ok(())
        })
        .build()
}

/// The same on an iPhone. There, Tauri gets the links that open the app, and Swift hands them to the page.
#[cfg(target_os = "ios")]
fn native<R: Runtime>() -> TauriPlugin<R> {
    PluginBuilder::new("phone")
        .setup(|app, api| {
            app.manage(api.register_ios_plugin(init_plugin_phone)?);
            Ok(())
        })
        .on_event(|app, event| {
            if let RunEvent::Opened { urls } = event
                && let Some(address) = urls.first()
            {
                let phone = app.state::<PluginHandle<R>>();
                let _ = phone.run_mobile_plugin::<()>("arrive", json!({ "address": address }));
            }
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
            db::db_aside,
            db::db_back,
            db::db_done,
            db::db_is_half,
            db::db_clear,
            mail::mail,
            names::has_address,
            network::load_page,
        ])
        .setup(|app| {
            // Where Android keeps databases.
            let data = app.path().app_data_dir()?.join("databases");
            fs::create_dir_all(&data)?;
            app.manage(db::Db::new(&data.join("flugpost.db")));
            let window =
                WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default()).on_navigation(is_own);
            // iOS lets a hidden page sleep, and this one looks for news then, see ios/Sources/Refresh.swift.
            #[cfg(target_os = "ios")]
            let window = window.background_throttling(BackgroundThrottlingPolicy::Disabled);
            window.build()?;
            start_clock(app.handle());
            Ok(())
        })
        .run(context())
        .expect("Flugpost could not start");
}
