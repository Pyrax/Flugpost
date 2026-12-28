//! The desktop app: a window, a tray and what else belongs to a computer.

use crate::{
    WINDOW, db, files, is_own, mail, names, network, notices, options::Options, programs,
    start_clock, voice,
};
use serde::Serialize;
use std::{
    env, fs,
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, Ordering::Relaxed},
    },
    thread,
    time::Duration,
};
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, State, Theme, Url, Webview, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuEvent, MenuItem},
    tray::TrayIconBuilder,
    utils::config::BackgroundThrottlingPolicy,
    webview::{NewWindowResponse, PageLoadEvent},
    window::Color,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags, WindowExt};

const TRAY: &str = "tray";

/// Set from the moment someone quits until the app is gone.
static LEAVING: AtomicBool = AtomicBool::new(false);

/// Set as soon as the page has been there once.
static STARTED: AtomicBool = AtomicBool::new(false);

/// Whether the window was there and is hidden now. One that was never there has no place yet.
static HIDDEN: AtomicBool = AtomicBool::new(false);

/// Where someone wants to go who clicked a notification or a link: a place in the app, "add:" and the address of a
/// feed, or "flugpost://connect" with a server. It waits here until the page takes it, which may still be loading.
static ARRIVAL: Mutex<Option<String>> = Mutex::new(None);

fn arrival() -> MutexGuard<'static, Option<String>> {
    ARRIVAL.lock().unwrap_or_else(PoisonError::into_inner)
}

#[tauri::command]
fn take_path() -> Option<String> {
    arrival().take()
}

pub fn lead_to(app: &AppHandle, path: Option<String>) {
    if path.is_some() {
        *arrival() = path;
        let _ = app.emit("open", ());
    }
}

/// The link that a browser started Flugpost with. The menu of the icon names a place in the app instead, see
/// flugpost.desktop.
fn link_in(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().skip(1).find_map(|arg| {
        if arg.starts_with("#/") {
            return Some(arg);
        }
        place_of(&Url::parse(&arg).ok()?)
    })
}

/// Any website can hold a link to Flugpost, so only the kinds that the page knows pass, see arrivals.ts. Windows opens
/// "flugpost://open" with a place in the app after a click on a notification. A place alone changes nothing.
fn place_of(link: &Url) -> Option<String> {
    match (link.scheme(), link.host_str()) {
        ("feed", _) => Some(format!("add:{link}")),
        ("flugpost", Some("open")) => {
            let place = link.fragment()?;
            (place.starts_with('/') && !place.contains('?')).then(|| format!("#{place}"))
        }
        ("flugpost", _) => Some(link.to_string()),
        _ => None,
    }
}

/// On Windows, the page does not notice that its window is hidden or minimised. It would count alerts as seen that nobody
/// saw, and go on drawing.
fn tell_page(window: &WebviewWindow, is_shown: bool) {
    static IS_SHOWN: AtomicBool = AtomicBool::new(true);
    if cfg!(windows) && IS_SHOWN.swap(is_shown, Relaxed) != is_shown {
        let page: &Webview = window.as_ref();
        let _ = if is_shown { page.show() } else { page.hide() };
    }
}

pub fn show(app: &AppHandle) {
    // Whoever starts it again in that moment keeps this one.
    LEAVING.store(false, Relaxed);
    let handle = app.clone();
    // Its events lock its place in the main thread. Beside them, both could wait for each other forever.
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window(WINDOW) {
            // Only Linux forgets it. Elsewhere, a maximised window would move away from the corner.
            if HIDDEN.swap(false, Relaxed) && cfg!(target_os = "linux") {
                let _ = window.restore_state(StateFlags::POSITION);
            }
            tell_page(&window, true);
            // A Mac would give the focus to the first link of the page, which then covers its top.
            if cfg!(target_os = "macos") {
                let page: &Webview = window.as_ref();
                let _ = page.set_focus();
            }
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    });
}

/// Keeps for the next start whether the window is maximised or in full screen. A hidden or minimised one does not say so
/// any more, and a computer that shuts down ends the app without a word, so every change is kept at once.
fn keep_shape(window: &WebviewWindow) {
    static KEPT: Mutex<Option<(bool, bool)>> = Mutex::new(None);
    if HIDDEN.load(Relaxed)
        || !window.is_visible().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
    {
        return;
    }
    let is_maximized = window.is_maximized().unwrap_or(false);
    let shape = Some((is_maximized, window.is_fullscreen().unwrap_or(false)));
    let mut kept = KEPT.lock().unwrap_or_else(PoisonError::into_inner);
    if *kept != shape {
        *kept = shape;
        let app = window.app_handle();
        let _ = app.save_window_state(StateFlags::MAXIMIZED | StateFlags::FULLSCREEN);
    }
}

fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(WINDOW)
        && window.is_visible().unwrap_or(false)
    {
        keep_shape(&window);
        // The computer may be switched off while Flugpost is in the tray. The place and the size are known already.
        let _ = app.save_window_state(StateFlags::empty());
        HIDDEN.store(true, Relaxed);
        // On a Mac, a window in full screen has a space of its own, which would stay there in black. So it leaves that
        // first, see hide_after_full_screen().
        if cfg!(target_os = "macos") && window.is_fullscreen().unwrap_or(false) {
            let _ = window.set_fullscreen(false);
            return;
        }
        let _ = window.hide();
        tell_page(&window, false);
    }
}

/// Leaving full screen takes a moment, and until then the window cannot be hidden.
#[cfg(target_os = "macos")]
fn hide_after_full_screen(app: &AppHandle) {
    use objc2_foundation::{NSNotification, NSNotificationCenter, ns_string};
    let app = app.clone();
    let then = block2::RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| {
        let app = app.clone();
        // The system still has something to do with it after this.
        thread::spawn(move || {
            if HIDDEN.load(Relaxed)
                && let Some(window) = app.get_webview_window(WINDOW)
            {
                let _ = window.hide();
            }
        });
    });
    // The center keeps it for as long as the app runs.
    let _ = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(ns_string!("NSWindowDidExitFullScreenNotification")),
            None,
            None,
            &then,
        )
    };
}

/// The window goes at once. Its page then saves what someone was writing, brings the last changes to the other devices
/// and says when it is done, see startEngine in desktop.ts. A page that says nothing is not waited for any longer.
fn leave(app: &AppHandle) {
    hide(app);
    LEAVING.store(true, Relaxed);
    let _ = app.emit("leave", ());
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(6));
        end(&app);
    });
}

fn end(app: &AppHandle) {
    if LEAVING.load(Relaxed) {
        app.exit(0);
    }
}

/// Without a tray the app would be hard to find again, so it only stays in the background together with one.
fn update_tray(app: &AppHandle) {
    let wanted = app.state::<Options>().read().background;
    if !wanted {
        app.remove_tray_by_id(TRAY);
        return;
    }
    if app.tray_by_id(TRAY).is_some() {
        return;
    }
    // On Linux the library for the tray may be missing. The app still works and opens again from the menu.
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| build_tray(app)));
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Flugpost", true, None::<&str>)?;
    let refresh = MenuItem::with_id(app, "refresh", "Check for news", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Flugpost")
        .menu(&Menu::with_items(app, &[&open, &refresh, &quit])?);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// What someone chose in the menu of the tray, or in the bar at the top of a Mac.
fn on_menu(app: &AppHandle, event: &MenuEvent) {
    match event.id.as_ref() {
        "open" => show(app),
        "refresh" => {
            let _ = app.emit("refresh", ());
        }
        "settings" => {
            show(app);
            lead_to(app, Some("#/settings".into()));
        }
        "quit" => leave(app),
        _ => {}
    }
}

/// A Mac copies and pastes only with a menu for it. The usual one ends the app at once, before its page has saved what
/// someone was writing, see leave().
#[cfg(target_os = "macos")]
fn mac_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use tauri::menu::{PredefinedMenuItem as Usual, Submenu};
    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("Cmd+,"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit Flugpost", true, Some("Cmd+Q"))?;
    let menu = Menu::default(app)?;
    menu.remove_at(0)?;
    menu.prepend(&Submenu::with_items(
        app,
        "Flugpost",
        true,
        &[
            &Usual::about(app, None, None)?,
            &Usual::separator(app)?,
            &settings,
            &Usual::separator(app)?,
            &Usual::hide(app, None)?,
            &Usual::hide_others(app, None)?,
            &Usual::separator(app)?,
            &quit,
        ],
    )?)?;
    Ok(menu)
}

#[derive(Serialize)]
struct Computer {
    background: bool,
    autostart: bool,
}

#[tauri::command]
fn computer(app: AppHandle, options: State<'_, Options>) -> Computer {
    Computer {
        background: options.read().background,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
    }
}

#[tauri::command]
fn set_background(app: AppHandle, options: State<'_, Options>, on: bool) {
    options.change(|options| options.background = on);
    update_tray(&app);
}

#[tauri::command]
fn set_autostart(app: AppHandle, options: State<'_, Options>, on: bool) -> Result<(), String> {
    options.change(|options| options.autostart = on);
    let autostart = app.autolaunch();
    if on {
        autostart.enable()
    } else {
        autostart.disable()
    }
    .map_err(|error| error.to_string())
}

/// Before a new version is installed, Windows removes the old one, and with it what starts Flugpost. Whoever has switched
/// that off in the Task Manager keeps it that way: an odd number then stands beside it.
#[cfg(windows)]
fn keep_autostart(app: &AppHandle) {
    use windows_registry::{CURRENT_USER, LOCAL_MACHINE};
    const PLACE: &str = r"Software\Microsoft\Windows\CurrentVersion";
    let name = &app.package_info().name;
    // What an administrator has switched on is in the second one.
    let values = |place: &str| {
        let path = format!(r"{PLACE}\{place}");
        [CURRENT_USER, LOCAL_MACHINE]
            .into_iter()
            .filter_map(move |root| root.open(&path).and_then(|key| key.get_value(name)).ok())
    };
    let is_there = values("Run").next().is_some();
    let is_off = values(r"Explorer\StartupApproved\Run")
        .any(|value| value.first().is_some_and(|first| first % 2 == 1));
    if app.state::<Options>().read().autostart && !is_there && !is_off {
        let _ = app.autolaunch().enable();
    }
}

/// The steps of the zoom, as in a browser.
const SIZES: [f64; 11] = [0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5];

fn next_size(now: f64, wish: &str) -> f64 {
    let next = match wish {
        "larger" => SIZES.iter().find(|size| **size > now + 0.01),
        "smaller" => SIZES.iter().rfind(|size| **size < now - 0.01),
        _ => Some(&1.0),
    };
    *next.unwrap_or(&now)
}

/// What the keys of a window do. In a browser they do it by themselves.
#[tauri::command]
fn window(window: WebviewWindow, options: State<'_, Options>, wish: &str) -> tauri::Result<()> {
    match wish {
        "close" => window.close(),
        "quit" => {
            leave(window.app_handle());
            Ok(())
        }
        "end" => {
            end(window.app_handle());
            Ok(())
        }
        "full" => window.set_fullscreen(!window.is_fullscreen()?),
        _ => {
            let zoom = next_size(options.read().zoom, wish);
            options.change(|options| options.zoom = zoom);
            window.set_zoom(zoom)
        }
    }
}

/// Lists, menus of the system and the frame of the window follow the look of the page. Without a choice of the person,
/// `is_dark` is empty and the page follows the system.
#[tauri::command]
fn set_look(
    window: WebviewWindow,
    options: State<'_, Options>,
    is_dark: Option<bool>,
    ground: Color,
) -> tauri::Result<()> {
    options.change(|options| {
        options.is_dark = is_dark;
        options.ground = Some(ground);
    });
    window.set_theme(is_dark.map(theme))?;
    window.set_background_color(Some(ground))
}

fn theme(is_dark: bool) -> Theme {
    if is_dark { Theme::Dark } else { Theme::Light }
}

/// Websites open in the browser.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// WebKit crashes when one page moves into the next while its usual way of drawing is turned off. People often do that
/// for graphics cards of NVIDIA. The app then changes its pages without a movement.
fn drawing_script() -> &'static str {
    let is_off = [
        "WEBKIT_DISABLE_DMABUF_RENDERER",
        "WEBKIT_DISABLE_COMPOSITING_MODE",
    ]
    .iter()
    .any(|name| env::var_os(name).is_some_and(|value| value != "0"));
    if is_off {
        "delete Document.prototype.startViewTransition"
    } else {
        ""
    }
}

/// Tells the page whose times and dates this computer uses. WebKit only knows the language of the texts.
fn region_script() -> String {
    ["LC_ALL", "LC_TIME"]
        .iter()
        .find_map(|name| env::var(name).ok().filter(|value| !value.is_empty()))
        .and_then(|formats| region_of(&formats))
        .map(|region| format!("window.flugpostRegion = '{region}'"))
        .unwrap_or_default()
}

/// "DE" for "de_DE.UTF-8".
fn region_of(formats: &str) -> Option<String> {
    let region = formats.split(['.', '@']).next()?.split_once('_')?.1;
    let is_region = region.len() == 2 && region.bytes().all(|byte| byte.is_ascii_uppercase());
    is_region.then(|| region.into())
}

/// The web process dies when memory runs out or WebKit crashes. The page then comes back by itself, also in the tray,
/// where nobody would see that Flugpost no longer looks for news.
#[cfg(target_os = "linux")]
fn revive(window: &WebviewWindow) -> tauri::Result<()> {
    use std::{cell::Cell, time::Instant};
    use webkit2gtk::WebViewExt;

    let (page, home) = (window.clone(), window.url()?);
    window.with_webview(move |view| {
        let last = Cell::new(None::<(Instant, u64)>);
        view.inner().connect_web_process_terminated(move |_, _| {
            // It may be the open article that crashes WebKit. So a page that lived for less than a minute begins again
            // on Home, and later each time.
            let wait = match last.get() {
                Some((began, wait)) if began.elapsed().as_secs() < 60 => (wait * 2).clamp(5, 60),
                _ => 0,
            };
            last.set(Some((Instant::now() + Duration::from_secs(wait), wait)));
            let (page, home) = (page.clone(), home.clone());
            thread::spawn(move || {
                // What was never there cannot be loaded again.
                if wait == 0 && STARTED.load(Relaxed) {
                    return page.reload();
                }
                thread::sleep(Duration::from_secs(wait));
                page.navigate(home)
            });
        });
    })
}

fn on_event(app: &AppHandle, event: RunEvent) {
    match event {
        // Someone clicked the icon in the Dock while the window was closed.
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        // A Mac does not start Flugpost with a link, but tells it.
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            show(app);
            lead_to(app, urls.iter().find_map(place_of));
        }
        RunEvent::Exit => {
            voice::silence();
            if let Some(window) = app.get_webview_window(WINDOW) {
                keep_shape(&window);
            }
        }
        _ => {}
    }
}

/// Started together with the computer, Flugpost stays out of the way.
fn is_quiet(app: &AppHandle) -> bool {
    env::args().any(|arg| arg == "--hidden") && app.state::<Options>().read().background
}

pub fn run() {
    let app = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let app = app.menu(mac_menu);
    app.on_menu_event(|app, event| on_menu(app, &event))
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            show(app);
            lead_to(app, link_in(args));
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // For the others, see keep_shape().
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::DECORATIONS)
                .build(),
        )
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--hidden")
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        // The page has its own way for links, see desktop.ts. Both together would open everything twice.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
            db::db_read,
            db::db_batch,
            db::db_aside,
            db::db_back,
            db::db_done,
            db::db_is_half,
            db::db_clear,
            files::pick_folder,
            files::save_file,
            files::file_read,
            files::file_write,
            files::file_remove,
            files::file_list,
            mail::mail,
            names::has_address,
            network::load_page,
            #[cfg(target_os = "linux")]
            network::find_proxy,
            programs::run_program,
            computer,
            set_background,
            set_autostart,
            window,
            set_look,
            voice::can_speak,
            voice::speak,
            voice::stop_speaking,
            notices::notify,
            take_path,
        ])
        .setup(|app| {
            // A Mac has told it already, see on_event().
            if let Some(path) = link_in(env::args()) {
                *arrival() = Some(path);
            }
            let data = match env::var_os("FLUGPOST_DATA") {
                Some(folder) => folder.into(),
                None => app.path().app_data_dir()?,
            };
            fs::create_dir_all(&data)?;
            app.manage(db::Db::new(&data.join("flugpost.db")));
            app.manage(Options::open(data.join("computer.json")));
            update_tray(app.handle());
            notices::start(app.handle());
            #[cfg(windows)]
            keep_autostart(app.handle());
            #[cfg(target_os = "macos")]
            hide_after_full_screen(app.handle());

            let handle = app.handle().clone();
            let mut builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::default())
                .title("Flugpost")
                .inner_size(1280.0, 860.0)
                .min_inner_size(360.0, 480.0)
                // Feeds are dragged inside the page, which this would keep from it.
                .disable_drag_drop_handler()
                .visible(false)
                // A Mac would let the page sleep in the background, and with it the engine.
                .background_throttling(BackgroundThrottlingPolicy::Disabled)
                .on_navigation(is_own)
                .on_new_window(move |url, _| {
                    if is_own(&url) {
                        let place = url.fragment().map(|path| format!("#{path}"));
                        lead_to(&handle, place);
                    } else {
                        open_outside(&handle, &url);
                    }
                    NewWindowResponse::Deny
                })
                .initialization_script(drawing_script())
                .initialization_script(region_script())
                .on_page_load(|window, load| {
                    let is_done = load.event() == PageLoadEvent::Finished;
                    if is_done && !STARTED.swap(true, Relaxed) {
                        if !is_quiet(window.app_handle()) {
                            let _ = window.show();
                        } else if !window.is_visible().unwrap_or(false) {
                            tell_page(&window, false);
                        }
                    }
                });
            let zoom = {
                let state = app.state::<Options>();
                let options = state.read();
                builder = builder.theme(options.is_dark.map(theme));
                if let Some(ground) = options.ground {
                    builder = builder.background_color(ground);
                }
                options.zoom
            };
            let window = builder.build()?;
            window.set_zoom(zoom)?;
            window.restore_state(
                // On a Mac, full screen would show the window at once.
                if cfg!(target_os = "macos") && is_quiet(app.handle()) {
                    StateFlags::MAXIMIZED
                } else {
                    StateFlags::MAXIMIZED | StateFlags::FULLSCREEN
                },
            )?;
            #[cfg(target_os = "linux")]
            revive(&window)?;

            start_clock(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::Focused(true)) {
                notices::clear(window.app_handle());
            }
            if let WindowEvent::Resized(_) = event
                && let Some(window) = window.get_webview_window(WINDOW)
                && window.is_visible().unwrap_or(false)
            {
                tell_page(&window, !window.is_minimized().unwrap_or(false));
                keep_shape(&window);
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.state::<Options>().read().background {
                    hide(window.app_handle());
                } else {
                    leave(window.app_handle());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Flugpost could not start")
        .run(on_event);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zooms_in_steps() {
        assert_eq!(next_size(1.0, "larger"), 1.1);
        assert_eq!(next_size(1.0, "smaller"), 0.9);
        assert_eq!(next_size(2.5, "larger"), 2.5);
        assert_eq!(next_size(0.67, "smaller"), 0.67);
        assert_eq!(next_size(1.75, "normal"), 1.0);
    }

    #[test]
    fn takes_only_its_own_links() {
        let link = |arg: &str| link_in(["flugpost".into(), "--hidden".into(), arg.into()]);
        let feed = "feed:https://alpha.example/feed.xml";
        assert_eq!(link(feed), Some(format!("add:{feed}")));
        let server = "flugpost://connect?url=https%3A%2F%2Fnews.example&key=once";
        assert_eq!(link(server), Some(server.into()));
        assert_eq!(link("#/search"), Some("#/search".into()));
        let place = "#/alerts/one";
        assert_eq!(link(&format!("flugpost://open{place}")), Some(place.into()));
        assert_eq!(link("flugpost://open"), None);
        assert_eq!(link(&format!("flugpost://open{place}?feed=other")), None);
        for other in ["https://alpha.example", "file:///etc/passwd"] {
            assert_eq!(link(other), None);
        }
    }

    #[test]
    fn finds_the_region_of_the_formats() {
        assert_eq!(region_of("de_DE.UTF-8"), Some("DE".into()));
        assert_eq!(region_of("ca_ES@valencia"), Some("ES".into()));
        assert_eq!(region_of("C.UTF-8"), None);
        assert_eq!(region_of("POSIX"), None);
    }
}
