use tauri_build::{Attributes, DefaultPermissionRule, InlinedPlugin};

fn main() {
    #[cfg(target_os = "macos")]
    link_swift();
    // The commands of Phone.kt and Phone.swift. Each of them leaves out what its phone does in another way.
    let phone = InlinedPlugin::new()
        .commands(&[
            "read_aloud",
            "rest",
            "pace",
            "sleep",
            "hush",
            "say",
            "sound",
            "note",
            "may_note",
            "ask_to_note",
            "note_settings",
            "share",
            "open_link",
            "pick_folder",
            "read_file",
            "write_file",
            "pick_files",
            "take_file",
            "save_file",
            "ai_look",
            "ai_load",
            "ai_ask",
            "stay_awake",
            "note_told",
            "push_on",
            "push_state",
            "push_off",
            "patience",
            "take_path",
            "bars",
            "ready",
            "network",
            "worked",
            "copy",
        ])
        .default_permission(DefaultPermissionRule::AllowAllCommands);
    tauri_build::try_build(Attributes::new().plugin("phone", phone))
        .expect("the app could not be prepared");
}

/// Only a Mac can build the part for iPhones.
#[cfg(target_os = "macos")]
fn link_swift() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("ios") {
        return;
    }
    println!("cargo:rerun-if-changed=ios/Package.swift");
    println!("cargo:rerun-if-changed=ios/Sources");
    tauri_utils::build::link_apple_library("flugpost-phone", "ios");
}
