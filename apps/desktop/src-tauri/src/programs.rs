//! Runs AI programs that are installed on this computer, such as Claude Code, and nothing else.

use std::{
    env, fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// The options each program may get, and those it must get so that it cannot touch this computer.
const PROGRAMS: [(&str, &[&str], &[&str]); 3] = [
    (
        "claude",
        &[
            "--output-format",
            "--tools",
            "--strict-mcp-config",
            "--setting-sources",
            "--no-session-persistence",
            "--system-prompt",
            "--model",
            "-p",
        ],
        &["--tools", ""],
    ),
    (
        "codex",
        &[
            "--sandbox",
            "--skip-git-repo-check",
            "--ephemeral",
            "--ignore-user-config",
            "--no-subagents",
            "--web-search",
            "--disable",
            "--model",
            "-",
        ],
        &["--disable", "shell_tool", "--disable", "unified_exec"],
    ),
    ("opencode", &["--pure", "--format", "--model"], &["--pure"]),
];

/// OpenCode takes its limits from here and not as options.
const ENVIRONMENT: [(&str, &str); 2] = [
    ("OPENCODE_PERMISSION", r#"{"*":"deny"}"#),
    ("OPENCODE_DISABLE_PROJECT_CONFIG", "1"),
];

const LIMIT: Duration = Duration::from_secs(300);

fn check(program: &str, args: &[String]) -> Result<(), String> {
    if program == "opencode" && args == ["--version"] {
        return Ok(());
    }
    let (_, allowed, needed) = PROGRAMS
        .iter()
        .find(|(name, ..)| *name == program)
        .ok_or("Flugpost does not run this program.")?;
    let mut after_prompt = false;
    for arg in args {
        if arg.starts_with('-') && !after_prompt && !allowed.contains(&arg.as_str()) {
            return Err("Flugpost does not use this option.".into());
        }
        after_prompt = arg == "--system-prompt";
    }
    let is_safe = args.windows(needed.len()).any(|part| part == *needed);
    if is_safe {
        Ok(())
    } else {
        Err("This would run without its limits.".into())
    }
}

/// Programs started from a desktop icon do not see the PATH of the terminal, so the shell is asked for it once.
fn search_path() -> &'static Vec<PathBuf> {
    static PATH: OnceLock<Vec<PathBuf>> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut places: Vec<PathBuf> = env::var_os("PATH")
            .map(|path| env::split_paths(&path).collect())
            .unwrap_or_default();
        if cfg!(unix) {
            let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
            let mut command = Command::new(shell);
            command.args(["-ilc", "printf '\\n%s' \"$PATH\""]);
            if let Ok(output) = finish(command, "", Duration::from_secs(5)) {
                places.extend(env::split_paths(output.lines().last().unwrap_or_default()));
            }
        }
        if let Some(home) = env::home_dir() {
            places.extend(
                [".local/bin", ".bun/bin", ".npm-global/bin", ".opencode/bin"]
                    .map(|place| home.join(place)),
            );
        }
        places.extend(["/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
        places
    })
}

fn find(program: &str) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd"]
    } else {
        &[""]
    };
    search_path()
        .iter()
        .flat_map(|place| {
            names
                .iter()
                .map(move |ending| place.join(format!("{program}{ending}")))
        })
        .find(|path| path.is_file())
}

fn finish(mut command: Command, input: &str, limit: Duration) -> Result<String, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().expect("stdin was asked for");
    let mut stdout = child.stdout.take().expect("stdout was asked for");
    let mut stderr = child.stderr.take().expect("stderr was asked for");
    let input = input.to_owned();
    thread::spawn(move || stdin.write_all(input.as_bytes()));
    let output = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let problems = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).into_owned()
    });
    let start = Instant::now();
    loop {
        match child.try_wait().map_err(|error| error.to_string())? {
            Some(status) if status.success() => return Ok(output.join().unwrap_or_default()),
            Some(_) => {
                let problem = problems.join().unwrap_or_default();
                let short: String = problem.trim().chars().take(300).collect();
                return Err(if short.is_empty() {
                    "The program stopped with an error.".into()
                } else {
                    short
                });
            }
            None if start.elapsed() > limit => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("The program took too long.".into());
            }
            None => thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// An empty folder, so the program finds no project and no instructions around it.
struct EmptyFolder(PathBuf);

impl EmptyFolder {
    fn new() -> std::io::Result<Self> {
        static COUNT: AtomicU64 = AtomicU64::new(0);
        let name = format!(
            "flugpost-{}-{}",
            std::process::id(),
            COUNT.fetch_add(1, Ordering::Relaxed)
        );
        let path = env::temp_dir().join(name);
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}

impl Drop for EmptyFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[tauri::command(async)]
pub fn run_program(program: &str, args: Vec<String>, input: &str) -> Result<String, String> {
    check(program, &args)?;
    let path =
        find(program).ok_or_else(|| format!("{program} is not installed on this computer."))?;
    let folder = EmptyFolder::new().map_err(|error| error.to_string())?;
    let mut command = Command::new(&path);
    command
        .args(args)
        .envs(ENVIRONMENT)
        .current_dir(&folder.0);
    // Programs written in JavaScript need to find node, which usually lies next to them.
    let mut places = search_path().clone();
    places.insert(0, path.parent().unwrap_or(Path::new("/")).into());
    if let Ok(joined) = env::join_paths(places) {
        command.env("PATH", joined);
    }
    finish(command, input, LIMIT)
}

#[tauri::command(async)]
pub fn has_program(program: &str) -> bool {
    PROGRAMS.iter().any(|(name, ..)| *name == program) && find(program).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn runs_only_known_programs_with_their_limits() {
        assert!(
            check(
                "claude",
                &args(&["-p", "--tools", "", "--system-prompt", "- Be brief"])
            )
            .is_ok()
        );
        assert!(check("claude", &args(&["-p"])).is_err());
        assert!(
            check(
                "claude",
                &args(&["-p", "--tools", "", "--dangerously-skip-permissions"])
            )
            .is_err()
        );
        assert!(check("codex", &args(&["exec", "--sandbox", "read-only", "-"])).is_err());
        assert!(check("opencode", &args(&["run", "--auto"])).is_err());
        assert!(check("bash", &args(&[])).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn passes_text_through_and_stops_what_hangs() {
        assert_eq!(finish(Command::new("cat"), "news", LIMIT).unwrap(), "news");
        let mut sleep = Command::new("sleep");
        sleep.arg("5");
        assert!(finish(sleep, "", Duration::from_millis(100)).is_err());
    }
}
