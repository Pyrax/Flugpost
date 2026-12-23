//! What belongs to this computer and not to the person: kept in a small file next to the database, never synced.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Values {
    /// Keep working in the tray after the window was closed.
    pub background: bool,
    pub folders: Vec<String>,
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
