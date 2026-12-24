//! Reads aloud on Linux, where the web view has no voice. Most desktops bring speech-dispatcher along, for screen
//! readers.

use std::{
    process::{Child, Command, Stdio},
    sync::{Mutex, MutexGuard, PoisonError},
    thread::sleep,
    time::Duration,
};
use tauri::async_runtime::spawn_blocking;

/// What speaks at the moment.
static SPEAKER: Mutex<Option<Child>> = Mutex::new(None);

fn speaker() -> MutexGuard<'static, Option<Child>> {
    SPEAKER.lock().unwrap_or_else(PoisonError::into_inner)
}

fn program(args: &[&str]) -> Command {
    let mut command = Command::new("spd-say");
    command
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

fn succeeds(args: &[&str]) -> bool {
    program(args).status().is_ok_and(|status| status.success())
}

#[tauri::command]
pub async fn can_speak() -> bool {
    let is_there = || cfg!(target_os = "linux") && succeeds(&["--version"]);
    spawn_blocking(is_there).await.unwrap_or(false)
}

/// Ends when the text was spoken or stopped.
#[tauri::command]
pub async fn speak(text: String, lang: String, rate: i32) -> bool {
    let speaking = move || {
        let rate = rate.clamp(-100, 100).to_string();
        let args = ["--wait", "--language", &lang, "--rate", &rate, "--", &text];
        let Ok(child) = program(&args).spawn() else {
            return false;
        };
        *speaker() = Some(child);
        loop {
            sleep(Duration::from_millis(40));
            let mut now = speaker();
            let Some(child) = now.as_mut() else {
                return true;
            };
            if let Ok(Some(status)) = child.try_wait() {
                *now = None;
                return status.success();
            }
        }
    };
    spawn_blocking(speaking).await.unwrap_or(false)
}

#[tauri::command]
pub async fn stop_speaking() {
    let stopping = || {
        if let Some(mut end) = silence() {
            let _ = end.wait();
            // What comes sooner is dropped, and all that follows too.
            sleep(Duration::from_millis(150));
        }
    };
    let _ = spawn_blocking(stopping).await;
}

/// The system would speak on without the app.
pub fn silence() -> Option<Child> {
    let mut child = speaker().take()?;
    let _ = child.kill();
    let _ = child.wait();
    program(&["--cancel"]).spawn().ok()
}
