//! Folders the person chose, for Obsidian and for syncing. The window can reach nothing outside of them. They can be on
//! another computer, so waiting for them must not hold up other commands, see run_program in programs.rs.

use crate::options::Options;
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tokio::task::block_in_place;

fn place(options: &Options, folder: &str, path: &str) -> Result<PathBuf, String> {
    if !options.read().folders.iter().any(|known| known == folder) {
        return Err("Choose this folder with the button first.".into());
    }
    let inside = Path::new(path);
    if inside
        .components()
        .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir))
    {
        return Err("This file is outside of the folder.".into());
    }
    Ok(Path::new(folder).join(inside))
}

fn text(error: io::Error) -> String {
    if error.kind() == io::ErrorKind::StorageFull {
        "The disk is full. Free some space and try again.".into()
    } else {
        "Flugpost cannot write there. Choose another place.".into()
    }
}

/// Only the dialog of the system can add a folder, so no page or article can do it.
#[tauri::command(async)]
pub fn pick_folder(app: AppHandle, options: State<'_, Options>, title: String) -> Option<String> {
    let dialog = app.dialog().file().set_title(title);
    let chosen = block_in_place(|| dialog.blocking_pick_folder())?;
    let folder = chosen.into_path().ok()?.to_str()?.to_owned();
    options.change(|options| {
        if !options.folders.contains(&folder) {
            options.folders.push(folder.clone());
        }
    });
    Some(folder)
}

/// Saves one file where the person wants it.
#[tauri::command(async)]
pub fn save_file(app: AppHandle, name: String, content: &str) -> Result<(), String> {
    let dialog = app.dialog().file().set_file_name(name);
    block_in_place(|| {
        let chosen = dialog.blocking_save_file();
        match chosen.and_then(|file| file.into_path().ok()) {
            Some(file) => fs::write(file, content).map_err(text),
            None => Ok(()),
        }
    })
}

#[tauri::command(async)]
pub fn file_read(
    options: State<'_, Options>,
    folder: &str,
    path: &str,
) -> Result<Option<String>, String> {
    let file = place(&options, folder, path)?;
    Ok(block_in_place(|| fs::read_to_string(file)).ok())
}

#[tauri::command(async)]
pub fn file_write(
    options: State<'_, Options>,
    folder: &str,
    path: &str,
    content: &str,
) -> Result<(), String> {
    let file = place(&options, folder, path)?;
    block_in_place(|| write(&file, content).map_err(text))
}

fn write(file: &Path, content: &str) -> io::Result<()> {
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent)?;
    }
    // Other programs watch the folder, so they must never see half a file.
    let part = file.with_file_name(format!(
        ".{}.part",
        file.file_name().unwrap_or_default().to_string_lossy()
    ));
    fs::write(&part, content)?;
    fs::rename(part, file)
}

/// Only what Flugpost has put there itself, see leftovers.ts.
#[tauri::command(async)]
pub fn file_remove(options: State<'_, Options>, folder: &str, path: &str) -> Result<(), String> {
    let file = place(&options, folder, path)?;
    block_in_place(|| match fs::remove_file(file) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(text(error)),
        _ => Ok(()),
    })
}

#[tauri::command(async)]
pub fn file_list(options: State<'_, Options>, folder: &str) -> Result<Vec<String>, String> {
    let root = place(&options, folder, "")?;
    block_in_place(|| {
        match fs::read_dir(&root) {
        // A Mac asks the person first. Without an answer, the folder would only look empty.
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            Err("Flugpost may not look into this folder. Allow it in the settings of this computer, or choose another folder.".into())
        }
        _ => Ok(list(&root)),
    }
    })
}

fn list(root: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut open = vec![root.to_path_buf()];
    while let Some(folder) = open.pop() {
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                open.push(path);
            } else if kind.is_file()
                && let Ok(inside) = path.strip_prefix(root)
            {
                found.push(inside.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stays_inside_the_chosen_folder() {
        let options = Options::open(std::env::temp_dir().join("flugpost-test-options.json"));
        options.change(|options| options.folders = vec!["/vault".into()]);
        assert_eq!(
            place(&options, "/vault", "News/a.md").unwrap(),
            Path::new("/vault/News/a.md")
        );
        assert!(place(&options, "/vault", "../secret").is_err());
        assert!(place(&options, "/vault", "/etc/passwd").is_err());
        assert!(place(&options, "/etc", "passwd").is_err());
    }
}
