import UIKit
import UserNotifications

/// Notifications of the system. The same on Android is in Notes.kt.
final class Notes: NSObject, UNUserNotificationCenterDelegate {
  struct Note: Decodable {
    let id: String
    let title: String
    let body: String
    let path: String
    let alert: Bool
  }

  static let shared = Notes()
  private static var center: UNUserNotificationCenter { .current() }

  /// Has to run before iOS has started the app. Later, the tap that started it would be lost.
  static func prepare() {
    center.delegate = shared
    // Whoever opens the app sees by themselves what is new.
    NotificationCenter.default.addObserver(
      forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
    ) { _ in center.removeAllDeliveredNotifications() }
  }

  /// "yes", "ask" while iOS would still show its question, and "no" when only its settings help.
  static func state() async -> String {
    switch await center.notificationSettings().authorizationStatus {
    case .notDetermined: return "ask"
    case .denied: return "no"
    default: return "yes"
    }
  }

  static func ask() async -> String {
    _ = try? await center.requestAuthorization(options: [.alert, .sound, .providesAppNotificationSettings])
    return await state()
  }

  static func show(_ note: Note) async throws {
    let content = UNMutableNotificationContent()
    content.title = note.title
    content.body = note.body
    content.userInfo = ["path": note.path]
    // Two stacks, because an iPhone has no channels.
    content.threadIdentifier = note.alert ? "alerts" : "news"
    content.sound = note.alert ? .default : nil
    try await center.add(UNNotificationRequest(identifier: note.id, content: content, trigger: nil))
  }

  // iOS 26.6 and 27 end the app when these two are answered away from the main thread, as the async forms do it.

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    let path = response.notification.request.content.userInfo["path"] as? String ?? ""
    DispatchQueue.main.async {
      Arrival.tell(path)
      done()
    }
  }

  /// The page tells nothing while someone sees it, except for the test in the settings.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let isTest = notification.request.identifier == "test"
    DispatchQueue.main.async { done(isTest ? [.banner, .list, .sound] : .list) }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, openSettingsFor notification: UNNotification?
  ) {
    DispatchQueue.main.async { Arrival.tell("#/settings/notifications") }
  }
}
