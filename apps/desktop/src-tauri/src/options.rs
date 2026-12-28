//! What belongs to this computer and not to the person: kept in a small file next to the database, never synced.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};
use tauri::window::Color;

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct Values {
    /// Keep working in the tray after the window was closed.
    pub background: bool,
    /// Whether the person wants Flugpost to start with the computer. Windows forgets it, see keep_autostart().
    pub autostart: bool,
    pub folders: Vec<String>,
    /// How large everything in the window is, as in a browser.
    pub zoom: f64,
    /// The look of the person. The window has it before the page is there.
    pub is_dark: Option<bool>,
    pub ground: Option<Color>,
}

impl Default for Values {
    fn default() -> Self {
        Self {
            background: false,
            autostart: false,
            folders: Vec::new(),
            zoom: 1.0,
            is_dark: None,
            ground: None,
        }
    }
}

pub struct Options {
    path: PathBuf,
    values: Mutex<Values>,
}

impl Options {
    pub fn open(path: PathBuf) -> Self {
        let values = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            values: Mutex::new(values),
        }
    }

    pub fn read(&self) -> MutexGuard<'_, Values> {
        self.values
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn change(&self, change: impl FnOnce(&mut Values)) {
        let mut values = self.read();
        change(&mut values);
        if let Ok(text) = serde_json::to_vec_pretty(&*values) {
            let _ = fs::write(&self.path, text);
        }
    }
}
