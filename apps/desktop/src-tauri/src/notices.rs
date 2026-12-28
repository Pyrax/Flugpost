//! Notifications of the system. A click opens what they are about, and whoever comes to the window has seen them.

use tauri::AppHandle;

#[tauri::command]
pub async fn notify(
    app: AppHandle,
    title: String,
    body: String,
    path: Option<String>,
) -> Result<(), String> {
    system::notify(app, &title, &body, path).await
}

pub use system::{clear, start};

#[cfg(target_os = "linux")]
mod system {
    use crate::computer::{lead_to, show};
    use notify_rust::{Hint, Notification, NotificationResponse};
    use tauri::AppHandle;
    use tokio::sync::Notify;

    static SEEN: Notify = Notify::const_new();

    pub fn start(_: &AppHandle) {}

    /// GNOME does this by itself, and other desktops keep them in a list.
    pub fn clear(_: &AppHandle) {
        SEEN.notify_waiters();
    }

    pub async fn notify(
        app: AppHandle,
        title: &str,
        body: &str,
        path: Option<String>,
    ) -> Result<(), String> {
        let handle = Notification::new()
            .appname("Flugpost")
            .summary(title)
            .body(body)
            .icon("flugpost")
            .action("default", "Open")
            .hint(Hint::DesktopEntry("Flugpost".into()))
            .show_async()
            .await
            .map_err(|error| error.to_string())?;
        tauri::async_runtime::spawn(async move {
            let click = handle.wait_for_action_async(|response| {
                if matches!(response, NotificationResponse::Default) {
                    show(&app);
                    lead_to(&app, path);
                }
            });
            tokio::select! {
                () = click => {}
                () = SEEN.notified() => handle.close_async().await,
            }
        });
        Ok(())
    }
}

#[cfg(windows)]
mod system {
    use tauri::AppHandle;
    use windows::{
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
        core::{HSTRING, Result},
    };

    pub fn start(_: &AppHandle) {}

    pub fn clear(app: &AppHandle) {
        if let Ok(history) = ToastNotificationManager::History() {
            let _ = history.ClearWithId(&name_of(app));
        }
    }

    /// Windows knows it from the entry in the Start menu, so nothing appears before Flugpost was installed.
    fn name_of(app: &AppHandle) -> HSTRING {
        HSTRING::from(&app.config().identifier)
    }

    pub async fn notify(
        app: AppHandle,
        title: &str,
        body: &str,
        path: Option<String>,
    ) -> std::result::Result<(), String> {
        show(&app, &super::toast(title, body, path.as_deref())).map_err(|error| error.message())
    }

    fn show(app: &AppHandle, toast: &str) -> Result<()> {
        let page = XmlDocument::new()?;
        page.LoadXml(&HSTRING::from(toast))?;
        ToastNotificationManager::CreateToastNotifierWithId(&name_of(app))?
            .Show(&ToastNotification::CreateToastNotification(&page)?)
    }
}

/// Windows opens the link after a click, also hours later and when Flugpost does not run any more, see place_of().
#[cfg(any(windows, test))]
fn toast(title: &str, body: &str, path: Option<&str>) -> String {
    let [title, body, path] = [title, body, path.unwrap_or_default()].map(in_xml);
    format!(
        r#"<toast activationType="protocol" launch="flugpost://open{path}"><visual><binding template="ToastGeneric"><text>{title}</text><text>{body}</text></binding></visual></toast>"#
    )
}

/// The title of an article can hold anything. XML knows most control characters not even in another form.
#[cfg(any(windows, test))]
fn in_xml(text: &str) -> String {
    text.chars()
        .filter(|sign| !sign.is_control() || *sign == '\n')
        .fold(String::new(), |all, sign| match sign {
            '&' => all + "&amp;",
            '<' => all + "&lt;",
            '>' => all + "&gt;",
            '"' => all + "&quot;",
            _ => all + sign.encode_utf8(&mut [0; 4]),
        })
}

#[cfg(target_os = "macos")]
mod system {
    use crate::computer::{lead_to, show};
    use block2::{DynBlock, RcBlock};
    use objc2::{
        AnyThread, DefinedClass, define_class, msg_send,
        rc::Retained,
        runtime::{Bool, ProtocolObject},
    };
    use objc2_foundation::{NSBundle, NSError, NSObject, NSObjectProtocol, NSString, NSUUID};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use std::sync::Mutex;
    use tauri::AppHandle;
    use tokio::sync::oneshot;

    define_class!(
        #[unsafe(super(NSObject))]
        #[ivars = AppHandle]
        struct Listener;

        unsafe impl NSObjectProtocol for Listener {}

        unsafe impl UNUserNotificationCenterDelegate for Listener {
            /// Without this, a Mac says nothing while Flugpost is in front, not even after "Send a test".
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn on_arrival(
                &self,
                _: &UNUserNotificationCenter,
                _: &UNNotification,
                answer: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                answer.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn on_click(
                &self,
                _: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                answer: &DynBlock<dyn Fn()>,
            ) {
                let content = response.notification().request().content();
                show(self.ivars());
                lead_to(
                    self.ivars(),
                    content
                        .targetContentIdentifier()
                        .map(|path| path.to_string()),
                );
                answer.call(());
            }
        }
    );

    /// While Flugpost is developed, it is not in a bundle, and to ask for the center would end it.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        NSBundle::mainBundle().bundleIdentifier()?;
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    /// Has to be there before the app has started, because a click may be what started it.
    pub fn start(app: &AppHandle) {
        let Some(center) = center() else { return };
        let listener = Listener::alloc().set_ivars(app.clone());
        let listener: Retained<Listener> = unsafe { msg_send![super(listener), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*listener)));
        // The center does not keep it.
        std::mem::forget(listener);
    }

    pub fn clear(_: &AppHandle) {
        if let Some(center) = center() {
            center.removeAllDeliveredNotifications();
        }
    }

    /// The first time, the Mac asks the person, who may take a while to answer. Whoever asks meanwhile would hear a no, so
    /// all others wait for the first one.
    async fn is_allowed() -> Option<bool> {
        static ASKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _turn = ASKING.lock().await;
        let (answer, is_allowed) = oneshot::channel();
        {
            let answer = Mutex::new(Some(answer));
            let on_answer = RcBlock::new(move |is_allowed: Bool, _: *mut NSError| {
                if let Some(answer) = answer.lock().ok().and_then(|mut answer| answer.take()) {
                    let _ = answer.send(is_allowed.as_bool());
                }
            });
            center()?.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert,
                &on_answer,
            );
        }
        is_allowed.await.ok()
    }

    pub async fn notify(
        _: AppHandle,
        title: &str,
        body: &str,
        path: Option<String>,
    ) -> Result<(), String> {
        if is_allowed().await != Some(true) {
            return Err(
                "This Mac blocks notifications of Flugpost. Allow them in the System Settings, under Notifications."
                    .into(),
            );
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setTargetContentIdentifier(path.map(|path| NSString::from_str(&path)).as_deref());
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSUUID::new().UUIDString(),
            &content,
            None,
        );
        if let Some(center) = center() {
            center.addNotificationRequest_withCompletionHandler(&request, None);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_any_title_into_a_toast() {
        let text = toast("Fish & <Chips>\u{b}]]>", "\"Now\"", Some("#/all/a"));
        assert!(text.contains(r##"launch="flugpost://open#/all/a""##));
        assert!(text.contains("<text>Fish &amp; &lt;Chips&gt;]]&gt;</text>"));
        assert!(text.contains("<text>&quot;Now&quot;</text>"));
        assert!(toast("", "", None).contains(r#"launch="flugpost://open""#));
    }
}
