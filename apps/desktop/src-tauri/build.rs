use tauri_build::{Attributes, DefaultPermissionRule, InlinedPlugin};

fn main() {
    // The commands of Phone.kt, which answers the page on Android.
    let phone = InlinedPlugin::new()
        .commands(&[
            "say",
            "hush",
            "note",
            "may_note",
            "ask_to_note",
            "note_settings",
            "worked",
            "share",
            "open_link",
            "pick_folder",
            "read_file",
            "write_file",
            "list_files",
            "pick_files",
            "save_file",
        ])
        .default_permission(DefaultPermissionRule::AllowAllCommands);
    tauri_build::try_build(Attributes::new().plugin("phone", phone))
        .expect("the app could not be prepared");
}
